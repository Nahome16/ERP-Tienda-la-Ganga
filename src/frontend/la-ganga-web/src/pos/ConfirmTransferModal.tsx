import { useState } from 'react'
import type { Sale, SalePayment } from '../lib/apiTypes'
import { formatNio, formatUsd } from '../lib/money'
import { Modal } from './Modal'
import { errorMessage, posRequest } from './net'

export function ConfirmTransferModal({ sale, payment, banks, onClose, onConfirmed }: {
  sale: Sale
  payment: SalePayment
  banks: string[]
  onClose: () => void
  onConfirmed: (sale: Sale) => void
}) {
  const [bank, setBank] = useState(payment.bank ?? banks[0] ?? '')
  const [reference, setReference] = useState(payment.reference ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const valid = bank.trim().length > 0 && bank.trim().length <= 100 && reference.trim().length <= 100

  async function confirm() {
    if (!valid || !payment.id) return
    setSaving(true)
    setError(null)
    try {
      const updated = await posRequest<Sale>(`/api/v1/sales/${sale.id}/transfers/${payment.id}`, {
        method: 'PUT',
        body: { bank: bank.trim(), reference: reference.trim() || null },
      })
      onConfirmed(updated)
    } catch (caught) {
      setError(errorMessage(caught, 'No fue posible confirmar el banco de la transferencia.'))
      setSaving(false)
    }
  }

  return (
    <Modal
      title="Confirmar transferencia"
      size="sm"
      onClose={onClose}
      locked={saving}
      footer={(
        <>
          <button type="button" className="pv-btn pv-btn-secondary" onClick={onClose} disabled={saving}>Cancelar</button>
          <button type="button" className="pv-btn pv-btn-primary" onClick={() => { void confirm() }} disabled={!valid || !payment.id || saving}>
            {saving ? 'Guardando…' : 'Confirmar banco'}
          </button>
        </>
      )}
    >
      <div className="pv-confirm-transfer">
        <p className="pv-note">
          Venta <strong>{sale.number}</strong> · transferencia de{' '}
          <strong>{payment.currency === 'USD' ? formatUsd(payment.amount) : formatNio(payment.amount)}</strong>.
          Solo se actualizará el banco y la referencia; el monto no cambia.
        </p>
        <label className="pv-field">
          <span>Banco</span>
          {banks.length > 0 ? (
            <select value={bank} onChange={(event) => setBank(event.target.value)} data-autofocus>
              <option value="">Elegí el banco</option>
              {banks.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          ) : (
            <input value={bank} maxLength={100} onChange={(event) => setBank(event.target.value)} placeholder="Nombre del banco" data-autofocus />
          )}
        </label>
        <label className="pv-field">
          <span>Referencia (opcional)</span>
          <input value={reference} maxLength={100} onChange={(event) => setReference(event.target.value)} placeholder="Número o referencia" />
        </label>
        {error && <p className="pv-error" role="alert">{error}</p>}
      </div>
    </Modal>
  )
}
