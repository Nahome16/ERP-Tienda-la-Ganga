import { useMemo, useState } from 'react'
import { Check, ChevronDown, ScanBarcode, Search } from 'lucide-react'
import type { ExchangeableLine, PosVariant } from '../lib/apiTypes'
import { formatNio } from '../lib/money'
import { eligibleVariants, groupExchangeProducts, priceText, resolveScan, stockText } from './exchangeProducts'
import { Modal } from './Modal'
import { PosThumb } from './Thumb'

type Props = {
  variants: PosVariant[]
  /** Prenda que regresa: de ella salen la talla preferida y el producto que no se ofrece. */
  returning: ExchangeableLine
  currentVariantId: string | null
  initialQuery?: string
  onPick: (variant: PosVariant) => void
  onClose: () => void
}

/**
 * Subventana para elegir el producto que se lleva: lista compacta ya filtrada por la talla de la prenda
 * que regresa; al tocar un producto se despliega la matriz color × talla y un toque en una talla lo elige.
 */
export function ProductPickerModal({ variants, returning, currentVariantId, initialQuery = '', onPick, onClose }: Props) {
  const [query, setQuery] = useState(initialQuery)
  const [sizeOnly, setSizeOnly] = useState(Boolean(returning.sizeName))
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [pendingId, setPendingId] = useState<string | null>(currentVariantId)

  const eligible = useMemo(() => eligibleVariants(variants, returning.productId), [variants, returning.productId])
  const groups = useMemo(
    () => groupExchangeProducts(variants, { query, sizeName: sizeOnly ? returning.sizeName : null, excludeProductId: returning.productId }),
    [variants, query, sizeOnly, returning.sizeName, returning.productId],
  )
  // Con un solo resultado se despliega solo.
  const openId = expandedId ?? (groups.length === 1 ? groups[0].productId : null)
  const pending = pendingId ? variants.find((variant) => variant.variantId === pendingId) ?? null : null
  const sizeFilter = sizeOnly ? returning.sizeName : null

  function scan() {
    const hit = resolveScan(eligible, query, returning.sizeName)
    if (hit) onPick(hit)
  }

  return (
    <Modal
      title="Elegí el producto que se lleva"
      size="lg"
      onClose={onClose}
      footer={(
        <>
          <span className="pv-confirm-text pv-xp-chosen">
            {pending
              ? <>Elegido: <b>{pending.productName} · {pending.sizeName} · {pending.colorName} · {formatNio(pending.price)}</b></>
              : 'Tocá una talla para elegir el producto.'}
          </span>
          <button type="button" className="pv-btn pv-btn-secondary" onClick={onClose}>Cancelar</button>
          <button type="button" className="pv-btn pv-btn-primary" disabled={!pending} onClick={() => { if (pending) onPick(pending) }}>
            <Check size={18} strokeWidth={2} aria-hidden="true" />Elegir este producto
          </button>
        </>
      )}
    >
      <p className="pv-xp-context">
        Regresa: <b>{returning.productName} · Talla {returning.sizeName} · {returning.colorName}</b> · {formatNio(returning.unitPrice)}
      </p>

      <label className="pv-xp-search">
        <Search size={18} strokeWidth={1.75} aria-hidden="true" />
        <input
          data-autofocus value={query} autoComplete="off" aria-label="Buscar o escanear producto nuevo"
          placeholder="Escaneá la etiqueta o escribí nombre, marca o color"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); scan() } }}
        />
        <ScanBarcode size={22} strokeWidth={1.75} aria-hidden="true" />
      </label>

      <div className="pv-xp-filters">
        {returning.sizeName && (
          <button type="button" className={`pv-xp-chip${sizeOnly ? ' is-on' : ''}`} aria-pressed={sizeOnly} onClick={() => setSizeOnly((current) => !current)}>
            {sizeOnly && <Check size={14} strokeWidth={2.4} aria-hidden="true" />}Talla {returning.sizeName}
          </button>
        )}
        <span className="pv-xp-chip is-static"><Check size={14} strokeWidth={2.4} aria-hidden="true" />Solo con existencias</span>
        <span className="pv-xp-count" role="status">{groups.length} {groups.length === 1 ? 'producto' : 'productos'}</span>
      </div>

      <ul className="pv-xp-plist">
        {groups.map((group) => {
          const open = openId === group.productId
          const hasSelection = group.colors.some((color) => color.sizes.some((cell) => cell.variant?.variantId === pendingId))
          return (
            <li key={group.productId} className={`pv-xp-pitem${open ? ' is-open' : ''}${hasSelection ? ' is-picked' : ''}`}>
              <button type="button" className="pv-xp-prow" aria-expanded={open} onClick={() => setExpandedId(open ? '' : group.productId)}>
                <PosThumb src={group.imageUrl} name={group.productName} size="row" />
                <span className="pv-xp-pcopy"><b>{group.productName}</b><small>{[group.brandName, group.categoryName].filter(Boolean).join(' · ')}</small></span>
                <span className="pv-xp-pprice"><b>{priceText(group, formatNio)}</b><small>{stockText(group, sizeFilter)}</small></span>
                <ChevronDown size={18} strokeWidth={1.9} className="pv-xp-chev" aria-hidden="true" />
              </button>
              {open && (
                <div className="pv-xp-matrix">
                  <p className="pv-xp-matrix-title">Elegí color y talla</p>
                  {group.colors.map((color) => (
                    <div className="pv-xp-colorrow" key={color.colorName}>
                      <span className="pv-xp-colorname"><i style={{ background: color.colorHex ?? '#d9cdb8' }} aria-hidden="true" />{color.colorName}</span>
                      <div className="pv-xp-sizes">
                        {color.sizes.map((cell) => cell.variant ? (
                          <button
                            type="button" key={cell.sizeName}
                            className={`pv-xp-size${cell.variant.variantId === pendingId ? ' is-on' : ''}`}
                            aria-pressed={cell.variant.variantId === pendingId}
                            aria-label={`Talla ${cell.sizeName}, ${color.colorName}, ${cell.variant.stock} disponibles, ${formatNio(cell.variant.price)}`}
                            title={formatNio(cell.variant.price)}
                            onClick={() => setPendingId(cell.variant?.variantId ?? null)}
                          >
                            <b>{cell.sizeName}</b><small>{cell.variant.stock}</small>
                          </button>
                        ) : (
                          <span className="pv-xp-size is-none" key={cell.sizeName} aria-label={`Talla ${cell.sizeName}, ${color.colorName}: sin existencia`}><b>{cell.sizeName}</b></span>
                        ))}
                      </div>
                    </div>
                  ))}
                  <p className="pv-hint">Las tallas tachadas no tienen existencia. El número chico es lo que hay disponible.</p>
                </div>
              )}
            </li>
          )
        })}
        {groups.length === 0 && (
          <li className="pv-empty-inline">
            {sizeOnly && returning.sizeName
              ? <>No hay productos con existencia en talla {returning.sizeName} para esa búsqueda. <button type="button" className="pv-xp-link" onClick={() => setSizeOnly(false)}>Ver todas las tallas</button></>
              : 'No encontramos productos con existencia para esa búsqueda.'}
          </li>
        )}
      </ul>
    </Modal>
  )
}
