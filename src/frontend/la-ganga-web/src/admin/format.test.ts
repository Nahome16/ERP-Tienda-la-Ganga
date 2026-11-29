import { describe, expect, it } from 'vitest'
import { managuaDate } from './format'

describe('managuaDate', () => {
  it('convierte el instante a la fecha local de Managua', () => {
    expect(managuaDate('2026-11-30T01:30:00Z')).toBe('2026-11-29')
    expect(managuaDate('2026-11-30T06:00:00Z')).toBe('2026-11-30')
  })
})
