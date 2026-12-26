using LaGanga.Domain.Sales;

namespace LaGanga.Application.Sales;

public sealed record PartnerMovementDto(
    long SaleNumber, long? ExchangeNumber, string ProductName, int Quantity, decimal DiscountNio, decimal NetNio);

public sealed record PartnerClosingDto(
    Guid PartnerId, string PartnerName, decimal SalesNio, decimal ExchangeNio, decimal CashNio,
    decimal TransferNio, decimal CardNio, IReadOnlyList<PartnerMovementDto> Movements)
{
    public decimal TotalNio => SalesNio + ExchangeNio;

    // Al cambiar productos de dueños diferentes, solo la diferencia pasa por caja.
    public decimal CompensationNio => TotalNio - CashNio - TransferNio - CardNio;
}

/// <summary>Distribuye cobros ya registrados. Nunca genera pagos ni modifica el arqueo físico.</summary>
public static class PartnerClosing
{
    private sealed record Entry(Guid PartnerId, string PartnerName, IReadOnlyList<PartnerMovementDto> Movements,
        decimal Cash, decimal Transfer, decimal Card);

    public static IReadOnlyList<PartnerClosingDto> Calculate(
        IEnumerable<Sale> confirmed, IEnumerable<SaleExchange> exchanges)
    {
        var entries = confirmed.Where(sale => sale.ExternalShares.Count != 0).SelectMany(SaleEntries)
            .Concat(exchanges.Where(e => e.Kind == SaleExchangeKind.Product).SelectMany(ExchangeEntries));
        return entries.GroupBy(entry => entry.PartnerId).Select(group =>
        {
            var movements = group.SelectMany(entry => entry.Movements)
                .OrderBy(row => row.SaleNumber).ThenBy(row => row.ExchangeNumber).ToArray();
            var name = group.OrderByDescending(row => row.Movements[0].SaleNumber)
                .ThenByDescending(row => row.Movements[0].ExchangeNumber).First().PartnerName;
            return new PartnerClosingDto(group.Key, name,
                movements.Where(row => row.ExchangeNumber is null).Sum(row => row.NetNio),
                movements.Where(row => row.ExchangeNumber is not null).Sum(row => row.NetNio),
                group.Sum(row => row.Cash), group.Sum(row => row.Transfer), group.Sum(row => row.Card), movements);
        }).OrderBy(row => row.PartnerName, StringComparer.OrdinalIgnoreCase).ThenBy(row => row.PartnerId).ToArray();
    }

    private static IEnumerable<Entry> SaleEntries(Sale sale)
    {
        var grossAssigned = 0m;
        var discountAssigned = 0m;
        var paidLeft = sale.TotalNio;
        var cashLeft = sale.Payments.Where(p => p.Method == PaymentMethod.Cash).Sum(p => p.AmountNio) - sale.ChangeNio;
        var transferLeft = sale.Payments.Where(p => p.Method == PaymentMethod.Transfer).Sum(p => p.AmountNio);

        // El descuento solo alcanza la mercadería. Los medios de pago cubren también el envío.
        // Calcular por socio evita que dividir la misma prenda en muchos lotes altere el reparto.
        foreach (var owner in sale.ExternalShares.GroupBy(row => row.PartnerId).OrderBy(group => group.Key))
        {
            var gross = owner.Sum(row => row.GrossNio);
            var discount = Portion(sale.DiscountNio, grossAssigned + gross, sale.SubtotalNio) - discountAssigned;
            var net = gross - discount;
            var cash = Portion(cashLeft, net, paidLeft);
            var transfer = Portion(transferLeft, net - cash, paidLeft - cashLeft);
            paidLeft -= net;
            cashLeft -= cash;
            transferLeft -= transfer;

            // El detalle conserva las prendas. Los cobros del socio se suman una sola vez.
            var movements = new List<PartnerMovementDto>();
            foreach (var row in owner.OrderBy(row => row.AllocationId))
            {
                grossAssigned += row.GrossNio;
                var lineDiscount = Portion(sale.DiscountNio, grossAssigned, sale.SubtotalNio) - discountAssigned;
                discountAssigned += lineDiscount;
                movements.Add(new PartnerMovementDto(sale.Number, null, row.ProductName, row.Quantity,
                    lineDiscount, row.GrossNio - lineDiscount));
            }

            yield return new Entry(owner.Key, owner.First().PartnerName, movements, cash, transfer, net - cash - transfer);
        }
    }

    private static IEnumerable<Entry> ExchangeEntries(SaleExchange exchange)
    {
        var difference = exchange.DifferenceNio;
        var basis = difference > 0 ? exchange.NewTotalNio : exchange.ReturnedCreditNio;
        foreach (var row in exchange.ExternalShares.OrderBy(row => row.PartnerId).ThenBy(row => row.AllocationId))
        {
            // El cobro corresponde a lo entregado y el reembolso a lo devuelto.
            var paid = 0m;
            if (Math.Sign(row.GrossNio) == Math.Sign(difference) && difference != 0)
            {
                paid = Portion(difference, Math.Abs(row.GrossNio), basis);
                basis -= Math.Abs(row.GrossNio);
                difference -= paid;
            }

            yield return new Entry(row.PartnerId, row.PartnerName, [new PartnerMovementDto(
                row.OriginalNumber!.Value, exchange.Number, row.ProductName, row.Quantity, 0, row.GrossNio)],
                exchange.SettlementMethod == PaymentMethod.Cash ? paid : 0,
                exchange.SettlementMethod == PaymentMethod.Transfer ? paid : 0,
                exchange.SettlementMethod == PaymentMethod.Card ? paid : 0);
        }
    }

    private static decimal Portion(decimal amount, decimal part, decimal total) =>
        total == 0 ? 0 : Math.Round(amount * part / total, 2, MidpointRounding.AwayFromZero);
}
