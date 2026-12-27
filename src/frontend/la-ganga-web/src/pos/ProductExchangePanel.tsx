import { useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDownToLine, ArrowUpFromLine, Check, Landmark, Lock, Repeat, ScanBarcode, Search, ShieldCheck } from 'lucide-react'
import type { ExchangeLookup, PosVariant } from '../lib/apiTypes'
import { formatNio } from '../lib/money'
import { AuthorizationFields } from './Authorization'
import type { Approver } from './approver'
import { productExchangeState, returnableLines, type ProductExchangeDraft } from './exchange'
import { eligibleVariants, resolveScan } from './exchangeProducts'
import { parseAmount } from './payments'
import { ProductPickerModal } from './ProductPickerModal'
import { PosThumb } from './Thumb'

type Props = {
  lookup: ExchangeLookup
  variants: PosVariant[]
  banks: string[]
  value: ProductExchangeDraft
  onChange: (value: ProductExchangeDraft) => void
  busy: boolean
  /** El cajero necesita la autorización del administrador (y no puede cambiar el descuento reconocido). */
  needsApproval: boolean
  approver: Approver
  onApprover: (value: Approver) => void
  note: string
  onNote: (value: string) => void
  /** Avisa a la ventana de abajo que hay una subventana abierta (para que Esc cierre solo la de arriba). */
  onPickingChange: (picking: boolean) => void
}

const methodLabels = { Cash: 'Efectivo', Transfer: 'Transferencia', Card: 'Tarjeta' } as const

function StepTitle({ number, done, locked, title }: { number: number; done?: boolean; locked?: boolean; title: string }) {
  return (
    <div className={`pv-xp-steptitle${locked ? ' is-locked' : ''}`}>
      <i className={done ? 'is-done' : undefined} aria-hidden="true">{done ? <Check size={15} strokeWidth={2.6} /> : number}</i>
      <strong>{title}</strong>
    </div>
  )
}

/**
 * Cambio por otro producto en dos columnas: a la izquierda los pasos (prenda que regresa, producto que se
 * lleva, cómo se liquida) y a la derecha un resumen fijo con la diferencia y el botón de confirmar.
 */
export function ProductExchangePanel({
  lookup, variants, banks, value, onChange, busy, needsApproval, approver, onApprover, note, onNote, onPickingChange,
}: Props) {
  const [picking, setPicking] = useState<{ query: string } | null>(null)
  const [changingReturn, setChangingReturn] = useState(false)
  const [editingDiscount, setEditingDiscount] = useState(false)
  const [scanText, setScanText] = useState('')
  const [noteOpen, setNoteOpen] = useState(note.length > 0)

  const lines = returnableLines(lookup)
  const { line: selectedLine, target, amounts } = productExchangeState(lookup, variants, value)
  const cheaper = Boolean(selectedLine && target && target.price < selectedLine.unitPrice)
  const canOverride = !needsApproval
  const eligible = eligibleVariants(variants, selectedLine?.productId)

  function patch(next: Partial<ProductExchangeDraft>) {
    onChange({ ...value, ...next })
  }

  function openPicker(query = '') {
    setPicking({ query })
    onPickingChange(true)
  }

  function closePicker() {
    setPicking(null)
    onPickingChange(false)
  }

  function chooseTarget(variant: PosVariant) {
    patch({ newVariantId: variant.variantId, discountOverrideNio: null })
    setEditingDiscount(false)
    closePicker()
  }

  function scan() {
    const code = scanText.trim()
    if (!code || !selectedLine) return
    const hit = resolveScan(eligible, code, selectedLine.sizeName)
    setScanText('')
    if (hit) chooseTarget(hit)
    else openPicker(code)
  }

  const discountPct = selectedLine && amounts && selectedLine.unitPrice > 0 ? Math.round((amounts.discountPerUnitNio / selectedLine.unitPrice) * 100) : 0

  return (
    <div className="pv-xp-layout">
      <div className="pv-xp-main">
        {/* 1 · Prenda que regresa */}
        <section className="pv-xp-step" aria-label="Prenda que regresa">
          <StepTitle number={1} done={Boolean(selectedLine) && !changingReturn} title="Prenda que regresa" />
          {selectedLine && !changingReturn ? (
            <div className="pv-xp-card">
              <div className="pv-xp-cardcopy">
                <b>{selectedLine.productName}</b>
                <span>Talla {selectedLine.sizeName} · {selectedLine.colorName} · pagó {formatNio(selectedLine.unitPrice)}</span>
                {lines.length === 1 && <small>Elegida sola: es la única prenda que se puede cambiar de este recibo.</small>}
              </div>
              <span className="pv-pill">1 unidad</span>
              {lines.length > 1 && <button type="button" className="pv-xp-link" disabled={busy} onClick={() => setChangingReturn(true)}>Cambiar</button>}
            </div>
          ) : (
            <div className="pv-xp-return-grid">
              {lines.map((line) => (
                <button
                  key={line.saleLineId} type="button" disabled={busy}
                  className={`pv-xp-return${value.saleLineId === line.saleLineId ? ' is-selected' : ''}`}
                  onClick={() => { patch({ saleLineId: line.saleLineId, newVariantId: null, discountOverrideNio: null }); setChangingReturn(false); setEditingDiscount(false) }}
                >
                  <b>{line.productName}</b>
                  <span>Talla {line.sizeName} · {line.colorName}</span>
                  <small>{formatNio(line.unitPrice)} · {line.available} {line.available === 1 ? 'disponible' : 'disponibles'} para cambio</small>
                </button>
              ))}
              {lines.length === 0 && <p className="pv-empty-inline">Este recibo ya no tiene prendas disponibles para cambio.</p>}
            </div>
          )}
        </section>

        {/* 2 · Producto que se lleva */}
        <section className="pv-xp-step" aria-label="Producto que se lleva">
          <StepTitle number={2} done={Boolean(target)} locked={!selectedLine} title="Producto que se lleva" />
          {!selectedLine && (
            <div className="pv-xp-locked"><Lock size={18} strokeWidth={1.75} aria-hidden="true" />Primero elegí la prenda que regresa.</div>
          )}
          {selectedLine && !target && (
            <div className="pv-xp-pick">
              <button type="button" className="pv-xp-pickbtn" disabled={busy} onClick={() => openPicker()}>
                <span className="pv-xp-pickicons" aria-hidden="true"><Search size={26} strokeWidth={1.75} /><ScanBarcode size={26} strokeWidth={1.75} /></span>
                <strong>Buscar producto o escanear etiqueta</strong>
                <small>Se abre una ventana con fotos, tallas y existencias. Te mostramos primero lo que hay en talla {selectedLine.sizeName}, la misma de la prenda que regresa.</small>
              </button>
              <label className="pv-xp-scan">
                <ScanBarcode size={18} strokeWidth={1.75} aria-hidden="true" />
                <input
                  value={scanText} disabled={busy} autoComplete="off" aria-label="Escanear etiqueta del producto nuevo"
                  placeholder="O escaneá la etiqueta aquí"
                  onChange={(event) => setScanText(event.target.value)}
                  onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); scan() } }}
                />
              </label>
            </div>
          )}
          {selectedLine && target && (
            <div className="pv-xp-card">
              <PosThumb src={target.imageUrl} name={target.productName} size="row" />
              <div className="pv-xp-cardcopy">
                <b>{target.productName}</b>
                <span>{[target.brandName, target.categoryName].filter(Boolean).join(' · ')}</span>
                <span className="pv-xp-chips">
                  <em>Talla {target.sizeName}</em><em>{target.colorName}</em><em className="is-ok">{target.stock} {target.stock === 1 ? 'disponible' : 'disponibles'}</em>
                </span>
              </div>
              <strong className="pv-xp-price">{formatNio(target.price)}</strong>
              <button type="button" className="pv-xp-link" disabled={busy} onClick={() => openPicker()}>Cambiar</button>
            </div>
          )}
        </section>

        {/* 3 · Liquidar la diferencia */}
        <section className={`pv-xp-step pv-xp-settle${amounts ? (amounts.differenceNio < 0 ? ' is-refund' : amounts.differenceNio > 0 ? ' is-charge' : ' is-even') : ' is-off'}`} aria-label="Liquidar la diferencia">
          <StepTitle number={3} locked={!amounts} title="Liquidar la diferencia" />
          {!amounts && <div className="pv-xp-locked"><Lock size={18} strokeWidth={1.75} aria-hidden="true" />Se activa al elegir el producto. Aquí verás si el cliente paga o si se le devuelve dinero.</div>}
          {amounts && selectedLine && (
            <>
              {cheaper && (amounts.discountPerUnitNio > 0 || canOverride) && (
                <div className="pv-xp-discount">
                  <div className="pv-xp-discount-copy">
                    {amounts.discountPerUnitNio > 0 ? (
                      <>
                        <b>{value.discountOverrideNio === null ? `Esta venta tuvo ${discountPct}% de descuento` : 'Descuento indicado por el administrador'}</b>
                        <span>La prenda se pagó a {formatNio(amounts.returnedCreditNio)}: ese es el valor que se reconoce{value.discountOverrideNio === null ? '. Sale del recibo.' : '.'}</span>
                      </>
                    ) : (
                      <span>Se reconoce el precio completo de la prenda ({formatNio(amounts.returnedCreditNio)}).</span>
                    )}
                  </div>
                  {canOverride && !editingDiscount && <button type="button" className="pv-xp-link" disabled={busy} onClick={() => setEditingDiscount(true)}>Cambiar valor</button>}
                  {canOverride && editingDiscount && (
                    <div className="pv-xp-discount-edit">
                      <label className="pv-field">
                        <span>Descuento de esta pieza (C$)</span>
                        <input
                          inputMode="decimal" disabled={busy} placeholder="C$ 0.00"
                          value={value.discountOverrideNio === null ? String(amounts.discountPerUnitNio || '') : String(value.discountOverrideNio || '')}
                          onChange={(event) => patch({ discountOverrideNio: parseAmount(event.target.value) })}
                        />
                      </label>
                      <button type="button" className="pv-xp-link" onClick={() => { patch({ discountOverrideNio: null }); setEditingDiscount(false) }}>Usar el del recibo</button>
                    </div>
                  )}
                </div>
              )}

              <div className="pv-xp-diff" role="status">
                <span className="pv-xp-diff-ico" aria-hidden="true">
                  {amounts.differenceNio > 0 ? <ArrowDownToLine size={22} /> : amounts.differenceNio < 0 ? <ArrowUpFromLine size={22} /> : <Repeat size={22} />}
                </span>
                <span className="pv-xp-diff-copy">
                  <b>{amounts.differenceNio > 0 ? 'El cliente paga' : amounts.differenceNio < 0 ? 'Se devuelve al cliente' : 'Sin diferencia'}</b>
                  <small>{amounts.differenceNio === 0 ? 'Mismo valor: no se mueve dinero.' : `Nuevo ${formatNio(amounts.newTotalNio)} − crédito ${formatNio(amounts.returnedCreditNio)}`}</small>
                </span>
                {amounts.differenceNio !== 0 && <strong>{formatNio(Math.abs(amounts.differenceNio))}</strong>}
              </div>

              {amounts.differenceNio !== 0 && (
                <>
                  <div className="pv-xp-methodlabel" id="pv-xp-method">{amounts.differenceNio > 0 ? '¿Cómo paga la diferencia?' : '¿Cómo se devuelve?'}</div>
                  <div className="pv-seg pv-xp-methods" role="group" aria-labelledby="pv-xp-method">
                    {(['Cash', 'Transfer', 'Card'] as const).map((method) => (
                      <button
                        type="button" key={method} disabled={busy} aria-pressed={value.settlementMethod === method}
                        className={value.settlementMethod === method ? 'is-active' : undefined}
                        onClick={() => patch({ settlementMethod: method, settlementBank: method === 'Transfer' ? value.settlementBank : null })}
                      >{methodLabels[method]}</button>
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
              {amounts.differenceNio < 0 && (
                <p className="pv-banner pv-banner-warn"><Landmark size={18} strokeWidth={1.75} aria-hidden="true" /><span>La devolución sale de la caja de hoy y queda como salida en el cierre.</span></p>
              )}
            </>
          )}
        </section>
      </div>

      {/* Resumen fijo */}
      <aside className="pv-xp-side" aria-label="Resumen del cambio">
        <h3>Resumen del cambio</h3>
        <div className="pv-xp-line"><span><b>Devuelve</b><small>{selectedLine ? `${selectedLine.productName} · ${selectedLine.sizeName} · ${selectedLine.colorName}` : 'Falta elegir la prenda'}</small></span><b>{selectedLine ? formatNio(selectedLine.unitPrice) : '—'}</b></div>
        {amounts && amounts.discountPerUnitNio > 0 && selectedLine && (
          <>
            <div className="pv-xp-line is-sub"><span>Descuento de la venta ({discountPct}%)</span><b className="is-neg">−{formatNio(amounts.discountPerUnitNio)}</b></div>
            <div className="pv-xp-line"><span><b>Crédito reconocido</b></span><b>−{formatNio(amounts.returnedCreditNio)}</b></div>
          </>
        )}
        {(!amounts || amounts.discountPerUnitNio === 0) && amounts && <div className="pv-xp-line is-sub"><span>Crédito reconocido</span><b>−{formatNio(amounts.returnedCreditNio)}</b></div>}
        <hr />
        <div className="pv-xp-line"><span><b>Se lleva</b><small>{target ? `${target.productName} · ${target.sizeName} · ${target.colorName}` : 'Falta elegir el producto'}</small></span><b>{target ? formatNio(target.price) : '—'}</b></div>
        <hr />
        <div className="pv-xp-line is-total">
          <b>{amounts ? (amounts.differenceNio > 0 ? 'Cliente paga' : amounts.differenceNio < 0 ? 'Devolver al cliente' : 'Diferencia') : 'Diferencia'}</b>
          <b className="pv-xp-total">{amounts ? (amounts.differenceNio === 0 ? 'C$ 0.00' : formatNio(Math.abs(amounts.differenceNio))) : '—'}</b>
        </div>

        {needsApproval
          ? <AuthorizationFields value={approver} onChange={onApprover} action="este cambio por otro producto" disabled={busy} />
          : <span className="pv-xp-noauth"><ShieldCheck size={15} strokeWidth={2} aria-hidden="true" />No necesita autorización</span>}

        {noteOpen ? (
          <label className="pv-field">
            <span>Nota (opcional)</span>
            <input value={note} maxLength={500} placeholder="Ej.: no le gustó el estilo" onChange={(event) => onNote(event.target.value)} disabled={busy} />
          </label>
        ) : (
          <button type="button" className="pv-xp-link pv-xp-notebtn" onClick={() => setNoteOpen(true)}>+ Agregar nota (opcional)</button>
        )}

      </aside>

      {picking && selectedLine && createPortal(
        <ProductPickerModal
          variants={variants} returning={selectedLine} currentVariantId={value.newVariantId} initialQuery={picking.query}
          onPick={chooseTarget} onClose={closePicker}
        />,
        // Dentro de la página del POS (no del <body>) para heredar sus variables y estilos.
        document.querySelector<HTMLElement>('.pv-page') ?? document.body,
      )}
    </div>
  )
}
