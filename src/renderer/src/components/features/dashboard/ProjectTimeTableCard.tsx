import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, FolderKanban } from 'lucide-react'
import { MyProjectSummaryItem } from '../../../../../preload'
import {
  BreakdownDatePreset,
  getBreakdownDateRangeForPreset,
  validateCustomDateRange
} from '../../../../../shared/breakdownDateUtils'
import { getIpcErrorMessage } from '../../../../../shared/ipcErrorUtils'
import {
  clampOffsetAfterRemoval,
  PAGE_SIZE,
  paginateArray
} from '../../../../../shared/paginationUtils'
import { formatTaskDuration } from '../../../../../shared/taskUtils'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Card, CardContent, CardHeader, CardTitle } from '../../ui/Card'
import { Pagination } from '../../ui/Pagination'
import { Skeleton } from '../../ui/Skeleton'

interface ProjectTimeTableCardProps {
  isTimerActive: boolean
}

function formatDurationWithSubMinute(ms: number): string {
  if (ms > 0 && ms < 60_000) return '<1m'
  return formatTaskDuration(Math.floor(ms / 1000))
}

export function ProjectTimeTableCard({
  isTimerActive
}: ProjectTimeTableCardProps): React.JSX.Element {
  const [preset, setPreset] = useState<BreakdownDatePreset>('today')
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')

  const [items, setItems] = useState<MyProjectSummaryItem[]>([])
  const [grandTotalMs, setGrandTotalMs] = useState(0)
  const [grandOpenCount, setGrandOpenCount] = useState(0)
  const [offset, setOffset] = useState(0)

  const [hasLoaded, setHasLoaded] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const reqIdRef = useRef(0)
  const prevTimerActiveRef = useRef(isTimerActive)
  const lastFetchAtRef = useRef(0)
  const wasSyncingRef = useRef(false)
  const lastSyncedAtRef = useRef<number | null>(null)

  const customValidation = useMemo(() => {
    if (preset !== 'custom') return { ok: true as const }
    return validateCustomDateRange(customFrom, customTo)
  }, [preset, customFrom, customTo])

  const loadSummary = useCallback(async (): Promise<void> => {
    if (preset === 'custom' && !customValidation.ok) {
      reqIdRef.current += 1
      setItems([])
      setGrandTotalMs(0)
      setGrandOpenCount(0)
      setError(null)
      setHasLoaded(false)
      setLoading(false)
      return
    }

    const reqId = ++reqIdRef.current
    lastFetchAtRef.current = Date.now()
    setLoading(true)
    setError(null)

    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    const range =
      preset === 'custom'
        ? { from: customFrom.trim(), to: customTo.trim() }
        : getBreakdownDateRangeForPreset(preset)

    try {
      const res = await window.api.projectsAdmin.mySummary(
        range.from && range.to ? { from: range.from, to: range.to, tz } : {}
      )
      if (reqId !== reqIdRef.current) return
      setItems(res.items)
      setGrandTotalMs(res.grand_total_duration_ms)
      setGrandOpenCount(res.grand_open_entries_count)
      setHasLoaded(true)
    } catch (err) {
      if (reqId !== reqIdRef.current) return
      setError(getIpcErrorMessage(err, 'Failed to load project time summary.'))
    } finally {
      if (reqId === reqIdRef.current) {
        setLoading(false)
      }
    }
  }, [preset, customFrom, customTo, customValidation.ok])

  useEffect(() => {
    let cancelled = false
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void loadSummary()
      }
    })
    return () => {
      cancelled = true
    }
  }, [loadSummary])

  useEffect(() => {
    const wasActive = prevTimerActiveRef.current
    prevTimerActiveRef.current = isTimerActive
    if (wasActive && !isTimerActive) {
      void loadSummary()
    }
  }, [isTimerActive, loadSummary])

  useEffect(() => {
    const handleFocus = (): void => {
      if (Date.now() - lastFetchAtRef.current < 60_000) return
      void loadSummary()
    }
    window.addEventListener('focus', handleFocus)
    return () => {
      window.removeEventListener('focus', handleFocus)
    }
  }, [loadSummary])

  useEffect(() => {
    if (!window.api?.sync?.onStateChange) return
    const unsubscribe = window.api.sync.onStateChange((state) => {
      const finishedSync =
        wasSyncingRef.current &&
        !state.isSyncing &&
        state.lastError === null &&
        state.lastSyncedAt !== null &&
        state.lastSyncedAt !== lastSyncedAtRef.current
      wasSyncingRef.current = state.isSyncing
      if (state.lastSyncedAt !== null) {
        lastSyncedAtRef.current = state.lastSyncedAt
      }
      if (finishedSync) {
        void loadSummary()
      }
    })
    return () => {
      unsubscribe()
    }
  }, [loadSummary])

  const effectiveOffset = useMemo(
    () => clampOffsetAfterRemoval(items.length, PAGE_SIZE, offset),
    [items.length, offset]
  )
  const pagedItems = useMemo(
    () => paginateArray(items, PAGE_SIZE, effectiveOffset),
    [items, effectiveOffset]
  )

  const presetOptions: Array<{ id: BreakdownDatePreset; label: string }> = [
    { id: 'today', label: 'Today' },
    { id: '7d', label: 'Last 7 days' },
    { id: '30d', label: 'Last 30 days' },
    { id: 'this_month', label: 'This month' },
    { id: 'all', label: 'All time' },
    { id: 'custom', label: 'Custom' }
  ]

  return (
    <Card className="border-[#1e2333] bg-[#131620] shadow-xl">
      <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-3 pb-4 p-6 border-b border-[#1e2333]">
        <div className="space-y-1">
          <CardTitle className="text-lg font-semibold text-[#f8fafc] flex items-center gap-2.5">
            <FolderKanban className="w-5 h-5 text-indigo-400" />
            Time by Project
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
            <span className="tabular-nums">
              Total:{' '}
              <strong className="text-[var(--text-primary)]">
                {formatDurationWithSubMinute(grandTotalMs)}
              </strong>
            </span>
            {grandOpenCount > 0 && (
              <span className="text-[var(--text-muted)]">
                · A timer is open; its time is added when it stops.
              </span>
            )}
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">Based on synced entries.</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-app)] p-0.5 flex-wrap">
            {presetOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setPreset(opt.id)
                  setOffset(0)
                }}
                className={`px-2.5 py-1 rounded-[6px] text-xs font-medium cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                  preset === opt.id
                    ? 'bg-[var(--accent-primary)] text-white'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {preset === 'custom' && (
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                type="date"
                aria-label="Project summary start date"
                value={customFrom}
                onChange={(e) => {
                  setCustomFrom(e.target.value)
                  setOffset(0)
                }}
                className="px-2 py-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)]"
              />
              <span className="text-xs text-[var(--text-muted)]">–</span>
              <input
                type="date"
                aria-label="Project summary end date"
                value={customTo}
                onChange={(e) => {
                  setCustomTo(e.target.value)
                  setOffset(0)
                }}
                className="px-2 py-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)]"
              />
            </div>
          )}
        </div>
      </CardHeader>

      <CardContent className="p-0">
        {preset === 'custom' && !customValidation.ok ? (
          <div className="m-4 px-3.5 py-2 rounded-[var(--radius-sm)] border border-[var(--color-warning)]/30 bg-[var(--color-warning-bg)] text-xs text-[var(--color-warning)]">
            {customValidation.error}
          </div>
        ) : (
          <>
            {loading && hasLoaded && (
              <div
                aria-label="Refreshing project summary"
                className="h-0.5 w-full bg-[var(--accent-primary)]/20 overflow-hidden"
              >
                <div className="h-full w-1/3 bg-[var(--accent-primary)] animate-pulse" />
              </div>
            )}

            {error && (
              <div className="mx-4 mt-3 px-3.5 py-2.5 rounded-[var(--radius-sm)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-[var(--text-primary)] flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-[var(--color-danger)] shrink-0" />
                  <span>{error}</span>
                </div>
                <Button size="sm" variant="outline" onClick={() => void loadSummary()}>
                  Retry
                </Button>
              </div>
            )}

            {!(error && !hasLoaded) &&
              (loading && !hasLoaded ? (
                <div className="p-4 space-y-2.5">
                  <Skeleton className="h-9 w-full" />
                  <Skeleton className="h-9 w-full" />
                </div>
              ) : items.length === 0 ? (
                <div className="py-10 px-4 text-center text-sm font-medium text-[var(--text-secondary)]">
                  No time tracked in this period.
                </div>
              ) : (
                <div
                  className={`overflow-x-auto transition-opacity ${loading ? 'opacity-65' : ''}`}
                >
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-app)]/40 text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                        <th className="py-2.5 px-6 font-semibold">Project</th>
                        <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                          Entries
                        </th>
                        <th className="py-2.5 px-6 font-semibold text-right whitespace-nowrap">
                          Total Time
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)] text-xs">
                      {pagedItems.map((row) => (
                        <tr
                          key={row.project_id ?? '__no_project__'}
                          className="hover:bg-[var(--bg-row-hover)] transition-colors"
                        >
                          <td className="py-2.5 px-6">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-medium text-sm text-[var(--text-primary)]">
                                {row.project_id === null ? 'No Project' : row.project_name}
                              </span>
                              {row.is_personal && <Badge variant="info">Personal</Badge>}
                              {row.archived && <Badge variant="neutral">Archived</Badge>}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap font-semibold text-[var(--text-primary)]">
                            {row.entry_count}
                          </td>
                          <td className="py-2.5 px-6 text-right tabular-nums whitespace-nowrap font-semibold text-[var(--text-primary)]">
                            {formatDurationWithSubMinute(row.total_duration_ms)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}

            <Pagination
              total={items.length}
              limit={PAGE_SIZE}
              offset={effectiveOffset}
              disabled={loading}
              onPageChange={setOffset}
            />
          </>
        )}
      </CardContent>
    </Card>
  )
}
