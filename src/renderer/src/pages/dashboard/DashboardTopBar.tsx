import React, { useEffect } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { DatePreset, formatLastUpdatedHhMm, getUtcDateRangeForPreset } from './datePresets'

interface DashboardTopBarProps {
  title: string
  subtitle?: string
  showDateRange?: boolean
  preset?: DatePreset
  fromDate?: string
  toDate?: string
  onPresetChange?: (preset: DatePreset, range?: { from: string; to: string }) => void
  onFromChange?: (from: string) => void
  onToChange?: (to: string) => void
  loading: boolean
  lastUpdatedAt: Date | null
  onRefresh: () => void
  autoRefresh?: boolean
  onToggleAutoRefresh?: (enabled: boolean) => void
}

export function DashboardTopBar({
  title,
  subtitle,
  showDateRange = true,
  preset = '7d',
  fromDate = '',
  toDate = '',
  onPresetChange,
  onFromChange,
  onToChange,
  loading,
  lastUpdatedAt,
  onRefresh,
  autoRefresh = false,
  onToggleAutoRefresh
}: DashboardTopBarProps): React.JSX.Element {
  useEffect(() => {
    if (!autoRefresh) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        onRefresh()
      }
    }, 60_000)
    return () => {
      window.clearInterval(timer)
    }
  }, [autoRefresh, onRefresh])

  const presets: Array<{ id: DatePreset; label: string }> = [
    { id: 'today', label: 'Today' },
    { id: '7d', label: '7 days' },
    { id: '30d', label: '30 days' },
    { id: 'custom', label: 'Custom' }
  ]

  return (
    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#1e2333] pb-4">
      <div>
        <h1 className="text-xl font-bold text-[#f8fafc]">{title}</h1>
        <p className="text-xs text-[#94a3b8] mt-1">
          {subtitle ?? 'All dates and grouping are in UTC (max 366 days).'}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        {showDateRange && onPresetChange && (
          <div className="flex items-center rounded-xl border border-[#1e2333] bg-[#0f1118] p-1">
            {presets.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  if (p.id === 'custom') {
                    onPresetChange('custom')
                  } else {
                    onPresetChange(p.id, getUtcDateRangeForPreset(p.id))
                  }
                }}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                  preset === p.id
                    ? 'bg-indigo-600 text-white'
                    : 'text-[#94a3b8] hover:text-[#f8fafc]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}

        {showDateRange && preset === 'custom' && onFromChange && onToChange && (
          <div className="flex items-center gap-2">
            <label className="text-xs text-[#94a3b8] flex items-center gap-1.5">
              <span>From (UTC)</span>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => onFromChange(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-[#2e354a] bg-[#0f1118] text-xs text-[#f8fafc]"
              />
            </label>
            <label className="text-xs text-[#94a3b8] flex items-center gap-1.5">
              <span>To (UTC)</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => onToChange(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-[#2e354a] bg-[#0f1118] text-xs text-[#f8fafc]"
              />
            </label>
          </div>
        )}

        {onToggleAutoRefresh && (
          <label className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#1e2333] bg-[#0f1118] text-xs text-[#94a3b8] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => onToggleAutoRefresh(e.target.checked)}
              className="accent-indigo-500 cursor-pointer"
            />
            <span>Auto 60s</span>
          </label>
        )}

        {lastUpdatedAt && (
          <span className="text-xs text-[#64748b]">
            Last updated {formatLastUpdatedHhMm(lastUpdatedAt)}
          </span>
        )}

        <Button
          variant="outline"
          size="sm"
          onClick={onRefresh}
          disabled={loading}
          className="gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </Button>
      </div>
    </div>
  )
}
