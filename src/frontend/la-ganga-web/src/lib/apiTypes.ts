// Tipos del contrato de API del MVP. Fuente de verdad: docs/30-mvp-contrato-api.md

export type SaleChannel = 'Store' | 'WhatsApp' | 'Facebook'
export type PaymentMethod = 'Cash' | 'Transfer' | 'Card'
export type Currency = 'NIO' | 'USD'
export type DiscountType = 'Percent' | 'Amount'

export type StoreSettings = {
  usdRate: number
  storeName: string
  storeAddress: string
  storePhone: string
  receiptFooter: string
  banks: string[]
  sellerDiscountLimitPercent: number
  lowStockThreshold: number
  /** Días desde la venta en que se aceptan cambios de talla o color. */
  exchangeWindowDays: number
}

export type PosVariant = {
  variantId: string
  productId: string
  productName: string
  categoryName: string
  brandName: string
  sizeName: string
  colorName: string
  colorHex: string | null
  barcode: string
  price: number
  stock: number
  /** Miniatura de la imagen principal del producto (URL relativa) o null. */
  imageUrl?: string | null
  /** Código de fábrica del producto, igual en todas sus tallas: al escanearlo se elige la talla. */
  productBarcode?: string | null
  /** Código de fábrica del color (lo comparten las tallas de ese color): al escanearlo se elige la talla. */
  colorBarcode?: string | null
}

export type PosSnapshot = {
  generatedAtUtc: string
  settings: StoreSettings
  variants: PosVariant[]
}

export type CashRegisterInfo = {
  id: string
  name: string
  openSession: { id: string; openedAtUtc: string; openedByName: string } | null
}

export type CashSession = {
  id: string
  registerId: string
  registerName: string
  openedAtUtc: string
  openedByUserId: string
  openedByName: string
  openingFloatNio: number
  openingFloatUsd: number
  closedAtUtc: string | null
  closedByName: string | null
  countedCashNio: number | null
  countedCashUsd: number | null
  closingNotes: string | null
  /** Verificado en el banco / según la terminal; null = no se verificó. */
  countedTransferNio: number | null
  countedTransferUsd: number | null
  countedCardNio: number | null
  countedCardUsd: number | null
}

export type PartnerClosing = {
  partnerId: string
  partnerName: string
  salesNio: number
  exchangeNio: number
  totalNio: number
  cashNio: number
  transferNio: number
  cardNio: number
  compensationNio: number
  movements: {
    saleNumber: number
    exchangeNumber: number | null
    productName: string
    quantity: number
    discountNio: number
    netNio: number
  }[]
}

export type CashTotals = {
  mainSalesNio?: number
  mainTotalNio?: number
  externalTotalNio?: number
  externalPartners?: PartnerClosing[]
  salesCount: number
  voidedCount: number
  voidedTotalNio: number
  reviewCount: number
  grossTotalNio: number
  discountTotalNio: number
  /** Delivery cobrado en facturas confirmadas; se reporta separado de la mercadería vendida. */
  shippingCount?: number
  shippingTotalNio?: number
  internalDeliveryCount?: number
  internalDeliveryTotalNio?: number
  externalDeliveryCount?: number
  externalDeliveryTotalNio?: number
  netTotalNio: number
  cashNioTendered: number
  cashUsdTendered: number
  cashUsdEquivalentNio: number
  changeGivenNio: number
  cashTotalNio: number
  transferTotalNio: number
  cardTotalNio: number
  transferNioTendered: number
  transferUsdTendered: number
  transferUsdEquivalentNio: number
  cardNioTendered: number
  cardUsdTendered: number
  cardUsdEquivalentNio: number
  transfersByBank: { bank: string; totalNio: number; totalUsd: number }[]
  byChannel: { channel: SaleChannel; salesCount: number; totalNio: number }[]
  productExchangeCount?: number
  exchangeChargesNio?: number
  exchangeRefundsNio?: number
  exchangeNetNio?: number
  exchangeCashNetNio?: number
  exchangeTransferNetNio?: number
  exchangeCardNetNio?: number
}

export type CashSummary = {
  session: CashSession
  totals: CashTotals
  expectedCashNio: number
  expectedCashUsd: number
  differenceCashNio: number | null
  differenceCashUsd: number | null
  expectedTransferNio: number
  expectedTransferUsd: number
  differenceTransferNio: number | null
  differenceTransferUsd: number | null
  expectedCardNio: number
  expectedCardUsd: number
  differenceCardNio: number | null
  differenceCardUsd: number | null
}

export type CashConsolidated = {
  date: string
  sessions: CashSummary[]
  totals: CashTotals
  expectedCashNio: number
  expectedCashUsd: number
  countedCashNio: number | null
  countedCashUsd: number | null
  openSessionsCount: number
  expectedTransferNio: number
  expectedTransferUsd: number
  countedTransferNio: number | null
  countedTransferUsd: number | null
  expectedCardNio: number
  expectedCardUsd: number
  countedCardNio: number | null
  countedCardUsd: number | null
}

export type CloseSessionRequest = {
  countedCashNio: number
  countedCashUsd: number
  notes?: string | null
  countedTransferNio?: number | null
  countedTransferUsd?: number | null
  countedCardNio?: number | null
  countedCardUsd?: number | null
}

export type SaleRequestLine = { variantId: string; quantity: number; unitPrice: number }

export type SaleRequestPayment = {
  method: PaymentMethod
  currency: Currency
  amount: number
  exchangeRate: number | null
  bank: string | null
  reference: string | null
}

export type DeliveryKind = 'Internal' | 'External'

/** Delivery de una venta: se cobra en la factura, pero se reporta separado de la mercadería. */
export type SaleShipping = {
  costNio: number
  destination: string
  recipient: string | null
  phone: string | null
  carrier: string | null
  /** Ausente en borradores antiguos equivale a Internal. */
  kind?: DeliveryKind
}

export type SaleRequest = {
  clientSaleId: string
  cashSessionId: string
  channel: SaleChannel
  createdAtUtc: string
  isOffline: boolean
  lines: SaleRequestLine[]
  discount: { type: DiscountType; value: number } | null
  discountApprovalId: string | null
  payments: SaleRequestPayment[]
  note: string | null
  customerName?: string | null
  shipping?: SaleShipping | null
}

export type SaleLine = {
  variantId: string
  productName: string
  sizeName: string
  colorName: string
  barcode: string
  quantity: number
  unitPrice: number
  lineTotalNio: number
}

export type SalePayment = {
  /** Identificador del servidor; null mientras la venta todavía está solo en el equipo. */
  id: string | null
  method: PaymentMethod
  currency: Currency
  amount: number
  exchangeRate: number | null
  amountNio: number
  bank: string | null
  reference: string | null
}

export type Sale = {
  id: string
  number: string
  clientSaleId: string
  status: 'Confirmed' | 'Voided'
  channel: SaleChannel
  cashSessionId: string
  registerName: string
  sellerName: string
  createdAtUtc: string
  receivedAtUtc: string
  isOffline: boolean
  subtotalNio: number
  discountType: DiscountType | null
  discountValue: number | null
  discountNio: number
  totalNio: number
  changeNio: number
  requiresReview: boolean
  reviewNote: string | null
  note: string | null
  /** Nombre del cliente (opcional), impreso en el recibo. */
  customerName?: string | null
  /** Envío (si la venta lo lleva). */
  shipping?: SaleShipping | null
  voidedAtUtc: string | null
  voidedByName: string | null
  voidReason: string | null
  lines: SaleLine[]
  payments: SalePayment[]
}

export type SaleResult = { alreadyProcessed: boolean; sale: Sale }

export type PageResult<T> = {
  items: T[]
  page: number
  pageSize: number
  totalCount: number
  totalPages: number
}

export type ProductListItem = {
  id: string
  name: string
  categoryId: string
  categoryName: string
  brandId: string
  brandName: string
  cutId: string | null
  cutName: string | null
  basePrice: number
  isActive: boolean
  variantCount: number
  totalStock: number
  version: number
  /** Miniatura de la imagen principal (URL relativa) o null. */
  primaryImageUrl: string | null
  /** Código de fábrica, igual en todas las tallas (al escanearlo se elige la talla). */
  barcode?: string | null
  /** Alguna talla no tiene precio de venta (precio pendiente). */
  missingPrice?: boolean
  /** Código de referencia del proveedor (con el que factura). */
  referenceCode?: string | null
}

export type Variant = {
  id: string
  productId: string
  sizeId: string
  sizeName: string
  colorId: string
  colorName: string
  colorHex: string | null
  barcode: string
  priceOverride: number | null
  price: number
  stock: number
  isActive: boolean
  version: number
  cost?: number | null
}

export type ProductImage = {
  id: string
  url: string
  thumbUrl: string
  isPrimary: boolean
  sortOrder: number
}

export type ProductDetail = ProductListItem & {
  variants: Variant[]
  images: ProductImage[]
  /** Códigos de fábrica por color (los comparten todas las tallas de ese color). */
  colorBarcodes?: ColorBarcode[]
}

export type ImportRow = {
  productName: string
  category: string
  brand: string
  cut: string | null
  size: string
  color: string
  barcode: string | null
  price: number
  cost: number | null
  quantity: number
  /** Nombre del socio (solo con investment.read). */
  partner?: string | null
}

export type ImportResult = {
  dryRun: boolean
  productsCreated: number
  variantsCreated: number
  unitsLoaded: number
  catalogsCreated: string[]
  errors: { row: number; message: string }[]
}

export type InventorySummary = {
  totalUnits: number
  totalVariants: number
  lowStockCount: number
  outOfStockCount: number
  negativeCount: number
}

export type InventoryRow = {
  variantId: string
  productId: string
  productName: string
  categoryName: string
  sizeName: string
  colorName: string
  barcode: string
  price: number
  stock: number
  cost?: number | null
  stockValue?: number | null
  /** Solo con investment.read: existencias por socio y, con filtro de socio, las unidades de ese socio. */
  partners?: PartnerUnits[]
  partnerStock?: number
  /** Miniatura de la foto principal del producto. */
  imageUrl?: string | null
  /** Unidades vendidas (ventas confirmadas). */
  soldUnits?: number
  productBarcode?: string | null
  referenceCode?: string | null
}

/** Existencias por producto madre (suma de sus tallas y colores). */
export type InventoryProductRow = {
  productId: string
  productName: string
  categoryName: string
  brandName: string
  barcode: string | null
  referenceCode: string | null
  imageUrl: string | null
  variants: number
  stock: number
  minPrice: number
  maxPrice: number
  minCost: number | null
  maxCost: number | null
  stockValue: number | null
  soldUnits: number
  soldRevenue: number
  missingPrice: boolean
}

export type KardexType = 'InitialStock' | 'Entry' | 'Adjustment' | 'Loss' | 'Sale' | 'SaleVoid' | 'ExchangeIn' | 'ExchangeOut'

export type KardexRow = {
  type: KardexType
  quantity: number
  balanceAfter: number
  reason: string | null
  saleNumber: string | null
  userName: string
  createdAtUtc: string
}

export type AuditRow = {
  id: string
  occurredAtUtc: string
  userName: string
  action: string
  entityType: string
  entityId: string
  summary: string
}

// ---- Socios e inversión (solo administrador) — ver docs/30, sección 11 ----

export type Partner = {
  isExternal: boolean
  id: string
  name: string
  phone: string | null
  notes: string | null
  isActive: boolean
  version: number
}

export type PartnerSummary = {
  partnerId: string | null
  partnerName: string
  unitsEntered: number
  investedNio: number
  unitsWithoutCost: number
  unitsInStock: number
  stockAtCostNio: number
  stockAtPriceNio: number
  unitsSold: number
  revenueNio: number
  costOfSoldNio: number
  profitNio: number
  soldUnitsWithoutCost: number
  lossUnits: number
  lossCostNio: number
}

export type InvestmentSummary = {
  from: string | null
  to: string | null
  partners: PartnerSummary[]
  totals: PartnerSummary
}

export type ProductBreakdown = {
  partnerId: string | null
  partnerName: string
  productId: string
  productName: string
  unitsEntered: number
  investedNio: number
  unitsInStock: number
  stockAtCostNio: number
  unitsSold: number
  revenueNio: number
  profitNio: number
}

export type LotSource = 'InitialStock' | 'Entry' | 'Adjustment' | 'Import' | 'Opening' | 'Restock'

export type Lot = {
  id: string
  partnerId: string | null
  partnerName: string
  variantId: string
  productId: string
  productName: string
  sizeName: string
  colorName: string
  barcode: string
  enteredAtUtc: string
  enteredByName: string
  source: LotSource
  note: string | null
  quantityIn: number
  quantityRemaining: number
  quantitySold: number
  quantityLost: number
  unitCost: number | null
  unitPrice: number | null
  currentPrice: number
  investedNio: number
  stockAtCostNio: number
}

export type PartnerUnits = { partnerId: string | null; name: string; units: number }

// --- Cambios de talla o color ---

export type ExchangeOption = {
  variantId: string
  sizeName: string
  colorName: string
  colorHex: string | null
  barcode: string
  stock: number
  price: number
  isActive: boolean
}

export type ExchangeableLine = {
  saleLineId: string
  variantId: string
  productId: string
  productName: string
  sizeName: string
  colorName: string
  barcode: string
  quantity: number
  alreadyExchanged: number
  available: number
  unitPrice: number
  options: ExchangeOption[]
  /** Descuento de la venta que le tocó a cada unidad (reparto proporcional); el servidor lo usa por defecto. */
  suggestedDiscountPerUnitNio?: number
}

export type ExchangeLine = {
  productName: string
  quantity: number
  unitPrice: number
  returnedSizeName: string
  returnedColorName: string
  returnedBarcode: string
  newProductName: string
  newSizeName: string
  newColorName: string
  newBarcode: string
  returnedDiscountPerUnitNio: number
  returnedCreditUnitNio: number
  newUnitPriceNio: number
  differenceNio: number
}

export type SaleExchangeKind = 'Variant' | 'Product'

export type Exchange = {
  id: string
  number: string
  saleId: string
  saleNumber: string
  createdAtUtc: string
  userName: string
  registerName: string | null
  note: string | null
  kind: SaleExchangeKind
  returnedCreditNio: number
  newTotalNio: number
  differenceNio: number
  settlementMethod: PaymentMethod | null
  settlementBank: string | null
  settlementReference: string | null
  lines: ExchangeLine[]
}

export type ExchangeLookup = {
  saleId: string
  saleNumber: string
  saleCreatedAtUtc: string
  status: 'Confirmed' | 'Voided'
  totalNio: number
  daysSinceSale: number
  windowDays: number
  canExchange: boolean
  blockedReason: string | null
  lines: ExchangeableLine[]
  exchanges: Exchange[]
}

/** `returnedDiscountPerUnitNio` ausente o null = el servidor usa el descuento de la venta original. */
export type ExchangeItemRequest = { saleLineId: string; quantity: number; newVariantId: string; returnedDiscountPerUnitNio?: number | null }

export type ExchangeRequest = {
  clientExchangeId: string
  saleId: string
  cashSessionId: string | null
  items: ExchangeItemRequest[]
  note: string | null
  kind?: SaleExchangeKind
  settlementMethod?: PaymentMethod | null
  settlementBank?: string | null
  settlementReference?: string | null
}

export type ExchangeResult = { alreadyProcessed: boolean; exchange: Exchange }

export type ColorBarcode = { colorId: string; colorName: string; barcode: string }
