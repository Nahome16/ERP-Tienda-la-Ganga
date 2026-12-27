import { describe, expect, it } from 'vitest'
import type { PosVariant } from '../lib/apiTypes'
import { compareSizes, eligibleVariants, groupExchangeProducts, priceText, resolveScan, stockText } from './exchangeProducts'

let counter = 0
function variant(overrides: Partial<PosVariant>): PosVariant {
  counter += 1
  return {
    variantId: `v-${counter}`, productId: 'p-1', productName: 'Jean Slim', categoryName: 'Pantalones', brandName: 'Denim Co',
    sizeName: 'M', colorName: 'Negro', colorHex: '#111', barcode: `70000${counter}`, price: 700, stock: 2, imageUrl: null,
    ...overrides,
  }
}

const catalog: PosVariant[] = [
  variant({ variantId: 'jean-m-negro', productId: 'jean', sizeName: 'M', colorName: 'Negro', barcode: '1001', stock: 4, productBarcode: 'JEAN' }),
  variant({ variantId: 'jean-l-negro', productId: 'jean', sizeName: 'L', colorName: 'Negro', barcode: '1002', stock: 1, productBarcode: 'JEAN' }),
  variant({ variantId: 'jean-m-azul', productId: 'jean', sizeName: 'M', colorName: 'Azul', barcode: '1003', stock: 2, productBarcode: 'JEAN' }),
  variant({ variantId: 'jean-s-azul', productId: 'jean', sizeName: 'S', colorName: 'Azul', barcode: '1004', stock: 0, productBarcode: 'JEAN' }),
  variant({ variantId: 'camisa-l', productId: 'camisa', productName: 'Camisa cuello chino', brandName: 'Cambridge', categoryName: 'Camisas', sizeName: 'L', colorName: 'Celeste', barcode: '2001', price: 570, stock: 3 }),
  variant({ variantId: 'blusa-m', productId: 'blusa', productName: 'Blusa Satín', brandName: 'Zara', categoryName: 'Blusas', sizeName: 'M', colorName: 'Blanco', barcode: '3001', price: 500, stock: 1 }),
]

describe('compareSizes', () => {
  it('ordena números, luego S-M-L-XL y luego el resto', () => {
    expect(['XL', 'M', '34', 'S', '8', 'L', 'Única'].sort(compareSizes)).toEqual(['8', '34', 'S', 'M', 'L', 'XL', 'Única'])
  })
})

describe('eligibleVariants', () => {
  it('deja solo lo que tiene existencia y no es el producto que regresa', () => {
    expect(eligibleVariants(catalog, 'blusa').map((item) => item.variantId)).not.toContain('blusa-m')
    expect(eligibleVariants(catalog).map((item) => item.variantId)).not.toContain('jean-s-azul')
  })
})

describe('groupExchangeProducts', () => {
  it('agrupa por producto y arma la matriz color × talla', () => {
    const [jean] = groupExchangeProducts(catalog, { query: 'jean' })
    expect(jean.productName).toBe('Jean Slim')
    expect(jean.sizes).toEqual(['M', 'L'])
    expect(jean.colors.map((color) => color.colorName)).toEqual(['Azul', 'Negro'])
    const negro = jean.colors.find((color) => color.colorName === 'Negro')
    expect(negro?.sizes.map((cell) => cell.variant?.variantId ?? null)).toEqual(['jean-m-negro', 'jean-l-negro'])
    const azul = jean.colors.find((color) => color.colorName === 'Azul')
    expect(azul?.sizes.map((cell) => cell.variant?.variantId ?? null)).toEqual(['jean-m-azul', null])
    expect(jean.totalStock).toBe(7)
  })

  it('con talla pedida muestra solo productos que la tienen y los ordena por existencia en esa talla', () => {
    const groups = groupExchangeProducts(catalog, { query: '', sizeName: 'M', excludeProductId: 'blusa' })
    expect(groups.map((group) => group.productId)).toEqual(['jean'])
    expect(groups[0].preferredSizeStock).toBe(6)
    const withBlusa = groupExchangeProducts(catalog, { query: '', sizeName: 'M' })
    expect(withBlusa.map((group) => group.productId)).toEqual(['jean', 'blusa'])
  })

  it('busca ignorando tildes y mayúsculas, con todas las palabras', () => {
    expect(groupExchangeProducts(catalog, { query: 'SATIN zara' }).map((group) => group.productId)).toEqual(['blusa'])
    expect(groupExchangeProducts(catalog, { query: 'satin camisa' })).toEqual([])
  })

  it('no ofrece el producto que regresa', () => {
    expect(groupExchangeProducts(catalog, { query: '', excludeProductId: 'jean' }).map((group) => group.productId)).toEqual(['blusa', 'camisa'])
  })
})

describe('resolveScan', () => {
  it('una etiqueta exacta elige la variante', () => {
    expect(resolveScan(catalog, '2001')?.variantId).toBe('camisa-l')
  })
  it('el código del producto elige la talla de la prenda que regresa si es única', () => {
    expect(resolveScan(catalog, 'JEAN', 'L')?.variantId).toBe('jean-l-negro')
    expect(resolveScan(catalog, 'JEAN', 'M')).toBeNull() // dos colores en talla M: que elija la persona
    expect(resolveScan(catalog, 'JEAN')).toBeNull()
  })
  it('un código desconocido o vacío no decide nada', () => {
    expect(resolveScan(catalog, '9999')).toBeNull()
    expect(resolveScan(catalog, '  ')).toBeNull()
  })
})

describe('textos', () => {
  it('muestra la existencia en la talla pedida o el total', () => {
    const [jean] = groupExchangeProducts(catalog, { query: '', sizeName: 'M' })
    expect(stockText(jean, 'M')).toBe('6 en talla M')
    expect(stockText(jean, null)).toBe('7 en total')
  })
  it('precio único o «Desde»', () => {
    const format = (value: number) => `C$ ${value}`
    expect(priceText({ minPrice: 700, maxPrice: 700 }, format)).toBe('C$ 700')
    expect(priceText({ minPrice: 500, maxPrice: 700 }, format)).toBe('Desde C$ 500')
  })
})
