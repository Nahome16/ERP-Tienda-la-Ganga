namespace LaGanga.Domain.Sales;

/// <summary>
/// Propiedad al confirmar una venta o un cambio de producto. La asignación PEPS
/// puede desaparecer al devolver una prenda, por eso se conserva su identificador
/// como referencia histórica y no como clave foránea.
/// </summary>
public sealed class ExternalShare
{
    private ExternalShare()
    {
    }

    public ExternalShare(Guid? saleId, Guid? exchangeId, long? originalNumber, Guid allocationId,
        Guid partnerId, string partnerName, string productName, int quantity, decimal grossNio)
    {
        Id = Guid.NewGuid();
        SaleId = saleId;
        ExchangeId = exchangeId;
        OriginalNumber = originalNumber;
        AllocationId = allocationId;
        PartnerId = partnerId;
        PartnerName = partnerName;
        ProductName = productName;
        Quantity = quantity;
        GrossNio = grossNio;
    }

    public Guid Id { get; private set; }
    public Guid? SaleId { get; private set; }
    public Guid? ExchangeId { get; private set; }
    public long? OriginalNumber { get; private set; }
    public Guid AllocationId { get; private set; }
    public Guid PartnerId { get; private set; }
    public string PartnerName { get; private set; } = string.Empty;
    public string ProductName { get; private set; } = string.Empty;
    public int Quantity { get; private set; }
    public decimal GrossNio { get; private set; }
}
