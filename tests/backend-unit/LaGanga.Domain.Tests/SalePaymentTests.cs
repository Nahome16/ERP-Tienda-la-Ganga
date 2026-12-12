using LaGanga.Domain.Sales;

namespace LaGanga.Domain.Tests;

public sealed class SalePaymentTests
{
    [Fact]
    public void PendingTransferCanConfirmItsBankWithoutChangingAmount()
    {
        var payment = new SalePayment(
            Guid.NewGuid(), Guid.NewGuid(), PaymentMethod.Transfer, Currency.NIO, 850m, null, 850m, null, null);

        payment.ConfirmTransfer("  BAC  ", "  Ref-123  ");

        Assert.Equal("BAC", payment.Bank);
        Assert.Equal("Ref-123", payment.Reference);
        Assert.Equal(850m, payment.Amount);
        Assert.Equal(850m, payment.AmountNio);
    }

    [Fact]
    public void CashPaymentCannotBeChangedIntoABankTransfer()
    {
        var payment = new SalePayment(
            Guid.NewGuid(), Guid.NewGuid(), PaymentMethod.Cash, Currency.NIO, 100m, null, 100m, null, null);

        Assert.Throws<InvalidOperationException>(() => payment.ConfirmTransfer("BAC", null));
    }
}
