export type DatePreset = 'today' | '7d' | '30d' | 'custom'

export function getUtcDateRangeForPreset(
  preset: Exclude<DatePreset, 'custom'>,
  now: Date = new Date()
): { from: string; to: string } {
  const to = now.toISOString().slice(0, 10)
  const fromDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))

  if (preset === '7d') {
    fromDate.setUTCDate(fromDate.getUTCDate() - 6)
  } else if (preset === '30d') {
    fromDate.setUTCDate(fromDate.getUTCDate() - 29)
  }

  return {
    from: fromDate.toISOString().slice(0, 10),
    to
  }
}

function formatLocalYmd(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function getLocalDateRangeForPreset(
  preset: Exclude<DatePreset, 'custom'>,
  now: Date = new Date()
): { from: string; to: string } {
  const to = formatLocalYmd(now)
  const fromDate = new Date(now.getFullYear(), now.getMonth(), now.getDate())

  if (preset === '7d') {
    fromDate.setDate(fromDate.getDate() - 6)
  } else if (preset === '30d') {
    fromDate.setDate(fromDate.getDate() - 29)
  }

  return {
    from: formatLocalYmd(fromDate),
    to
  }
}

export function formatLastUpdatedHhMm(date: Date): string {
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}
