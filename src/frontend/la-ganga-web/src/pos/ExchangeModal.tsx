import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, CircleAlert, Printer, Repeat, Search } from 'lucide-react'
import type { CashSession, Exchange, ExchangeLookup, ExchangeResult, PosVariant } from '../lib/apiTypes'
import { formatNio } from '../lib/money'
import {
  autoReturnLineId, buildExchangeRequest, buildProductExchangeRequest, choiceError, emptyProductDraft, exchangeOptions, normalizeReceiptNumber,
  exchangeActionLabel, optionLabel, productExchangeState, windowText, type ExchangeChoices, type ProductExchangeDraft,
} from './exchange'
import { AuthorizationFields } from './Authorization'
import { approverReady, emptyApprover, type Approver } from './approver'
import { Modal } from './Modal'
import { errorMessage, posRequest } from './net'
import { newClientSaleId } from './sale'
import { ProductExchangePanel } from './ProductExchangePanel'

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
      setChoices({})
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
  const selectedCount = lookup ? lookup.lines.filter((line) => (choices[line.saleLineId]?.quantity ?? 0) > 0).length : 0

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
            <button type="button" className="pv-btn pv-btn-primary" onClick={() => { void confirm() }} disabled={busy || !online || selectedCount === 0 || (needsApproval && !approverReady(approver))}>
              <Repeat size={18} strokeWidth={1.75} aria-hidden="true" />{busy ? 'Registrando…' : 'Registrar cambio de talla'}
            </button>
          )}
        </>
      )}
    >
      {!online && <p className="pv-banner pv-banner-warn"><CircleAlert size={18} strokeWidth={1.75} aria-hidden="true" /><span>Sin conexión: los cambios necesitan conexión con el servidor para revisar el recibo y la existencia.</span></p>}

      <form className="pv-xch-search" onSubmit={(event) => { void search(event) }}>
        <label className="pv-field">
          <span>Número del recibo</span>
          <input
            data-autofocus inputMode="text" autoComplete="off" placeholder="V-000123" value={number}
            onChange={(event) => setNumber(event.target.value)} disabled={busy || !online}
          />
        </label>
        <button type="submit" className="pv-btn pv-btn-secondary" disabled={busy || !online}><Search size={18} strokeWidth={1.75} aria-hidden="true" />Buscar</button>
      </form>

      {error && <p className="pv-error" role="alert">{error}</p>}

      {lookup && (
        <div className="pv-xch">
          <div className="pv-xch-head">
            <div>
              <strong>{lookup.saleNumber}</strong> · {formatNio(lookup.totalNio)}
              <div className="pv-hint">{windowText(lookup)}</div>
            </div>
            {lookup.exchanges.length > 0 && <span className="pv-pill pv-pill-review">{lookup.exchanges.length} {lookup.exchanges.length === 1 ? 'cambio previo' : 'cambios previos'}</span>}
          </div>

          {lookup.blockedReason && <p className={lookup.canExchange ? 'pv-note' : 'pv-error'} role={lookup.canExchange ? undefined : 'alert'}>{lookup.blockedReason}</p>}

          {lookup.canExchange && (
            <>
              <div className="pv-seg pv-xch-mode" role="tablist" aria-label="Tipo de cambio">
                <button type="button" role="tab" aria-selected={mode === 'variant'} className={mode === 'variant' ? 'is-active' : undefined} onClick={() => { setMode('variant'); setErrors({}); clientId.current = newClientSaleId() }}>Misma prenda: talla o color</button>
                <button type="button" role="tab" aria-selected={mode === 'product'} className={mode === 'product' ? 'is-active' : undefined} onClick={() => { setMode('product'); setErrors({}); clientId.current = newClientSaleId() }}>Otro producto</button>
              </div>
              {mode === 'variant' ? (
                <>
                  <p className="pv-note">Marcá cuántas unidades regresan y qué talla o color se lleva. Se mantiene el precio pagado: no se cobra ni se devuelve dinero.</p>
                  <ul className="pv-xch-lines">
                {lookup.lines.map((line) => {
                  const choice = choices[line.saleLineId]
                  const options = exchangeOptions(line)
                  const quantity = choice?.quantity ?? 0
                  const lineError = errors[line.saleLineId] ?? (quantity > 0 ? choiceError(line, choice) : null)
                  const disabled = line.available === 0 || busy
                  return (
                    <li key={line.saleLineId} className={`pv-xch-line${quantity > 0 ? ' is-selected' : ''}`}>
                      <div className="pv-xch-info">
                        <b>{line.productName}</b>
                        <span>Talla {line.sizeName} · {line.colorName} · {formatNio(line.unitPrice)}</span>
                        <small>
                          Vendidas {line.quantity}
                          {line.alreadyExchanged > 0 ? ` · ya cambiadas ${line.alreadyExchanged}` : ''}
                          {' · '}disponibles para cambio {line.available}
                        </small>
                      </div>
                      <label className="pv-xch-qty">
                        <span>Regresan</span>
                        <select
                          value={quantity} disabled={disabled}
                          onChange={(event) => choose(line.saleLineId, { quantity: Number(event.target.value) })}
                        >
                          {Array.from({ length: line.available + 1 }, (_, value) => <option key={value} value={value}>{value}</option>)}
                        </select>
                      </label>
                      <label className="pv-xch-new">
                        <span>Se lleva</span>
                        <select
                          value={choice?.newVariantId ?? ''} disabled={disabled || quantity === 0}
                          onChange={(event) => choose(line.saleLineId, { newVariantId: event.target.value || null })}
                        >
                          <option value="">{options.length === 0 ? 'Sin otras tallas' : 'Elegir talla o color…'}</option>
                          {options.map((option) => (
                            <option key={option.variantId} value={option.variantId} disabled={option.stock < Math.max(quantity, 1)}>
                              {optionLabel(option)} — {option.stock > 0 ? `${option.stock} en existencia` : 'agotada'}
                              {option.price !== line.unitPrice ? ` (precio actual ${formatNio(option.price)})` : ''}
                            </option>
                          ))}
                        </select>
                      </label>
                      {lineError && <p className="pv-hint pv-warn pv-xch-err">{lineError}</p>}
                    </li>
                  )
                })}
                  </ul>
                </>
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
                  <label className="pv-field">
                    <span>Nota (opcional)</span>
                    <input value={note} maxLength={500} placeholder="Ej.: le quedó pequeña" onChange={(event) => setNote(event.target.value)} disabled={busy} />
                  </label>
                  {needsApproval && <AuthorizationFields value={approver} onChange={setApprover} action="este cambio de talla" disabled={busy} />}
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
