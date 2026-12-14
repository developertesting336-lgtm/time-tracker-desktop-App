import { describe, expect, it } from 'vitest'
import {
  ANALYTICS_MAX_RANGE_DAYS,
  formatActivityScore,
  formatAnalyticsDuration,
  getAnalyticsDateRangeForPreset,
  getWorkloadStatusMeta,
  validateAnalyticsCustomRange
} from '../src/shared/analyticsUtils'

describe('analyticsUtils unit', () => {
  it('computes presets accurately', () => {
    const ref = new Date(2026, 3, 15, 12, 0, 0) // 2026-04-15
    expect(getAnalyticsDateRangeForPreset('7d', ref)).toEqual({
      from: '2026-04-09',
      to: '2026-04-15'
    })
    expect(getAnalyticsDateRangeForPreset('30d', ref)).toEqual({
      from: '2026-03-17',
      to: '2026-04-15'
    })
    expect(getAnalyticsDateRangeForPreset('this_month', ref)).toEqual({
      from: '2026-04-01',
      to: '2026-04-15'
    })
  })

  it('validates custom ranges up to 92 days', () => {
    expect(validateAnalyticsCustomRange('2026-04-01', '2026-04-10')).toEqual({ ok: true })
    expect(validateAnalyticsCustomRange('2026-04-10', '2026-04-01').ok).toBe(false)
    expect(validateAnalyticsCustomRange('', '2026-04-01').ok).toBe(false)
    const tooLong = validateAnalyticsCustomRange('2026-01-01', '2026-05-01')
    expect(tooLong.ok).toBe(false)
    if (!tooLong.ok) {
      expect(tooLong.error).toContain(String(ANALYTICS_MAX_RANGE_DAYS))
    }
  })

  it('formats durations, informational activity scores, and workload status', () => {
    expect(formatAnalyticsDuration(0)).toBe('0m')
    expect(formatAnalyticsDuration(30_000)).toBe('<1m')
    expect(formatAnalyticsDuration(45 * 60_000)).toBe('45m')
    expect(formatAnalyticsDuration(125 * 60_000)).toBe('2h 5m')

    expect(formatActivityScore(null)).toBe('No input data')
    expect(formatActivityScore(82)).toBe('82%')

    expect(getWorkloadStatusMeta('overloaded')).toEqual({ label: 'Overloaded', variant: 'danger' })
    expect(getWorkloadStatusMeta('normal')).toEqual({ label: 'Normal', variant: 'success' })
  })
})
