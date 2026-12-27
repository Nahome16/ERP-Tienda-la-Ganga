import type { ExchangeLookup, ExchangeOption, ExchangeRequest, ExchangeableLine, PaymentMethod, PosVariant } from '../lib/apiTypes'
import { formatNio, round2 } from '../lib/money'

/** Lo que la cajera eligió para una prenda del recibo: cuántas regresan y qué talla/color se llevan. */
export type ExchangeChoice = { quantity: number; newVariantId: string | null }

export type ExchangeChoices = Record<string, ExchangeChoice>

export type ProductExchangeDraft = {
  saleLineId: string | null
  newVariantId: string | null
  /**
   * null = se usa el descuento que el servidor reparte desde la venta original (lo normal).
   * Un número solo lo escribe un administrador, para reconocer otro valor.
   */
  discountOverrideNio: number | null
  settlementMethod: PaymentMethod | null
  settlementBank: string | null
  settlementReference: string | null
}

export function emptyProductDraft(saleLineId: string | null = null): ProductExchangeDraft {
  return { saleLineId, newVariantId: null, discountOverrideNio: null, settlementMethod: null, settlementBank: null, settlementReference: null }
}

/** Prendas del recibo que todavía se pueden cambiar. */
export function returnableLines(lookup: Pick<ExchangeLookup, 'lines'>): ExchangeableLine[] {
  return lookup.lines.filter((line) => line.available > 0)
}

/** Si el recibo tiene una sola prenda cambiable, se elige sola (sin pasar por el paso 1). */
export function autoReturnLineId(lookup: Pick<ExchangeLookup, 'lines'>): string | null {
  const lines = returnableLines(lookup)
  return lines.length === 1 ? lines[0].saleLineId : null
}

/** Deja solo los dígitos del número de recibo («V-000123», «123», «v 123»). Vacío si no hay ninguno. */
export function normalizeReceiptNumber(input: string): string {
  const digits = input.replace(/\D/g, '').replace(/^0+(?=\d)/, '')
  return digits
}

/** Tallas o colores que se pueden entregar a cambio de una prenda (activas, otra variante y con existencia). */
export function exchangeOptions(line: ExchangeableLine): ExchangeOption[] {
  return line.options.filter((option) => option.isActive && option.variantId !== line.variantId)
}

export function optionLabel(option: Pick<ExchangeOption, 'sizeName' | 'colorName'>): string {
  return `Talla ${option.sizeName} · ${option.colorName}`
}

/** Mensaje de error de una elección, o null si está bien (o si la prenda no se cambia). */
export function choiceError(line: ExchangeableLine, choice: ExchangeChoice | undefined): string | null {
  if (!choice || choice.quantity <= 0) return null
  if (!Number.isInteger(choice.quantity)) return 'La cantidad debe ser un número entero.'
  if (choice.quantity > line.available) {
    return line.available === 0
      ? 'Esta prenda ya se cambió por completo.'
      : `Solo se pueden cambiar ${line.available} ${line.available === 1 ? 'unidad' : 'unidades'}.`
  }
  if (!choice.newVariantId) return 'Elegí la talla o el color que se lleva.'
  const option = line.options.find((candidate) => candidate.variantId === choice.newVariantId)
  if (!option || !option.isActive) return 'Esa talla ya no está disponible.'
  if (option.variantId === line.variantId) return 'Elegí una talla o color distinto al que regresa.'
  if (option.stock < choice.quantity) {
    return option.stock <= 0 ? 'No hay existencia de esa talla.' : `Solo hay ${option.stock} en existencia de esa talla.`
  }
  return null
}

/** Prendas con algo elegido para cambiar. */
export function selectedLines(lookup: ExchangeLookup, choices: ExchangeChoices) {
  return lookup.lines.filter((line) => (choices[line.saleLineId]?.quantity ?? 0) > 0)
}

/**
 * Arma la solicitud del cambio. Devuelve los errores por línea si algo no es
 * válido, o si no se eligió ninguna prenda.
 */
export function buildExchangeRequest(
  lookup: ExchangeLookup,
  choices: ExchangeChoices,
  options: { clientExchangeId: string; cashSessionId: string | null; note: string },
): { request: ExchangeRequest; errors: null } | { request: null; errors: Record<string, string> } {
  const errors: Record<string, string> = {}
  const lines = selectedLines(lookup, choices)
  for (const line of lines) {
    const error = choiceError(line, choices[line.saleLineId])
    if (error) errors[line.saleLineId] = error
  }
  if (lines.length === 0) errors.form = 'Elegí al menos una prenda para cambiar.'
  if (Object.keys(errors).length > 0) return { request: null, errors }
  const note = options.note.trim()
  return {
    errors: null,
    request: {
      clientExchangeId: options.clientExchangeId,
      saleId: lookup.saleId,
      cashSessionId: options.cashSessionId,
      note: note ? note.slice(0, 500) : null,
      items: lines.map((line) => {
        const choice = choices[line.saleLineId] as ExchangeChoice
        return { saleLineId: line.saleLineId, quantity: choice.quantity, newVariantId: choice.newVariantId as string }
      }),
    },
  }
}

/**
 * Descuento por unidad que se resta al precio de la prenda que regresa. Solo cuenta cuando el producto
 * nuevo cuesta menos (es el caso en que puede corresponder devolver dinero); si cuesta lo mismo o más,
 * se cambia a precio de lista. Sin valor escrito se usa el descuento que el servidor reparte de la venta.
 */
export function exchangeDiscountPerUnit(line: ExchangeableLine, targetPrice: number, override: number | null): number {
  if (targetPrice >= line.unitPrice) return 0
  const wanted = override ?? line.suggestedDiscountPerUnitNio ?? 0
  return round2(Math.min(Math.max(wanted, 0), line.unitPrice))
}

export function productExchangeAmounts(line: ExchangeableLine, target: Pick<PosVariant, 'price'>, override: number | null = null) {
  const discountPerUnitNio = exchangeDiscountPerUnit(line, target.price, override)
  const returnedCreditNio = round2(Math.max(0, line.unitPrice - discountPerUnitNio))
  const newTotalNio = round2(target.price)
  return { discountPerUnitNio, returnedCreditNio, newTotalNio, differenceNio: round2(newTotalNio - returnedCreditNio) }
}

/**
 * Lo elegido hasta ahora en un cambio por otro producto: la prenda, el producto nuevo, los importes y,
 * si todavía no se puede registrar, el motivo (el mismo texto que ve la cajera junto al botón).
 */
export function productExchangeState(lookup: ExchangeLookup, variants: PosVariant[], draft: ProductExchangeDraft) {
  const line = lookup.lines.find((candidate) => candidate.saleLineId === draft.saleLineId) ?? null
  const target = variants.find((candidate) => candidate.variantId === draft.newVariantId) ?? null
  const amounts = line && target ? productExchangeAmounts(line, target, draft.discountOverrideNio) : null
  const built = buildProductExchangeRequest(lookup, variants, draft, { clientExchangeId: 'x', cashSessionId: 'x', note: '' })
  return { line, target, amounts, blocker: built.error }
}

/** Texto del botón de confirmar: dice la acción y el monto. */
export function exchangeActionLabel(differenceNio: number): string {
  if (differenceNio > 0) return `Registrar cambio y cobrar ${formatNio(differenceNio)}`
  if (differenceNio < 0) return `Registrar cambio y devolver ${formatNio(Math.abs(differenceNio))}`
  return 'Registrar cambio'
}

/** Arma un cambio de una prenda por otro producto. El servidor vuelve a calcular todos los importes. */
export function buildProductExchangeRequest(
  lookup: ExchangeLookup,
  variants: PosVariant[],
  draft: ProductExchangeDraft,
  options: { clientExchangeId: string; cashSessionId: string; note: string },
): { request: ExchangeRequest; error: null } | { request: null; error: string } {
  const line = lookup.lines.find((candidate) => candidate.saleLineId === draft.saleLineId)
  if (!line || line.available < 1) return { request: null, error: 'Elegí la prenda que regresa.' }
  const target = variants.find((candidate) => candidate.variantId === draft.newVariantId)
  if (!target || target.stock < 1) return { request: null, error: 'Elegí un producto con existencia.' }
  if (target.productId === line.productId) return { request: null, error: 'Para el mismo producto usá Cambio de talla o color.' }
  const override = draft.discountOverrideNio
  if (override !== null && (!Number.isFinite(override) || override < 0 || override > line.unitPrice)) {
    return { request: null, error: 'El descuento debe estar entre C$0 y el precio original de la prenda.' }
  }
  if (override !== null && override > 0 && target.price >= line.unitPrice) {
    return { request: null, error: 'El descuento solo se indica cuando podría corresponder una devolución.' }
  }
  const amounts = productExchangeAmounts(line, target, override)
  if (amounts.differenceNio !== 0 && !draft.settlementMethod) {
    return { request: null, error: amounts.differenceNio > 0 ? 'Elegí cómo se pagó la diferencia.' : 'Elegí cómo se devolvió la diferencia.' }
  }
  if (amounts.differenceNio !== 0 && draft.settlementMethod === 'Transfer' && !draft.settlementBank?.trim()) {
    return { request: null, error: 'Elegí el banco de la transferencia.' }
  }
  const note = options.note.trim()
  return {
    error: null,
    request: {
      clientExchangeId: options.clientExchangeId,
      saleId: lookup.saleId,
      cashSessionId: options.cashSessionId,
      kind: 'Product',
      note: note ? note.slice(0, 500) : null,
      settlementMethod: amounts.differenceNio === 0 ? null : draft.settlementMethod,
      settlementBank: amounts.differenceNio !== 0 && draft.settlementMethod === 'Transfer' ? draft.settlementBank : null,
      settlementReference: amounts.differenceNio !== 0 && draft.settlementMethod !== 'Cash' ? draft.settlementReference?.trim() || null : null,
      items: [{
        saleLineId: line.saleLineId,
        quantity: 1,
        newVariantId: target.variantId,
        // Solo se manda cuando un administrador lo cambió: sin él, el servidor usa el descuento de la venta.
        ...(override !== null ? { returnedDiscountPerUnitNio: round2(override) } : {}),
      }],
    },
  }
}

/** Texto del plazo para la cajera: «Compra de hace 2 días · plazo 4 días». */
export function windowText(lookup: Pick<ExchangeLookup, 'daysSinceSale' | 'windowDays'>): string {
  const ago = lookup.daysSinceSale <= 0 ? 'de hoy' : lookup.daysSinceSale === 1 ? 'de ayer' : `de hace ${lookup.daysSinceSale} días`
  return `Compra ${ago} · plazo de ${lookup.windowDays} ${lookup.windowDays === 1 ? 'día' : 'días'}`
}
