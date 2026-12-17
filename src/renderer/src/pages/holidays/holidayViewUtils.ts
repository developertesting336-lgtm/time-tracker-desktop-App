// src/renderer/src/pages/holidays/holidayViewUtils.ts
// Pure UTC-safe helpers for the employee year-grouped holiday cards.

import type { HolidayItem } from '../../../../preload/index'

export const MIN_HOLIDAY_YEAR = 2000
export const MAX_HOLIDAY_YEAR = 2100

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/

const MONTH_LONG_FMT = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' })
const MONTH_SHORT_FMT = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' })
const MONTH_DAY_FMT = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC'
})
const WEEKDAY_LONG_FMT = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' })
const WEEKDAY_SHORT_FMT = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' })

function toUtcMs(ymd: string): number {
  const m = YMD_RE.exec(ymd)
  if (!m) return NaN
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
}

function getUtcDayNumber(ymd: string): number {
  const m = YMD_RE.exec(ymd)
  return m ? Number(m[3]) : NaN
}

export function diffDaysUtc(fromYmd: string, toYmd: string): number {
  const a = toUtcMs(fromYmd)
  const b = toUtcMs(toYmd)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN
  return Math.round((b - a) / 86_400_000)
}

export function clampHolidayYear(year: number): number {
  if (!Number.isFinite(year)) return MIN_HOLIDAY_YEAR
  return Math.min(MAX_HOLIDAY_YEAR, Math.max(MIN_HOLIDAY_YEAR, Math.trunc(year)))
}

export function formatUtcMonthDay(ymd: string): string {
  const ms = toUtcMs(ymd)
  return Number.isFinite(ms) ? MONTH_DAY_FMT.format(new Date(ms)) : ymd
}

export function formatUtcDayMonth(ymd: string): string {
  const ms = toUtcMs(ymd)
  if (!Number.isFinite(ms)) return ymd
  return `${getUtcDayNumber(ymd)} ${MONTH_SHORT_FMT.format(new Date(ms))}`
}

export function formatUtcDayRangeSameMonth(startYmd: string, endYmd: string): string {
  const msEnd = toUtcMs(endYmd)
  if (!Number.isFinite(msEnd)) return `${startYmd} – ${endYmd}`
  return `${getUtcDayNumber(startYmd)} – ${getUtcDayNumber(endYmd)} ${MONTH_SHORT_FMT.format(new Date(msEnd))}`
}

export function formatUtcWeekdayLong(ymd: string): string {
  const ms = toUtcMs(ymd)
  return Number.isFinite(ms) ? WEEKDAY_LONG_FMT.format(new Date(ms)) : ''
}

export function formatUtcWeekdayShort(ymd: string): string {
  const ms = toUtcMs(ymd)
  return Number.isFinite(ms) ? WEEKDAY_SHORT_FMT.format(new Date(ms)) : ''
}

export function formatUtcMonthName(year: number, monthIndexZeroBased: number): string {
  return MONTH_LONG_FMT.format(new Date(Date.UTC(year, monthIndexZeroBased, 1)))
}

export interface MergedHolidayRow {
  key: string
  name: string
  startDate: string
  endDate: string
  dayCount: number
  dateLabel: string
  weekdayLabel: string
}

export interface MonthHolidaySection {
  year: number
  monthIndex: number // 0..11
  monthName: string
  dayCount: number
  countLabel: string | null
  rows: MergedHolidayRow[]
}

function mergeConsecutiveHolidaysInMonth(sorted: HolidayItem[]): MergedHolidayRow[] {
  const rows: MergedHolidayRow[] = []
  for (const h of sorted) {
    const cleanName = h.name.trim()
    const prev = rows[rows.length - 1]
    if (
      prev &&
      prev.name === cleanName &&
      diffDaysUtc(prev.endDate, h.holiday_date) === 1
    ) {
      prev.endDate = h.holiday_date
      prev.dayCount += 1
      prev.dateLabel = formatUtcDayRangeSameMonth(prev.startDate, prev.endDate)
      prev.weekdayLabel = `${formatUtcWeekdayShort(prev.startDate)} – ${formatUtcWeekdayShort(prev.endDate)}`
    } else {
      rows.push({
        key: `${h.holiday_date}:${cleanName}`,
        name: cleanName,
        startDate: h.holiday_date,
        endDate: h.holiday_date,
        dayCount: 1,
        dateLabel: formatUtcDayMonth(h.holiday_date),
        weekdayLabel: formatUtcWeekdayLong(h.holiday_date)
      })
    }
  }
  return rows
}

export function groupHolidaysByMonth(
  holidays: HolidayItem[],
  year: number
): MonthHolidaySection[] {
  const buckets: HolidayItem[][] = Array.from({ length: 12 }, () => [])
  const yearPrefix = `${year}-`

  for (const h of holidays) {
    if (!h.holiday_date.startsWith(yearPrefix)) continue
    const m = YMD_RE.exec(h.holiday_date)
    if (!m) continue
    const monthIdx = Number(m[2]) - 1
    if (monthIdx >= 0 && monthIdx < 12) {
      buckets[monthIdx].push(h)
    }
  }

  return buckets.map((items, monthIndex) => {
    const sorted = [...items].sort((a, b) => a.holiday_date.localeCompare(b.holiday_date))
    const rows = mergeConsecutiveHolidaysInMonth(sorted)
    const dayCount = sorted.length
    const monthName = formatUtcMonthName(year, monthIndex)
    const countLabel =
      dayCount === 0 ? null : dayCount === 1 ? '1 holiday' : `${dayCount} holidays`
    return {
      year,
      monthIndex,
      monthName,
      dayCount,
      countLabel,
      rows
    }
  })
}
