using LaGanga.Application.Sales;
using LaGanga.Domain.Sales;

namespace LaGanga.Domain.Tests;

public sealed class PartnerClosingTests
{
    private static Sale NewSale(decimal gross, decimal discount, decimal delivery, decimal change)
    {
        var sale = new Sale(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), SaleChannel.Store,
            DateTimeOffset.UtcNow, DateTimeOffset.UtcNow, false, null);
        sale.SetTotals(gross, DiscountType.Amount, discount, discount, gross - discount + delivery, change, null);
        if (delivery > 0)
        {
            sale.SetShipping(delivery, "Managua", null, null, null, DeliveryKind.External);
        }

        return sale;
    }

    private static void AddShare(Sale sale, Guid partner, decimal price) =>
        sale.AddExternalShare(new ExternalShare(sale.Id, null, null, Guid.NewGuid(), partner, "Ana", "Prenda", 1, price));

    [Fact]
    public void MixedInvoiceExcludesDeliveryAndChangeAndSharesDiscountAndPaymentMethods()
    {
        var sale = NewSale(1000m, 100m, 100m, 34m);
        sale.AddPayment(new SalePayment(Guid.NewGuid(), sale.Id, PaymentMethod.Cash, Currency.USD, 20m, 36.7m, 734m, null, null));
        sale.AddPayment(new SalePayment(Guid.NewGuid(), sale.Id, PaymentMethod.Transfer, Currency.NIO, 200m, null, 200m, "BAC", null));
        sale.AddPayment(new SalePayment(Guid.NewGuid(), sale.Id, PaymentMethod.Card, Currency.NIO, 100m, null, 100m, null, null));
        var partnerId = Guid.NewGuid();
        AddShare(sale, partnerId, 300m);
        AddShare(sale, partnerId, 100m);
        var partner = Assert.Single(PartnerClosing.Calculate([sale], []));
        Assert.Equal(360m, partner.TotalNio);
        Assert.Equal(40m, partner.Movements.Sum(row => row.DiscountNio));
        Assert.Equal(252m, partner.CashNio);
        Assert.Equal(72m, partner.TransferNio);
        Assert.Equal(36m, partner.CardNio);
        Assert.Equal(0m, partner.CompensationNio);
    }

    [Fact]
    public void ExternalOnlyInvoicePreservesEveryCentAcrossThreeOwners()
    {
        var sale = NewSale(300m, 0.01m, 0, 0);
        sale.AddPayment(new SalePayment(Guid.NewGuid(), sale.Id, PaymentMethod.Cash, Currency.NIO, 100m, null, 100m, null, null));
        sale.AddPayment(new SalePayment(Guid.NewGuid(), sale.Id, PaymentMethod.Transfer, Currency.NIO, 199.99m, null, 199.99m, "BAC", null));
        for (var i = 0; i < 3; i++)
        {
            AddShare(sale, Guid.NewGuid(), 100m);
        }

        var owners = PartnerClosing.Calculate([sale], []);
        Assert.Equal(3, owners.Count);
        Assert.Equal(299.99m, owners.Sum(row => row.TotalNio));
        Assert.Equal(100m, owners.Sum(row => row.CashNio));
        Assert.Equal(199.99m, owners.Sum(row => row.TransferNio));
        Assert.All(owners, row => Assert.Equal(0m, row.CardNio));
    }

    [Fact]
    public void SplittingStockIntoLotsKeepsTheSameSettlement()
    {
        var sale = NewSale(20m, 0.08m, 0, 0);
        var id = Guid.NewGuid();
        for (var i = 0; i < 10; i++)
        {
            AddShare(sale, id, 1m);
        }

        sale.AddPayment(new SalePayment(Guid.NewGuid(), sale.Id, PaymentMethod.Cash, Currency.NIO, 10m, null, 10m, null, null));
        sale.AddPayment(new SalePayment(Guid.NewGuid(), sale.Id, PaymentMethod.Card, Currency.NIO, 9.92m, null, 9.92m, null, null));
        var partner = Assert.Single(PartnerClosing.Calculate([sale], []));
        Assert.Equal(9.96m, partner.TotalNio);
        Assert.Equal(0.04m, partner.Movements.Sum(row => row.DiscountNio));
        Assert.Equal(5m, partner.CashNio);
        Assert.Equal(4.96m, partner.CardNio);
    }

    [Theory]
    [InlineData(500, 600)]
    [InlineData(500, 400)]
    [InlineData(500, 500)]
    public void ExchangeBetweenOwnersMovesCreditAndOnlySettlesDifference(int credit, int price)
    {
        var difference = price - credit;
        var exchange = new SaleExchange(Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(),
            DateTimeOffset.UtcNow, null, SaleExchangeKind.Product, credit, price, difference,
            difference == 0 ? null : PaymentMethod.Cash);
        exchange.AddExternalShare(new ExternalShare(null, exchange.Id, 372, Guid.NewGuid(), Guid.NewGuid(), "Ana", "Devuelto", -1, -credit));
        exchange.AddExternalShare(new ExternalShare(null, exchange.Id, 372, Guid.NewGuid(), Guid.NewGuid(), "Beto", "Nuevo", 1, price));
        var totals = PartnerClosing.Calculate([], [exchange]);
        Assert.Equal(-credit, totals[0].TotalNio);
        Assert.Equal(price, totals[1].TotalNio);
        Assert.Equal(0m, totals.Sum(row => row.SalesNio));
        Assert.Equal(difference, totals.Sum(row => row.CashNio));
        Assert.Equal(0m, totals.Sum(row => row.CompensationNio));
        Assert.All(totals, row => Assert.Equal(372, Assert.Single(row.Movements).SaleNumber));
    }

    [Fact]
    public void MainOnlySalesAndSizeExchangesDoNotCreateSettlements()
    {
        var sale = NewSale(300m, 0, 0, 0);
        var exchange = new SaleExchange(Guid.NewGuid(), Guid.NewGuid(), sale.Id, null, Guid.NewGuid(), DateTimeOffset.UtcNow, null);
        Assert.Empty(PartnerClosing.Calculate([sale], [exchange]));
    }
}
