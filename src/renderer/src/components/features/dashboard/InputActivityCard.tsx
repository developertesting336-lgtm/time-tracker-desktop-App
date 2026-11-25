import React from 'react'
import type { InputStats, InputStatus, InputTotals } from '../../../../../preload'
import { Card, CardHeader, CardTitle, CardContent } from '../../ui/Card'
import { Badge } from '../../ui/Badge'
import { Keyboard, MousePointerClick, ArrowUpDown, Move, AlertTriangle } from 'lucide-react'

interface InputActivityCardProps {
  totals: InputTotals
  liveStats: InputStats | null
  status: InputStatus
  onToggle: (enabled: boolean) => void | Promise<void>
  busy?: boolean
}

function formatDistancePx(px: number): string {
  const safe = Math.max(0, Math.round(px))
  if (safe >= 1_000_000) {
    return `${(safe / 1_000_000).toFixed(2)}M px`
  }
  if (safe >= 1000) {
    return `${(safe / 1000).toFixed(1)}k px`
  }
  return `${safe} px`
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
      return 'Input tracking was disabled after a startup problem; turn it on again to retry.'
    default:
      return null
  }
}

export function InputActivityCard({
  totals,
  liveStats,
  status,
  onToggle,
  busy = false
}: InputActivityCardProps): React.JSX.Element {
  const isEnabled = status.enabled
  const statusNotice = getStatusNotice(status.reason)

  const displayKeys = totals.keys + (liveStats?.keys ?? 0)
  const displayClicks = totals.clicks + (liveStats?.clicks ?? 0)
  const displayScrolls = totals.scrolls + (liveStats?.scrolls ?? 0)
  const displayDistance = totals.distancePx + (liveStats?.distancePx ?? 0)

  const badge = isEnabled ? (
    <Badge variant="success" dot>
      Enabled
    </Badge>
  ) : status.reason === 'disabled' ? (
    <Badge variant="neutral">Off</Badge>
  ) : (
    <Badge variant="warning">Unavailable</Badge>
  )

  return (
    <Card className="border-[#1e2333] bg-[#131620] shadow-xl">
      <CardHeader className="flex flex-row items-center justify-between pb-3 space-y-0 p-6">
        <div className="flex items-center gap-3">
          <CardTitle id="input-tracking-label" className="text-lg font-semibold text-[#f8fafc]">
            Input Activity
          </CardTitle>
          {badge}
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={isEnabled}
          aria-labelledby="input-tracking-label"
          disabled={busy}
          onClick={() => onToggle(!isEnabled)}
          className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-2 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 disabled:opacity-50 cursor-pointer"
        >
          <span
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors ${
              isEnabled
                ? 'bg-indigo-500 border-indigo-400'
                : 'bg-[#090a0f] border-[#2e354a]'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-[#f8fafc] transition-transform ${
                isEnabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </span>
        </button>
      </CardHeader>

      <CardContent className="space-y-4 pt-0 p-6">
        <p className="text-sm text-[#cbd5e1] leading-relaxed">
          Counts keystrokes and clicks only. Never records which keys or what you type.
        </p>

        {statusNotice && (
          <div
            role="status"
            className="p-3.5 rounded-xl border border-amber-500/30 bg-amber-950/30 text-amber-200 text-sm flex items-start gap-2.5"
          >
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>{statusNotice}</span>
          </div>
        )}

        {isEnabled && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
            <div className="rounded-xl border border-[#1e2333] bg-[#090a0f] p-3.5">
              <div className="flex items-center gap-2 text-xs font-medium text-[#94a3b8] uppercase tracking-wider">
                <Keyboard className="w-3.5 h-3.5 text-indigo-400" />
                <span>Keys</span>
              </div>
              <div className="mt-1.5 text-xl font-semibold text-[#f8fafc] tabular-nums">
                {displayKeys.toLocaleString()}
              </div>
            </div>

            <div className="rounded-xl border border-[#1e2333] bg-[#090a0f] p-3.5">
              <div className="flex items-center gap-2 text-xs font-medium text-[#94a3b8] uppercase tracking-wider">
                <MousePointerClick className="w-3.5 h-3.5 text-indigo-400" />
                <span>Clicks</span>
              </div>
              <div className="mt-1.5 text-xl font-semibold text-[#f8fafc] tabular-nums">
                {displayClicks.toLocaleString()}
              </div>
            </div>

            <div className="rounded-xl border border-[#1e2333] bg-[#090a0f] p-3.5">
              <div className="flex items-center gap-2 text-xs font-medium text-[#94a3b8] uppercase tracking-wider">
                <ArrowUpDown className="w-3.5 h-3.5 text-indigo-400" />
                <span>Scrolls</span>
              </div>
              <div className="mt-1.5 text-xl font-semibold text-[#f8fafc] tabular-nums">
                {displayScrolls.toLocaleString()}
              </div>
            </div>

            <div className="rounded-xl border border-[#1e2333] bg-[#090a0f] p-3.5">
              <div className="flex items-center gap-2 text-xs font-medium text-[#94a3b8] uppercase tracking-wider">
                <Move className="w-3.5 h-3.5 text-indigo-400" />
                <span>Mouse Distance</span>
              </div>
              <div className="mt-1.5 text-xl font-semibold text-[#f8fafc] tabular-nums">
                {formatDistancePx(displayDistance)}
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
