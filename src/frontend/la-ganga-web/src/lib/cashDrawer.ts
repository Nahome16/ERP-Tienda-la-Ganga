import type { CashSession } from './apiTypes'
import { round2 } from './money'

export type CashDrawerBreakdown = {
  openingNio: number
  openingUsd: number
  movementNio: number
  movementUsd: number
  expectedNio: number
  expectedUsd: number
}

/**
 * Separa el fondo de apertura del movimiento del turno. Solo el total esperado
 * se compara con el conteo físico; ninguno de estos cálculos altera las ventas.
 */
type CashDrawerSource = {
  session: Pick<CashSession, 'openingFloatNio' | 'openingFloatUsd'>
  expectedCashNio: number
  expectedCashUsd: number
}

export function cashDrawerBreakdown(summary: CashDrawerSource): CashDrawerBreakdown {
  const openingNio = summary.session.openingFloatNio
  const openingUsd = summary.session.openingFloatUsd
  return {
    openingNio,
    openingUsd,
    movementNio: round2(summary.expectedCashNio - openingNio),
    movementUsd: round2(summary.expectedCashUsd - openingUsd),
    expectedNio: summary.expectedCashNio,
    expectedUsd: summary.expectedCashUsd,
  }
}

type ConsolidatedCashDrawerSource = {
  sessions: { session: Pick<CashSession, 'openingFloatNio' | 'openingFloatUsd'> }[]
  expectedCashNio: number
  expectedCashUsd: number
}

export function consolidatedCashDrawerBreakdown(data: ConsolidatedCashDrawerSource): CashDrawerBreakdown {
  const openingNio = round2(data.sessions.reduce((sum, item) => sum + item.session.openingFloatNio, 0))
  const openingUsd = round2(data.sessions.reduce((sum, item) => sum + item.session.openingFloatUsd, 0))
  return {
    openingNio,
    openingUsd,
    movementNio: round2(data.expectedCashNio - openingNio),
    movementUsd: round2(data.expectedCashUsd - openingUsd),
    expectedNio: data.expectedCashNio,
    expectedUsd: data.expectedCashUsd,
  }
}
