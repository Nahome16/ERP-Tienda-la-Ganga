import { Check, Minus, Plus } from 'lucide-react'
import type { ExchangeLookup, ExchangeOption, ExchangeableLine, PosVariant } from '../lib/apiTypes'
import { formatNio } from '../lib/money'
import { choiceError, sizeMatrix, type ExchangeChoices } from './exchange'
import { PosThumb } from './Thumb'

type Props = {
  lookup: ExchangeLookup
  /** Para la foto de cada prenda (el recibo no la trae). */
  variants: PosVariant[]
  choices: ExchangeChoices
  errors: Record<string, string>
  busy: boolean
  onChoose: (saleLineId: string, patch: Partial<{ quantity: number; newVariantId: string | null }>) => void
  /** Cambiar esa prenda por un producto distinto (pasa a «Otro producto» con la prenda ya elegida). */
  onOtherProduct: (saleLineId: string) => void
}

const units = (count: number) => `${count} ${count === 1 ? 'disponible' : 'disponibles'}`

function SizePicker({ line, quantity, selected, onPick }: {
  line: ExchangeableLine; quantity: number; selected: string | null; onPick: (variantId: string) => void
}) {
  const { colors } = sizeMatrix(line)
  return (
    <>
      {colors.map((color, index) => (
        <div key={color.colorName}>
          {index === 0 && <p className="pv-sx-sub">Mismo color</p>}
          {index === 1 && <p className="pv-sx-sub">Otros colores</p>}
          <div className="pv-sx-colorrow">
            <span className="pv-sx-colorname"><i style={{ background: color.colorHex ?? '#d9cdb8' }} aria-hidden="true" />{color.colorName}</span>
            <div className="pv-sx-sizes">
              {color.cells.map((cell) => {
                if (cell.current) {
                  return <span key={cell.sizeName} className="pv-sx-size is-current" aria-label={`Talla ${cell.sizeName}, ${color.colorName}: es la que tiene ahora`}><b>{cell.sizeName}</b><small>ahora</small></span>
                }
                const option: ExchangeOption | null = cell.option
                if (!option) {
                  return <span key={cell.sizeName} className="pv-sx-size is-none" aria-label={`Talla ${cell.sizeName}, ${color.colorName}: no existe`}><b>{cell.sizeName}</b></span>
                }
                const enough = option.stock >= Math.max(quantity, 1)
                const on = option.variantId === selected
                return (
                  <button
                    type="button" key={cell.sizeName} disabled={!enough} aria-pressed={on}
                    className={`pv-sx-size${on ? ' is-on' : ''}${option.stock <= 0 ? ' is-none' : ''}`}
                    aria-label={`Talla ${cell.sizeName}, ${color.colorName}, ${option.stock <= 0 ? 'agotada' : units(option.stock)}`}
                    title={option.price !== line.unitPrice ? `Precio actual ${formatNio(option.price)}` : undefined}
                    onClick={() => onPick(option.variantId)}
                  ><b>{cell.sizeName}</b><small>{option.stock}</small></button>
                )
              })}
            </div>
          </div>
        </div>
      ))}
    </>
  )
}

/**
 * Cambio de talla o color del mismo producto: una tarjeta con foto por prenda del recibo. Un toque la marca
 * como «regresa» y se despliegan las tallas y colores con su existencia; un toque en una talla la elige.
 */
export function SizeExchangePanel({ lookup, variants, choices, errors, busy, onChoose, onOtherProduct }: Props) {
  return (
    <section className="pv-sx" aria-label="Cambio de talla o color">
      <div className="pv-xp-steptitle"><i aria-hidden="true">1</i><strong>¿Qué prenda regresa?</strong><small>Tocá la prenda del recibo</small></div>
      <ul className="pv-sx-lines">
        {lookup.lines.map((line) => {
          const choice = choices[line.saleLineId]
          const quantity = choice?.quantity ?? 0
          const on = quantity > 0
          const finished = line.available === 0
          const photo = variants.find((variant) => variant.productId === line.productId)?.imageUrl ?? null
          const picked = choice?.newVariantId ? line.options.find((option) => option.variantId === choice.newVariantId) ?? null : null
          const lineError = errors[line.saleLineId] ?? (on && choice?.newVariantId ? choiceError(line, choice) : null)
          return (
            <li key={line.saleLineId} className={`pv-sx-card${on ? ' is-on' : ''}${finished ? ' is-done' : ''}`}>
              <div className="pv-sx-head">
                <button
                  type="button" role="checkbox" aria-checked={on} disabled={finished || busy} className="pv-sx-hit"
                  onClick={() => onChoose(line.saleLineId, { quantity: on ? 0 : 1, newVariantId: null })}
                >
                  <span className={`pv-sx-tog${on ? ' is-on' : ''}`} aria-hidden="true">{on && <Check size={16} strokeWidth={3} />}</span>
                  <PosThumb src={photo} name={line.productName} size="row" />
                  <span className="pv-sx-copy">
                    <b>{line.productName}</b>
                    <span>Talla {line.sizeName} · {line.colorName} · pagó {formatNio(line.unitPrice)}</span>
                    {finished && <small>Ya se cambió por completo.</small>}
                    {!finished && line.alreadyExchanged > 0 && <small>Ya se cambiaron {line.alreadyExchanged} de {line.quantity}.</small>}
                  </span>
                </button>
                {on && line.available > 1 ? (
                  <div className="pv-sx-stepper" role="group" aria-label={`Unidades que regresan de ${line.productName}`}>
                    <button type="button" aria-label="Menos" disabled={busy || quantity <= 1} onClick={() => onChoose(line.saleLineId, { quantity: quantity - 1 })}><Minus size={16} aria-hidden="true" /></button>
                    <output aria-live="polite">{quantity}</output>
                    <button type="button" aria-label="Más" disabled={busy || quantity >= line.available} onClick={() => onChoose(line.saleLineId, { quantity: quantity + 1 })}><Plus size={16} aria-hidden="true" /></button>
                  </div>
                ) : (
                  <span className="pv-pill">{quantity > 1 ? `${quantity} unidades` : '1 unidad'}</span>
                )}
              </div>

              {on && (
                <div className="pv-sx-body">
                  <div className="pv-sx-lbl">¿Qué se lleva? · mismo producto</div>
                  <SizePicker line={line} quantity={quantity} selected={choice?.newVariantId ?? null} onPick={(variantId) => onChoose(line.saleLineId, { newVariantId: variantId })} />
                  {picked && picked.price !== line.unitPrice && (
                    <p className="pv-hint">Hoy esa talla cuesta {formatNio(picked.price)}. Se mantiene lo pagado ({formatNio(line.unitPrice)}): no se cobra ni se devuelve dinero.</p>
                  )}
                  {lineError && <p className="pv-hint pv-warn" role="alert">{lineError}</p>}
                  <div className="pv-sx-other">
                    <button type="button" className="pv-btn pv-btn-secondary" disabled={busy} onClick={() => onOtherProduct(line.saleLineId)}>Elegir otro producto…</button>
                    <small>¿Se lleva algo distinto? Cambia a «Otro producto» con esta prenda ya elegida.</small>
                  </div>
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
