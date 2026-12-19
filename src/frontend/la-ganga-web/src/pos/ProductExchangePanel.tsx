import { useMemo, useState, type KeyboardEvent } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, Landmark, ScanBarcode, Search } from 'lucide-react'
import type { ExchangeLookup, PosVariant } from '../lib/apiTypes'
import { formatNio } from '../lib/money'
import { productExchangeAmounts, type ProductExchangeDraft } from './exchange'
import { parseAmount } from './payments'
import { PosThumb } from './Thumb'

type Props = {
  lookup: ExchangeLookup
  variants: PosVariant[]
  banks: string[]
  value: ProductExchangeDraft
  onChange: (value: ProductExchangeDraft) => void
  busy: boolean
}

type ProductGroup = {
  productId: string
  productName: string
  categoryName: string
  brandName: string
  imageUrl: string | null
  variants: PosVariant[]
}

const clean = (value: string) => value.toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim()

export function ProductExchangePanel({ lookup, variants, banks, value, onChange, busy }: Props) {
  const [query, setQuery] = useState('')
  const [hasDiscount, setHasDiscount] = useState(value.discountPerUnitNio > 0)
  const selectedLine = lookup.lines.find((line) => line.saleLineId === value.saleLineId) ?? null
  const target = variants.find((variant) => variant.variantId === value.newVariantId) ?? null
  const eligible = useMemo(
    () => variants.filter((variant) => variant.stock > 0 && variant.productId !== selectedLine?.productId),
    [variants, selectedLine?.productId],
  )
  const groups = useMemo(() => {
    const term = clean(query)
    const filtered = term
      ? eligible.filter((variant) => clean([
        variant.productName, variant.brandName, variant.categoryName, variant.sizeName, variant.colorName,
        variant.barcode, variant.productBarcode ?? '', variant.colorBarcode ?? '',
      ].join(' ')).includes(term))
      : eligible
    const map = new Map<string, ProductGroup>()
    for (const variant of filtered) {
      const group = map.get(variant.productId) ?? {
        productId: variant.productId,
        productName: variant.productName,
        categoryName: variant.categoryName,
        brandName: variant.brandName,
        imageUrl: variant.imageUrl ?? null,
        variants: [],
      }
      group.variants.push(variant)
      map.set(variant.productId, group)
    }
    return [...map.values()].slice(0, 24)
  }, [eligible, query])
  const amounts = selectedLine && target
    ? productExchangeAmounts(selectedLine, target, value.discountPerUnitNio)
    : null

  function patch(next: Partial<ProductExchangeDraft>) {
    onChange({ ...value, ...next })
  }

  function chooseTarget(variant: PosVariant) {
    // La pregunta por el descuento solo aplica cuando, por el precio visible,
    // podría corresponder devolver dinero al cliente.
    setHasDiscount(false)
    patch({ newVariantId: variant.variantId, discountPerUnitNio: 0 })
  }

  function scan(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter') return
    event.preventDefault()
    const code = query.trim()
    const matches = eligible.filter((variant) => [variant.barcode, variant.productBarcode, variant.colorBarcode].includes(code))
    if (matches.length === 1) chooseTarget(matches[0])
  }

  return (
    <div className="pv-product-exchange">
      <section className="pv-xp-step">
        <div className="pv-xp-title"><i>1</i><div><strong>Prenda que regresa</strong><small>Se reconoce una unidad de la factura original.</small></div></div>
        <div className="pv-xp-return-grid">
          {lookup.lines.filter((line) => line.available > 0).map((line) => (
            <button
              key={line.saleLineId} type="button" disabled={busy}
              className={`pv-xp-return${value.saleLineId === line.saleLineId ? ' is-selected' : ''}`}
              onClick={() => patch({ saleLineId: line.saleLineId, newVariantId: null })}
            >
              <b>{line.productName}</b>
              <span>Talla {line.sizeName} · {line.colorName}</span>
              <small>{formatNio(line.unitPrice)} · {line.available} disponible(s) para cambio</small>
            </button>
          ))}
        </div>
        {selectedLine && target && target.price < selectedLine.unitPrice && (
          <div className="pv-xp-discount">
            <label>
              <input
                type="checkbox" checked={hasDiscount} disabled={busy}
                onChange={(event) => {
                  setHasDiscount(event.target.checked)
                  if (!event.target.checked) patch({ discountPerUnitNio: 0 })
                }}
              />
              Esta prenda tuvo descuento al comprarla
            </label>
            {hasDiscount && (
              <label className="pv-field">
                <span>Descuento de esta pieza</span>
                <input
                  inputMode="decimal" value={value.discountPerUnitNio || ''} disabled={busy}
                  placeholder="C$ 0.00"
                  onChange={(event) => patch({ discountPerUnitNio: parseAmount(event.target.value) })}
                />
              </label>
            )}
            <div className="pv-xp-credit">
              <span>Valor reconocido</span>
              <strong>{formatNio(Math.max(0, selectedLine.unitPrice - value.discountPerUnitNio))}</strong>
              <small>Se usa solo para calcular la devolución; no modifica la factura original.</small>
            </div>
          </div>
        )}
      </section>

      <section className="pv-xp-step">
        <div className="pv-xp-title"><i>2</i><div><strong>Producto que se lleva</strong><small>Escaneá el código o buscá por nombre, marca, talla o color.</small></div></div>
        <label className="pv-xp-search">
          <Search size={18} strokeWidth={1.75} aria-hidden="true" />
          <input
            value={query} disabled={busy || !selectedLine} onKeyDown={scan}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={selectedLine ? 'Buscar o escanear producto…' : 'Primero elegí la prenda que regresa'}
            aria-label="Buscar producto nuevo"
          />
          <ScanBarcode size={20} strokeWidth={1.75} aria-hidden="true" />
        </label>
        {selectedLine && (
          <div className="pv-xp-products">
            {groups.map((group) => (
              <article className={`pv-xp-product${group.variants.some((variant) => variant.variantId === value.newVariantId) ? ' is-selected' : ''}`} key={group.productId}>
                <PosThumb src={group.imageUrl} name={group.productName} size="card" />
                <div className="pv-xp-product-copy">
                  <b>{group.productName}</b>
                  <small>{[group.brandName, group.categoryName].filter(Boolean).join(' · ')}</small>
                  <div className="pv-xp-variants">
                    {group.variants.map((variant) => (
                      <button
                        key={variant.variantId} type="button" disabled={busy || variant.stock < 1}
                        className={variant.variantId === value.newVariantId ? 'is-selected' : undefined}
                        onClick={() => chooseTarget(variant)}
                      >
                        <span>{variant.sizeName} · {variant.colorName}</span>
                        <b>{formatNio(variant.price)}</b>
                        <small>{variant.stock} disponible(s)</small>
                      </button>
                    ))}
                  </div>
                </div>
              </article>
            ))}
            {groups.length === 0 && <p className="pv-empty-inline">No encontramos productos disponibles con esa búsqueda.</p>}
          </div>
        )}
      </section>

      {amounts && (
        <section className={`pv-xp-settlement${amounts.differenceNio < 0 ? ' is-refund' : amounts.differenceNio > 0 ? ' is-charge' : ' is-even'}`}>
          <div className="pv-xp-title"><i>3</i><div><strong>Liquidar la diferencia</strong><small>Solo este movimiento afectará la caja de hoy.</small></div></div>
          <div className="pv-xp-math">
            <span>Crédito por devolución <b>−{formatNio(amounts.returnedCreditNio)}</b></span>
            <span>Producto nuevo <b>{formatNio(amounts.newTotalNio)}</b></span>
            <strong>
              {amounts.differenceNio > 0 ? <ArrowDownToLine size={20} aria-hidden="true" /> : amounts.differenceNio < 0 ? <ArrowUpFromLine size={20} aria-hidden="true" /> : null}
              {amounts.differenceNio > 0 ? 'Cliente paga' : amounts.differenceNio < 0 ? 'Devolver al cliente' : 'Sin diferencia'}
              <b>{formatNio(Math.abs(amounts.differenceNio))}</b>
            </strong>
          </div>
          {amounts.differenceNio !== 0 && (
            <>
              <div className="pv-seg pv-xp-methods" role="group" aria-label={amounts.differenceNio > 0 ? 'Forma de pago' : 'Forma de devolución'}>
                {(['Cash', 'Transfer', 'Card'] as const).map((method) => (
                  <button
                    type="button" key={method} disabled={busy}
                    className={value.settlementMethod === method ? 'is-active' : undefined}
                    onClick={() => patch({ settlementMethod: method, settlementBank: method === 'Transfer' ? value.settlementBank : null })}
                  >
                    {method === 'Cash' ? 'Efectivo' : method === 'Transfer' ? 'Transferencia' : 'Tarjeta'}
                  </button>
                ))}
              </div>
              {value.settlementMethod === 'Transfer' && (
                <label className="pv-field">
                  <span>Banco</span>
                  <select value={value.settlementBank ?? ''} disabled={busy} onChange={(event) => patch({ settlementBank: event.target.value || null })}>
                    <option value="">Elegir banco…</option>
                    {banks.map((bank) => <option value={bank} key={bank}>{bank}</option>)}
                  </select>
                </label>
              )}
              {value.settlementMethod && value.settlementMethod !== 'Cash' && (
                <label className="pv-field">
                  <span>Referencia (opcional)</span>
                  <input value={value.settlementReference ?? ''} maxLength={100} disabled={busy} onChange={(event) => patch({ settlementReference: event.target.value || null })} />
                </label>
              )}
            </>
          )}
          {amounts.differenceNio < 0 && <p className="pv-banner pv-banner-warn"><Landmark size={18} aria-hidden="true" /><span>La devolución requiere autorización y quedará como salida en el cierre de esta caja.</span></p>}
        </section>
      )}
    </div>
  )
}
