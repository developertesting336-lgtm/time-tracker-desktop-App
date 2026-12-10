export type BreakdownDatePreset = 'all' | 'today' | '7d' | '30d' | 'this_month' | 'custom'

const MAX_RANGE_MS = 366 * 24 * 60 * 60 * 1000
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/

export function formatLocalYyyyMmDd(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function getBreakdownDateRangeForPreset(
  preset: Exclude<BreakdownDatePreset, 'custom'>,
  now: Date = new Date()
): { from?: string; to?: string } {
  if (preset === 'all') {
    return {}
  }

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const to = formatLocalYyyyMmDd(today)

  if (preset === 'today') {
    return { from: to, to }
  }
  if (preset === '7d') {
    const start = new Date(today)
    start.setDate(start.getDate() - 6)
    return { from: formatLocalYyyyMmDd(start), to }
  }
  if (preset === '30d') {
    const start = new Date(today)
    start.setDate(start.getDate() - 29)
    return { from: formatLocalYyyyMmDd(start), to }
  }
  // this_month
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1)
  return { from: formatLocalYyyyMmDd(monthStart), to }
}

export function validateCustomDateRange(
  from: string,
  to: string
): { ok: true } | { ok: false; error: string } {
  const f = from.trim()
  const t = to.trim()
  if (!DATE_ONLY_RE.test(f) || !DATE_ONLY_RE.test(t)) {
    return { ok: false, error: 'Please select both start and end dates.' }
  }
  const fromMs = Date.parse(`${f}T00:00:00.000Z`)
  const toMs = Date.parse(`${t}T23:59:59.999Z`)
  if (Number.isNaN(fromMs) || Number.isNaN(toMs)) {
    return { ok: false, error: 'Invalid date selected.' }
  }
  if (fromMs > toMs) {
    return { ok: false, error: 'Start date must be before or equal to end date.' }
  }
  if (toMs - fromMs > MAX_RANGE_MS) {
    return { ok: false, error: 'Date range cannot exceed 366 days.' }
  }
  return { ok: true }
}
