import React, { useEffect } from 'react'
import { RefreshCw, Shield, Database, UserPlus } from 'lucide-react'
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
  statusLabel?: string
  onAddNewUser?: () => void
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
  onToggleAutoRefresh,
  statusLabel = 'Server Sync',
  onAddNewUser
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
    <div className="space-y-3 pb-4 border-b border-[var(--border-subtle)]">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-[240px] flex-1">
          <div className="w-9 h-9 rounded-[var(--radius-sm)] bg-[var(--accent-muted)] text-[var(--accent-text)] border border-[var(--accent-primary)]/30 flex items-center justify-center shrink-0 mt-0.5">
            <Shield className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-[var(--text-primary)] leading-snug">{title}</h1>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              {subtitle ?? 'All dates and grouping are in UTC (max 366 days).'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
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

          <div
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-secondary)]"
            title={
              lastUpdatedAt
                ? `Last updated ${formatLastUpdatedHhMm(lastUpdatedAt)}`
                : 'Connected to backend'
            }
          >
            <Database className="w-3.5 h-3.5 text-[var(--accent-text)]" />
            <span>{statusLabel}</span>
            {lastUpdatedAt && (
              <span className="text-[var(--text-muted)] tabular-nums">
                · {formatLastUpdatedHhMm(lastUpdatedAt)}
              </span>
            )}
          </div>

          {onAddNewUser && (
            <Button size="sm" onClick={onAddNewUser} className="gap-1.5">
              <UserPlus className="w-3.5 h-3.5" />
              <span>Add New User</span>
            </Button>
          )}
        </div>
      </div>

      {(showDateRange || onToggleAutoRefresh) && (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {showDateRange && onPresetChange && (
              <div className="flex items-center rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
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
                    className={`px-2.5 py-1 rounded-[6px] text-xs font-medium cursor-pointer transition-colors ${
                      preset === p.id
                        ? 'bg-[var(--accent-primary)] text-white'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            )}

            {showDateRange && preset === 'custom' && onFromChange && onToChange && (
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-xs text-[var(--text-secondary)] flex items-center gap-1.5">
                  <span>From (UTC)</span>
                  <input
                    type="date"
                    value={fromDate}
                    onChange={(e) => onFromChange(e.target.value)}
                    className="px-2.5 py-1 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)]"
                  />
                </label>
                <label className="text-xs text-[var(--text-secondary)] flex items-center gap-1.5">
                  <span>To (UTC)</span>
                  <input
                    type="date"
                    value={toDate}
                    onChange={(e) => onToChange(e.target.value)}
                    className="px-2.5 py-1 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)]"
                  />
                </label>
              </div>
            )}
          </div>

          {onToggleAutoRefresh && (
            <label className="flex items-center gap-1.5 px-2.5 py-1 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--text-secondary)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => onToggleAutoRefresh(e.target.checked)}
                className="accent-[var(--accent-primary)] cursor-pointer"
              />
              <span>Auto 60s</span>
            </label>
          )}
        </div>
      )}
    </div>
  )
}
