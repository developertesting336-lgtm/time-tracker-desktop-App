import type { AnomalyType } from '../preload'
import { formatAnalyticsDuration } from './analyticsUtils'

export interface AnomalyTypeMeta {
  title: string
  meaning: string
}

export const ANOMALY_TYPE_META: Record<AnomalyType, AnomalyTypeMeta> = {
  hours_spike: {
    title: 'Worked much more than usual',
    meaning:
      'Total tracked hours on this day were significantly higher than their usual daily average.'
  },
  hours_drop: {
    title: 'Worked much less than usual',
    meaning:
      'Total tracked hours on this day were significantly lower than their usual daily average.'
  },
  after_hours_burst: {
    title: 'Worked outside normal hours',
    meaning:
      'Tracked significantly more time outside the scheduled work window than usual.'
  },
  low_input_long_session: {
    title: 'Long session with low activity',
    meaning:
      'Had a long tracked session with noticeably fewer keyboard and mouse events than usual.'
  },
  unproductive_spike: {
    title: 'More time on unproductive apps',
    meaning:
      'Spent significantly more time in apps categorized as unproductive than usual.'
  },
  work_on_leave: {
    title: 'Tracked time on approved leave',
    meaning:
      'Recorded tracked work time on a day covered by an approved full-day leave.'
  }
}

export function getAnomalyTypeMeta(anomalyType: AnomalyType): AnomalyTypeMeta {
  return (
    ANOMALY_TYPE_META[anomalyType] ?? {
      title: String(anomalyType).replace(/_/g, ' '),
      meaning: 'Unusual pattern compared with this person’s recent 28-day baseline.'
    }
  )
}

export interface AnomalySeverityMeta {
  label: 'Slightly unusual' | 'Unusual' | 'Very unusual'
  variant: 'info' | 'warning' | 'danger'
  tooltip: string
}

export function getAnomalySeverityMeta(zScore: number): AnomalySeverityMeta {
  const absZ = Math.abs(zScore)
  const tooltip = `Statistical score: z = ${zScore}`
  if (absZ > 6) {
    return { label: 'Very unusual', variant: 'danger', tooltip }
  }
  if (absZ >= 3) {
    return { label: 'Unusual', variant: 'warning', tooltip }
  }
  return { label: 'Slightly unusual', variant: 'info', tooltip }
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

export function formatAnomalyComparisonText(input: {
  anomaly_type: AnomalyType
  observed_value: number
  baseline_value: number
  unit: 'minutes' | 'events_per_min'
}): string {
  if (input.unit === 'events_per_min') {
    const obs = round1(input.observed_value)
    const base = round1(input.baseline_value)
    const diff = round1(input.observed_value - input.baseline_value)
    const diffText =
      diff < 0
        ? ` (${Math.abs(diff)} fewer/min than usual)`
        : diff > 0
          ? ` (+${diff} more/min than usual)`
          : ' (same as usual)'
    return `Activity rate: ${obs} events/min vs ${base} events/min usual${diffText}`
  }

  const observedStr = formatAnalyticsDuration(Math.round(input.observed_value) * 60_000)
  const usualStr = formatAnalyticsDuration(Math.round(input.baseline_value) * 60_000)
  const diffMin = Math.round(input.observed_value - input.baseline_value)
  const absDiffStr = formatAnalyticsDuration(Math.abs(diffMin) * 60_000)
  const diffPhrase =
    diffMin > 0
      ? `+${absDiffStr} more than usual`
      : diffMin < 0
        ? `-${absDiffStr} less than usual`
        : 'same as usual'

  if (input.anomaly_type === 'after_hours_burst') {
    return `Outside normal hours: ${observedStr} vs ${usualStr} usual (${diffPhrase})`
  }
  if (input.anomaly_type === 'unproductive_spike') {
    return `Unproductive apps: ${observedStr} vs ${usualStr} usual (${diffPhrase})`
  }
  return `Tracked ${observedStr} vs ${usualStr} usual (${diffPhrase})`
}

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/

export function formatAnomalyDate(dateYyyyMmDd: string, timezone?: string | null): string {
  const m = DATE_ONLY_RE.exec(dateYyyyMmDd)
  if (!m) return dateYyyyMmDd
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  // Noon UTC avoids DST boundary shifts when formatting a date-only string
  const utcNoon = new Date(Date.UTC(year, month - 1, day, 12, 0, 0))
  const baseOptions: Intl.DateTimeFormatOptions = {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  }
  const tz = timezone?.trim()
  if (tz) {
    try {
      return new Intl.DateTimeFormat('en-GB', { ...baseOptions, timeZone: tz }).format(utcNoon)
    } catch {
      // Fallback to local timezone if schedule timezone string is invalid
    }
  }
  return new Intl.DateTimeFormat('en-GB', baseOptions).format(utcNoon)
}
