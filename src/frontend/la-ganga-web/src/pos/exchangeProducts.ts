import type { PosVariant } from '../lib/apiTypes'

/** Un color del producto con sus tallas (cada talla es una variante con su existencia). */
export type ExchangeColor = { colorName: string; colorHex: string | null; sizes: { sizeName: string; variant: PosVariant | null }[] }

/** Un producto agrupado para elegirlo en la subventana del cambio. */
export type ExchangeProduct = {
  productId: string
  productName: string
  brandName: string
  categoryName: string
  imageUrl: string | null
  minPrice: number
  maxPrice: number
  /** Unidades de todas las tallas y colores. */
  totalStock: number
  /** Unidades en la talla preferida (la de la prenda que regresa); 0 si no se pidió talla. */
  preferredSizeStock: number
  sizes: string[]
  colors: ExchangeColor[]
}

export const normalizeText = (value: string) =>
  value.toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim()

const sizeOrder = ['xxs', 'xs', 's', 'm', 'l', 'xl', '1xl', '2xl', 'xxl', '3xl', 'xxxl', '4xl']

/** Orden natural de tallas: números de menor a mayor, luego S-M-L-XL, luego el resto por nombre. */
export function compareSizes(a: string, b: string): number {
  const na = Number(a.replace(',', '.'))
  const nb = Number(b.replace(',', '.'))
  const aNum = a.trim() !== '' && Number.isFinite(na)
  const bNum = b.trim() !== '' && Number.isFinite(nb)
  if (aNum && bNum) return na - nb
  if (aNum) return -1
  if (bNum) return 1
  const ia = sizeOrder.indexOf(normalizeText(a))
  const ib = sizeOrder.indexOf(normalizeText(b))
  if (ia !== -1 && ib !== -1) return ia - ib
  if (ia !== -1) return -1
  if (ib !== -1) return 1
  return a.localeCompare(b, 'es')
}

export type ExchangeProductFilter = {
  query: string
  /** Solo productos con existencia en esta talla (la de la prenda que regresa). */
  sizeName?: string | null
  /** Producto de la prenda que regresa: no se ofrece (para el mismo producto está «Misma prenda»). */
  excludeProductId?: string | null
}

/** Variantes que se pueden entregar: con existencia y de otro producto. */
export function eligibleVariants(variants: PosVariant[], excludeProductId?: string | null): PosVariant[] {
  return variants.filter((variant) => variant.stock > 0 && variant.productId !== excludeProductId)
}

/**
 * Agrupa por producto, aplica la búsqueda (todas las palabras deben aparecer) y el filtro de talla, y arma
 * la matriz color × talla. Los más relevantes primero: los que tienen la talla pedida, luego por nombre.
 */
export function groupExchangeProducts(variants: PosVariant[], filter: ExchangeProductFilter, limit = 40): ExchangeProduct[] {
  const eligible = eligibleVariants(variants, filter.excludeProductId)
  const tokens = normalizeText(filter.query).split(/\s+/).filter(Boolean)
  const preferred = filter.sizeName ? normalizeText(filter.sizeName) : null
  const byProduct = new Map<string, PosVariant[]>()
  for (const variant of eligible) {
    const text = normalizeText([
      variant.productName, variant.brandName, variant.categoryName, variant.sizeName, variant.colorName,
      variant.barcode, variant.productBarcode ?? '', variant.colorBarcode ?? '',
    ].join(' '))
    if (!tokens.every((token) => text.includes(token))) continue
    const list = byProduct.get(variant.productId) ?? []
    list.push(variant)
    byProduct.set(variant.productId, list)
  }

  const groups: ExchangeProduct[] = []
  for (const [productId, list] of byProduct) {
    const inPreferred = preferred ? list.filter((variant) => normalizeText(variant.sizeName) === preferred) : []
    if (preferred && inPreferred.length === 0) continue
    const first = list[0]
    const sizes = [...new Set(list.map((variant) => variant.sizeName))].sort(compareSizes)
    const colorNames = [...new Set(list.map((variant) => variant.colorName))].sort((a, b) => a.localeCompare(b, 'es'))
    const colors: ExchangeColor[] = colorNames.map((colorName) => {
      const ofColor = list.filter((variant) => variant.colorName === colorName)
      return {
        colorName,
        colorHex: ofColor[0]?.colorHex ?? null,
        sizes: sizes.map((sizeName) => ({ sizeName, variant: ofColor.find((variant) => variant.sizeName === sizeName) ?? null })),
      }
    })
    const prices = list.map((variant) => variant.price)
    groups.push({
      productId,
      productName: first.productName,
      brandName: first.brandName,
      categoryName: first.categoryName,
      imageUrl: list.find((variant) => variant.imageUrl)?.imageUrl ?? null,
      minPrice: Math.min(...prices),
      maxPrice: Math.max(...prices),
      totalStock: list.reduce((sum, variant) => sum + variant.stock, 0),
      preferredSizeStock: inPreferred.reduce((sum, variant) => sum + variant.stock, 0),
      sizes,
      colors,
    })
  }
  groups.sort((a, b) => b.preferredSizeStock - a.preferredSizeStock || a.productName.localeCompare(b.productName, 'es'))
  return groups.slice(0, limit)
}

/**
 * Resultado de escanear un código en la subventana: una variante exacta (etiqueta de la prenda) o, con el
 * código del producto o del color, la variante de la talla de la prenda que regresa si es única.
 * null = no se puede decidir sola: la subventana muestra lo que coincide.
 */
export function resolveScan(variants: PosVariant[], code: string, preferredSize?: string | null): PosVariant | null {
  const wanted = code.trim()
  if (!wanted) return null
  const exact = variants.filter((variant) => variant.barcode === wanted)
  if (exact.length === 1) return exact[0]
  const family = variants.filter((variant) => variant.productBarcode === wanted || variant.colorBarcode === wanted)
  if (family.length === 1) return family[0]
  if (family.length > 1 && preferredSize) {
    const sameSize = family.filter((variant) => normalizeText(variant.sizeName) === normalizeText(preferredSize))
    if (sameSize.length === 1) return sameSize[0]
  }
  return null
}

/** «3 en talla M» o «5 en total», según haya talla pedida. */
export function stockText(group: ExchangeProduct, sizeName?: string | null): string {
  return sizeName && group.preferredSizeStock > 0 ? `${group.preferredSizeStock} en talla ${sizeName}` : `${group.totalStock} en total`
}

export function priceText(group: Pick<ExchangeProduct, 'minPrice' | 'maxPrice'>, format: (value: number) => string): string {
  return group.minPrice === group.maxPrice ? format(group.minPrice) : `Desde ${format(group.minPrice)}`
}
