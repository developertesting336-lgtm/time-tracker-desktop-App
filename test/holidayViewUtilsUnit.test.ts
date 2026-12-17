import { describe, expect, it } from 'vitest'
import {
  MAX_HOLIDAY_YEAR,
  MIN_HOLIDAY_YEAR,
  clampHolidayYear,
  formatUtcDayMonth,
  formatUtcWeekdayLong,
  groupHolidaysByMonth
} from '../src/renderer/src/pages/holidays/holidayViewUtils'

describe('holidayViewUtils', () => {
  it('formats YYYY-MM-DD in UTC regardless of negative-offset TZ', () => {
    // 2026-12-25 is Friday in UTC; in America/Los_Angeles local midnight would shift to Dec 24 if parsed as local
    expect(formatUtcDayMonth('2026-12-25')).toBe('25 Dec')
    expect(formatUtcWeekdayLong('2026-12-25')).toBe('Friday')
  })

  it('groups holidays into 12 month sections, merges adjacent same-name days, and splits cross-month ranges', () => {
    const sections = groupHolidaysByMonth(
      [
        { id: '1', holiday_date: '2026-01-01', name: 'New Year', created_at: '' },
        { id: '2', holiday_date: '2026-11-30', name: 'Winter Break', created_at: '' },
        { id: '3', holiday_date: '2026-12-01', name: 'Winter Break', created_at: '' },
        { id: '4', holiday_date: '2026-12-24', name: 'Year End', created_at: '' },
        { id: '5', holiday_date: '2026-12-25', name: 'Year End', created_at: '' },
        { id: '6', holiday_date: '2026-12-26', name: 'Year End', created_at: '' }
      ],
      2026
    )

    expect(sections).toHaveLength(12)
    expect(sections[0].monthName).toBe('January')
    expect(sections[0].countLabel).toBe('1 holiday')
    expect(sections[1].monthName).toBe('February')
    expect(sections[1].countLabel).toBeNull()
    expect(sections[1].rows).toEqual([])

    // Cross-month range Nov 30 - Dec 1 splits at month boundary
    expect(sections[10].rows[0].dateLabel).toBe('30 Nov')
    expect(sections[11].rows[0].dateLabel).toBe('1 Dec')

    // Adjacent same-name days in Dec merge into one row, count = 4 holidays
    expect(sections[11].countLabel).toBe('4 holidays')
    expect(sections[11].rows[1].dateLabel).toBe('24 – 26 Dec')
    expect(sections[11].rows[1].weekdayLabel).toBe('Thu – Sat')
  })

  it('clamps years to server range 2000..2100', () => {
    expect(clampHolidayYear(1999)).toBe(MIN_HOLIDAY_YEAR)
    expect(clampHolidayYear(2101)).toBe(MAX_HOLIDAY_YEAR)
    expect(clampHolidayYear(2026)).toBe(2026)
  })
})
