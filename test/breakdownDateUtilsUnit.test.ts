import { describe, expect, it } from 'vitest'
import {
  formatLocalYyyyMmDd,
  getBreakdownDateRangeForPreset,
  validateCustomDateRange
} from '../src/shared/breakdownDateUtils'

describe('breakdownDateUtils', () => {
  it('returns no params for All time preset', () => {
    expect(getBreakdownDateRangeForPreset('all', new Date(2026, 11, 10))).toEqual({})
  })

  it('computes today, 7d, 30d, and this_month presets in local time', () => {
    const dec10 = new Date(2026, 11, 10, 15, 30, 0)
    expect(formatLocalYyyyMmDd(dec10)).toBe('2026-12-10')
    expect(getBreakdownDateRangeForPreset('today', dec10)).toEqual({
      from: '2026-12-10',
      to: '2026-12-10'
    })
    expect(getBreakdownDateRangeForPreset('7d', dec10)).toEqual({
      from: '2026-12-04',
      to: '2026-12-10'
    })
    expect(getBreakdownDateRangeForPreset('30d', dec10)).toEqual({
      from: '2026-11-11',
      to: '2026-12-10'
    })
    expect(getBreakdownDateRangeForPreset('this_month', dec10)).toEqual({
      from: '2026-12-01',
      to: '2026-12-10'
    })

    // Month boundary (March 1 -> crosses Feb)
    const mar1 = new Date(2026, 2, 1, 9, 0, 0)
    expect(getBreakdownDateRangeForPreset('7d', mar1)).toEqual({
      from: '2026-02-23',
      to: '2026-03-01'
    })
    expect(getBreakdownDateRangeForPreset('this_month', mar1)).toEqual({
      from: '2026-03-01',
      to: '2026-03-01'
    })
  })

  it('validates custom date range including 366-day limit', () => {
    expect(validateCustomDateRange('', '2026-12-10').ok).toBe(false)
    expect(validateCustomDateRange('2026-12-10', '').ok).toBe(false)
    expect(validateCustomDateRange('2026-12-11', '2026-12-10')).toEqual({
      ok: false,
      error: 'Start date must be before or equal to end date.'
    })
    expect(validateCustomDateRange('2025-12-10', '2026-12-11')).toEqual({
      ok: false,
      error: 'Date range cannot exceed 366 days.'
    })
    expect(validateCustomDateRange('2025-12-10', '2026-12-10')).toEqual({ ok: true })
  })
})
