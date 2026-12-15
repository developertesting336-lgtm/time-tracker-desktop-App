import React, { useEffect, useState } from 'react'
import { AlertCircle } from 'lucide-react'
import type { ActivityCategory, UserActivitySummaryResponse } from '../../../../preload'
import { formatAnalyticsDuration } from '../../../../shared/analyticsUtils'
import { getIpcErrorMessage } from '../../../../shared/ipcErrorUtils'
import { Badge } from '../../components/ui/Badge'
import { Skeleton } from '../../components/ui/Skeleton'

interface UserAppUsageProps {
  userId: string
  from?: string
  to?: string
}

function getCategoryBadgeMeta(category: ActivityCategory | null): {
  label: string
  variant: 'success' | 'info' | 'danger' | 'neutral'
} {
  if (category === 'productive') return { label: 'Productive', variant: 'success' }
  if (category === 'neutral') return { label: 'Neutral', variant: 'info' }
  if (category === 'unproductive') return { label: 'Unproductive', variant: 'danger' }
  return { label: 'Unclassified', variant: 'neutral' }
}

export function UserAppUsage({ userId, from, to }: UserAppUsageProps): React.JSX.Element {
  const [data, setData] = useState<UserActivitySummaryResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    Promise.resolve()
      .then(() => {
        if (cancelled) return null
        setLoading(true)
        setError(null)
        return window.api.activity.userSummary({ userId, from, to })
      })
      .then((res) => {
        if (!cancelled && res) setData(res)
      })
      .catch((err) => {
        if (!cancelled) {
          setError(getIpcErrorMessage(err, 'Failed to load app usage'))
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [userId, from, to])

  if (loading) {
    return (
      <div className="space-y-3" aria-busy="true">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-14 w-full" />
          ))}
        </div>
        <Skeleton className="h-32 w-full" />
      </div>
    )
  }

  if (error) {
    return (
      <div className="px-3 py-2.5 rounded-[var(--radius-sm)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-xs text-[var(--text-primary)] flex items-center gap-2">
        <AlertCircle className="w-4 h-4 text-[var(--color-danger)] shrink-0" />
        <span>{error}</span>
      </div>
    )
  }

  if (!data || data.apps.length === 0) {
    return (
      <div className="space-y-2">
        <p className="text-[11px] text-[var(--text-muted)]">
          Suggested categories, not proof of productivity
        </p>
        <p className="text-xs text-[var(--text-muted)] py-5 text-center border border-[var(--border-subtle)] rounded-[var(--radius-md)] bg-[var(--bg-app)]">
          No app activity in this period
        </p>
      </div>
    )
  }

  const totals = data.category_totals
  const totalTrackedAppMs =
    totals.productive_ms + totals.neutral_ms + totals.unproductive_ms + totals.unclassified_ms

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
        <span>Suggested categories, not proof of productivity</span>
        <span>
          {data.from} to {data.to}
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
        <div className="p-2.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-app)]">
          <div className="text-[11px] text-[var(--text-muted)]">Productive</div>
          <div className="font-semibold tabular-nums text-emerald-400">
            {formatAnalyticsDuration(totals.productive_ms)}
          </div>
        </div>
        <div className="p-2.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-app)]">
          <div className="text-[11px] text-[var(--text-muted)]">Neutral</div>
          <div className="font-semibold tabular-nums text-sky-300">
            {formatAnalyticsDuration(totals.neutral_ms)}
          </div>
        </div>
        <div className="p-2.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-app)]">
          <div className="text-[11px] text-[var(--text-muted)]">Unproductive</div>
          <div className="font-semibold tabular-nums text-rose-400">
            {formatAnalyticsDuration(totals.unproductive_ms)}
          </div>
        </div>
        <div className="p-2.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-app)]">
          <div className="text-[11px] text-[var(--text-muted)]">Unclassified</div>
          <div className="font-semibold tabular-nums text-[var(--text-secondary)]">
            {formatAnalyticsDuration(totals.unclassified_ms)}
          </div>
        </div>
      </div>

      <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-app)] max-h-[min(360px,50vh)] overflow-y-auto overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead className="sticky top-0 z-10 bg-[var(--bg-surface)] text-[var(--text-muted)]">
            <tr className="border-b border-[var(--border-subtle)]">
              <th className="py-2 px-3 font-medium">App</th>
              <th className="py-2 px-3 font-medium">Category</th>
              <th className="py-2 px-3 font-medium text-right">Total duration</th>
              <th className="py-2 px-3 font-medium text-right">% of tracked app time</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {data.apps.map((app) => {
              const badge = getCategoryBadgeMeta(app.category)
              const pct =
                totalTrackedAppMs > 0
                  ? `${((app.total_ms / totalTrackedAppMs) * 100).toFixed(1)}%`
                  : '0.0%'
              return (
                <tr key={`${app.normalized_app}-${app.category ?? 'unclassified'}`}>
                  <td className="py-2 px-3 font-medium text-[var(--text-primary)]">
                    {app.app_name}
                  </td>
                  <td className="py-2 px-3">
                    <Badge variant={badge.variant}>{badge.label}</Badge>
                  </td>
                  <td className="py-2 px-3 text-right tabular-nums text-[var(--text-primary)]">
                    {formatAnalyticsDuration(app.total_ms)}
                  </td>
                  <td className="py-2 px-3 text-right tabular-nums text-[var(--text-secondary)]">
                    {pct}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
