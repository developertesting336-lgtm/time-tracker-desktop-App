import { formatLocalYyyyMmDd } from './breakdownDateUtils'

export type AnalyticsDatePreset = '7d' | '30d' | 'this_month' | 'custom'

export const ANALYTICS_MAX_RANGE_DAYS = 92
export const MAX_COMPARE_USERS = 10
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/

export interface CompareUserOption {
  user_id: string
  user_name: string
  user_email: string
}

export function filterCompareCandidates(
  candidates: CompareUserOption[],
  selectedIds: string[],
  limit: number = 10
): CompareUserOption[] {
  const selectedSet = new Set(selectedIds)
  return candidates.filter((u) => !selectedSet.has(u.user_id)).slice(0, Math.max(0, limit))
}

export function addCompareSelection(
  selected: CompareUserOption[],
  candidate: CompareUserOption,
  max: number = MAX_COMPARE_USERS
): CompareUserOption[] {
  if (selected.length >= max) return selected
  if (selected.some((u) => u.user_id === candidate.user_id)) return selected
  return [...selected, candidate]
}

export function removeCompareSelection(
  selected: CompareUserOption[],
  userId: string
): CompareUserOption[] {
  return selected.filter((u) => u.user_id !== userId)
}

export function getNextHighlightIndex(
  currentIndex: number,
  itemCount: number,
  key: 'ArrowDown' | 'ArrowUp'
): number {
  if (itemCount <= 0) return -1
  if (key === 'ArrowDown') {
    return currentIndex < 0 ? 0 : (currentIndex + 1) % itemCount
  }
  return currentIndex <= 0 ? itemCount - 1 : currentIndex - 1
}

export function getAnalyticsDateRangeForPreset(
  preset: Exclude<AnalyticsDatePreset, 'custom'>,
  now: Date = new Date()
): { from: string; to: string } {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const to = formatLocalYyyyMmDd(today)

  if (preset === '7d') {
    const start = new Date(today)
    start.setDate(start.getDate() - 6)
    return { from: formatLocalYyyyMmDd(start), to }
  }
  if (preset === 'this_month') {
    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1)
    return { from: formatLocalYyyyMmDd(monthStart), to }
  }
  // 30d default
  const start = new Date(today)
  start.setDate(start.getDate() - 29)
  return { from: formatLocalYyyyMmDd(start), to }
}

export function validateAnalyticsCustomRange(
  from: string,
  to: string
): { ok: true } | { ok: false; error: string } {
  if (!from || !to) {
    return { ok: false, error: 'Select both From and To dates.' }
  }
  if (!DATE_ONLY_RE.test(from) || !DATE_ONLY_RE.test(to)) {
    return { ok: false, error: 'Invalid date format (expected YYYY-MM-DD).' }
  }
  const [fy, fm, fd] = from.split('-').map(Number)
  const [ty, tm, td] = to.split('-').map(Number)
  const fromDt = new Date(Date.UTC(fy, fm - 1, fd))
  const toDt = new Date(Date.UTC(ty, tm - 1, td))
  if (
    fromDt.getUTCFullYear() !== fy ||
    fromDt.getUTCMonth() !== fm - 1 ||
    fromDt.getUTCDate() !== fd ||
    toDt.getUTCFullYear() !== ty ||
    toDt.getUTCMonth() !== tm - 1 ||
    toDt.getUTCDate() !== td
  ) {
    return { ok: false, error: 'Invalid calendar date.' }
  }
  if (from > to) {
    return { ok: false, error: 'From date cannot be after To date.' }
  }
  const spanDays = Math.floor((toDt.getTime() - fromDt.getTime()) / 86400000) + 1
  if (spanDays > ANALYTICS_MAX_RANGE_DAYS) {
    return { ok: false, error: `Date range cannot exceed ${ANALYTICS_MAX_RANGE_DAYS} days.` }
  }
  return { ok: true }
}

export function formatAnalyticsDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0m'
  if (ms < 60_000) return '<1m'
  const totalMinutes = Math.floor(ms / 60_000)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours === 0) return `${minutes}m`
  return `${hours}h ${minutes}m`
}

export function formatActivityScore(score: number | null): string {
  return score === null ? 'No input data' : `${score}%`
}

export function getWorkloadStatusMeta(status: 'overloaded' | 'normal'): {
  label: string
  variant: 'danger' | 'success'
} {
  return status === 'overloaded'
    ? { label: 'Overloaded', variant: 'danger' }
    : { label: 'Normal', variant: 'success' }
}
