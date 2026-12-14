import { describe, expect, it } from 'vitest'
import {
  ANALYTICS_MAX_RANGE_DAYS,
  MAX_COMPARE_USERS,
  addCompareSelection,
  filterCompareCandidates,
  formatActivityScore,
  formatAnalyticsDuration,
  getAnalyticsDateRangeForPreset,
  getNextHighlightIndex,
  getWorkloadStatusMeta,
  removeCompareSelection,
  validateAnalyticsCustomRange,
  type CompareUserOption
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

  it('filters compare candidates, enforces max 10, removes selections, and computes keyboard highlight', () => {
    const all: CompareUserOption[] = Array.from({ length: 15 }, (_, i) => ({
      user_id: `u-${i}`,
      user_name: `User ${i}`,
      user_email: `u${i}@example.com`
    }))

    // Excludes already selected and caps at 10 for empty search
    const filtered10 = filterCompareCandidates(all, ['u-0', 'u-2'], 10)
    expect(filtered10).toHaveLength(10)
    expect(filtered10.some((u) => u.user_id === 'u-0' || u.user_id === 'u-2')).toBe(false)

    // Non-empty search cap (e.g. 15)
    const filtered15 = filterCompareCandidates(all, ['u-1'], 15)
    expect(filtered15).toHaveLength(14)

    // Add up to MAX_COMPARE_USERS (10) without duplicates
    let selected: CompareUserOption[] = []
    for (let i = 0; i < 12; i += 1) {
      selected = addCompareSelection(selected, all[i], MAX_COMPARE_USERS)
    }
    expect(selected).toHaveLength(10)
    // Duplicate ignored
    selected = addCompareSelection(selected, all[0], MAX_COMPARE_USERS)
    expect(selected).toHaveLength(10)

    // Remove keeps others intact
    selected = removeCompareSelection(selected, 'u-3')
    expect(selected).toHaveLength(9)
    expect(selected.some((u) => u.user_id === 'u-3')).toBe(false)

    // Keyboard highlight navigation
    expect(getNextHighlightIndex(-1, 0, 'ArrowDown')).toBe(-1)
    expect(getNextHighlightIndex(-1, 3, 'ArrowDown')).toBe(0)
    expect(getNextHighlightIndex(2, 3, 'ArrowDown')).toBe(0)
    expect(getNextHighlightIndex(-1, 3, 'ArrowUp')).toBe(2)
    expect(getNextHighlightIndex(0, 3, 'ArrowUp')).toBe(2)
  })
})
