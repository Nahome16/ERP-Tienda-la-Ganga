import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, CircleAlert, Printer, Repeat, Search } from 'lucide-react'
import type { CashSession, Exchange, ExchangeLookup, ExchangeResult, PosVariant } from '../lib/apiTypes'
import { formatNio } from '../lib/money'
import {
  autoReturnLineId, buildExchangeRequest, buildProductExchangeRequest, changeLabel, emptyProductDraft, exchangeActionLabel, normalizeReceiptNumber,
  productExchangeState, sizeExchangeActionLabel, sizeExchangeBlocker, sizeExchangePairs, windowText, type ExchangeChoices, type ProductExchangeDraft,
} from './exchange'
import { AuthorizationFields } from './Authorization'
import { approverReady, emptyApprover, type Approver } from './approver'
import { Modal } from './Modal'
import { errorMessage, posRequest } from './net'
import { newClientSaleId } from './sale'
import { ProductExchangePanel } from './ProductExchangePanel'
import { SizeExchangePanel } from './SizeExchangePanel'

type Props = {
  session: CashSession
  online: boolean
  /** El cajero necesita la autorización del administrador para registrar el cambio. */
  needsApproval: boolean
  onPrint: (exchange: Exchange) => void
  onDone: (exchange: Exchange) => void
  onClose: () => void
  /** Recibo ya elegido (desde «Ventas de esta caja»): se busca solo al abrir. */
  initialNumber?: string
  variants: PosVariant[]
  banks: string[]
}

/**
 * Cambios vinculados al recibo: conserva el flujo principal de talla/color y
 * permite cambiar por otro producto liquidando solo la diferencia en la caja actual.
 */
export function ExchangeModal({ session, online, needsApproval, onPrint, onDone, onClose, initialNumber, variants, banks }: Props) {
  const [approver, setApprover] = useState<Approver>(emptyApprover)
  const [number, setNumber] = useState(initialNumber ?? '')
  const [lookup, setLookup] = useState<ExchangeLookup | null>(null)
  const [choices, setChoices] = useState<ExchangeChoices>({})
  const [note, setNote] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<Exchange | null>(null)
  const [mode, setMode] = useState<'variant' | 'product'>('variant')
  const [productDraft, setProductDraft] = useState<ProductExchangeDraft>(() => emptyProductDraft())
  // Con la subventana de productos abierta, Esc y el fondo cierran solo esa y no esta ventana.
  const [picking, setPicking] = useState(false)
  // El buscador del recibo se pliega en una barra cuando ya hay uno cargado.
  const [changingReceipt, setChangingReceipt] = useState(false)
  const [noteOpen, setNoteOpen] = useState(false)
  // Un mismo identificador mientras no cambie lo elegido: si la red falla y se reintenta, el servidor no lo duplica.
  const clientId = useRef(newClientSaleId())

  async function search(event: FormEvent) {
    event.preventDefault()
    await lookupNumber(number)
  }

  async function lookupNumber(value: string) {
    const digits = normalizeReceiptNumber(value)
    if (!digits) {
      setError('Escribí el número del recibo (por ejemplo V-000123).')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await posRequest<ExchangeLookup>(`/api/v1/exchanges/lookup?number=${encodeURIComponent(digits)}`)
      setLookup(result)
      setChangingReceipt(false)
      // Si el recibo tiene una sola prenda cambiable, ya viene marcada.
      const only = autoReturnLineId(result)
      setChoices(only ? { [only]: { quantity: 1, newVariantId: null } } : {})
      // Si el recibo tiene una sola prenda cambiable, se elige sola.
      setProductDraft(emptyProductDraft(autoReturnLineId(result)))
      setErrors({})
      clientId.current = newClientSaleId()
    } catch (caught) {
      setLookup(null)
      setError(errorMessage(caught, 'No fue posible buscar el recibo.'))
    } finally {
      setBusy(false)
    }
  }

  // Abierto desde una venta: busca ese recibo de una vez.
  const searchedInitial = useRef(false)
  useEffect(() => {
    if (!initialNumber || searchedInitial.current || !online) return
    searchedInitial.current = true
    void lookupNumber(initialNumber)
  })

  function choose(saleLineId: string, patch: Partial<{ quantity: number; newVariantId: string | null }>) {
    setChoices((current) => {
      const previous = current[saleLineId] ?? { quantity: 0, newVariantId: null }
      return { ...current, [saleLineId]: { ...previous, ...patch } }
    })
    setErrors((current) => {
      const next = { ...current }
      delete next[saleLineId]
      delete next.form
      return next
    })
    clientId.current = newClientSaleId()
  }

  async function confirm() {
    if (!lookup) return
    const variantBuilt = mode === 'variant'
      ? buildExchangeRequest(lookup, choices, { clientExchangeId: clientId.current, cashSessionId: session.id, note })
      : null
    const productBuilt = mode === 'product'
      ? buildProductExchangeRequest(lookup, variants, productDraft, { clientExchangeId: clientId.current, cashSessionId: session.id, note })
      : null
    const request = variantBuilt?.request ?? productBuilt?.request ?? null
    if (!request) {
      if (variantBuilt) setErrors(variantBuilt.errors ?? {})
      else setErrors({ form: productBuilt?.error ?? 'Completá el cambio.' })
      return
    }
    setBusy(true)
    setError(null)
    try {
      const body = needsApproval
        ? { ...request, approverUsername: approver.username.trim(), approverPassword: approver.password }
        : request
      const result = await posRequest<ExchangeResult>('/api/v1/exchanges', { method: 'POST', body })
      setDone(result.exchange)
      onDone(result.exchange)
      onPrint(result.exchange)
    } catch (caught) {
      setError(errorMessage(caught, 'No fue posible registrar el cambio.'))
      setApprover((current) => ({ ...current, password: '' }))
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    const units = done.lines.reduce((sum, line) => sum + line.quantity, 0)
    return (
      <Modal
        title="Cambio registrado"
        size="md"
        onClose={onClose}
        footer={(
          <>
            <button type="button" className="pv-btn pv-btn-secondary" onClick={() => onPrint(done)}><Printer size={18} strokeWidth={1.75} aria-hidden="true" />Imprimir comprobante</button>
            <button type="button" className="pv-btn pv-btn-primary" data-autofocus onClick={onClose}>Listo</button>
          </>
        )}
      >
        <p className="pv-confirm-big"><strong>{done.number}</strong> · {units} {units === 1 ? 'prenda cambiada' : 'prendas cambiadas'} del recibo {done.saleNumber}.</p>
        <ul className="pv-xch-done">
          {done.lines.map((line, index) => (
            <li key={`${line.returnedBarcode}-${line.newBarcode}-${index}`}>
              <b>{line.quantity} × {line.productName}</b>
              <span>{line.returnedSizeName} · {line.returnedColorName} <ArrowRight size={14} strokeWidth={2} aria-label="por" /> {line.newProductName} · {line.newSizeName} · {line.newColorName}</span>
            </li>
          ))}
        </ul>
        {done.kind === 'Product' && (
          <p className={`pv-banner ${done.differenceNio < 0 ? 'pv-banner-warn' : 'pv-banner-ok'}`}>
            <span>{done.differenceNio > 0 ? `Diferencia cobrada: ${formatNio(done.differenceNio)}.` : done.differenceNio < 0 ? `Diferencia devuelta: ${formatNio(Math.abs(done.differenceNio))}.` : 'Cambio sin diferencia de dinero.'}</span>
          </p>
        )}
        <p className="pv-note">El inventario ya se actualizó: la prenda devuelta volvió a existencia y la nueva salió. Entregá el comprobante junto con el recibo original.</p>
      </Modal>
    )
  }

  const productState = lookup ? productExchangeState(lookup, variants, productDraft) : null
  // Lo que falta para registrar el cambio por otro producto (se muestra junto al botón).
  const productBlocker = !online
    ? 'Sin conexión: el cambio necesita conexión con el servidor.'
    : productState?.blocker ?? (needsApproval && !approverReady(approver) ? 'Falta la autorización del administrador.' : null)
  const sizePairs = lookup ? sizeExchangePairs(lookup, choices) : []
  // Lo que falta elegir (o la conexión) reemplaza al resumen; la autorización se avisa aparte para no esconderlo.
  const sizeSelectionBlocker = !online
    ? 'Sin conexión: el cambio necesita conexión con el servidor.'
    : (lookup ? sizeExchangeBlocker(lookup, choices) : null)
  const sizeApprovalMissing = needsApproval && !approverReady(approver)
  const sizeSummary = sizePairs.length === 1 && sizePairs[0].option ? changeLabel(sizePairs[0].line, sizePairs[0].option) : null
  const showSearch = !lookup || changingReceipt

  function otherProduct(saleLineId: string) {
    setMode('product')
    setProductDraft(emptyProductDraft(saleLineId))
    setErrors({})
    clientId.current = newClientSaleId()
  }

  return (
    <Modal
      title="Cambios con recibo"
      size="lg"
      onClose={onClose}
      locked={busy || picking}
      footer={(
        <>
          <button type="button" className="pv-btn pv-btn-secondary" onClick={onClose} disabled={busy}>Cancelar</button>
          {lookup?.canExchange && mode === 'product' && (
            <>
              {productBlocker && <span className="pv-confirm-text pv-xp-why" role="status">{productBlocker}</span>}
              <button type="button" className="pv-btn pv-btn-primary" onClick={() => { void confirm() }} disabled={busy || productBlocker !== null}>
                <Repeat size={18} strokeWidth={1.75} aria-hidden="true" />
                {busy ? 'Registrando…' : productState?.amounts ? exchangeActionLabel(productState.amounts.differenceNio) : 'Registrar cambio'}
              </button>
            </>
          )}
          {lookup?.canExchange && mode === 'variant' && (
            <>
              <span className="pv-confirm-text pv-xp-why" role="status">
                {sizeSelectionBlocker ?? (
                  sizePairs.length === 1 && sizeSummary
                    ? <><b>{sizePairs[0].line.productName}</b>: {sizeSummary.fromFull} → {sizeSummary.toFull} · <span className="pv-sx-ok">No se mueve dinero</span></>
                    : <><b>{sizePairs.length} prendas</b> · <span className="pv-sx-ok">No se mueve dinero</span> (se mantiene lo pagado)</>
                )}
                {!sizeSelectionBlocker && sizeApprovalMissing && <small className="pv-sx-need">Falta la autorización del administrador.</small>}
              </span>
              <button type="button" className="pv-btn pv-btn-primary" onClick={() => { void confirm() }} disabled={busy || sizeSelectionBlocker !== null || sizeApprovalMissing}>
                <Repeat size={18} strokeWidth={1.75} aria-hidden="true" />{busy ? 'Registrando…' : sizeExchangeActionLabel(sizePairs)}
              </button>
            </>
          )}
        </>
      )}
    >
      {!online && <p className="pv-banner pv-banner-warn"><CircleAlert size={18} strokeWidth={1.75} aria-hidden="true" /><span>Sin conexión: los cambios necesitan conexión con el servidor para revisar el recibo y la existencia.</span></p>}

      {showSearch && (
        <form className="pv-xch-search" onSubmit={(event) => { void search(event) }}>
          <label className="pv-field">
            <span>Número del recibo</span>
            <input
              data-autofocus inputMode="text" autoComplete="off" placeholder="V-000123" value={number}
              onChange={(event) => setNumber(event.target.value)} disabled={busy || !online}
            />
          </label>
          <button type="submit" className="pv-btn pv-btn-secondary" disabled={busy || !online}><Search size={18} strokeWidth={1.75} aria-hidden="true" />Buscar</button>
          {lookup && <button type="button" className="pv-xp-link" onClick={() => setChangingReceipt(false)}>Volver a {lookup.saleNumber}</button>}
        </form>
      )}

      {error && <p className="pv-error" role="alert">{error}</p>}

      {lookup && (
        <div className="pv-xch">
          {!showSearch && (
            <div className="pv-xch-head pv-sx-receipt">
              <div>
                <strong>{lookup.saleNumber}</strong> · {formatNio(lookup.totalNio)}
                <div className="pv-hint">{windowText(lookup)}</div>
              </div>
              {lookup.exchanges.length > 0 && <span className="pv-pill pv-pill-review">{lookup.exchanges.length} {lookup.exchanges.length === 1 ? 'cambio previo' : 'cambios previos'}</span>}
              <button type="button" className="pv-xp-link" disabled={busy} onClick={() => setChangingReceipt(true)}>Cambiar recibo</button>
            </div>
          )}

          {lookup.blockedReason && <p className={lookup.canExchange ? 'pv-note' : 'pv-error'} role={lookup.canExchange ? undefined : 'alert'}>{lookup.blockedReason}</p>}

          {lookup.canExchange && (
            <>
              <div className="pv-seg pv-xch-mode" role="tablist" aria-label="Tipo de cambio">
                <button type="button" role="tab" aria-selected={mode === 'variant'} className={mode === 'variant' ? 'is-active' : undefined} onClick={() => { setMode('variant'); setErrors({}); clientId.current = newClientSaleId() }}>Talla o color</button>
                <button type="button" role="tab" aria-selected={mode === 'product'} className={mode === 'product' ? 'is-active' : undefined} onClick={() => { setMode('product'); setErrors({}); clientId.current = newClientSaleId() }}>Otro producto</button>
              </div>
              {mode === 'variant' ? (
                <SizeExchangePanel
                  lookup={lookup} variants={variants} choices={choices} errors={errors} busy={busy}
                  onChoose={choose} onOtherProduct={otherProduct}
                />
              ) : (
                <ProductExchangePanel
                  lookup={lookup} variants={variants} banks={banks} value={productDraft} busy={busy}
                  onChange={(next) => { setProductDraft(next); setErrors({}); clientId.current = newClientSaleId() }}
                  needsApproval={needsApproval} approver={approver} onApprover={setApprover}
                  note={note} onNote={setNote} onPickingChange={setPicking}
                />
              )}
              {mode === 'variant' && (
                <>
                  {noteOpen || note ? (
                    <label className="pv-field">
                      <span>Nota (opcional)</span>
                      <input value={note} maxLength={500} placeholder="Ej.: le quedó pequeña" onChange={(event) => setNote(event.target.value)} disabled={busy} />
                    </label>
                  ) : (
                    <button type="button" className="pv-xp-link pv-xp-notebtn" onClick={() => setNoteOpen(true)}>+ Agregar nota (opcional)</button>
                  )}
                  {needsApproval && sizePairs.length > 0 && <AuthorizationFields value={approver} onChange={setApprover} action="este cambio de talla o color" disabled={busy} />}
                </>
              )}
              {errors.form && <p className="pv-error" role="alert">{errors.form}</p>}
            </>
          )}
        </div>
      )}
    </Modal>
  )
}
