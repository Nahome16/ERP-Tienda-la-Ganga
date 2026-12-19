import type { ExchangeLookup, ExchangeOption, ExchangeRequest, ExchangeableLine, PaymentMethod, PosVariant } from '../lib/apiTypes'
import { round2 } from '../lib/money'

/** Lo que la cajera eligió para una prenda del recibo: cuántas regresan y qué talla/color se llevan. */
export type ExchangeChoice = { quantity: number; newVariantId: string | null }

export type ExchangeChoices = Record<string, ExchangeChoice>

export type ProductExchangeDraft = {
  saleLineId: string | null
  newVariantId: string | null
  discountPerUnitNio: number
  settlementMethod: PaymentMethod | null
  settlementBank: string | null
  settlementReference: string | null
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

export function productExchangeAmounts(line: ExchangeableLine, target: PosVariant, discountPerUnitNio: number) {
  const discount = round2(Math.max(0, discountPerUnitNio))
  const returnedCreditNio = round2(Math.max(0, line.unitPrice - discount))
  const newTotalNio = round2(target.price)
  return { returnedCreditNio, newTotalNio, differenceNio: round2(newTotalNio - returnedCreditNio) }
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
  if (!Number.isFinite(draft.discountPerUnitNio) || draft.discountPerUnitNio < 0 || draft.discountPerUnitNio > line.unitPrice) {
    return { request: null, error: 'El descuento debe estar entre C$0 y el precio original de la prenda.' }
  }
  if (target.price >= line.unitPrice && draft.discountPerUnitNio !== 0) {
    return { request: null, error: 'El descuento solo se indica cuando podría corresponder una devolución.' }
  }
  const amounts = productExchangeAmounts(line, target, draft.discountPerUnitNio)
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
        returnedDiscountPerUnitNio: round2(draft.discountPerUnitNio),
      }],
    },
  }
}

/** Texto del plazo para la cajera: «Compra de hace 2 días · plazo 4 días». */
export function windowText(lookup: Pick<ExchangeLookup, 'daysSinceSale' | 'windowDays'>): string {
  const ago = lookup.daysSinceSale <= 0 ? 'de hoy' : lookup.daysSinceSale === 1 ? 'de ayer' : `de hace ${lookup.daysSinceSale} días`
  return `Compra ${ago} · plazo de ${lookup.windowDays} ${lookup.windowDays === 1 ? 'día' : 'días'}`
}
