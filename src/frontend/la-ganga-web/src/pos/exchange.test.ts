import { describe, expect, it } from 'vitest'
import type { ExchangeLookup, ExchangeableLine, PosVariant } from '../lib/apiTypes'
import {
  autoReturnLineId, buildExchangeRequest, changeLabel, buildProductExchangeRequest, choiceError, emptyProductDraft, exchangeActionLabel, exchangeDiscountPerUnit,
  exchangeOptions, normalizeReceiptNumber, productExchangeAmounts, productExchangeState, sizeExchangeActionLabel, sizeExchangeBlocker,
  sizeExchangePairs, sizeMatrix, windowText,
} from './exchange'

function line(overrides: Partial<ExchangeableLine> = {}): ExchangeableLine {
  return {
    saleLineId: 'line-1', variantId: 'v-m', productId: 'p-1', productName: 'Camisa', sizeName: 'M', colorName: 'Azul',
    barcode: '100', quantity: 2, alreadyExchanged: 0, available: 2, unitPrice: 500,
    options: [
      { variantId: 'v-m', sizeName: 'M', colorName: 'Azul', colorHex: null, barcode: '100', stock: 3, price: 500, isActive: true },
      { variantId: 'v-l', sizeName: 'L', colorName: 'Azul', colorHex: null, barcode: '101', stock: 1, price: 500, isActive: true },
      { variantId: 'v-xl', sizeName: 'XL', colorName: 'Azul', colorHex: null, barcode: '102', stock: 5, price: 500, isActive: false },
    ],
    ...overrides,
  }
}

function lookup(lines: ExchangeableLine[] = [line()]): ExchangeLookup {
  return {
    saleId: 'sale-1', saleNumber: 'V-000012', saleCreatedAtUtc: '2026-11-08T15:00:00Z', status: 'Confirmed', totalNio: 1000,
    daysSinceSale: 1, windowDays: 4, canExchange: true, blockedReason: null, lines, exchanges: [],
  }
}

describe('normalizeReceiptNumber', () => {
  it('acepta el formato del recibo, solo dígitos o con espacios', () => {
    expect(normalizeReceiptNumber('V-000123')).toBe('123')
    expect(normalizeReceiptNumber(' v 45 ')).toBe('45')
    expect(normalizeReceiptNumber('0000')).toBe('0')
    expect(normalizeReceiptNumber('abc')).toBe('')
  })
})

describe('exchangeOptions', () => {
  it('excluye la misma variante y las inactivas', () => {
    expect(exchangeOptions(line()).map((option) => option.variantId)).toEqual(['v-l'])
  })
})

describe('choiceError', () => {
  it('no marca error si la prenda no se cambia', () => {
    expect(choiceError(line(), undefined)).toBeNull()
    expect(choiceError(line(), { quantity: 0, newVariantId: null })).toBeNull()
  })

  it('valida cantidad, talla elegida y existencia', () => {
    expect(choiceError(line(), { quantity: 3, newVariantId: 'v-l' })).toMatch(/Solo se pueden cambiar 2/)
    expect(choiceError(line({ available: 0 }), { quantity: 1, newVariantId: 'v-l' })).toMatch(/ya se cambió/)
    expect(choiceError(line(), { quantity: 1, newVariantId: null })).toMatch(/Elegí la talla/)
    expect(choiceError(line(), { quantity: 1, newVariantId: 'v-m' })).toMatch(/distinto/)
    expect(choiceError(line(), { quantity: 1, newVariantId: 'v-xl' })).toMatch(/no está disponible/)
    expect(choiceError(line(), { quantity: 2, newVariantId: 'v-l' })).toMatch(/Solo hay 1/)
    expect(choiceError(line(), { quantity: 1, newVariantId: 'v-l' })).toBeNull()
  })
})

describe('buildExchangeRequest', () => {
  const base = { clientExchangeId: 'c-1', cashSessionId: 's-1', note: '  ' }

  it('pide al menos una prenda', () => {
    const result = buildExchangeRequest(lookup(), {}, base)
    expect(result.errors?.form).toBeDefined()
  })

  it('arma la solicitud solo con las prendas elegidas', () => {
    const other = line({ saleLineId: 'line-2' })
    const result = buildExchangeRequest(lookup([line(), other]), { 'line-1': { quantity: 1, newVariantId: 'v-l' }, 'line-2': { quantity: 0, newVariantId: null } }, base)
    expect(result.request).toEqual({
      clientExchangeId: 'c-1', saleId: 'sale-1', cashSessionId: 's-1', note: null,
      items: [{ saleLineId: 'line-1', quantity: 1, newVariantId: 'v-l' }],
    })
  })

  it('devuelve el error de la línea inválida', () => {
    const result = buildExchangeRequest(lookup(), { 'line-1': { quantity: 1, newVariantId: null } }, base)
    expect(result.request).toBeNull()
    expect(result.errors?.['line-1']).toMatch(/Elegí la talla/)
  })
})

describe('windowText', () => {
  it('describe la antigüedad de la compra', () => {
    expect(windowText({ daysSinceSale: 0, windowDays: 4 })).toBe('Compra de hoy · plazo de 4 días')
    expect(windowText({ daysSinceSale: 1, windowDays: 1 })).toBe('Compra de ayer · plazo de 1 día')
    expect(windowText({ daysSinceSale: 3, windowDays: 4 })).toBe('Compra de hace 3 días · plazo de 4 días')
  })
})

const target: PosVariant = {
  variantId: 'new-v', productId: 'new-p', productName: 'Vestido', categoryName: 'Vestidos', brandName: 'Lulu',
  sizeName: 'M', colorName: 'Rojo', colorHex: null, barcode: '200', price: 700, stock: 2, imageUrl: null,
}

describe('cambio por otro producto', () => {
  const discounted = (overrides: Partial<ExchangeableLine> = {}) => line({ unitPrice: 500, suggestedDiscountPerUnitNio: 50, ...overrides })

  it('usa solo el descuento que el servidor reparte de la venta, sin que lo escriba el cajero', () => {
    expect(productExchangeAmounts(discounted(), { ...target, price: 400 })).toEqual({
      discountPerUnitNio: 50, returnedCreditNio: 450, newTotalNio: 400, differenceNio: -50,
    })
  })

  it('un administrador puede reemplazar el valor automático', () => {
    expect(productExchangeAmounts(discounted(), { ...target, price: 400 }, 20)).toMatchObject({ returnedCreditNio: 480, differenceNio: -80 })
    expect(productExchangeAmounts(discounted(), { ...target, price: 400 }, 0)).toMatchObject({ returnedCreditNio: 500, differenceNio: -100 })
  })

  it('si el producto nuevo cuesta igual o más se cambia a precio de lista, sin descuento', () => {
    expect(exchangeDiscountPerUnit(discounted(), 500, null)).toBe(0)
    expect(productExchangeAmounts(discounted(), { ...target, price: 700 })).toMatchObject({ discountPerUnitNio: 0, returnedCreditNio: 500, differenceNio: 200 })
  })

  it('nunca reconoce un descuento mayor al precio ni negativo', () => {
    expect(exchangeDiscountPerUnit(discounted(), 100, 900)).toBe(500)
    expect(exchangeDiscountPerUnit(discounted(), 100, -5)).toBe(0)
  })

  it('arma la solicitud sin descuento escrito: el servidor usa el de la venta', () => {
    const result = buildProductExchangeRequest(lookup(), [target], {
      ...emptyProductDraft('line-1'), newVariantId: 'new-v', settlementMethod: 'Cash',
    }, { clientExchangeId: 'x-1', cashSessionId: 'cash-1', note: 'No le gustó el estilo' })
    expect(result.request).toEqual({
      clientExchangeId: 'x-1', saleId: 'sale-1', cashSessionId: 'cash-1', kind: 'Product',
      note: 'No le gustó el estilo', settlementMethod: 'Cash', settlementBank: null, settlementReference: null,
      items: [{ saleLineId: 'line-1', quantity: 1, newVariantId: 'new-v' }],
    })
  })

  it('manda el descuento solo cuando un administrador lo cambió', () => {
    const cheaper = { ...target, price: 400 }
    const result = buildProductExchangeRequest(lookup([discounted()]), [cheaper], {
      ...emptyProductDraft('line-1'), newVariantId: 'new-v', discountOverrideNio: 20, settlementMethod: 'Cash',
    }, { clientExchangeId: 'x-1', cashSessionId: 'cash-1', note: '' })
    expect(result.request?.items[0].returnedDiscountPerUnitNio).toBe(20)
  })

  it('no permite usar el flujo de otro producto para otra talla del mismo producto', () => {
    const sameProduct = { ...target, productId: 'p-1' }
    const result = buildProductExchangeRequest(lookup(), [sameProduct], {
      ...emptyProductDraft('line-1'), newVariantId: 'new-v', settlementMethod: 'Cash',
    }, { clientExchangeId: 'x-1', cashSessionId: 'cash-1', note: '' })
    expect(result.error).toMatch(/mismo producto/)
  })

  it('pide el banco cuando la diferencia se liquida por transferencia', () => {
    const result = buildProductExchangeRequest(lookup(), [target], {
      ...emptyProductDraft('line-1'), newVariantId: 'new-v', settlementMethod: 'Transfer',
    }, { clientExchangeId: 'x-1', cashSessionId: 'cash-1', note: '' })
    expect(result.error).toMatch(/banco/)
  })

  it('dice qué falta antes de poder registrar', () => {
    expect(buildProductExchangeRequest(lookup(), [target], emptyProductDraft(), { clientExchangeId: 'x', cashSessionId: 'c', note: '' }).error).toMatch(/prenda que regresa/)
    expect(buildProductExchangeRequest(lookup(), [target], emptyProductDraft('line-1'), { clientExchangeId: 'x', cashSessionId: 'c', note: '' }).error).toMatch(/producto con existencia/)
    expect(buildProductExchangeRequest(lookup(), [target], { ...emptyProductDraft('line-1'), newVariantId: 'new-v' }, { clientExchangeId: 'x', cashSessionId: 'c', note: '' }).error).toMatch(/cómo se pagó/)
  })
})

describe('autoReturnLineId', () => {
  it('elige sola la prenda cuando el recibo tiene una única cambiable', () => {
    expect(autoReturnLineId(lookup([line()]))).toBe('line-1')
    expect(autoReturnLineId(lookup([line(), line({ saleLineId: 'line-2' })]))).toBeNull()
    expect(autoReturnLineId(lookup([line(), line({ saleLineId: 'line-2', available: 0 })]))).toBe('line-1')
  })
})

describe('exchangeActionLabel', () => {
  it('nombra la acción y el monto', () => {
    expect(exchangeActionLabel(200)).toMatch(/cobrar C\$\s?200\.00/)
    expect(exchangeActionLabel(-50)).toMatch(/devolver C\$\s?50\.00/)
    expect(exchangeActionLabel(0)).toBe('Registrar cambio')
  })
})

describe('productExchangeState', () => {
  it('sin nada elegido dice qué falta y no calcula importes', () => {
    const state = productExchangeState(lookup(), [target], emptyProductDraft())
    expect(state.amounts).toBeNull()
    expect(state.blocker).toMatch(/prenda que regresa/)
  })

  it('con prenda y producto calcula los importes y pide cómo se liquida', () => {
    const draft = { ...emptyProductDraft('line-1'), newVariantId: 'new-v' }
    const state = productExchangeState(lookup(), [target], draft)
    expect(state.amounts).toMatchObject({ newTotalNio: 700, returnedCreditNio: 500, differenceNio: 200 })
    expect(state.blocker).toMatch(/cómo se pagó/)
    expect(productExchangeState(lookup(), [target], { ...draft, settlementMethod: 'Cash' }).blocker).toBeNull()
  })
})

describe('sizeMatrix', () => {
  const rosa = line({
    saleLineId: 'l-1', variantId: 'v-m-rosa', sizeName: 'M', colorName: 'Rosa', unitPrice: 450,
    options: [
      { variantId: 'v-s-rosa', sizeName: 'S', colorName: 'Rosa', colorHex: '#e7a1b5', barcode: '1', stock: 2, price: 450, isActive: true },
      { variantId: 'v-l-rosa', sizeName: 'L', colorName: 'Rosa', colorHex: '#e7a1b5', barcode: '2', stock: 3, price: 450, isActive: true },
      { variantId: 'v-xl-rosa', sizeName: 'XL', colorName: 'Rosa', colorHex: '#e7a1b5', barcode: '3', stock: 0, price: 450, isActive: true },
      { variantId: 'v-m-azul', sizeName: 'M', colorName: 'Azul', colorHex: '#2a5db0', barcode: '4', stock: 4, price: 450, isActive: true },
      { variantId: 'v-l-azul', sizeName: 'L', colorName: 'Azul', colorHex: '#2a5db0', barcode: '5', stock: 2, price: 450, isActive: false },
    ],
  })

  it('pone primero el color que ya tiene y marca la casilla actual', () => {
    const matrix = sizeMatrix(rosa)
    expect(matrix.sizes).toEqual(['S', 'M', 'L', 'XL'])
    expect(matrix.colors.map((color) => color.colorName)).toEqual(['Rosa', 'Azul'])
    expect(matrix.colors[0].isCurrentColor).toBe(true)
    expect(matrix.colors[0].cells.map((cell) => cell.current)).toEqual([false, true, false, false])
    expect(matrix.colors[0].cells.map((cell) => cell.option?.variantId ?? null)).toEqual(['v-s-rosa', null, 'v-l-rosa', 'v-xl-rosa'])
  })

  it('deja en null las combinaciones que no existen o están inactivas', () => {
    const azul = sizeMatrix(rosa).colors[1]
    expect(azul.cells.map((cell) => cell.option?.variantId ?? null)).toEqual([null, 'v-m-azul', null, null])
  })

  it('con un solo color no hay «otros colores»', () => {
    const solo = line({ options: [{ variantId: 'v-l', sizeName: 'L', colorName: 'Azul', colorHex: null, barcode: '1', stock: 1, price: 500, isActive: true }] })
    expect(sizeMatrix(solo).colors.map((color) => color.colorName)).toEqual(['Azul'])
  })
})

describe('changeLabel', () => {
  it('resume qué cambia: talla, color o las dos', () => {
    const current = { sizeName: 'M', colorName: 'Rosa' }
    expect(changeLabel(current, { sizeName: 'L', colorName: 'Rosa' })).toMatchObject({ from: 'M', to: 'L' })
    expect(changeLabel(current, { sizeName: 'M', colorName: 'Azul' })).toMatchObject({ from: 'Rosa', to: 'Azul' })
    expect(changeLabel(current, { sizeName: 'L', colorName: 'Azul' })).toMatchObject({ from: 'M Rosa', to: 'L Azul' })
  })
})

describe('motivo y texto del botón del cambio de talla', () => {
  const lines = [line(), line({ saleLineId: 'line-2', productName: 'Polo' })]
  const look = lookup(lines)

  it('sin prendas marcadas pide tocar una', () => {
    expect(sizeExchangeBlocker(look, {})).toBe('Tocá la prenda que regresa.')
    expect(sizeExchangeActionLabel(sizeExchangePairs(look, {}))).toBe('Registrar cambio')
  })

  it('con una prenda marcada pide la talla y luego deja registrar', () => {
    expect(sizeExchangeBlocker(look, { 'line-1': { quantity: 1, newVariantId: null } })).toMatch(/Elegí la talla/)
    const ok = { 'line-1': { quantity: 1, newVariantId: 'v-l' } }
    expect(sizeExchangeBlocker(look, ok)).toBeNull()
    expect(sizeExchangeActionLabel(sizeExchangePairs(look, ok))).toBe('Registrar cambio: M → L')
  })

  it('con varias prendas nombra la que falta y cuenta los cambios', () => {
    const half = { 'line-1': { quantity: 1, newVariantId: 'v-l' }, 'line-2': { quantity: 1, newVariantId: null } }
    expect(sizeExchangeBlocker(look, half)).toMatch(/^Polo: Elegí la talla/)
    const both = { 'line-1': { quantity: 1, newVariantId: 'v-l' }, 'line-2': { quantity: 1, newVariantId: 'v-l' } }
    expect(sizeExchangeActionLabel(sizeExchangePairs(look, both))).toBe('Registrar 2 cambios')
  })
})
