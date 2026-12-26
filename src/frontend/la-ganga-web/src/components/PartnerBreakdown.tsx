import type { CashTotals, PartnerClosing } from '../lib/apiTypes'
import { formatNio } from '../lib/money'
import './partnerBreakdown.css'

function Amount({ label, value, strong = false }: { label: string; value: number; strong?: boolean }) {
  return <div className={strong ? 'partner-amount partner-strong' : 'partner-amount'}><span>{label}</span><span>{formatNio(value)}</span></div>
}

function Movements({ partner }: { partner: PartnerClosing }) {
  return partner.movements.map((row, index) => {
    const invoice = 'V-' + String(row.saleNumber).padStart(6, '0')
    const exchange = row.exchangeNumber == null ? '' : ' · CT-' + String(row.exchangeNumber).padStart(6, '0')
    const discount = row.discountNio ? ' · descuento ' + formatNio(row.discountNio) : ''
    return (
      <div className="partner-movement" key={index}>
        <div>{invoice}{exchange}</div>
        <Amount label={`${row.quantity} × ${row.productName}${discount}`} value={row.netNio} />
      </div>
    )
  })
}

export function PartnerBreakdown({ totals, print = false }: { totals: CashTotals; print?: boolean }) {
  const partners = totals.externalPartners
  if (!partners?.length) return null
  const main = totals.mainSalesNio ?? 0
  const mainTotal = totals.mainTotalNio ?? main
  return (
    <section className="partner-closing" aria-label="Distribución del cierre">
      <div className="partner-summary">
        <Amount label="Ventas principales" value={main} strong />
        {mainTotal !== main && <>
          <Amount label="Cambios de la tienda" value={mainTotal - main} />
          <Amount label="Total principal" value={mainTotal} strong />
        </>}
        <Amount label="Socios externos" value={totals.externalTotalNio ?? 0} strong />
      </div>
      <p>Contá todo junto. Separá solo el efectivo después del cuadre. Importes equivalentes en C$.</p>
      {partners.map(partner => (
        <div className="partner-part" key={partner.partnerId}>
          <strong>{partner.partnerName}</strong>
          <Amount label={partner.cashNio < 0 ? 'Efectivo devuelto (neto)' : 'Efectivo a separar'} value={partner.cashNio} strong />
          {partner.transferNio !== 0 && <Amount label="Transferencias" value={partner.transferNio} />}
          {partner.cardNio !== 0 && <Amount label="Tarjeta" value={partner.cardNio} />}
          {partner.compensationNio !== 0 && <Amount label="Compensación por cambio" value={partner.compensationNio} />}
          <Amount label={partner.totalNio < 0 ? 'Saldo a recuperar' : 'Total del socio'} value={partner.totalNio} strong />
          {print ? <Movements partner={partner} /> : (
            <details>
              <summary>Ver facturas y cambios</summary>
              <Movements partner={partner} />
            </details>
          )}
        </div>
      ))}
    </section>
  )
}
