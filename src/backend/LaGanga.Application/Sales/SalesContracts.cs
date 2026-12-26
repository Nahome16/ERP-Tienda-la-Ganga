using LaGanga.Application.Common;
using LaGanga.Application.Settings;
using LaGanga.Domain.Sales;

namespace LaGanga.Application.Sales;

// ---- POS ----

public sealed record PosVariantDto(
    Guid VariantId,
    Guid ProductId,
    string ProductName,
    string CategoryName,
    string BrandName,
    string SizeName,
    string ColorName,
    string? ColorHex,
    string Barcode,
    decimal Price,
    int Stock,
    string? ImageUrl,
    string? ProductBarcode = null,
    string? ColorBarcode = null);

public sealed record PosSnapshotDto(
    DateTimeOffset GeneratedAtUtc,
    StoreSettingsDto Settings,
    IReadOnlyList<PosVariantDto> Variants);

public sealed record DiscountApprovalRequest(string? Username, string? Password);

public sealed record DiscountApprovalDto(Guid ApprovalId, string ApproverName, DateTimeOffset ExpiresAtUtc);

public interface IPosService
{
    Task<PosSnapshotDto> GetSnapshotAsync(CancellationToken cancellationToken);

    Task<ServiceResult<DiscountApprovalDto>> CreateDiscountApprovalAsync(
        DiscountApprovalRequest request,
        Actor actor,
        CancellationToken cancellationToken);
}

// ---- Cajas ----

public sealed record OpenSessionInfoDto(Guid Id, DateTimeOffset OpenedAtUtc, string OpenedByName);

public sealed record CashRegisterDto(Guid Id, string Name, OpenSessionInfoDto? OpenSession);

public sealed record OpenSessionRequest(Guid RegisterId, decimal? OpeningFloatNio, decimal? OpeningFloatUsd);

public sealed record CloseSessionRequest(
    decimal? CountedCashNio,
    decimal? CountedCashUsd,
    string? Notes,
    decimal? CountedTransferNio = null,
    decimal? CountedTransferUsd = null,
    decimal? CountedCardNio = null,
    decimal? CountedCardUsd = null);

public sealed record CashSessionDto(
    Guid Id,
    Guid RegisterId,
    string RegisterName,
    DateTimeOffset OpenedAtUtc,
    Guid OpenedByUserId,
    string OpenedByName,
    decimal OpeningFloatNio,
    decimal OpeningFloatUsd,
    DateTimeOffset? ClosedAtUtc,
    string? ClosedByName,
    decimal? CountedCashNio,
    decimal? CountedCashUsd,
    string? ClosingNotes,
    decimal? CountedTransferNio,
    decimal? CountedTransferUsd,
    decimal? CountedCardNio,
    decimal? CountedCardUsd);

public sealed record BankTotalDto(string Bank, decimal TotalNio, decimal TotalUsd);

public sealed record ChannelTotalDto(SaleChannel Channel, int SalesCount, decimal TotalNio);

public sealed record CashTotalsDto(
    int SalesCount,
    int VoidedCount,
    decimal VoidedTotalNio,
    int ReviewCount,
    decimal GrossTotalNio,
    decimal DiscountTotalNio,
    decimal NetTotalNio,
    decimal CashNioTendered,
    decimal CashUsdTendered,
    decimal CashUsdEquivalentNio,
    decimal ChangeGivenNio,
    decimal CashTotalNio,
    decimal TransferTotalNio,
    decimal CardTotalNio,
    decimal TransferNioTendered,
    decimal TransferUsdTendered,
    decimal TransferUsdEquivalentNio,
    decimal CardNioTendered,
    decimal CardUsdTendered,
    decimal CardUsdEquivalentNio,
    IReadOnlyList<BankTotalDto> TransfersByBank,
    IReadOnlyList<ChannelTotalDto> ByChannel,
    int ShippingCount = 0,
    decimal ShippingTotalNio = 0,
    int InternalDeliveryCount = 0,
    decimal InternalDeliveryTotalNio = 0,
    int ExternalDeliveryCount = 0,
    decimal ExternalDeliveryTotalNio = 0,
    int ProductExchangeCount = 0,
    decimal ExchangeChargesNio = 0,
    decimal ExchangeRefundsNio = 0,
    decimal ExchangeNetNio = 0,
    decimal ExchangeCashNetNio = 0,
    decimal ExchangeTransferNetNio = 0,
    decimal ExchangeCardNetNio = 0)
{
    public IReadOnlyList<PartnerClosingDto> ExternalPartners { get; init; } = [];
    public decimal ExternalTotalNio => ExternalPartners.Sum(row => row.TotalNio);
    public decimal MainSalesNio => NetTotalNio - ExternalPartners.Sum(row => row.SalesNio);
    public decimal MainTotalNio => NetTotalNio + ExchangeNetNio - ExternalTotalNio;
}

public sealed record CashSummaryDto(
    CashSessionDto Session,
    CashTotalsDto Totals,
    decimal ExpectedCashNio,
    decimal ExpectedCashUsd,
    decimal? DifferenceCashNio,
    decimal? DifferenceCashUsd,
    decimal ExpectedTransferNio,
    decimal ExpectedTransferUsd,
    decimal? DifferenceTransferNio,
    decimal? DifferenceTransferUsd,
    decimal ExpectedCardNio,
    decimal ExpectedCardUsd,
    decimal? DifferenceCardNio,
    decimal? DifferenceCardUsd);

public sealed record CashConsolidatedDto(
    DateOnly Date,
    IReadOnlyList<CashSummaryDto> Sessions,
    CashTotalsDto Totals,
    decimal ExpectedCashNio,
    decimal ExpectedCashUsd,
    decimal? CountedCashNio,
    decimal? CountedCashUsd,
    int OpenSessionsCount,
    decimal ExpectedTransferNio,
    decimal ExpectedTransferUsd,
    decimal? CountedTransferNio,
    decimal? CountedTransferUsd,
    decimal ExpectedCardNio,
    decimal ExpectedCardUsd,
    decimal? CountedCardNio,
    decimal? CountedCardUsd);

public interface ICashService
{
    Task<IReadOnlyList<CashRegisterDto>> ListRegistersAsync(CancellationToken cancellationToken);

    Task<ServiceResult<CashSessionDto>> OpenAsync(OpenSessionRequest request, Actor actor, CancellationToken cancellationToken);

    Task<ServiceResult<CashSessionDto>> GetCurrentAsync(Actor actor, CancellationToken cancellationToken);

    Task<ServiceResult<CashSummaryDto>> GetSummaryAsync(Guid sessionId, Actor actor, CancellationToken cancellationToken);

    Task<ServiceResult<CashSummaryDto>> CloseAsync(
        Guid sessionId,
        CloseSessionRequest request,
        Actor actor,
        CancellationToken cancellationToken);

    Task<IReadOnlyList<CashSummaryDto>> ListSessionsAsync(
        DateOnly fromDate,
        DateOnly toDate,
        CancellationToken cancellationToken);

    Task<CashConsolidatedDto> GetConsolidatedAsync(DateOnly businessDate, CancellationToken cancellationToken);
}

// ---- Ventas ----

public sealed record SaleLineRequest(Guid VariantId, int Quantity, decimal UnitPrice);

public sealed record DiscountRequest(DiscountType Type, decimal Value);

public sealed record PaymentRequest(
    PaymentMethod Method,
    Currency Currency,
    decimal Amount,
    decimal? ExchangeRate,
    string? Bank,
    string? Reference);

/// <summary>Envío de la venta: el costo se suma al total que paga el cliente.</summary>
public sealed record ShippingRequest(
    decimal CostNio,
    string? Destination,
    string? Recipient,
    string? Phone,
    string? Carrier,
    DeliveryKind Kind = DeliveryKind.Internal);

public sealed record ShippingDto(
    decimal CostNio,
    string Destination,
    string? Recipient,
    string? Phone,
    string? Carrier,
    DeliveryKind Kind);

public sealed record SaleRequest(
    Guid ClientSaleId,
    Guid CashSessionId,
    SaleChannel Channel,
    DateTimeOffset CreatedAtUtc,
    bool IsOffline,
    IReadOnlyList<SaleLineRequest>? Lines,
    DiscountRequest? Discount,
    Guid? DiscountApprovalId,
    IReadOnlyList<PaymentRequest>? Payments,
    string? Note,
    string? CustomerName = null,
    ShippingRequest? Shipping = null);

public sealed record SaleLineDto(
    Guid VariantId,
    string ProductName,
    string SizeName,
    string ColorName,
    string Barcode,
    int Quantity,
    decimal UnitPrice,
    decimal LineTotalNio);

public sealed record SalePaymentDto(
    Guid Id,
    PaymentMethod Method,
    Currency Currency,
    decimal Amount,
    decimal? ExchangeRate,
    decimal AmountNio,
    string? Bank,
    string? Reference);

public sealed record SaleDto(
    Guid Id,
    string Number,
    Guid ClientSaleId,
    SaleStatus Status,
    SaleChannel Channel,
    Guid CashSessionId,
    string RegisterName,
    string SellerName,
    DateTimeOffset CreatedAtUtc,
    DateTimeOffset ReceivedAtUtc,
    bool IsOffline,
    decimal SubtotalNio,
    DiscountType? DiscountType,
    decimal? DiscountValue,
    decimal DiscountNio,
    decimal TotalNio,
    decimal ChangeNio,
    bool RequiresReview,
    string? ReviewNote,
    string? Note,
    DateTimeOffset? VoidedAtUtc,
    string? VoidedByName,
    string? VoidReason,
    IReadOnlyList<SaleLineDto> Lines,
    IReadOnlyList<SalePaymentDto> Payments,
    string? CustomerName = null,
    ShippingDto? Shipping = null);

public sealed record SaleResultDto(bool AlreadyProcessed, SaleDto Sale);

public sealed record SaleListQuery(
    DateOnly? From,
    DateOnly? To,
    Guid? SessionId,
    string? Status,
    bool? NeedsReview,
    string? Number,
    int Page,
    int PageSize);

/// <summary>Un día del calendario de ventas de una caja: cuántas ventas confirmadas y por cuánto.</summary>
public sealed record SalesDayDto(DateOnly Date, int Count, decimal TotalNio);

public sealed record VoidSaleRequest(string? Reason);

public sealed record ResolveReviewRequest(string? Note);

public sealed record ConfirmTransferRequest(string? Bank, string? Reference);

public interface ISalesService
{
    Task<ServiceResult<SaleResultDto>> RegisterAsync(SaleRequest request, Actor actor, CancellationToken cancellationToken);

    Task<PageResult<SaleDto>> ListAsync(SaleListQuery query, CancellationToken cancellationToken);

    Task<ServiceResult<IReadOnlyList<SaleDto>>> ListBySessionAsync(
        Guid sessionId,
        Actor actor,
        CancellationToken cancellationToken);

    /// <summary>Ventas de una caja (todas sus aperturas) entre dos fechas de Managua, de la más nueva a la más vieja.</summary>
    Task<ServiceResult<IReadOnlyList<SaleDto>>> ListByRegisterAsync(
        Guid registerId,
        DateOnly fromDate,
        DateOnly toDate,
        Actor actor,
        CancellationToken cancellationToken);

    /// <summary>Días con ventas confirmadas de una caja (para marcar el calendario).</summary>
    Task<ServiceResult<IReadOnlyList<SalesDayDto>>> SalesDaysByRegisterAsync(
        Guid registerId,
        DateOnly fromDate,
        DateOnly toDate,
        Actor actor,
        CancellationToken cancellationToken);

    Task<ServiceResult<SaleDto>> GetAsync(Guid id, Actor actor, CancellationToken cancellationToken);

    Task<ServiceResult<SaleDto>> ConfirmTransferAsync(
        Guid saleId,
        Guid paymentId,
        ConfirmTransferRequest request,
        Actor actor,
        CancellationToken cancellationToken);

    Task<ServiceResult<SaleDto>> VoidAsync(Guid id, VoidSaleRequest request, Actor actor, CancellationToken cancellationToken);

    Task<ServiceResult<SaleDto>> ResolveReviewAsync(
        Guid id,
        ResolveReviewRequest request,
        Actor actor,
        CancellationToken cancellationToken);
}
