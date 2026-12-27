using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace LaGanga.Api.Tests;

/// <summary>Recorridos completos del MVP: inventario, cajas, ventas, pagos, descuentos y cierres.</summary>
public sealed class MvpApiTests(CatalogApiFixture fixture) : IClassFixture<CatalogApiFixture>
{
    private static int _counter;

    private sealed record Seller(HttpClient Client, string Csrf, string Username);

    private sealed record Catalogs(Guid Category, Guid Brand, Guid[] Sizes, Guid[] Colors);

    [PostgresFact]
    public async Task FullSaleFlowKeepsStockPaymentsAndClosingConsistent()
    {
        var catalogs = await LoadCatalogsAsync();
        var product = await CreateProductAsync(catalogs, "Jeans flujo completo", 1000m, [(10, 400m), (3, 400m)]);
        var variant1 = product.GetProperty("variants")[0].GetProperty("id").GetGuid();
        var variant2 = product.GetProperty("variants")[1].GetProperty("id").GetGuid();
        var seller = await CreateSellerAsync();

        var session = await OpenCashAsync(seller, 500m, 20m);
        var snapshot = await GetAsync(seller.Client, "/api/v1/pos/snapshot");
        var snapshotVariant = snapshot.GetProperty("variants").EnumerateArray().Single(v => v.GetProperty("variantId").GetGuid() == variant1);
        Assert.Equal(10, snapshotVariant.GetProperty("stock").GetInt32());
        Assert.False(snapshotVariant.TryGetProperty("cost", out _));

        var sale1Id = Guid.NewGuid();
        var sale1 = await PostSaleAsync(seller, session, sale1Id, [(variant1, 2, 1000m)], new { type = "Percent", value = 10m }, null,
            [Pay("Cash", "USD", 20m, 36.7m), Pay("Cash", "NIO", 1100m)]);
        Assert.False(sale1.GetProperty("alreadyProcessed").GetBoolean());
        var s1 = sale1.GetProperty("sale");
        Assert.Equal(2000m, s1.GetProperty("subtotalNio").GetDecimal());
        Assert.Equal(200m, s1.GetProperty("discountNio").GetDecimal());
        Assert.Equal(1800m, s1.GetProperty("totalNio").GetDecimal());
        Assert.Equal(34m, s1.GetProperty("changeNio").GetDecimal());
        Assert.False(s1.GetProperty("requiresReview").GetBoolean());
        Assert.StartsWith("V-", s1.GetProperty("number").GetString(), StringComparison.Ordinal);

        _ = await PostSaleAsync(seller, session, Guid.NewGuid(), [(variant2, 1, 1000m)], null, null,
            [Pay("Transfer", "NIO", 600m, bank: "BAC"), Pay("Card", "NIO", 400m)]);

        // Reenviar la misma venta no duplica nada.
        var resend = await PostSaleAsync(seller, session, sale1Id, [(variant1, 2, 1000m)], new { type = "Percent", value = 10m }, null,
            [Pay("Cash", "USD", 20m, 36.7m), Pay("Cash", "NIO", 1100m)], expected: HttpStatusCode.OK);
        Assert.True(resend.GetProperty("alreadyProcessed").GetBoolean());
        Assert.Equal(s1.GetProperty("number").GetString(), resend.GetProperty("sale").GetProperty("number").GetString());

        var detail = await GetAsync(fixture.Admin, $"/api/v1/products/{product.GetProperty("id").GetGuid()}");
        Assert.Equal(8, detail.GetProperty("variants")[0].GetProperty("stock").GetInt32());
        Assert.Equal(2, detail.GetProperty("variants")[1].GetProperty("stock").GetInt32());

        var summary = await GetAsync(seller.Client, $"/api/v1/cash/sessions/{session}/summary");
        var totals = summary.GetProperty("totals");
        Assert.Equal(2, totals.GetProperty("salesCount").GetInt32());
        Assert.Equal(3000m, totals.GetProperty("grossTotalNio").GetDecimal());
        Assert.Equal(200m, totals.GetProperty("discountTotalNio").GetDecimal());
        Assert.Equal(2800m, totals.GetProperty("netTotalNio").GetDecimal());
        Assert.Equal(500m, summary.GetProperty("session").GetProperty("openingFloatNio").GetDecimal());
        Assert.Equal(20m, summary.GetProperty("session").GetProperty("openingFloatUsd").GetDecimal());
        Assert.Equal(1100m, totals.GetProperty("cashNioTendered").GetDecimal());
        Assert.Equal(20m, totals.GetProperty("cashUsdTendered").GetDecimal());
        Assert.Equal(734m, totals.GetProperty("cashUsdEquivalentNio").GetDecimal());
        Assert.Equal(34m, totals.GetProperty("changeGivenNio").GetDecimal());
        Assert.Equal(1800m, totals.GetProperty("cashTotalNio").GetDecimal());
        Assert.Equal(600m, totals.GetProperty("transferTotalNio").GetDecimal());
        Assert.Equal(400m, totals.GetProperty("cardTotalNio").GetDecimal());
        Assert.Equal(
            totals.GetProperty("netTotalNio").GetDecimal(),
            totals.GetProperty("cashTotalNio").GetDecimal() + totals.GetProperty("transferTotalNio").GetDecimal() + totals.GetProperty("cardTotalNio").GetDecimal());
        Assert.Equal(1566m, summary.GetProperty("expectedCashNio").GetDecimal());
        Assert.Equal(40m, summary.GetProperty("expectedCashUsd").GetDecimal());
        // El fondo no incrementa la venta: solo se suma al efectivo esperado para compararlo con la gaveta.
        Assert.Equal(500m + 1100m - 34m, summary.GetProperty("expectedCashNio").GetDecimal());
        Assert.Equal(20m + 20m, summary.GetProperty("expectedCashUsd").GetDecimal());
        Assert.Equal("BAC", totals.GetProperty("transfersByBank")[0].GetProperty("bank").GetString());

        var closed = await PostAsync(seller.Client, seller.Csrf, $"/api/v1/cash/sessions/{session}/close",
            new { countedCashNio = 1560m, countedCashUsd = 40m, notes = "Faltan 6 córdobas" });
        Assert.Equal(-6m, closed.GetProperty("differenceCashNio").GetDecimal());
        Assert.Equal(0m, closed.GetProperty("differenceCashUsd").GetDecimal());

        // El vendedor no puede anular después del cierre; el administrador sí puede hacerlo.
        var sellerVoidAfterClose = await PostRawAsync(
            seller.Client,
            seller.Csrf,
            $"/api/v1/sales/{s1.GetProperty("id").GetGuid()}/void",
            new { reason = "Solicitud posterior al cierre" });
        Assert.Equal(HttpStatusCode.Forbidden, sellerVoidAfterClose.StatusCode);

        var voidAfterClose = await PostRawAsync(
            fixture.Admin,
            fixture.AdminCsrf,
            $"/api/v1/sales/{s1.GetProperty("id").GetGuid()}/void",
            new { reason = "Solicitud posterior al cierre" });
        Assert.Equal(HttpStatusCode.OK, voidAfterClose.StatusCode);
        Assert.Equal("Voided", (await ReadAsync(voidAfterClose)).GetProperty("status").GetString());
        var stockAfterClosedVoid = await GetAsync(fixture.Admin, $"/api/v1/products/{product.GetProperty("id").GetGuid()}");
        Assert.Equal(10, stockAfterClosedVoid.GetProperty("variants")[0].GetProperty("stock").GetInt32());

        var lateOnline = await PostSaleRawAsync(seller, session, Guid.NewGuid(), [(variant1, 1, 1000m)], null, null, [Pay("Card", "NIO", 1000m)]);
        Assert.Equal(HttpStatusCode.Conflict, lateOnline.StatusCode);
        Assert.Equal("session_closed", await ApiTestHelpers.ReadProblemCodeAsync(lateOnline));

        var lateOffline = await PostSaleRawAsync(seller, session, Guid.NewGuid(), [(variant1, 1, 1000m)], null, null,
            [Pay("Card", "NIO", 1000m)], isOffline: true);
        Assert.Equal(HttpStatusCode.Created, lateOffline.StatusCode); // ocurrió sin red: se conserva y queda para conciliación
        Assert.True((await ReadAsync(lateOffline)).GetProperty("sale").GetProperty("requiresReview").GetBoolean());

        // El cierre emitido sigue siendo una fotografía histórica, aunque la venta ya esté anulada.
        var immutableClose = await GetAsync(seller.Client, $"/api/v1/cash/sessions/{session}/summary");
        Assert.Equal(2, immutableClose.GetProperty("totals").GetProperty("salesCount").GetInt32());
        Assert.Equal(2800m, immutableClose.GetProperty("totals").GetProperty("netTotalNio").GetDecimal());
        Assert.Equal(-6m, immutableClose.GetProperty("differenceCashNio").GetDecimal());

        var consolidated = await GetAsync(fixture.Admin, "/api/v1/cash/consolidated");
        Assert.True(consolidated.GetProperty("totals").GetProperty("netTotalNio").GetDecimal() >= 2800m);
        var forbidden = await seller.Client.GetAsync(new Uri("/api/v1/cash/consolidated", UriKind.Relative));
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
    }

    [PostgresFact]
    public async Task SellingMoreThanTheStockIsRejectedOnlineAndFlaggedOffline()
    {
        var catalogs = await LoadCatalogsAsync();
        var product = await CreateProductAsync(catalogs, "Camisa sin stock", 500m, [(1, null), (0, null)]);
        var withStock = product.GetProperty("variants")[0].GetProperty("id").GetGuid();
        var withoutStock = product.GetProperty("variants")[1].GetProperty("id").GetGuid();
        var seller = await CreateSellerAsync();
        var session = await OpenCashAsync(seller, 0m, 0m);

        // Con conexión: más de lo que hay → rechazada, y no se toca el inventario.
        var tooMany = await PostSaleRawAsync(seller, session, Guid.NewGuid(), [(withStock, 3, 500m)], null, null, [Pay("Cash", "NIO", 1500m)]);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, tooMany.StatusCode);
        Assert.Equal("insufficient_stock", await ApiTestHelpers.ReadProblemCodeAsync(tooMany));
        var empty = await PostSaleRawAsync(seller, session, Guid.NewGuid(), [(withoutStock, 1, 500m)], null, null, [Pay("Cash", "NIO", 500m)]);
        Assert.Equal("insufficient_stock", await ApiTestHelpers.ReadProblemCodeAsync(empty));
        var intact = await GetAsync(fixture.Admin, $"/api/v1/products/{product.GetProperty("id").GetGuid()}");
        Assert.Equal(1, intact.GetProperty("variants")[0].GetProperty("stock").GetInt32());
        Assert.Equal(0, intact.GetProperty("variants")[1].GetProperty("stock").GetInt32());

        // Una venta que sí alcanza se acepta.
        var enough = await PostSaleAsync(seller, session, Guid.NewGuid(), [(withStock, 1, 500m)], null, null, [Pay("Cash", "NIO", 500m)]);
        Assert.False(enough.GetProperty("sale").GetProperty("requiresReview").GetBoolean());

        // Sin conexión no se puede rechazar (la prenda ya salió): se acepta y queda para revisión.
        var offline = await PostSaleRawAsync(seller, session, Guid.NewGuid(), [(withStock, 2, 500m)], null, null, [Pay("Cash", "NIO", 1000m)], isOffline: true);
        Assert.Equal(HttpStatusCode.Created, offline.StatusCode);
        var sale = (await ReadAsync(offline)).GetProperty("sale");
        Assert.True(sale.GetProperty("requiresReview").GetBoolean());
        Assert.Contains("Stock insuficiente", sale.GetProperty("reviewNote").GetString(), StringComparison.Ordinal);
        var negative = await GetAsync(fixture.Admin, "/api/v1/inventory?filter=negative&pageSize=100");
        Assert.Contains(negative.GetProperty("items").EnumerateArray(), item => item.GetProperty("variantId").GetGuid() == withStock && item.GetProperty("stock").GetInt32() == -2);

        // Anular devuelve las unidades.
        var saleId = sale.GetProperty("id").GetGuid();
        var voided = await PostAsync(fixture.Admin, fixture.AdminCsrf, $"/api/v1/sales/{saleId}/void", new { reason = "Error al cobrar" });
        Assert.Equal("Voided", voided.GetProperty("status").GetString());
        var detail = await GetAsync(fixture.Admin, $"/api/v1/products/{product.GetProperty("id").GetGuid()}");
        Assert.Equal(0, detail.GetProperty("variants")[0].GetProperty("stock").GetInt32());

        var again = await PostRawAsync(fixture.Admin, fixture.AdminCsrf, $"/api/v1/sales/{saleId}/void", new { reason = "Otra vez" });
        Assert.Equal(HttpStatusCode.Conflict, again.StatusCode);
        var kardex = await GetAsync(fixture.Admin, $"/api/v1/inventory/variants/{withStock}/kardex");
        var types = kardex.GetProperty("items").EnumerateArray().Select(row => row.GetProperty("type").GetString()).ToArray();
        Assert.Contains("SaleVoid", types);
        Assert.Contains("Sale", types);
        Assert.Contains("InitialStock", types);

        _ = await PostAsync(seller.Client, seller.Csrf, $"/api/v1/cash/sessions/{session}/close", new { countedCashNio = 500m, countedCashUsd = 0m });
    }

    [PostgresFact]
    public async Task DiscountsOverTheLimitNeedAnAdministratorApproval()
    {
        var catalogs = await LoadCatalogsAsync();
        var product = await CreateProductAsync(catalogs, "Vestido descuento", 1000m, [(20, null)]);
        var variantId = product.GetProperty("variants")[0].GetProperty("id").GetGuid();
        var seller = await CreateSellerAsync();
        var session = await OpenCashAsync(seller, 0m, 0m);
        var discount = new { type = "Percent", value = 25m };

        var denied = await PostSaleRawAsync(seller, session, Guid.NewGuid(), [(variantId, 1, 1000m)], discount, null, [Pay("Cash", "NIO", 750m)]);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, denied.StatusCode);
        Assert.Equal("discount_not_authorized", await ApiTestHelpers.ReadProblemCodeAsync(denied));

        var wrong = await PostRawAsync(seller.Client, seller.Csrf, "/api/v1/pos/discount-approvals", new { username = CatalogApiFixture.AdminUsername, password = "incorrecta-123456" });
        Assert.Equal("invalid_credentials", await ApiTestHelpers.ReadProblemCodeAsync(wrong));
        var notAllowed = await PostRawAsync(seller.Client, seller.Csrf, "/api/v1/pos/discount-approvals", new { username = seller.Username, password = CatalogApiFixture.DefaultPassword });
        Assert.Equal(HttpStatusCode.Forbidden, notAllowed.StatusCode);

        var approval = await PostAsync(seller.Client, seller.Csrf, "/api/v1/pos/discount-approvals", new { username = CatalogApiFixture.AdminUsername, password = CatalogApiFixture.DefaultPassword });
        var approvalId = approval.GetProperty("approvalId").GetGuid();
        var approved = await PostSaleAsync(seller, session, Guid.NewGuid(), [(variantId, 1, 1000m)], discount, approvalId, [Pay("Cash", "NIO", 750m)]);
        Assert.Equal(750m, approved.GetProperty("sale").GetProperty("totalNio").GetDecimal());

        var reused = await PostSaleRawAsync(seller, session, Guid.NewGuid(), [(variantId, 1, 1000m)], discount, approvalId, [Pay("Cash", "NIO", 750m)]);
        Assert.Equal(HttpStatusCode.UnprocessableEntity, reused.StatusCode);

        // La autorización es realmente de un solo uso incluso si dos cobros llegan juntos.
        var concurrentApproval = await PostAsync(seller.Client, seller.Csrf, "/api/v1/pos/discount-approvals", new { username = CatalogApiFixture.AdminUsername, password = CatalogApiFixture.DefaultPassword });
        var concurrentApprovalId = concurrentApproval.GetProperty("approvalId").GetGuid();
        var concurrent = await Task.WhenAll(
            PostSaleRawAsync(seller, session, Guid.NewGuid(), [(variantId, 1, 1000m)], discount, concurrentApprovalId, [Pay("Cash", "NIO", 750m)]),
            PostSaleRawAsync(seller, session, Guid.NewGuid(), [(variantId, 1, 1000m)], discount, concurrentApprovalId, [Pay("Cash", "NIO", 750m)]));
        Assert.Single(concurrent, response => response.StatusCode == HttpStatusCode.Created);
        var rejectedConcurrentDiscount = Assert.Single(concurrent, response => response.StatusCode == HttpStatusCode.UnprocessableEntity);
        Assert.Equal("discount_not_authorized", await ApiTestHelpers.ReadProblemCodeAsync(rejectedConcurrentDiscount));

        var insufficient = await PostSaleRawAsync(seller, session, Guid.NewGuid(), [(variantId, 1, 1000m)], null, null, [Pay("Cash", "NIO", 900m)]);
        Assert.Equal("payment_insufficient", await ApiTestHelpers.ReadProblemCodeAsync(insufficient));
        // Los dólares se aceptan por tarjeta, pero un pago de más sin efectivo no tiene cambio posible.
        var usdCard = await PostSaleRawAsync(seller, session, Guid.NewGuid(), [(variantId, 1, 1000m)], null, null, [Pay("Card", "USD", 30m, 36.7m)]);
        Assert.Equal("payment_exceeds_total", await ApiTestHelpers.ReadProblemCodeAsync(usdCard));
        var usdWithoutRate = await PostSaleRawAsync(seller, session, Guid.NewGuid(), [(variantId, 1, 1000m)], null, null, [Pay("Transfer", "USD", 27.25m)]);
        Assert.Equal(HttpStatusCode.BadRequest, usdWithoutRate.StatusCode);
        var changeWithoutCash = await PostSaleRawAsync(seller, session, Guid.NewGuid(), [(variantId, 1, 1000m)], null, null, [Pay("Transfer", "NIO", 1200m, bank: "BAC")]);
        Assert.Equal("payment_exceeds_total", await ApiTestHelpers.ReadProblemCodeAsync(changeWithoutCash));

        _ = await PostAsync(seller.Client, seller.Csrf, $"/api/v1/cash/sessions/{session}/close", new { countedCashNio = 1500m, countedCashUsd = 0m });
    }

    [PostgresFact]
    public async Task ProductWithPendingPriceIsListedToCompleteAndCannotBeSold()
    {
        var catalogs = await LoadCatalogsAsync();
        // Se ingresa sin precio de venta (vacío = 0) para completarlo después.
        var product = await CreateProductAsync(catalogs, "Blusa precio pendiente", 0m, [(2, null)]);
        var productId = product.GetProperty("id").GetGuid();
        var variantId = product.GetProperty("variants")[0].GetProperty("id").GetGuid();

        var pending = await GetAsync(fixture.Admin, "/api/v1/products?status=pending&search=precio%20pendiente");
        var row = Assert.Single(pending.GetProperty("items").EnumerateArray());
        Assert.Equal(productId, row.GetProperty("id").GetGuid());
        Assert.True(row.GetProperty("missingPrice").GetBoolean());

        var seller = await CreateSellerAsync();
        var session = await OpenCashAsync(seller, 0m, 0m);
        var refused = await PostSaleRawAsync(seller, session, Guid.NewGuid(), [(variantId, 1, 0m)], null, null, [Pay("Cash", "NIO", 100m)]);
        Assert.Equal("price_missing", await ApiTestHelpers.ReadProblemCodeAsync(refused));

        _ = await PostAsync(seller.Client, seller.Csrf, $"/api/v1/cash/sessions/{session}/close", new { countedCashNio = 0m, countedCashUsd = 0m });
    }

    [PostgresFact]
    public async Task ReferenceCodeFindsTheProductAndStockByProductShowsWhatWasSold()
    {
        var catalogs = await LoadCatalogsAsync();
        var reference = string.Create(CultureInfo.InvariantCulture, $"REF-{Interlocked.Increment(ref _counter)}-ZX");
        var product = await CreateProductAsync(catalogs, "Jeans con referencia", 800m, [(3, 500m), (2, 500m)], $"  {reference} ");
        var productId = product.GetProperty("id").GetGuid();
        Assert.Equal(reference, product.GetProperty("referenceCode").GetString());

        // El cód. ref. del proveedor abre el producto (si lo tiene uno solo) y sirve para buscar.
        var match = await GetAsync(fixture.Admin, $"/api/v1/products/by-barcode/{reference}");
        Assert.Equal(productId, match.GetProperty("product").GetProperty("id").GetGuid());
        var listed = await GetAsync(fixture.Admin, $"/api/v1/products?search={reference}");
        Assert.Equal(reference, Assert.Single(listed.GetProperty("items").EnumerateArray()).GetProperty("referenceCode").GetString());

        var variantId = product.GetProperty("variants")[0].GetProperty("id").GetGuid();
        var seller = await CreateSellerAsync();
        var session = await OpenCashAsync(seller, 0m, 0m);
        _ = await PostSaleAsync(seller, session, Guid.NewGuid(), [(variantId, 1, 800m)], null, null, [Pay("Cash", "NIO", 800m)]);

        var byProduct = await GetAsync(fixture.Admin, $"/api/v1/inventory/products?search={reference}");
        var row = Assert.Single(byProduct.GetProperty("items").EnumerateArray());
        Assert.Equal(productId, row.GetProperty("productId").GetGuid());
        Assert.Equal(reference, row.GetProperty("referenceCode").GetString());
        Assert.Equal(2, row.GetProperty("variants").GetInt32());
        Assert.Equal(4, row.GetProperty("stock").GetInt32());
        Assert.Equal(1, row.GetProperty("soldUnits").GetInt32());
        Assert.Equal(800m, row.GetProperty("soldRevenue").GetDecimal());
        Assert.Equal(500m, row.GetProperty("minCost").GetDecimal());
        Assert.Equal(2000m, row.GetProperty("stockValue").GetDecimal());

        var byVariant = await GetAsync(fixture.Admin, $"/api/v1/inventory?search={reference}");
        var sold = byVariant.GetProperty("items").EnumerateArray().Single(item => item.GetProperty("variantId").GetGuid() == variantId);
        Assert.Equal(1, sold.GetProperty("soldUnits").GetInt32());

        _ = await PostAsync(seller.Client, seller.Csrf, $"/api/v1/cash/sessions/{session}/close", new { countedCashNio = 800m, countedCashUsd = 0m });
    }

    [PostgresFact]
    public async Task GeneratedBarcodesAppearAsLabelsToPrintUntilPrinted()
    {
        var catalogs = await LoadCatalogsAsync();
        // Sin código de fábrica: el sistema genera uno por talla y color.
        var perSize = await CreateProductAsync(catalogs, "Etiqueta por talla", 300m, [(2, null), (1, null)]);
        var perSizeName = perSize.GetProperty("name").GetString()!;
        var variantIds = perSize.GetProperty("variants").EnumerateArray().Select(variant => variant.GetProperty("id").GetGuid()).ToArray();
        Assert.All(perSize.GetProperty("variants").EnumerateArray(), variant => Assert.StartsWith("20", variant.GetProperty("barcode").GetString(), StringComparison.Ordinal));

        var pending = await GetAsync(fixture.Admin, $"/api/v1/labels?status=pending&search={Uri.EscapeDataString(perSizeName)}");
        var rows = pending.GetProperty("items").EnumerateArray().ToArray();
        Assert.Equal(2, rows.Length);
        Assert.All(rows, row => Assert.True(row.GetProperty("pending").GetBoolean()));

        _ = await PostAsync(fixture.Admin, fixture.AdminCsrf, "/api/v1/labels/printed", new
        {
            items = variantIds.Select(id => new { productId = perSize.GetProperty("id").GetGuid(), variantId = (Guid?)id, copies = 2 }).ToArray(),
        });
        var afterPrint = await GetAsync(fixture.Admin, $"/api/v1/labels?status=pending&search={Uri.EscapeDataString(perSizeName)}");
        Assert.Empty(afterPrint.GetProperty("items").EnumerateArray());
        var printed = await GetAsync(fixture.Admin, $"/api/v1/labels?status=printed&search={Uri.EscapeDataString(perSizeName)}");
        Assert.Equal(2, printed.GetProperty("items").GetArrayLength());

        // Un solo código para todo el producto: una fila con el código del producto y la existencia total.
        var whole = await CreateProductAsync(catalogs, "Etiqueta producto entero", 300m, [(2, null), (3, null)], generateProductBarcode: true);
        var productCode = whole.GetProperty("barcode").GetString();
        Assert.StartsWith("20", productCode, StringComparison.Ordinal);
        var wholeRows = await GetAsync(fixture.Admin, $"/api/v1/labels?status=all&search={Uri.EscapeDataString(whole.GetProperty("name").GetString()!)}");
        var row = Assert.Single(wholeRows.GetProperty("items").EnumerateArray());
        Assert.Equal(JsonValueKind.Null, row.GetProperty("variantId").ValueKind);
        Assert.Equal(productCode, row.GetProperty("barcode").GetString());
        Assert.Equal(5, row.GetProperty("stock").GetInt32());
    }

    [PostgresFact]
    public async Task ApplyCostSetsTheCostOnEverySizeAndOnTheStockAlreadyInStore()
    {
        var catalogs = await LoadCatalogsAsync();
        // Se ingresó sin costo: dos tallas con existencia.
        var product = await CreateProductAsync(catalogs, "Costo para todas", 600m, [(3, null), (2, null)]);
        var productId = product.GetProperty("id").GetGuid();
        var name = product.GetProperty("name").GetString()!;

        var applied = await PostAsync(fixture.Admin, fixture.AdminCsrf, $"/api/v1/products/{productId}/apply-cost", new { cost = 350m });
        Assert.Equal(2, applied.GetProperty("variants").GetInt32());
        Assert.Equal(2, applied.GetProperty("lots").GetInt32());
        Assert.Equal(5, applied.GetProperty("units").GetInt32());

        var detail = await GetAsync(fixture.Admin, $"/api/v1/products/{productId}");
        Assert.All(detail.GetProperty("variants").EnumerateArray(), variant => Assert.Equal(350m, variant.GetProperty("cost").GetDecimal()));
        var stock = await GetAsync(fixture.Admin, $"/api/v1/inventory/products?search={Uri.EscapeDataString(name)}");
        Assert.Equal(1750m, Assert.Single(stock.GetProperty("items").EnumerateArray()).GetProperty("stockValue").GetDecimal());

        // Sin «overwrite» no se tocan las entradas que ya tienen costo.
        var again = await PostAsync(fixture.Admin, fixture.AdminCsrf, $"/api/v1/products/{productId}/apply-cost", new { cost = 400m });
        Assert.Equal(0, again.GetProperty("lots").GetInt32());
        var replaced = await PostAsync(fixture.Admin, fixture.AdminCsrf, $"/api/v1/products/{productId}/apply-cost", new { cost = 400m, overwrite = true });
        Assert.Equal(2, replaced.GetProperty("lots").GetInt32());
    }

    [PostgresFact]
    public async Task EntryCorrectionLowersWhatWasEnteredWithoutCountingALoss()
    {
        var catalogs = await LoadCatalogsAsync();
        // Se ingresaron 5 por error; llegaron 3.
        var product = await CreateProductAsync(catalogs, "Corrección de ingreso", 500m, [(5, 200m)]);
        var variantId = product.GetProperty("variants")[0].GetProperty("id").GetGuid();

        var wrong = await PostRawAsync(fixture.Admin, fixture.AdminCsrf, "/api/v1/inventory/adjustments", new { variantId, kind = "Correction", delta = 2, reason = "Corrección de ingreso" });
        Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);

        var fixedStock = await PostAsync(fixture.Admin, fixture.AdminCsrf, "/api/v1/inventory/adjustments", new { variantId, kind = "Correction", delta = -2, reason = "Corrección de ingreso: se ingresó de más" });
        Assert.Equal(3, fixedStock.GetProperty("newStock").GetInt32());

        // La entrada queda con 3 ingresadas y 3 en existencia: no es una pérdida.
        var lots = await GetAsync(fixture.Admin, "/api/v1/investment/lots?pageSize=100");
        var lot = Assert.Single(lots.GetProperty("items").EnumerateArray(), item => item.GetProperty("variantId").GetGuid() == variantId);
        Assert.Equal(3, lot.GetProperty("quantityIn").GetInt32());
        Assert.Equal(3, lot.GetProperty("quantityRemaining").GetInt32());
    }

    [PostgresFact]
    public async Task ProductBarcodeCanBeGeneratedOnceForAnExistingProduct()
    {
        var catalogs = await LoadCatalogsAsync();
        var product = await CreateProductAsync(catalogs, "Código para todo", 450m, [(2, 200m), (1, 200m)]);
        var id = product.GetProperty("id").GetGuid();
        Assert.Equal(JsonValueKind.Null, product.GetProperty("barcode").ValueKind);

        var first = await PostAsync(fixture.Admin, fixture.AdminCsrf, $"/api/v1/products/{id}/barcode/generate", new { });
        var code = first.GetProperty("barcode").GetString();
        Assert.Matches("^[0-9]{13}$", code);
        Assert.DoesNotContain(first.GetProperty("variants").EnumerateArray(), variant => variant.GetProperty("barcode").GetString() == code);

        // Pedirlo otra vez no lo cambia.
        var second = await PostAsync(fixture.Admin, fixture.AdminCsrf, $"/api/v1/products/{id}/barcode/generate", new { });
        Assert.Equal(code, second.GetProperty("barcode").GetString());
    }

    [PostgresFact]
    public async Task EntryCorrectionCanTakeAWholeEntryDownToZero()
    {
        var catalogs = await LoadCatalogsAsync();
        // Primera talla: se ingresó 1 y no llegó ninguna.
        var product = await CreateProductAsync(catalogs, "Corrección a cero", 500m, [(1, 200m), (1, 200m)]);
        var single = product.GetProperty("variants")[0].GetProperty("id").GetGuid();
        var twice = product.GetProperty("variants")[1].GetProperty("id").GetGuid();
        // Segunda talla: dos entradas de 1, pero llegó solo una.
        _ = await PostAsync(fixture.Admin, fixture.AdminCsrf, "/api/v1/inventory/adjustments", new { variantId = twice, kind = "Entry", delta = 1, reason = "Segunda entrada" });

        var zero = await PostAsync(fixture.Admin, fixture.AdminCsrf, "/api/v1/inventory/adjustments", new { variantId = single, kind = "Correction", delta = -1, reason = "Corrección de ingreso: se ingresó de más" });
        Assert.Equal(0, zero.GetProperty("newStock").GetInt32());
        var one = await PostAsync(fixture.Admin, fixture.AdminCsrf, "/api/v1/inventory/adjustments", new { variantId = twice, kind = "Correction", delta = -1, reason = "Corrección de ingreso: se ingresó de más" });
        Assert.Equal(1, one.GetProperty("newStock").GetInt32());

        // La entrada equivocada desaparece: no queda como inversión ni como pérdida.
        var lots = (await GetAsync(fixture.Admin, "/api/v1/investment/lots?pageSize=100")).GetProperty("items").EnumerateArray().ToList();
        Assert.DoesNotContain(lots, item => item.GetProperty("variantId").GetGuid() == single);
        var remaining = Assert.Single(lots, item => item.GetProperty("variantId").GetGuid() == twice);
        Assert.Equal(1, remaining.GetProperty("quantityIn").GetInt32());
        Assert.Equal(1, remaining.GetProperty("quantityRemaining").GetInt32());
    }

    [PostgresFact]
    public async Task OnlineSaleRejectsAClientPriceDifferentFromTheOfficialPrice()
    {
        var catalogs = await LoadCatalogsAsync();
        var product = await CreateProductAsync(catalogs, "Precio protegido", 1000m, [(3, null)]);
        var variantId = product.GetProperty("variants")[0].GetProperty("id").GetGuid();
        var seller = await CreateSellerAsync();
        var session = await OpenCashAsync(seller, 0m, 0m);

        var manipulated = await PostSaleRawAsync(seller, session, Guid.NewGuid(), [(variantId, 1, 1m)], null, null,
            [Pay("Cash", "NIO", 1m)]);
        Assert.Equal(HttpStatusCode.Conflict, manipulated.StatusCode);
        Assert.Equal("price_changed", await ApiTestHelpers.ReadProblemCodeAsync(manipulated));

        var staleRate = await PostSaleRawAsync(seller, session, Guid.NewGuid(), [(variantId, 1, 1000m)], null, null,
            [Pay("Cash", "USD", 1000m, 1m)]);
        Assert.Equal(HttpStatusCode.Conflict, staleRate.StatusCode);
        Assert.Equal("exchange_rate_changed", await ApiTestHelpers.ReadProblemCodeAsync(staleRate));

        var detail = await GetAsync(fixture.Admin, $"/api/v1/products/{product.GetProperty("id").GetGuid()}");
        Assert.Equal(3, detail.GetProperty("variants")[0].GetProperty("stock").GetInt32());
        _ = await PostAsync(seller.Client, seller.Csrf, $"/api/v1/cash/sessions/{session}/close", new { countedCashNio = 0m, countedCashUsd = 0m });
    }

    [PostgresFact]
    public async Task PreviousDayCashMustCloseWhileAnotherRegisterKeepsItsOwnSalesIndependent()
    {
        var catalogs = await LoadCatalogsAsync();
        var product = await CreateProductAsync(catalogs, "Camisa cajas por día", 690m, [(10, null)]);
        var variantId = product.GetProperty("variants")[0].GetProperty("id").GetGuid();
        var previousSeller = await CreateSellerAsync();
        var previousSession = await OpenCashAsync(previousSeller, 0m, 0m);

        // La primera persona dejó su caja abierta desde ayer.
        var managua = TimeSpan.FromHours(-6);
        var todayDate = DateOnly.FromDateTime(DateTimeOffset.UtcNow.ToOffset(managua).DateTime);
        var yesterdayDate = todayDate.AddDays(-1);
        var openedYesterday = new DateTimeOffset(yesterdayDate.ToDateTime(new TimeOnly(15, 0)), managua).ToUniversalTime();
        await fixture.ExecuteSqlAsync(
            $"UPDATE sales.cash_sessions SET \"OpenedAtUtc\" = '{openedYesterday:yyyy-MM-dd HH:mm:ss}+00' WHERE \"Id\" = '{previousSession}'");

        // Esa misma sesión no puede vender hoy y el servidor explica que primero debe cerrarse.
        var staleSale = await PostSaleRawAsync(previousSeller, previousSession, Guid.NewGuid(), [(variantId, 1, 690m)], null, null,
            [Pay("Cash", "NIO", 690m)]);
        Assert.Equal(HttpStatusCode.Conflict, staleSale.StatusCode);
        Assert.Equal("cash_session_previous_day", await ApiTestHelpers.ReadProblemCodeAsync(staleSale));

        // Tampoco puede abrir otra caja mientras conserve la anterior.
        var registers = await GetAsync(previousSeller.Client, "/api/v1/cash/registers");
        var freeRegister = registers.EnumerateArray().Single(item => item.GetProperty("openSession").ValueKind == JsonValueKind.Null);
        var reopen = await PostRawAsync(previousSeller.Client, previousSeller.Csrf, "/api/v1/cash/sessions",
            new { registerId = freeRegister.GetProperty("id").GetGuid(), openingFloatNio = 0m, openingFloatUsd = 0m });
        Assert.Equal(HttpStatusCode.Conflict, reopen.StatusCode);
        Assert.Equal("user_has_open_session", await ApiTestHelpers.ReadProblemCodeAsync(reopen));

        // Otra persona sí puede abrir la otra caja hoy; su venta pertenece solo a su propio cierre.
        var todaySeller = await CreateSellerAsync();
        var todaySession = await OpenCashAsync(todaySeller, 0m, 0m);
        _ = await PostSaleAsync(todaySeller, todaySession, Guid.NewGuid(), [(variantId, 1, 690m)], null, null, [Pay("Cash", "NIO", 690m)]);

        var previousSummary = await GetAsync(previousSeller.Client, $"/api/v1/cash/sessions/{previousSession}/summary");
        Assert.Equal(0, previousSummary.GetProperty("totals").GetProperty("salesCount").GetInt32());
        Assert.Equal(0m, previousSummary.GetProperty("totals").GetProperty("netTotalNio").GetDecimal());
        var todaySummary = await GetAsync(todaySeller.Client, $"/api/v1/cash/sessions/{todaySession}/summary");
        Assert.Equal(1, todaySummary.GetProperty("totals").GetProperty("salesCount").GetInt32());
        Assert.Equal(690m, todaySummary.GetProperty("totals").GetProperty("netTotalNio").GetDecimal());

        var yesterday = await GetAsync(fixture.Admin, $"/api/v1/cash/consolidated?date={yesterdayDate:yyyy-MM-dd}");
        Assert.Contains(yesterday.GetProperty("sessions").EnumerateArray(), item => item.GetProperty("session").GetProperty("id").GetGuid() == previousSession);

        var today = await GetAsync(fixture.Admin, $"/api/v1/cash/consolidated?date={todayDate:yyyy-MM-dd}");
        Assert.DoesNotContain(today.GetProperty("sessions").EnumerateArray(), item => item.GetProperty("session").GetProperty("id").GetGuid() == previousSession);
        Assert.Contains(today.GetProperty("sessions").EnumerateArray(), item => item.GetProperty("session").GetProperty("id").GetGuid() == todaySession);

        _ = await PostAsync(previousSeller.Client, previousSeller.Csrf, $"/api/v1/cash/sessions/{previousSession}/close", new { countedCashNio = 0m, countedCashUsd = 0m });
        _ = await PostAsync(todaySeller.Client, todaySeller.Csrf, $"/api/v1/cash/sessions/{todaySession}/close", new { countedCashNio = 690m, countedCashUsd = 0m });
    }

    [PostgresFact]
    public async Task BarcodeLookupReturnsTheProductNameAndTheVariantInsideVariant()
    {
        var catalogs = await LoadCatalogsAsync();
        var product = await CreateProductAsync(catalogs, "Camisa escaneo", 450m, [(7, null)]);
        var barcode = product.GetProperty("variants")[0].GetProperty("barcode").GetString();
        var lookup = await GetAsync(fixture.Admin, $"/api/v1/variants/by-barcode/{barcode}");
        // Contrato (docs/30, sección 5): { productName, variant }. El frontend lo aplana; si cambia, falla esta prueba.
        Assert.StartsWith("Camisa escaneo", lookup.GetProperty("productName").GetString(), StringComparison.Ordinal);
        var variant = lookup.GetProperty("variant");
        Assert.Equal(barcode, variant.GetProperty("barcode").GetString());
        Assert.Equal(450m, variant.GetProperty("price").GetDecimal());
        Assert.Equal(7, variant.GetProperty("stock").GetInt32());
        Assert.False(lookup.TryGetProperty("stock", out _));
    }

    [PostgresFact]
    public async Task DollarsInEveryMethodAreReconciledByMethodAndCurrencyAtClosing()
    {
        var catalogs = await LoadCatalogsAsync();
        var product = await CreateProductAsync(catalogs, "Pantalón conciliación", 1000m, [(20, null)]);
        var variantId = product.GetProperty("variants")[0].GetProperty("id").GetGuid();
        // El servidor protege el precio: la venta B (C$ 734) usa un producto cuyo precio oficial es C$ 734.
        var cheaper = await CreateProductAsync(catalogs, "Blusa conciliación", 734m, [(20, null)]);
        var cheaperVariantId = cheaper.GetProperty("variants")[0].GetProperty("id").GetGuid();
        var seller = await CreateSellerAsync();
        var session = await OpenCashAsync(seller, 0m, 0m);

        // Venta A (C$ 1,000): transferencia US$ 10 (= C$ 367) + tarjeta C$ 400 + efectivo C$ 233.
        _ = await PostSaleAsync(seller, session, Guid.NewGuid(), [(variantId, 1, 1000m)], null, null,
            [Pay("Transfer", "USD", 10m, 36.7m, "BAC"), Pay("Card", "NIO", 400m), Pay("Cash", "NIO", 233m)]);
        // Venta B (C$ 734): tarjeta en dólares US$ 20.
        _ = await PostSaleAsync(seller, session, Guid.NewGuid(), [(cheaperVariantId, 1, 734m)], null, null, [Pay("Card", "USD", 20m, 36.7m)]);

        var summary = await GetAsync(seller.Client, $"/api/v1/cash/sessions/{session}/summary");
        var totals = summary.GetProperty("totals");
        Assert.Equal(1734m, totals.GetProperty("netTotalNio").GetDecimal());
        Assert.Equal(10m, totals.GetProperty("transferUsdTendered").GetDecimal());
        Assert.Equal(0m, totals.GetProperty("transferNioTendered").GetDecimal());
        Assert.Equal(367m, totals.GetProperty("transferTotalNio").GetDecimal());
        Assert.Equal(400m, totals.GetProperty("cardNioTendered").GetDecimal());
        Assert.Equal(20m, totals.GetProperty("cardUsdTendered").GetDecimal());
        Assert.Equal(1134m, totals.GetProperty("cardTotalNio").GetDecimal());
        Assert.Equal(233m, totals.GetProperty("cashTotalNio").GetDecimal());
        Assert.Equal(
            totals.GetProperty("netTotalNio").GetDecimal(),
            totals.GetProperty("cashTotalNio").GetDecimal() + totals.GetProperty("transferTotalNio").GetDecimal() + totals.GetProperty("cardTotalNio").GetDecimal());
        var bank = totals.GetProperty("transfersByBank")[0];
        Assert.Equal("BAC", bank.GetProperty("bank").GetString());
        Assert.Equal(10m, bank.GetProperty("totalUsd").GetDecimal());
        Assert.Equal(10m, summary.GetProperty("expectedTransferUsd").GetDecimal());
        Assert.Equal(400m, summary.GetProperty("expectedCardNio").GetDecimal());
        Assert.Equal(20m, summary.GetProperty("expectedCardUsd").GetDecimal());
        Assert.Equal(JsonValueKind.Null, summary.GetProperty("differenceCardNio").ValueKind);

        // Cierre: la terminal marca C$ 390 (faltan 10) y US$ 20; el banco muestra US$ 10; las transferencias en C$ no se verifican.
        var closed = await PostAsync(seller.Client, seller.Csrf, $"/api/v1/cash/sessions/{session}/close", new
        {
            countedCashNio = 233m,
            countedCashUsd = 0m,
            countedTransferUsd = 10m,
            countedCardNio = 390m,
            countedCardUsd = 20m,
        });
        Assert.Equal(0m, closed.GetProperty("differenceCashNio").GetDecimal());
        Assert.Equal(0m, closed.GetProperty("differenceTransferUsd").GetDecimal());
        Assert.Equal(JsonValueKind.Null, closed.GetProperty("differenceTransferNio").ValueKind);
        Assert.Equal(-10m, closed.GetProperty("differenceCardNio").GetDecimal());
        Assert.Equal(0m, closed.GetProperty("differenceCardUsd").GetDecimal());
        Assert.Equal(390m, closed.GetProperty("session").GetProperty("countedCardNio").GetDecimal());

        var negative = await PostRawAsync(seller.Client, seller.Csrf, $"/api/v1/cash/sessions/{session}/close", new { countedCashNio = 0m, countedCashUsd = 0m, countedCardNio = -5m });
        Assert.Equal(HttpStatusCode.Conflict, negative.StatusCode); // ya estaba cerrada

        var today = DateTimeOffset.UtcNow.ToOffset(TimeSpan.FromHours(-6)).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var consolidated = await GetAsync(fixture.Admin, $"/api/v1/cash/consolidated?date={today}");
        Assert.True(consolidated.GetProperty("expectedCardUsd").GetDecimal() >= 20m);
        Assert.True(consolidated.GetProperty("expectedTransferUsd").GetDecimal() >= 10m);
    }

    [PostgresFact]
    public async Task PendingTransferCanConfirmBankWithoutChangingCashTotals()
    {
        var catalogs = await LoadCatalogsAsync();
        var product = await CreateProductAsync(catalogs, "Camisa transferencia pendiente", 850m, [(3, null)]);
        var variantId = product.GetProperty("variants")[0].GetProperty("id").GetGuid();
        var seller = await CreateSellerAsync();
        var session = await OpenCashAsync(seller, 0m, 0m);

        var result = await PostSaleAsync(seller, session, Guid.NewGuid(), [(variantId, 1, 850m)], null, null,
            [Pay("Transfer", "NIO", 850m)]);
        var sale = result.GetProperty("sale");
        var saleId = sale.GetProperty("id").GetGuid();
        var payment = Assert.Single(sale.GetProperty("payments").EnumerateArray());
        var paymentId = payment.GetProperty("id").GetGuid();
        Assert.Equal(JsonValueKind.Null, payment.GetProperty("bank").ValueKind);

        var pendingSummary = await GetAsync(seller.Client, $"/api/v1/cash/sessions/{session}/summary");
        Assert.Equal(850m, pendingSummary.GetProperty("expectedTransferNio").GetDecimal());
        Assert.Contains(pendingSummary.GetProperty("totals").GetProperty("transfersByBank").EnumerateArray(),
            item => item.GetProperty("bank").GetString() == "Pendiente de confirmar" && item.GetProperty("totalNio").GetDecimal() == 850m);

        var confirmed = await PutAsync(seller.Client, seller.Csrf, $"/api/v1/sales/{saleId}/transfers/{paymentId}",
            new { bank = "BAC", reference = "Entrega-33" });
        var confirmedPayment = Assert.Single(confirmed.GetProperty("payments").EnumerateArray());
        Assert.Equal("BAC", confirmedPayment.GetProperty("bank").GetString());
        Assert.Equal("Entrega-33", confirmedPayment.GetProperty("reference").GetString());
        Assert.Equal(850m, confirmed.GetProperty("totalNio").GetDecimal());

        var confirmedSummary = await GetAsync(seller.Client, $"/api/v1/cash/sessions/{session}/summary");
        Assert.Equal(850m, confirmedSummary.GetProperty("expectedTransferNio").GetDecimal());
        Assert.Contains(confirmedSummary.GetProperty("totals").GetProperty("transfersByBank").EnumerateArray(),
            item => item.GetProperty("bank").GetString() == "BAC" && item.GetProperty("totalNio").GetDecimal() == 850m);
        Assert.DoesNotContain(confirmedSummary.GetProperty("totals").GetProperty("transfersByBank").EnumerateArray(),
            item => item.GetProperty("bank").GetString() == "Pendiente de confirmar");

        _ = await PostAsync(seller.Client, seller.Csrf, $"/api/v1/cash/sessions/{session}/close", new
        {
            countedCashNio = 0m,
            countedCashUsd = 0m,
            countedTransferNio = 850m,
        });
    }

    [PostgresFact]
    public async Task TwoRegistersSellingTheLastUnitAtTheSameTimeOnlyOneWins()
    {
        var catalogs = await LoadCatalogsAsync();
        var product = await CreateProductAsync(catalogs, "Falda última unidad", 300m, [(1, null)]);
        var variantId = product.GetProperty("variants")[0].GetProperty("id").GetGuid();
        var one = await CreateSellerAsync();
        var two = await CreateSellerAsync();
        var sessionOne = await OpenCashAsync(one, 0m, 0m);
        var sessionTwo = await OpenCashAsync(two, 0m, 0m);
        Assert.NotEqual(sessionOne, sessionTwo);

        var responses = await Task.WhenAll(
            PostSaleRawAsync(one, sessionOne, Guid.NewGuid(), [(variantId, 1, 300m)], null, null, [Pay("Cash", "NIO", 300m)]),
            PostSaleRawAsync(two, sessionTwo, Guid.NewGuid(), [(variantId, 1, 300m)], null, null, [Pay("Cash", "NIO", 300m)]));

        // Exactamente una caja se lleva la última unidad; la otra recibe «sin existencias» y el saldo nunca es negativo.
        Assert.Single(responses, response => response.StatusCode == HttpStatusCode.Created);
        var rejected = Assert.Single(responses, response => response.StatusCode == HttpStatusCode.UnprocessableEntity);
        Assert.Equal("insufficient_stock", await ApiTestHelpers.ReadProblemCodeAsync(rejected));
        var detail = await GetAsync(fixture.Admin, $"/api/v1/products/{product.GetProperty("id").GetGuid()}");
        Assert.Equal(0, detail.GetProperty("variants")[0].GetProperty("stock").GetInt32());

        var busy = await PostRawAsync(one.Client, one.Csrf, "/api/v1/cash/sessions", new { registerId = (await GetAsync(one.Client, "/api/v1/cash/registers"))[0].GetProperty("id").GetGuid(), openingFloatNio = 0, openingFloatUsd = 0 });
        Assert.Equal(HttpStatusCode.Conflict, busy.StatusCode);

        _ = await PostAsync(one.Client, one.Csrf, $"/api/v1/cash/sessions/{sessionOne}/close", new { countedCashNio = 300m, countedCashUsd = 0m });
        _ = await PostAsync(two.Client, two.Csrf, $"/api/v1/cash/sessions/{sessionTwo}/close", new { countedCashNio = 0m, countedCashUsd = 0m });
    }

    [PostgresFact]
    public async Task ImportValidatesEverythingBeforeSavingAnything()
    {
        var suffix = Interlocked.Increment(ref _counter);
        var rows = new object[]
        {
            Row($"Pantalón importado {suffix}", "Dama", "Marca importada", "Straight Fit", "30", "Negro", $"IMP-{suffix}-A", 900m, null, 4),
            Row($"Pantalón importado {suffix}", "Dama", "Marca importada", "Straight Fit", "32", "Negro", null, 950m, null, 2),
        };

        var withoutCreate = await PostAsync(fixture.Admin, fixture.AdminCsrf, "/api/v1/products/import", new { dryRun = true, createMissingCatalogs = false, rows });
        Assert.Contains(withoutCreate.GetProperty("errors").EnumerateArray(), error => error.GetProperty("message").GetString()!.Contains("no existe", StringComparison.Ordinal));

        var dry = await PostAsync(fixture.Admin, fixture.AdminCsrf, "/api/v1/products/import", new { dryRun = true, createMissingCatalogs = true, rows });
        Assert.Empty(dry.GetProperty("errors").EnumerateArray());
        Assert.Equal(1, dry.GetProperty("productsCreated").GetInt32());
        Assert.Equal(2, dry.GetProperty("variantsCreated").GetInt32());
        Assert.Equal(6, dry.GetProperty("unitsLoaded").GetInt32());
        var none = await GetAsync(fixture.Admin, $"/api/v1/products?search=importado%20{suffix}");
        Assert.Equal(0, none.GetProperty("totalCount").GetInt32());

        var real = await PostAsync(fixture.Admin, fixture.AdminCsrf, "/api/v1/products/import", new { dryRun = false, createMissingCatalogs = true, rows });
        Assert.Empty(real.GetProperty("errors").EnumerateArray());
        var found = await GetAsync(fixture.Admin, $"/api/v1/products?search=importado%20{suffix}");
        Assert.Equal(1, found.GetProperty("totalCount").GetInt32());
        var productId = found.GetProperty("items")[0].GetProperty("id").GetGuid();
        var detail = await GetAsync(fixture.Admin, $"/api/v1/products/{productId}");
        Assert.Equal(2, detail.GetProperty("variants").GetArrayLength());
        Assert.Equal(6, detail.GetProperty("totalStock").GetInt32());
        // Segunda variante sin código: el servidor generó un EAN-13 interno.
        Assert.Contains(detail.GetProperty("variants").EnumerateArray(), v => v.GetProperty("barcode").GetString()!.StartsWith("20", StringComparison.Ordinal) && v.GetProperty("barcode").GetString()!.Length == 13);

        var repeated = await PostAsync(fixture.Admin, fixture.AdminCsrf, "/api/v1/products/import", new { dryRun = true, createMissingCatalogs = true, rows });
        Assert.Contains(repeated.GetProperty("errors").EnumerateArray(), error => error.GetProperty("message").GetString()!.Contains("ya existe", StringComparison.Ordinal));
    }

    [PostgresFact]
    public async Task SellersCannotSeeCostsAdjustInventoryOrReadReports()
    {
        var catalogs = await LoadCatalogsAsync();
        var product = await CreateProductAsync(catalogs, "Short con costo", 400m, [(5, 150m)]);
        var productId = product.GetProperty("id").GetGuid();
        var variantId = product.GetProperty("variants")[0].GetProperty("id").GetGuid();
        Assert.Equal(150m, product.GetProperty("variants")[0].GetProperty("cost").GetDecimal());

        var seller = await CreateSellerAsync();
        var asSeller = await GetAsync(seller.Client, $"/api/v1/products/{productId}");
        Assert.True(asSeller.GetProperty("variants")[0].GetProperty("cost").ValueKind is JsonValueKind.Null);

        var adjust = await PostRawAsync(seller.Client, seller.Csrf, "/api/v1/inventory/adjustments", new { variantId, kind = "Entry", delta = 1, reason = "Prueba" });
        Assert.Equal(HttpStatusCode.Forbidden, adjust.StatusCode);
        foreach (var url in new[] { "/api/v1/sales", "/api/v1/audit", "/api/v1/cash/consolidated", "/api/v1/settings/../users" })
        {
            var response = await seller.Client.GetAsync(new Uri(url, UriKind.Relative));
            Assert.True(response.StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.NotFound, url);
        }

        var negative = await PostRawAsync(fixture.Admin, fixture.AdminCsrf, "/api/v1/inventory/adjustments", new { variantId, kind = "Loss", delta = -99, reason = "Pérdida imposible" });
        Assert.Equal("negative_stock", await ApiTestHelpers.ReadProblemCodeAsync(negative));
        var entry = await PostAsync(fixture.Admin, fixture.AdminCsrf, "/api/v1/inventory/adjustments", new { variantId, kind = "Entry", delta = 4, reason = "Llegó mercadería" });
        Assert.Equal(9, entry.GetProperty("newStock").GetInt32());

        var settings = await GetAsync(seller.Client, "/api/v1/settings");
        Assert.Equal(36.7m, settings.GetProperty("usdRate").GetDecimal());
        var denied = await seller.Client.SendAsync(ApiTestHelpers.Build(HttpMethod.Put, "/api/v1/settings", seller.Csrf, new { usdRate = 1 }));
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        var audit = await GetAsync(fixture.Admin, "/api/v1/audit?entityType=Variant");
        Assert.True(audit.GetProperty("totalCount").GetInt32() >= 1);
    }

    [PostgresFact]
    public async Task SizeExchangeMovesStockKeepsTheSaleAndBlocksVoid()
    {
        var catalogs = await LoadCatalogsAsync();
        var product = await CreateProductAsync(catalogs, "Jean cambio", 900m, [(3, 400m), (2, 400m)]);
        var small = product.GetProperty("variants")[0].GetProperty("id").GetGuid();
        var large = product.GetProperty("variants")[1].GetProperty("id").GetGuid();
        var other = await CreateProductAsync(catalogs, "Blusa ajena", 900m, [(5, null)]);
        var otherVariant = other.GetProperty("variants")[0].GetProperty("id").GetGuid();
        var seller = await CreateSellerAsync();
        var session = await OpenCashAsync(seller, 0m, 0m);

        var sold = await PostSaleAsync(seller, session, Guid.NewGuid(), [(small, 2, 900m)], null, null, [Pay("Cash", "NIO", 1800m)]);
        var saleNumber = sold.GetProperty("sale").GetProperty("number").GetString()!;
        var saleId = sold.GetProperty("sale").GetProperty("id").GetGuid();

        var lookup = await GetAsync(seller.Client, $"/api/v1/exchanges/lookup?number={saleNumber}");
        Assert.True(lookup.GetProperty("canExchange").GetBoolean());
        Assert.Equal(4, lookup.GetProperty("windowDays").GetInt32());
        var line = lookup.GetProperty("lines")[0];
        var saleLineId = line.GetProperty("saleLineId").GetGuid();
        Assert.Equal(2, line.GetProperty("available").GetInt32());
        var option = Assert.Single(line.GetProperty("options").EnumerateArray());
        Assert.Equal(large, option.GetProperty("variantId").GetGuid());
        Assert.Equal(2, option.GetProperty("stock").GetInt32());

        object Body(Guid clientId, Guid newVariant, int quantity, string? approverPassword = CatalogApiFixture.DefaultPassword) => new
        {
            clientExchangeId = clientId,
            saleId,
            cashSessionId = session,
            items = new[] { new { saleLineId, quantity, newVariantId = newVariant } },
            note = "Le quedó pequeño",
            approverUsername = CatalogApiFixture.AdminUsername,
            approverPassword,
        };

        // El vendedor necesita la autorización del administrador (usuario y contraseña correctos).
        var unauthorized = await PostRawAsync(seller.Client, seller.Csrf, "/api/v1/exchanges", Body(Guid.NewGuid(), large, 1, approverPassword: null));
        Assert.Equal("approval_required", await ApiTestHelpers.ReadProblemCodeAsync(unauthorized));
        var wrongPassword = await PostRawAsync(seller.Client, seller.Csrf, "/api/v1/exchanges", Body(Guid.NewGuid(), large, 1, approverPassword: "Incorrecta-2026!"));
        Assert.Equal("invalid_credentials", await ApiTestHelpers.ReadProblemCodeAsync(wrongPassword));

        var otherProduct = await PostRawAsync(seller.Client, seller.Csrf, "/api/v1/exchanges", Body(Guid.NewGuid(), otherVariant, 1));
        Assert.Equal("different_product", await ApiTestHelpers.ReadProblemCodeAsync(otherProduct));
        var tooMany = await PostRawAsync(seller.Client, seller.Csrf, "/api/v1/exchanges", Body(Guid.NewGuid(), large, 3));
        Assert.Equal("exceeds_sold_quantity", await ApiTestHelpers.ReadProblemCodeAsync(tooMany));

        var clientExchangeId = Guid.NewGuid();
        var created = await PostAsync(seller.Client, seller.Csrf, "/api/v1/exchanges", Body(clientExchangeId, large, 1), HttpStatusCode.Created);
        var exchange = created.GetProperty("exchange");
        Assert.StartsWith("CT-", exchange.GetProperty("number").GetString(), StringComparison.Ordinal);
        Assert.Equal(saleNumber, exchange.GetProperty("saleNumber").GetString());
        Assert.Equal(900m, exchange.GetProperty("lines")[0].GetProperty("unitPrice").GetDecimal());

        // Reintento del mismo cambio (por ejemplo, doble clic): no se aplica dos veces.
        var repeated = await PostAsync(seller.Client, seller.Csrf, "/api/v1/exchanges", Body(clientExchangeId, large, 1));
        Assert.True(repeated.GetProperty("alreadyProcessed").GetBoolean());

        var detail = await GetAsync(fixture.Admin, $"/api/v1/products/{product.GetProperty("id").GetGuid()}");
        var stock = detail.GetProperty("variants").EnumerateArray().ToDictionary(variant => variant.GetProperty("id").GetGuid(), variant => variant.GetProperty("stock").GetInt32());
        Assert.Equal(2, stock[small]);
        Assert.Equal(1, stock[large]);

        var kardex = await GetAsync(fixture.Admin, $"/api/v1/inventory/variants/{large}/kardex");
        Assert.Contains(kardex.GetProperty("items").EnumerateArray(), item => item.GetProperty("type").GetString() == "ExchangeOut");

        var after = await GetAsync(seller.Client, $"/api/v1/exchanges/lookup?number={saleNumber}");
        Assert.Equal(1, after.GetProperty("lines")[0].GetProperty("available").GetInt32());
        Assert.Single(after.GetProperty("exchanges").EnumerateArray());

        var voided = await PostRawAsync(fixture.Admin, fixture.AdminCsrf, $"/api/v1/sales/{saleId}/void", new { reason = "Prueba de anulación" });
        Assert.Equal("sale_has_exchanges", await ApiTestHelpers.ReadProblemCodeAsync(voided));

        // Una venta desplazada a hace 10 días ya está fuera del plazo de 4 días.
        var oldSaleResult = await PostSaleAsync(seller, session, Guid.NewGuid(), [(small, 1, 900m)], null, null, [Pay("Cash", "NIO", 900m)]);
        var oldSale = oldSaleResult.GetProperty("sale");
        var oldSaleId = oldSale.GetProperty("id").GetGuid();
        await fixture.ExecuteSqlAsync(
            $"UPDATE sales.sales SET \"CreatedAtUtc\" = \"CreatedAtUtc\" - INTERVAL '10 days', \"ReceivedAtUtc\" = \"ReceivedAtUtc\" - INTERVAL '10 days' WHERE \"Id\" = '{oldSaleId}'");
        var expired = await GetAsync(seller.Client, $"/api/v1/exchanges/lookup?number={oldSale.GetProperty("number").GetString()}");
        Assert.False(expired.GetProperty("canExchange").GetBoolean());
        var expiredPost = await PostRawAsync(seller.Client, seller.Csrf, "/api/v1/exchanges", new
        {
            clientExchangeId = Guid.NewGuid(),
            saleId = oldSale.GetProperty("id").GetGuid(),
            cashSessionId = session,
            items = new[] { new { saleLineId = expired.GetProperty("lines")[0].GetProperty("saleLineId").GetGuid(), quantity = 1, newVariantId = large } },
            note = (string?)null,
            approverUsername = CatalogApiFixture.AdminUsername,
            approverPassword = CatalogApiFixture.DefaultPassword,
        });
        Assert.Equal("exchange_window_expired", await ApiTestHelpers.ReadProblemCodeAsync(expiredPost));

        // Anular desde la caja: el vendedor necesita la autorización del administrador.
        var voidWithout = await PostRawAsync(seller.Client, seller.Csrf, $"/api/v1/pos/sales/{oldSaleId}/void", new { reason = "Se cobró de más por error" });
        Assert.Equal("approval_required", await ApiTestHelpers.ReadProblemCodeAsync(voidWithout));
        var voidedFromPos = await PostAsync(seller.Client, seller.Csrf, $"/api/v1/pos/sales/{oldSaleId}/void", new
        {
            reason = "Se cobró de más por error",
            approverUsername = CatalogApiFixture.AdminUsername,
            approverPassword = CatalogApiFixture.DefaultPassword,
        });
        Assert.Equal("Voided", voidedFromPos.GetProperty("status").GetString());

        _ = await PostAsync(seller.Client, seller.Csrf, $"/api/v1/cash/sessions/{session}/close", new { countedCashNio = 1800m, countedCashUsd = 0m });
    }

    [PostgresFact]
    public async Task ExchangeOfPreviousDayReceiptDoesNotBecomeSaleOfCurrentCashSession()
    {
        var catalogs = await LoadCatalogsAsync();
        var product = await CreateProductAsync(catalogs, "Vestido cambio otro día", 750m, [(3, 300m), (3, 300m)]);
        var originalVariant = product.GetProperty("variants")[0].GetProperty("id").GetGuid();
        var newVariant = product.GetProperty("variants")[1].GetProperty("id").GetGuid();
        var seller = await CreateSellerAsync();

        // Se registra y cierra la venta original; luego se sitúa tres días atrás para representar la factura antigua.
        var oldSession = await OpenCashAsync(seller, 0m, 0m);
        var sold = await PostSaleAsync(seller, oldSession, Guid.NewGuid(), [(originalVariant, 1, 750m)], null, null, [Pay("Cash", "NIO", 750m)]);
        var sale = sold.GetProperty("sale");
        var saleId = sale.GetProperty("id").GetGuid();
        _ = await PostAsync(seller.Client, seller.Csrf, $"/api/v1/cash/sessions/{oldSession}/close", new { countedCashNio = 750m, countedCashUsd = 0m });
        await fixture.ExecuteSqlAsync(
            $"UPDATE sales.sales SET \"CreatedAtUtc\" = \"CreatedAtUtc\" - INTERVAL '3 days', \"ReceivedAtUtc\" = \"ReceivedAtUtc\" - INTERVAL '3 days' WHERE \"Id\" = '{saleId}'; " +
            $"UPDATE sales.cash_sessions SET \"OpenedAtUtc\" = \"OpenedAtUtc\" - INTERVAL '3 days', \"ClosedAtUtc\" = \"ClosedAtUtc\" - INTERVAL '3 days' WHERE \"Id\" = '{oldSession}'");

        var currentSession = await OpenCashAsync(seller, 0m, 0m);
        var lookup = await GetAsync(seller.Client, $"/api/v1/exchanges/lookup?number={sale.GetProperty("number").GetString()}");
        Assert.True(lookup.GetProperty("canExchange").GetBoolean());
        Assert.Equal(3, lookup.GetProperty("daysSinceSale").GetInt32());
        var saleLineId = lookup.GetProperty("lines")[0].GetProperty("saleLineId").GetGuid();

        _ = await PostAsync(seller.Client, seller.Csrf, "/api/v1/exchanges", new
        {
            clientExchangeId = Guid.NewGuid(),
            saleId,
            cashSessionId = currentSession,
            items = new[] { new { saleLineId, quantity = 1, newVariantId = newVariant } },
            note = "Cambio de talla de factura anterior",
            approverUsername = CatalogApiFixture.AdminUsername,
            approverPassword = CatalogApiFixture.DefaultPassword,
        }, HttpStatusCode.Created);

        // El cambio mueve inventario, pero no crea una venta ni dinero en la caja actual.
        var currentSummary = await GetAsync(seller.Client, $"/api/v1/cash/sessions/{currentSession}/summary");
        Assert.Equal(0, currentSummary.GetProperty("totals").GetProperty("salesCount").GetInt32());
        Assert.Equal(0m, currentSummary.GetProperty("totals").GetProperty("netTotalNio").GetDecimal());
        Assert.Equal(0m, currentSummary.GetProperty("expectedCashNio").GetDecimal());

        var oldSummary = await GetAsync(seller.Client, $"/api/v1/cash/sessions/{oldSession}/summary");
        Assert.Equal(1, oldSummary.GetProperty("totals").GetProperty("salesCount").GetInt32());
        Assert.Equal(750m, oldSummary.GetProperty("totals").GetProperty("netTotalNio").GetDecimal());

        _ = await PostAsync(seller.Client, seller.Csrf, $"/api/v1/cash/sessions/{currentSession}/close", new { countedCashNio = 0m, countedCashUsd = 0m });
    }

    [PostgresFact]
    public async Task ProductExchangeRecordsOnlyTheDifferenceInCurrentCashSession()
    {
        var catalogs = await LoadCatalogsAsync();
        var original = await CreateProductAsync(catalogs, "Pantalón factura anterior", 600m, [(2, 250m), (2, 250m)]);
        var originalOne = original.GetProperty("variants")[0].GetProperty("id").GetGuid();
        var originalTwo = original.GetProperty("variants")[1].GetProperty("id").GetGuid();
        var expensive = await CreateProductAsync(catalogs, "Pantalón de mayor precio", 800m, [(2, 350m)]);
        var expensiveVariant = expensive.GetProperty("variants")[0].GetProperty("id").GetGuid();
        var cheaper = await CreateProductAsync(catalogs, "Pantalón de menor precio", 500m, [(2, 200m)]);
        var cheaperVariant = cheaper.GetProperty("variants")[0].GetProperty("id").GetGuid();
        var seller = await CreateSellerAsync();

        var oldSession = await OpenCashAsync(seller, 0m, 0m);
        var sold = await PostSaleAsync(
            seller,
            oldSession,
            Guid.NewGuid(),
            [(originalOne, 1, 600m), (originalTwo, 1, 600m)],
            null,
            null,
            [Pay("Cash", "NIO", 1200m)]);
        var sale = sold.GetProperty("sale");
        var saleId = sale.GetProperty("id").GetGuid();
        _ = await PostAsync(seller.Client, seller.Csrf, $"/api/v1/cash/sessions/{oldSession}/close", new { countedCashNio = 1200m, countedCashUsd = 0m });
        await fixture.ExecuteSqlAsync(
            $"UPDATE sales.sales SET \"CreatedAtUtc\" = \"CreatedAtUtc\" - INTERVAL '3 days', \"ReceivedAtUtc\" = \"ReceivedAtUtc\" - INTERVAL '3 days' WHERE \"Id\" = '{saleId}'; " +
            $"UPDATE sales.cash_sessions SET \"OpenedAtUtc\" = \"OpenedAtUtc\" - INTERVAL '3 days', \"ClosedAtUtc\" = \"ClosedAtUtc\" - INTERVAL '3 days' WHERE \"Id\" = '{oldSession}'");

        var currentSession = await OpenCashAsync(seller, 0m, 0m);
        var lookup = await GetAsync(seller.Client, $"/api/v1/exchanges/lookup?number={sale.GetProperty("number").GetString()}");
        var lines = lookup.GetProperty("lines").EnumerateArray().ToDictionary(
            line => line.GetProperty("variantId").GetGuid(),
            line => line.GetProperty("saleLineId").GetGuid());

        async Task<JsonElement> Exchange(Guid saleLineId, Guid newVariantId, decimal discount, string note) =>
            await PostAsync(seller.Client, seller.Csrf, "/api/v1/exchanges", new
            {
                clientExchangeId = Guid.NewGuid(),
                saleId,
                cashSessionId = currentSession,
                kind = "Product",
                items = new[] { new { saleLineId, quantity = 1, newVariantId, returnedDiscountPerUnitNio = discount } },
                settlementMethod = "Cash",
                note,
                approverUsername = CatalogApiFixture.AdminUsername,
                approverPassword = CatalogApiFixture.DefaultPassword,
            }, HttpStatusCode.Created);

        var charged = (await Exchange(lines[originalOne], expensiveVariant, 0m, "Pagó diferencia")).GetProperty("exchange");
        Assert.Equal("Product", charged.GetProperty("kind").GetString());
        Assert.Equal(600m, charged.GetProperty("returnedCreditNio").GetDecimal());
        Assert.Equal(800m, charged.GetProperty("newTotalNio").GetDecimal());
        Assert.Equal(200m, charged.GetProperty("differenceNio").GetDecimal());

        var refunded = (await Exchange(lines[originalTwo], cheaperVariant, 20m, "Se devolvió diferencia")).GetProperty("exchange");
        Assert.Equal(-80m, refunded.GetProperty("differenceNio").GetDecimal());

        var summary = await GetAsync(seller.Client, $"/api/v1/cash/sessions/{currentSession}/summary");
        var totals = summary.GetProperty("totals");
        Assert.Equal(0, totals.GetProperty("salesCount").GetInt32());
        Assert.Equal(0m, totals.GetProperty("netTotalNio").GetDecimal());
        Assert.Equal(2, totals.GetProperty("productExchangeCount").GetInt32());
        Assert.Equal(200m, totals.GetProperty("exchangeChargesNio").GetDecimal());
        Assert.Equal(80m, totals.GetProperty("exchangeRefundsNio").GetDecimal());
        Assert.Equal(120m, totals.GetProperty("exchangeNetNio").GetDecimal());
        Assert.Equal(120m, totals.GetProperty("exchangeCashNetNio").GetDecimal());
        Assert.Equal(120m, summary.GetProperty("expectedCashNio").GetDecimal());

        var oldSummary = await GetAsync(seller.Client, $"/api/v1/cash/sessions/{oldSession}/summary");
        Assert.Equal(1200m, oldSummary.GetProperty("totals").GetProperty("netTotalNio").GetDecimal());
        Assert.Equal(0, oldSummary.GetProperty("totals").GetProperty("productExchangeCount").GetInt32());

        _ = await PostAsync(seller.Client, seller.Csrf, $"/api/v1/cash/sessions/{currentSession}/close", new { countedCashNio = 120m, countedCashUsd = 0m });
    }

    [PostgresFact]
    public async Task ProductExchangeUsesTheSaleDiscountWithoutAskingTheCashier()
    {
        var catalogs = await LoadCatalogsAsync();
        var original = await CreateProductAsync(catalogs, "Blusa con descuento original", 500m, [(3, 200m)]);
        var originalVariant = original.GetProperty("variants")[0].GetProperty("id").GetGuid();
        var cheaper = await CreateProductAsync(catalogs, "Blusa básica más barata", 400m, [(3, 150m)]);
        var cheaperVariant = cheaper.GetProperty("variants")[0].GetProperty("id").GetGuid();
        var pricier = await CreateProductAsync(catalogs, "Blusa de mayor precio", 560m, [(3, 250m)]);
        var pricierVariant = pricier.GetProperty("variants")[0].GetProperty("id").GetGuid();
        var seller = await CreateSellerAsync();
        var session = await OpenCashAsync(seller, 0m, 0m);

        // La venta original tuvo 10% de descuento: la prenda se pagó a C$ 450.
        var sold = await PostSaleAsync(seller, session, Guid.NewGuid(), [(originalVariant, 1, 500m)], new { type = "Percent", value = 10m }, null, [Pay("Cash", "NIO", 450m)]);
        var sale = sold.GetProperty("sale");
        var saleId = sale.GetProperty("id").GetGuid();

        var lookup = await GetAsync(seller.Client, $"/api/v1/exchanges/lookup?number={sale.GetProperty("number").GetString()}");
        var line = lookup.GetProperty("lines")[0];
        var saleLineId = line.GetProperty("saleLineId").GetGuid();
        // El servidor ofrece el descuento que le tocó a la prenda; el cajero no lo escribe.
        Assert.Equal(50m, line.GetProperty("suggestedDiscountPerUnitNio").GetDecimal());

        async Task<JsonElement> Exchange(Guid newVariantId, object item) =>
            (await PostAsync(seller.Client, seller.Csrf, "/api/v1/exchanges", new
            {
                clientExchangeId = Guid.NewGuid(),
                saleId,
                cashSessionId = session,
                kind = "Product",
                items = new[] { item },
                settlementMethod = "Cash",
                approverUsername = CatalogApiFixture.AdminUsername,
                approverPassword = CatalogApiFixture.DefaultPassword,
            }, HttpStatusCode.Created)).GetProperty("exchange");

        // Sin descuento en la solicitud: crédito 450, producto nuevo 400 → se devuelven C$ 50.
        var automatic = await Exchange(cheaperVariant, new { saleLineId, quantity = 1, newVariantId = cheaperVariant });
        Assert.Equal(450m, automatic.GetProperty("returnedCreditNio").GetDecimal());
        Assert.Equal(-50m, automatic.GetProperty("differenceNio").GetDecimal());
        Assert.Equal(50m, automatic.GetProperty("lines")[0].GetProperty("returnedDiscountPerUnitNio").GetDecimal());

        // Si el producto nuevo cuesta lo mismo o más, se mantiene la regla de siempre: precio de lista, sin descuento.
        var lookup2 = await GetAsync(seller.Client, $"/api/v1/exchanges/lookup?number={sale.GetProperty("number").GetString()}");
        Assert.Equal(0, lookup2.GetProperty("lines")[0].GetProperty("available").GetInt32());
        Assert.Equal(1, lookup.GetProperty("lines")[0].GetProperty("available").GetInt32());
        var secondSale = await PostSaleAsync(seller, session, Guid.NewGuid(), [(originalVariant, 1, 500m)], new { type = "Percent", value = 10m }, null, [Pay("Cash", "NIO", 450m)]);
        var secondSaleId = secondSale.GetProperty("sale").GetProperty("id").GetGuid();
        var secondLookup = await GetAsync(seller.Client, $"/api/v1/exchanges/lookup?number={secondSale.GetProperty("sale").GetProperty("number").GetString()}");
        var secondLineId = secondLookup.GetProperty("lines")[0].GetProperty("saleLineId").GetGuid();
        var charged = (await PostAsync(seller.Client, seller.Csrf, "/api/v1/exchanges", new
        {
            clientExchangeId = Guid.NewGuid(),
            saleId = secondSaleId,
            cashSessionId = session,
            kind = "Product",
            items = new[] { new { saleLineId = secondLineId, quantity = 1, newVariantId = pricierVariant } },
            settlementMethod = "Cash",
            approverUsername = CatalogApiFixture.AdminUsername,
            approverPassword = CatalogApiFixture.DefaultPassword,
        }, HttpStatusCode.Created)).GetProperty("exchange");
        Assert.Equal(500m, charged.GetProperty("returnedCreditNio").GetDecimal());
        Assert.Equal(60m, charged.GetProperty("differenceNio").GetDecimal());
        Assert.Equal(0m, charged.GetProperty("lines")[0].GetProperty("returnedDiscountPerUnitNio").GetDecimal());

        // Un valor explícito (autorizado por el administrador) sigue mandando sobre el automático.
        var thirdSale = await PostSaleAsync(seller, session, Guid.NewGuid(), [(originalVariant, 1, 500m)], new { type = "Percent", value = 10m }, null, [Pay("Cash", "NIO", 450m)]);
        var thirdLookup = await GetAsync(seller.Client, $"/api/v1/exchanges/lookup?number={thirdSale.GetProperty("sale").GetProperty("number").GetString()}");
        var overridden = (await PostAsync(seller.Client, seller.Csrf, "/api/v1/exchanges", new
        {
            clientExchangeId = Guid.NewGuid(),
            saleId = thirdSale.GetProperty("sale").GetProperty("id").GetGuid(),
            cashSessionId = session,
            kind = "Product",
            items = new[] { new { saleLineId = thirdLookup.GetProperty("lines")[0].GetProperty("saleLineId").GetGuid(), quantity = 1, newVariantId = cheaperVariant, returnedDiscountPerUnitNio = 20m } },
            settlementMethod = "Cash",
            approverUsername = CatalogApiFixture.AdminUsername,
            approverPassword = CatalogApiFixture.DefaultPassword,
        }, HttpStatusCode.Created)).GetProperty("exchange");
        Assert.Equal(480m, overridden.GetProperty("returnedCreditNio").GetDecimal());
        Assert.Equal(-80m, overridden.GetProperty("differenceNio").GetDecimal());

        // Ventas 3 × C$ 450, y de diferencias: −50 + 60 − 80 = −70 → efectivo esperado C$ 1,280.
        var summary = await GetAsync(seller.Client, $"/api/v1/cash/sessions/{session}/summary");
        Assert.Equal(1280m, summary.GetProperty("expectedCashNio").GetDecimal());
        _ = await PostAsync(seller.Client, seller.Csrf, $"/api/v1/cash/sessions/{session}/close", new { countedCashNio = 1280m, countedCashUsd = 0m });
    }

    // ---------------------------------------------------------------- ayudas

    private static object Pay(string method, string currency, decimal amount, decimal? rate = null, string? bank = null) =>
        new { method, currency, amount, exchangeRate = rate, bank, reference = (string?)null };

    private static object Row(string name, string category, string brand, string cut, string size, string color, string? barcode, decimal price, decimal? cost, int quantity) =>
        new { productName = name, category, brand, cut, size, color, barcode, price, cost, quantity };

    private async Task<Catalogs> LoadCatalogsAsync()
    {
        async Task<Guid[]> Ids(string kind)
        {
            var page = await GetAsync(fixture.Admin, $"/api/v1/catalog/{kind}?pageSize=100");
            return page.GetProperty("items").EnumerateArray().Select(item => item.GetProperty("id").GetGuid()).ToArray();
        }

        var categories = await Ids("categories");
        var brands = await Ids("brands");
        var sizes = await Ids("sizes");
        var colors = await Ids("colors");
        return new Catalogs(categories[0], brands[0], sizes, colors);
    }

    private async Task<JsonElement> CreateProductAsync(Catalogs catalogs, string name, decimal price, (int Quantity, decimal? Cost)[] variants, string? referenceCode = null, bool generateProductBarcode = false)
    {
        var suffix = Interlocked.Increment(ref _counter);
        var body = new
        {
            name = $"{name} {suffix}",
            categoryId = catalogs.Category,
            brandId = catalogs.Brand,
            cutId = (Guid?)null,
            basePrice = price,
            referenceCode,
            generateProductBarcode,
            variants = variants.Select((variant, index) => new
            {
                sizeId = catalogs.Sizes[index],
                colorId = catalogs.Colors[0],
                barcode = (string?)null,
                priceOverride = (decimal?)null,
                cost = variant.Cost,
                initialQuantity = variant.Quantity,
            }).ToArray(),
        };
        return await PostAsync(fixture.Admin, fixture.AdminCsrf, "/api/v1/products", body, HttpStatusCode.Created);
    }

    private async Task<Seller> CreateSellerAsync()
    {
        var roles = await GetAsync(fixture.Admin, "/api/v1/users/roles");
        var roleId = roles.EnumerateArray().Single(role => role.GetProperty("name").GetString() == "Vendedor").GetProperty("id").GetGuid();
        var username = string.Create(CultureInfo.InvariantCulture, $"vendedor.mvp{Interlocked.Increment(ref _counter)}");
        _ = await PostAsync(fixture.Admin, fixture.AdminCsrf, "/api/v1/users",
            new { username, displayName = $"Vendedor {username}", password = CatalogApiFixture.DefaultPassword, roleIds = new[] { roleId } }, HttpStatusCode.Created);
        var client = fixture.CreateClient();
        var csrf = await ApiTestHelpers.LoginAsync(client, username, CatalogApiFixture.DefaultPassword);
        return new Seller(client, csrf, username);
    }

    private static async Task<Guid> OpenCashAsync(Seller seller, decimal floatNio, decimal floatUsd)
    {
        var registers = await GetAsync(seller.Client, "/api/v1/cash/registers");
        foreach (var register in registers.EnumerateArray().Where(register => register.GetProperty("openSession").ValueKind == JsonValueKind.Null))
        {
            var response = await PostRawAsync(seller.Client, seller.Csrf, "/api/v1/cash/sessions",
                new { registerId = register.GetProperty("id").GetGuid(), openingFloatNio = floatNio, openingFloatUsd = floatUsd });
            if (response.StatusCode == HttpStatusCode.Created)
            {
                return (await ReadAsync(response)).GetProperty("id").GetGuid();
            }
        }

        throw new InvalidOperationException("No hay una caja libre para la prueba.");
    }

    private static Task<HttpResponseMessage> PostSaleRawAsync(
        Seller seller,
        Guid session,
        Guid clientSaleId,
        (Guid Variant, int Quantity, decimal Price)[] lines,
        object? discount,
        Guid? approvalId,
        object[] payments,
        bool isOffline = false) =>
        PostRawAsync(seller.Client, seller.Csrf, "/api/v1/pos/sales", new
        {
            clientSaleId,
            cashSessionId = session,
            channel = "Store",
            createdAtUtc = DateTimeOffset.UtcNow,
            isOffline,
            lines = lines.Select(line => new { variantId = line.Variant, quantity = line.Quantity, unitPrice = line.Price }).ToArray(),
            discount,
            discountApprovalId = approvalId,
            payments,
            note = (string?)null,
        });

    private static async Task<JsonElement> PostSaleAsync(
        Seller seller,
        Guid session,
        Guid clientSaleId,
        (Guid Variant, int Quantity, decimal Price)[] lines,
        object? discount,
        Guid? approvalId,
        object[] payments,
        HttpStatusCode expected = HttpStatusCode.Created)
    {
        using var response = await PostSaleRawAsync(seller, session, clientSaleId, lines, discount, approvalId, payments);
        Assert.Equal(expected, response.StatusCode);
        return await ReadAsync(response);
    }

    private static async Task<JsonElement> GetAsync(HttpClient client, string url)
    {
        using var response = await client.GetAsync(new Uri(url, UriKind.Relative));
        Assert.True(response.IsSuccessStatusCode, $"GET {url} → {(int)response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        return await ReadAsync(response);
    }

    private static async Task<JsonElement> PostAsync(HttpClient client, string csrf, string url, object body, HttpStatusCode expected = HttpStatusCode.OK)
    {
        using var response = await PostRawAsync(client, csrf, url, body);
        Assert.True(response.StatusCode == expected, $"POST {url} → {(int)response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        return await ReadAsync(response);
    }

    private static async Task<JsonElement> PutAsync(HttpClient client, string csrf, string url, object body)
    {
        using var request = ApiTestHelpers.Build(HttpMethod.Put, url, csrf, body);
        using var response = await client.SendAsync(request);
        Assert.True(response.IsSuccessStatusCode, $"PUT {url} → {(int)response.StatusCode}: {await response.Content.ReadAsStringAsync()}");
        return await ReadAsync(response);
    }

    private static async Task<HttpResponseMessage> PostRawAsync(HttpClient client, string csrf, string url, object body)
    {
        using var request = ApiTestHelpers.Build(HttpMethod.Post, url, csrf, body);
        return await client.SendAsync(request);
    }

    private static async Task<JsonElement> ReadAsync(HttpResponseMessage response)
    {
        var text = await response.Content.ReadAsStringAsync();
        return JsonDocument.Parse(text).RootElement.Clone();
    }
}
