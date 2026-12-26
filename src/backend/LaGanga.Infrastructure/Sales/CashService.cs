using System.Globalization;
using LaGanga.Application.Common;
using LaGanga.Application.Sales;
using LaGanga.Application.Settings;
using LaGanga.Domain.Identity;
using LaGanga.Domain.Sales;
using LaGanga.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace LaGanga.Infrastructure.Sales;

public sealed class CashService(
    LaGangaDbContext dbContext,
    IAuditWriter audit,
    TimeProvider timeProvider) : ICashService
{
    private const string OpenRegisterIndex = "UX_cash_sessions_open_register";
    private const string PendingTransferBank = "Pendiente de confirmar";

    public async Task<IReadOnlyList<CashRegisterDto>> ListRegistersAsync(CancellationToken cancellationToken)
    {
        var registers = await dbContext.CashRegisters.AsNoTracking().Where(register => register.IsActive)
            .OrderBy(register => register.Name).ToListAsync(cancellationToken);
        var open = await dbContext.CashSessions.AsNoTracking().Where(session => session.ClosedAtUtc == null).ToListAsync(cancellationToken);
        var names = await UserNamesAsync(open.Select(session => session.OpenedByUserId), cancellationToken);
        return registers.Select(register =>
        {
            var session = open.FirstOrDefault(candidate => candidate.RegisterId == register.Id);
            return new CashRegisterDto(
                register.Id,
                register.Name,
                session is null ? null : new OpenSessionInfoDto(session.Id, session.OpenedAtUtc, names[session.OpenedByUserId]));
        }).ToArray();
    }

    public async Task<ServiceResult<CashSessionDto>> OpenAsync(
        OpenSessionRequest request,
        Actor actor,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(actor);

        var floatNio = Money.Round(request.OpeningFloatNio ?? 0);
        var floatUsd = Money.Round(request.OpeningFloatUsd ?? 0);
        if (floatNio is < 0 or > 100_000_000 || floatUsd is < 0 or > 100_000_000)
        {
            return Result.Fail<CashSessionDto>(ServiceErrorKind.Validation, "validation_failed", "El fondo inicial no puede ser negativo.", "openingFloatNio");
        }

        var register = await dbContext.CashRegisters.SingleOrDefaultAsync(
            candidate => candidate.Id == request.RegisterId && candidate.IsActive, cancellationToken);
        if (register is null)
        {
            return Result.Fail<CashSessionDto>(ServiceErrorKind.Validation, "validation_failed", "Elegí una caja válida.", "registerId");
        }

        var userOpenSession = await dbContext.CashSessions.AsNoTracking().Include(session => session.Register)
            .SingleOrDefaultAsync(session => session.OpenedByUserId == actor.UserId && session.ClosedAtUtc == null, cancellationToken);
        if (userOpenSession is not null)
        {
            return Result.Fail<CashSessionDto>(
                ServiceErrorKind.Conflict,
                "user_has_open_session",
                OpenSessionMessage(userOpenSession));
        }

        if (await dbContext.CashSessions.AnyAsync(session => session.RegisterId == register.Id && session.ClosedAtUtc == null, cancellationToken))
        {
            return Result.Fail<CashSessionDto>(ServiceErrorKind.Conflict, "register_in_use", $"{register.Name} ya está abierta por otra persona.");
        }

        var session = new CashSession(Guid.NewGuid(), register.Id, actor.UserId, timeProvider.GetUtcNow(), floatNio, floatUsd);
        dbContext.CashSessions.Add(session);
        audit.Add(actor.UserId, "cash.opened", "CashSession", session.Id.ToString(), $"{register.Name} abierta con fondo C$ {floatNio} y US$ {floatUsd}.");
        try
        {
            await dbContext.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException exception) when (exception.InnerException is Npgsql.PostgresException { SqlState: Npgsql.PostgresErrorCodes.UniqueViolation } pg)
        {
            return string.Equals(pg.ConstraintName, OpenRegisterIndex, StringComparison.Ordinal)
                ? Result.Fail<CashSessionDto>(ServiceErrorKind.Conflict, "register_in_use", $"{register.Name} ya está abierta por otra persona.")
                : Result.Fail<CashSessionDto>(ServiceErrorKind.Conflict, "user_has_open_session", "Ya tenés una caja abierta. Cerrala antes de abrir otra.");
        }

        return Result.Ok((await MapSessionsAsync([session], cancellationToken))[0]);
    }

    public async Task<ServiceResult<CashSessionDto>> GetCurrentAsync(Actor actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(actor);

        var session = await dbContext.CashSessions.AsNoTracking().Include(candidate => candidate.Register)
            .SingleOrDefaultAsync(candidate => candidate.OpenedByUserId == actor.UserId && candidate.ClosedAtUtc == null, cancellationToken);
        return session is null
            ? Result.Fail<CashSessionDto>(ServiceErrorKind.NotFound, "no_open_session", "No tenés una caja abierta.")
            : Result.Ok((await MapSessionsAsync([session], cancellationToken))[0]);
    }

    public async Task<ServiceResult<CashSummaryDto>> GetSummaryAsync(Guid sessionId, Actor actor, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(actor);

        var session = await dbContext.CashSessions.AsNoTracking().Include(candidate => candidate.Register)
            .SingleOrDefaultAsync(candidate => candidate.Id == sessionId, cancellationToken);
        if (session is null)
        {
            return Result.Fail<CashSummaryDto>(ServiceErrorKind.NotFound, "not_found", "No encontramos esa caja.");
        }

        if (session.OpenedByUserId != actor.UserId && !actor.Has(PermissionNames.CashReportRead))
        {
            return Result.Fail<CashSummaryDto>(ServiceErrorKind.Forbidden, "forbidden", "No podés ver el resumen de una caja que no es tuya.");
        }

        return Result.Ok((await SummarizeAsync([session], cancellationToken))[0]);
    }

    public async Task<ServiceResult<CashSummaryDto>> CloseAsync(
        Guid sessionId,
        CloseSessionRequest request,
        Actor actor,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(actor);

        await using var transaction = await dbContext.Database.BeginTransactionAsync(cancellationToken);
        var session = await dbContext.CashSessions
            .FromSqlInterpolated($"SELECT * FROM sales.cash_sessions WHERE \"Id\" = {sessionId} FOR UPDATE")
            .Include(candidate => candidate.Register)
            .SingleOrDefaultAsync(cancellationToken);
        if (session is null)
        {
            return Result.Fail<CashSummaryDto>(ServiceErrorKind.NotFound, "not_found", "No encontramos esa caja.");
        }

        if (session.OpenedByUserId != actor.UserId && !actor.Has(PermissionNames.CashReportRead))
        {
            return Result.Fail<CashSummaryDto>(ServiceErrorKind.Forbidden, "forbidden", "No podés cerrar una caja que no es tuya.");
        }

        if (!session.IsOpen)
        {
            return Result.Fail<CashSummaryDto>(ServiceErrorKind.Conflict, "already_closed", "Esta caja ya fue cerrada.");
        }

        if (request.CountedCashNio is null or < 0 or > 100_000_000 ||
            request.CountedCashUsd is null or < 0 or > 100_000_000)
        {
            return Result.Fail<CashSummaryDto>(ServiceErrorKind.Validation, "validation_failed", "Indicá el efectivo contado en córdobas y en dólares (puede ser cero).", "countedCashNio");
        }

        if (request.Notes is { Length: > 500 })
        {
            return Result.Fail<CashSummaryDto>(ServiceErrorKind.Validation, "validation_failed", "Las notas admiten hasta 500 caracteres.", "notes");
        }

        var verified = new[] { request.CountedTransferNio, request.CountedTransferUsd, request.CountedCardNio, request.CountedCardUsd };
        if (verified.Any(amount => amount is < 0 or > 100_000_000))
        {
            return Result.Fail<CashSummaryDto>(ServiceErrorKind.Validation, "validation_failed", "Los montos verificados no pueden ser negativos.", "countedTransferNio");
        }

        var countedCashNio = Money.Round(request.CountedCashNio.Value);
        var countedCashUsd = Money.Round(request.CountedCashUsd.Value);
        decimal? countedTransferNio = request.CountedTransferNio is { } transferNio ? Money.Round(transferNio) : null;
        decimal? countedTransferUsd = request.CountedTransferUsd is { } transferUsd ? Money.Round(transferUsd) : null;
        decimal? countedCardNio = request.CountedCardNio is { } cardNio ? Money.Round(cardNio) : null;
        decimal? countedCardUsd = request.CountedCardUsd is { } cardUsd ? Money.Round(cardUsd) : null;
        session.Close(
            actor.UserId,
            timeProvider.GetUtcNow(),
            countedCashNio,
            countedCashUsd,
            request.Notes,
            countedTransferNio,
            countedTransferUsd,
            countedCardNio,
            countedCardUsd);
        audit.Add(
            actor.UserId,
            "cash.closed",
            "CashSession",
            session.Id.ToString(),
            $"{session.Register.Name} cerrada: efectivo contado C$ {countedCashNio} y US$ {countedCashUsd}"
            + $"{(countedTransferNio is null && countedTransferUsd is null ? string.Empty : $", transferencias verificadas C$ {countedTransferNio ?? 0} y US$ {countedTransferUsd ?? 0}")}"
            + $"{(countedCardNio is null && countedCardUsd is null ? string.Empty : $", tarjeta según terminal C$ {countedCardNio ?? 0} y US$ {countedCardUsd ?? 0}")}.");
        await dbContext.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return Result.Ok((await SummarizeAsync([session], cancellationToken))[0]);
    }

    public async Task<IReadOnlyList<CashSummaryDto>> ListSessionsAsync(
        DateOnly fromDate,
        DateOnly toDate,
        CancellationToken cancellationToken)
    {
        var start = BusinessTime.DayRangeUtc(fromDate).StartUtc;
        var end = BusinessTime.DayRangeUtc(toDate).EndUtc;
        var sessions = await dbContext.CashSessions.AsNoTracking().Include(session => session.Register)
            .Where(session => session.OpenedAtUtc >= start && session.OpenedAtUtc < end)
            .OrderByDescending(session => session.OpenedAtUtc).ToListAsync(cancellationToken);
        return await SummarizeAsync(sessions, cancellationToken);
    }

    public async Task<CashConsolidatedDto> GetConsolidatedAsync(DateOnly businessDate, CancellationToken cancellationToken)
    {
        var (start, end) = BusinessTime.DayRangeUtc(businessDate);
        // Cada apertura pertenece a una sola fecha comercial. Una caja que quedó abierta
        // desde ayer sigue pendiente en ayer y no contamina el consolidado de hoy.
        var sessions = await dbContext.CashSessions.AsNoTracking().Include(session => session.Register)
            .Where(session => session.OpenedAtUtc >= start && session.OpenedAtUtc < end)
            .OrderBy(session => session.Register.Name).ThenBy(session => session.OpenedAtUtc).ToListAsync(cancellationToken);
        var summaries = await SummarizeAsync(sessions, cancellationToken);

        var sessionById = sessions.ToDictionary(session => session.Id);
        var sales = (await LoadSalesAsync(sessions.Select(session => session.Id).ToArray(), cancellationToken))
            .Where(sale => IsInBusinessDay(sale, start, end) && IncludedAtClose(sale, sessionById[sale.CashSessionId]))
            .ToArray();
        var exchanges = (await LoadExchangesAsync(sessions.Select(session => session.Id).ToArray(), cancellationToken))
            .Where(exchange => IsInBusinessDay(exchange, start, end)
                && exchange.CashSessionId is { } sessionId
                && IncludedAtClose(exchange, sessionById[sessionId]))
            .ToArray();
        var open = summaries.Count(summary => summary.Session.ClosedAtUtc is null);
        return new CashConsolidatedDto(
            businessDate,
            summaries,
            ComputeTotals(sales, sale => WasVoidedAfterClose(sale, sessionById[sale.CashSessionId]), exchanges),
            summaries.Sum(summary => summary.ExpectedCashNio),
            summaries.Sum(summary => summary.ExpectedCashUsd),
            open > 0 ? null : summaries.Sum(summary => summary.Session.CountedCashNio ?? 0),
            open > 0 ? null : summaries.Sum(summary => summary.Session.CountedCashUsd ?? 0),
            open,
            summaries.Sum(summary => summary.ExpectedTransferNio),
            summaries.Sum(summary => summary.ExpectedTransferUsd),
            VerifiedSum(summaries, summary => summary.Session.CountedTransferNio),
            VerifiedSum(summaries, summary => summary.Session.CountedTransferUsd),
            summaries.Sum(summary => summary.ExpectedCardNio),
            summaries.Sum(summary => summary.ExpectedCardUsd),
            VerifiedSum(summaries, summary => summary.Session.CountedCardNio),
            VerifiedSum(summaries, summary => summary.Session.CountedCardUsd));
    }

    /// <summary>Suma lo verificado; es null si alguna caja sigue abierta o no verificó ese monto.</summary>
    private static decimal? VerifiedSum(IReadOnlyList<CashSummaryDto> summaries, Func<CashSummaryDto, decimal?> selector)
    {
        if (summaries.Count == 0 || summaries.Any(summary => summary.Session.ClosedAtUtc is null || selector(summary) is null))
        {
            return null;
        }

        return summaries.Sum(summary => selector(summary)!.Value);
    }

    internal static CashTotalsDto ComputeTotals(
        IReadOnlyCollection<Sale> sales,
        Func<Sale, bool>? treatAsConfirmed = null,
        IReadOnlyCollection<SaleExchange>? exchanges = null)
    {
        bool IsConfirmed(Sale sale) => sale.Status == SaleStatus.Confirmed || (treatAsConfirmed?.Invoke(sale) ?? false);
        var confirmed = sales.Where(IsConfirmed).ToArray();
        var voided = sales.Where(sale => sale.Status == SaleStatus.Voided && !IsConfirmed(sale)).ToArray();
        var payments = confirmed.SelectMany(sale => sale.Payments).ToArray();
        var productExchanges = (exchanges ?? []).Where(exchange => exchange.Kind == SaleExchangeKind.Product).ToArray();
        var deliveries = confirmed.Where(sale => sale.ShippingDestination != null).ToArray();
        var internalDeliveries = deliveries.Where(sale => sale.DeliveryKind == DeliveryKind.Internal).ToArray();
        var externalDeliveries = deliveries.Where(sale => sale.DeliveryKind == DeliveryKind.External).ToArray();
        var exchangeCharges = productExchanges.Where(exchange => exchange.DifferenceNio > 0).Sum(exchange => exchange.DifferenceNio);
        var exchangeRefunds = -productExchanges.Where(exchange => exchange.DifferenceNio < 0).Sum(exchange => exchange.DifferenceNio);
        decimal ExchangeNet(PaymentMethod method) => productExchanges
            .Where(exchange => exchange.SettlementMethod == method)
            .Sum(exchange => exchange.DifferenceNio);
        var exchangeCashNet = ExchangeNet(PaymentMethod.Cash);
        var exchangeTransferNet = ExchangeNet(PaymentMethod.Transfer);
        var exchangeCardNet = ExchangeNet(PaymentMethod.Card);

        var cashNio = payments.Where(p => p is { Method: PaymentMethod.Cash, Currency: Currency.NIO }).Sum(p => p.Amount);
        var cashUsd = payments.Where(p => p is { Method: PaymentMethod.Cash, Currency: Currency.USD }).Sum(p => p.Amount);
        var cashUsdEquivalent = payments.Where(p => p is { Method: PaymentMethod.Cash, Currency: Currency.USD }).Sum(p => p.AmountNio);
        var change = confirmed.Sum(sale => sale.ChangeNio);

        decimal Tendered(PaymentMethod method, Currency currency) =>
            payments.Where(p => p.Method == method && p.Currency == currency).Sum(p => p.Amount);
        decimal Equivalent(PaymentMethod method, Currency currency) =>
            payments.Where(p => p.Method == method && p.Currency == currency).Sum(p => p.AmountNio);

        var bankMovements = payments.Where(p => p.Method == PaymentMethod.Transfer)
            .Select(payment => new
            {
                Bank = string.IsNullOrWhiteSpace(payment.Bank) ? PendingTransferBank : payment.Bank!,
                TotalNio = payment.AmountNio,
                TotalUsd = payment.Currency == Currency.USD ? payment.Amount : 0,
            })
            .Concat(productExchanges.Where(exchange => exchange.SettlementMethod == PaymentMethod.Transfer)
                .Select(exchange => new
                {
                    Bank = string.IsNullOrWhiteSpace(exchange.SettlementBank) ? PendingTransferBank : exchange.SettlementBank!,
                    TotalNio = exchange.DifferenceNio,
                    TotalUsd = 0m,
                }));
        var banks = bankMovements
            .GroupBy(row => row.Bank, StringComparer.OrdinalIgnoreCase)
            .Select(group => new BankTotalDto(
                group.Key,
                group.Sum(row => row.TotalNio),
                group.Sum(row => row.TotalUsd)))
            .OrderByDescending(bank => bank.TotalNio).ToArray();
        var channels = confirmed.GroupBy(sale => sale.Channel)
            .Select(group => new ChannelTotalDto(group.Key, group.Count(), group.Sum(sale => sale.TotalNio - sale.ShippingNio)))
            .OrderBy(channel => channel.Channel).ToArray();

        return new CashTotalsDto(
            confirmed.Length,
            voided.Length,
            voided.Sum(sale => sale.TotalNio),
            confirmed.Count(sale => sale.RequiresReview),
            confirmed.Sum(sale => sale.SubtotalNio),
            confirmed.Sum(sale => sale.DiscountNio),
            confirmed.Sum(sale => sale.TotalNio - sale.ShippingNio),
            cashNio,
            cashUsd,
            cashUsdEquivalent,
            change,
            cashNio + cashUsdEquivalent - change + exchangeCashNet,
            payments.Where(p => p.Method == PaymentMethod.Transfer).Sum(p => p.AmountNio) + exchangeTransferNet,
            payments.Where(p => p.Method == PaymentMethod.Card).Sum(p => p.AmountNio) + exchangeCardNet,
            Tendered(PaymentMethod.Transfer, Currency.NIO),
            Tendered(PaymentMethod.Transfer, Currency.USD),
            Equivalent(PaymentMethod.Transfer, Currency.USD),
            Tendered(PaymentMethod.Card, Currency.NIO),
            Tendered(PaymentMethod.Card, Currency.USD),
            Equivalent(PaymentMethod.Card, Currency.USD),
            banks,
            channels,
            deliveries.Length,
            deliveries.Sum(sale => sale.ShippingNio),
            internalDeliveries.Length,
            internalDeliveries.Sum(sale => sale.ShippingNio),
            externalDeliveries.Length,
            externalDeliveries.Sum(sale => sale.ShippingNio),
            productExchanges.Length,
            exchangeCharges,
            exchangeRefunds,
            exchangeCharges - exchangeRefunds,
            exchangeCashNet,
            exchangeTransferNet,
            exchangeCardNet)
        {
            ExternalPartners = PartnerClosing.Calculate(confirmed, productExchanges),
        };
    }

    private async Task<IReadOnlyList<Sale>> LoadSalesAsync(Guid[] sessionIds, CancellationToken cancellationToken) =>
        await dbContext.Sales.AsNoTracking().Include(sale => sale.Payments)
            .Include(sale => sale.ExternalShares).AsSplitQuery()
            .Where(sale => sessionIds.Contains(sale.CashSessionId)).ToListAsync(cancellationToken);

    private async Task<IReadOnlyList<SaleExchange>> LoadExchangesAsync(Guid[] sessionIds, CancellationToken cancellationToken) =>
        await dbContext.SaleExchanges.AsNoTracking().Include(exchange => exchange.ExternalShares)
            .Where(exchange => exchange.CashSessionId != null && sessionIds.Contains(exchange.CashSessionId.Value))
            .ToListAsync(cancellationToken);

    private async Task<IReadOnlyList<CashSummaryDto>> SummarizeAsync(
        IReadOnlyList<CashSession> sessions,
        CancellationToken cancellationToken)
    {
        var dtos = await MapSessionsAsync(sessions, cancellationToken);
        var sales = await LoadSalesAsync(sessions.Select(session => session.Id).ToArray(), cancellationToken);
        var exchanges = await LoadExchangesAsync(sessions.Select(session => session.Id).ToArray(), cancellationToken);
        var bySession = sales.ToLookup(sale => sale.CashSessionId);
        var exchangesBySession = exchanges.Where(exchange => exchange.CashSessionId is not null)
            .ToLookup(exchange => exchange.CashSessionId!.Value);
        return sessions.Select((session, index) =>
        {
            // Un cierre es una fotografía inmutable. Una venta offline recibida
            // después del cierre queda para revisión, pero no reescribe el arqueo.
            var (start, end) = BusinessTime.DayRangeUtc(BusinessTime.ToBusinessDate(session.OpenedAtUtc));
            var totals = ComputeTotals(
                bySession[session.Id]
                    .Where(sale => IsInBusinessDay(sale, start, end) && IncludedAtClose(sale, session))
                    .ToArray(),
                sale => WasVoidedAfterClose(sale, session),
                exchangesBySession[session.Id]
                    .Where(exchange => IsInBusinessDay(exchange, start, end) && IncludedAtClose(exchange, session))
                    .ToArray());
            var expectedNio = session.OpeningFloatNio + totals.CashNioTendered - totals.ChangeGivenNio + totals.ExchangeCashNetNio;
            var expectedUsd = session.OpeningFloatUsd + totals.CashUsdTendered;
            return new CashSummaryDto(
                dtos[index],
                totals,
                expectedNio,
                expectedUsd,
                session.CountedCashNio is { } countedNio ? countedNio - expectedNio : null,
                session.CountedCashUsd is { } countedUsd ? countedUsd - expectedUsd : null,
                totals.TransferNioTendered + totals.ExchangeTransferNetNio,
                totals.TransferUsdTendered,
                session.CountedTransferNio is { } transferNio ? transferNio - totals.TransferNioTendered - totals.ExchangeTransferNetNio : null,
                session.CountedTransferUsd is { } transferUsd ? transferUsd - totals.TransferUsdTendered : null,
                totals.CardNioTendered + totals.ExchangeCardNetNio,
                totals.CardUsdTendered,
                session.CountedCardNio is { } cardNio ? cardNio - totals.CardNioTendered - totals.ExchangeCardNetNio : null,
                session.CountedCardUsd is { } cardUsd ? cardUsd - totals.CardUsdTendered : null);
        }).ToArray();
    }

    /// <summary>La venta ocurrió dentro del día comercial [start, end) (misma fecha que usan Ventas y los reportes).</summary>
    internal static bool IsInBusinessDay(Sale sale, DateTimeOffset start, DateTimeOffset end) =>
        sale.CreatedAtUtc >= start && sale.CreatedAtUtc < end;

    private static bool IsInBusinessDay(SaleExchange exchange, DateTimeOffset start, DateTimeOffset end) =>
        exchange.CreatedAtUtc >= start && exchange.CreatedAtUtc < end;

    private static bool IncludedAtClose(Sale sale, CashSession session) =>
        session.ClosedAtUtc is null || sale.ReceivedAtUtc <= session.ClosedAtUtc.Value;

    private static bool IncludedAtClose(SaleExchange exchange, CashSession session) =>
        session.ClosedAtUtc is null || exchange.CreatedAtUtc <= session.ClosedAtUtc.Value;

    /// <summary>Una anulación posterior al cierre no reescribe el arqueo histórico ya emitido.</summary>
    private static bool WasVoidedAfterClose(Sale sale, CashSession session) =>
        session.ClosedAtUtc is { } closedAt && sale.VoidedAtUtc is { } voidedAt && voidedAt > closedAt;

    private async Task<IReadOnlyList<CashSessionDto>> MapSessionsAsync(
        IReadOnlyList<CashSession> sessions,
        CancellationToken cancellationToken)
    {
        var registerNames = await dbContext.CashRegisters.AsNoTracking().ToDictionaryAsync(register => register.Id, register => register.Name, cancellationToken);
        var ids = sessions.Select(session => session.OpenedByUserId)
            .Concat(sessions.Where(session => session.ClosedByUserId is not null).Select(session => session.ClosedByUserId!.Value));
        var names = await UserNamesAsync(ids, cancellationToken);
        return sessions.Select(session => new CashSessionDto(
            session.Id,
            session.RegisterId,
            registerNames[session.RegisterId],
            session.OpenedAtUtc,
            session.OpenedByUserId,
            names[session.OpenedByUserId],
            session.OpeningFloatNio,
            session.OpeningFloatUsd,
            session.ClosedAtUtc,
            session.ClosedByUserId is { } closedBy ? names[closedBy] : null,
            session.CountedCashNio,
            session.CountedCashUsd,
            session.ClosingNotes,
            session.CountedTransferNio,
            session.CountedTransferUsd,
            session.CountedCardNio,
            session.CountedCardUsd)).ToArray();
    }

    private async Task<Dictionary<Guid, string>> UserNamesAsync(IEnumerable<Guid> ids, CancellationToken cancellationToken)
    {
        var distinct = ids.Distinct().ToArray();
        return await dbContext.Users.AsNoTracking().Where(user => distinct.Contains(user.Id))
            .ToDictionaryAsync(user => user.Id, user => user.DisplayName, cancellationToken);
    }

    private static string OpenSessionMessage(CashSession session)
    {
        var date = BusinessTime.ToBusinessDate(session.OpenedAtUtc).ToString("dd/MM/yyyy", CultureInfo.InvariantCulture);
        return $"Ya tenés {session.Register.Name} abierta desde el {date}. Cerrala antes de abrir una caja para otro día.";
    }
}
