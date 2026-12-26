import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CashSlip } from '../admin/CashSlip'
import { slipFromSummary } from '../admin/cashSlipData'
import type { CashSummary, CashTotals, Sale, StoreSettings } from '../lib/apiTypes'
import { CashSummarySheet, Receipt } from './Receipt'

function printClosings(external: boolean, distribution: Partial<CashTotals> = {}) {
  const paid = external ? 980 : 900
  const summary: CashSummary = {
    session: {
      id: 's', registerId: 'r', registerName: 'Caja 1', openedByUserId: 'u', openedByName: 'Ana',
      openedAtUtc: '2026-12-19T15:00:00Z', closedAtUtc: '2026-12-19T21:00:00Z', closedByName: 'Ana',
      openingFloatNio: 100, openingFloatUsd: 0, countedCashNio: 100, countedCashUsd: 0, closingNotes: null,
      countedTransferNio: paid, countedTransferUsd: null, countedCardNio: null, countedCardUsd: null,
    },
    totals: {
      salesCount: 2, voidedCount: 0, voidedTotalNio: 0, reviewCount: 0,
      grossTotalNio: 1000, discountTotalNio: 100, netTotalNio: 900,
      cashNioTendered: 0, cashUsdTendered: 0, cashUsdEquivalentNio: 0, changeGivenNio: 0,
      cashTotalNio: 0, transferTotalNio: paid, cardTotalNio: 0,
      transferNioTendered: paid, transferUsdTendered: 0, transferUsdEquivalentNio: 0,
      cardNioTendered: 0, cardUsdTendered: 0, cardUsdEquivalentNio: 0, transfersByBank: [], byChannel: [],
      shippingCount: external ? 2 : 1, shippingTotalNio: external ? 80 : 0,
      internalDeliveryCount: 1, internalDeliveryTotalNio: 0,
      externalDeliveryCount: external ? 1 : 0, externalDeliveryTotalNio: external ? 80 : 0,
      ...distribution,
    },
    expectedCashNio: 100, expectedCashUsd: 0, differenceCashNio: 0, differenceCashUsd: 0,
    expectedTransferNio: paid, expectedTransferUsd: 0, differenceTransferNio: 0, differenceTransferUsd: null,
    expectedCardNio: 0, expectedCardUsd: 0, differenceCardNio: null, differenceCardUsd: null,
  }
  return [
    renderToStaticMarkup(<CashSummarySheet storeName="La Ganga" summary={summary} />),
    renderToStaticMarkup(<CashSlip data={slipFromSummary('La Ganga', summary)} />),
  ].map(html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '))
}

describe('cierre impreso del POS y de administración', () => {
  it('separa solo a externos e identifica una transferencia sin pedir efectivo', () => {
    for (const text of printClosings(true, {
      mainSalesNio: 540, mainTotalNio: 540, externalTotalNio: 360,
      externalPartners: [{
        partnerId: 'a', partnerName: 'Perfumes Ana', salesNio: 360, exchangeNio: 0,
        cashNio: 0, transferNio: 360, cardNio: 0, compensationNio: 0, totalNio: 360,
        movements: [{ saleNumber: 450, exchangeNumber: null, productName: 'Perfume', quantity: 1, discountNio: 40, netNio: 360 }],
      }],
    })) {
      expect(text).toContain('Ventas principales C$ 540.00')
      expect(text).toContain('Socios externos C$ 360.00')
      expect(text).toContain('Perfumes Ana Efectivo a separar C$ 0.00 Transferencias C$ 360.00')
      expect(text).toContain('V-000450 1 × Perfume · descuento C$ 40.00')
      expect(text).toContain('TOTAL VENDIDO C$ 900.00')
      expect(text).toContain('TOTAL DELIVERY C$ 80.00')
    }
  })

  it('mantiene el recibo del cliente idéntico sin exponer el socio', () => {
    const sale = {
      number: 'V-000450', createdAtUtc: '2026-12-19T16:00:00Z', channel: 'Store',
      subtotalNio: 400, discountNio: 40, totalNio: 360, changeNio: 0,
      lines: [{ variantId: 'v', productName: 'Perfume', quantity: 1, unitPrice: 400, lineTotalNio: 400 }],
      payments: [{ method: 'Transfer', currency: 'NIO', amount: 360 }],
    } as Sale
    const settings = { storeName: 'La Ganga' } as StoreSettings
    const internal = { ...sale, externalPartners: [{ partnerName: 'Perfumes Ana' }] }
    expect(renderToStaticMarkup(<Receipt sale={internal} settings={settings} />))
      .toBe(renderToStaticMarkup(<Receipt sale={sale} settings={settings} />))
  })

  it('separa los cobros de delivery de la mercadería', () => {
    for (const text of printClosings(true)) {
      expect(text).toContain('TOTAL VENDIDO C$ 900.00')
      expect(text).toContain('Delivery externo (1) C$ 80.00')
      expect(text).toContain('TOTAL DELIVERY C$ 80.00')
    }
  })

  it('imprime el interno gratuito y omite el externo cuando no hubo', () => {
    for (const text of printClosings(false)) {
      expect(text).toContain('Delivery interno (1) C$ 0.00')
      expect(text).not.toContain('Delivery externo')
      expect(text).not.toContain('Socios externos')
    }
  })
})
