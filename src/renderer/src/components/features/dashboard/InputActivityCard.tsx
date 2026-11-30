import React from 'react'
import type { InputStats, InputStatus, InputTotals } from '../../../../../preload'
import { Card, CardHeader, CardTitle, CardContent } from '../../ui/Card'
import { Badge } from '../../ui/Badge'
import { Keyboard, MousePointer, Activity, AlertTriangle } from 'lucide-react'

interface InputActivityCardProps {
  totals: InputTotals
  liveStats: InputStats | null
  status: InputStatus
}

function formatMouseActivity(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const hours = Math.floor(safe / 3600)
  const mins = Math.floor((safe % 3600) / 60)
  const secs = safe % 60
  if (hours > 0) {
    return `${hours}h ${mins}m ${secs}s`
  }
  if (mins > 0) {
    return `${mins}m ${secs}s`
  }
  return `${secs}s`
}

function getStatusNotice(reason: InputStatus['reason']): string | null {
  switch (reason) {
    case 'permission-denied':
      return 'Permission required: grant Accessibility / Input Monitoring in system settings.'
    case 'unsupported-wayland':
      return 'Input tracking is not supported on Wayland.'
    case 'load-failed':
      return 'Could not start input tracking; the rest of the app works normally.'
    case 'crash-guard':
      return 'Input tracking could not start cleanly on the previous launch.'
    default:
      return null
  }
}

export function InputActivityCard({
  totals,
  liveStats,
  status
}: InputActivityCardProps): React.JSX.Element {
  const isEnabled = status.enabled
  const statusNotice = getStatusNotice(status.reason)

  const displayKeys = totals.keys + (liveStats?.keys ?? 0)
  const displayClicks = totals.clicks + (liveStats?.clicks ?? 0)
  const displayMouseSeconds = totals.mouseActiveSeconds + (liveStats?.mouseActiveSeconds ?? 0)

  const badge = isEnabled ? (
    <Badge variant="success" dot>
      Active
    </Badge>
  ) : status.reason === 'disabled' ? (
    <Badge variant="neutral">Starting</Badge>
  ) : (
    <Badge variant="warning">Unavailable</Badge>
  )

  return (
    <Card className="border-[var(--border-subtle)] bg-[var(--bg-card)] shadow-xl">
      <CardHeader className="flex flex-row items-center justify-between pb-3 space-y-0 p-6">
        <div className="flex items-center gap-3">
          <CardTitle id="input-tracking-label" className="text-lg font-semibold text-[var(--text-primary)]">
            Input Activity
          </CardTitle>
          {badge}
        </div>
      </CardHeader>

      <CardContent className="space-y-4 pt-0 p-6">
        <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
          Counts keystrokes and clicks only. Never records which keys or what you type.
        </p>

        {statusNotice && (
          <div
            role="status"
            className="p-3.5 rounded-[var(--radius-md)] border border-[var(--color-warning)]/30 bg-[var(--color-warning-bg)] text-[var(--text-primary)] text-sm flex items-start gap-2.5"
          >
            <AlertTriangle className="w-4 h-4 text-[var(--color-warning)] shrink-0 mt-0.5" />
            <span>{statusNotice}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
          <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] uppercase tracking-wider">
                <Keyboard className="w-3.5 h-3.5 text-[var(--color-warning)] shrink-0" />
                <span>Keys</span>
              </div>
              <div className="mt-1.5 text-xl font-semibold text-[var(--text-primary)] tabular-nums">
                {displayKeys.toLocaleString()}
              </div>
            </div>
            <div className="w-10 h-10 rounded-[var(--radius-md)] bg-[var(--color-warning-bg)] text-[var(--color-warning)] border border-[var(--color-warning)]/30 flex items-center justify-center shrink-0">
              <Keyboard className="w-4 h-4" />
            </div>
          </div>

          <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] uppercase tracking-wider">
                <MousePointer className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
                <span>Clicks</span>
              </div>
              <div className="mt-1.5 text-xl font-semibold text-[var(--text-primary)] tabular-nums">
                {displayClicks.toLocaleString()}
              </div>
            </div>
            <div className="w-10 h-10 rounded-[var(--radius-md)] bg-[var(--accent-muted)] text-[var(--accent-text)] border border-[var(--accent-primary)]/30 flex items-center justify-center shrink-0">
              <MousePointer className="w-4 h-4" />
            </div>
          </div>

          <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] uppercase tracking-wider">
                <Activity className="w-3.5 h-3.5 text-[var(--color-success)] shrink-0" />
                <span>Mouse activity</span>
              </div>
              <div className="mt-1.5 text-xl font-semibold text-[var(--text-primary)] tabular-nums">
                {formatMouseActivity(displayMouseSeconds)}
              </div>
            </div>
            <div className="w-10 h-10 rounded-[var(--radius-md)] bg-[var(--color-success-bg)] text-[var(--color-success)] border border-[var(--color-success)]/30 flex items-center justify-center shrink-0">
              <Activity className="w-4 h-4" />
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
