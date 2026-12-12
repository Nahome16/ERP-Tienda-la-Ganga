import { describe, expect, it } from 'vitest'
import { businessDate } from './format'

describe('businessDate', () => {
  it('cambia de fecha en la medianoche de Managua', () => {
    expect(businessDate('2026-12-12T05:59:59Z')).toBe('2026-12-11')
    expect(businessDate('2026-12-12T06:00:00Z')).toBe('2026-12-12')
  })
})
