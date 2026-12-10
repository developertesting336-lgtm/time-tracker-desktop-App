import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, Clock, Search } from 'lucide-react'
import { EmployeeProjectBreakdownItem, ManagedProject } from '../../../../preload'
import {
  BreakdownDatePreset,
  getBreakdownDateRangeForPreset,
  validateCustomDateRange
} from '../../../../shared/breakdownDateUtils'
import { getIpcErrorMessage } from '../../../../shared/ipcErrorUtils'
import { PAGE_SIZE } from '../../../../shared/paginationUtils'
import { formatTaskDuration } from '../../../../shared/taskUtils'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Card, CardContent } from '../../components/ui/Card'
import { Pagination } from '../../components/ui/Pagination'
import { Skeleton } from '../../components/ui/Skeleton'

export function EmployeeProjectBreakdownView(): React.JSX.Element {
  const [preset, setPreset] = useState<BreakdownDatePreset>('all')
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')

  const [projects, setProjects] = useState<ManagedProject[]>([])
  const [projectsLoadFailed, setProjectsLoadFailed] = useState(false)
  const [projectSearch, setProjectSearch] = useState('')
  const [projectFilter, setProjectFilter] = useState('')

  const [offset, setOffset] = useState(0)
  const [items, setItems] = useState<EmployeeProjectBreakdownItem[]>([])
  const [total, setTotal] = useState(0)
  const [grandTotalMs, setGrandTotalMs] = useState(0)
  const [grandOpenCount, setGrandOpenCount] = useState(0)

  const [hasLoaded, setHasLoaded] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const reqIdRef = useRef(0)

  useEffect(() => {
    let mounted = true
    const loadAllProjects = async (): Promise<void> => {
      const collected: ManagedProject[] = []
      let pageOffset = 0
      const pageLimit = 100
      try {
        while (mounted) {
          const res = await window.api.projectsAdmin.list({
            status: 'all',
            limit: pageLimit,
            offset: pageOffset
          })
          if (!mounted) return
          collected.push(...res.items)
          pageOffset += res.items.length
          if (res.items.length === 0 || collected.length >= res.total) {
            break
          }
        }
        if (mounted) {
          setProjects(collected)
          setProjectsLoadFailed(false)
        }
      } catch {
        if (mounted) {
          setProjectsLoadFailed(true)
        }
      }
    }
    void loadAllProjects()
    return () => {
      mounted = false
    }
  }, [])

  const filteredProjects = useMemo(() => {
    const q = projectSearch.trim().toLowerCase()
    if (!q) return projects
    return projects.filter((p) => p.id === projectFilter || p.name.toLowerCase().includes(q))
  }, [projects, projectSearch, projectFilter])

  const customValidation = useMemo(() => {
    if (preset !== 'custom') return { ok: true as const }
    return validateCustomDateRange(customFrom, customTo)
  }, [preset, customFrom, customTo])

  const loadBreakdown = useCallback(async (): Promise<void> => {
    if (preset === 'custom' && !customValidation.ok) {
      reqIdRef.current += 1
      setItems([])
      setTotal(0)
      setGrandTotalMs(0)
      setGrandOpenCount(0)
      setError(null)
      setHasLoaded(false)
      setLoading(false)
      return
    }

    const reqId = ++reqIdRef.current
    setLoading(true)
    setError(null)

    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    const range =
      preset === 'custom'
        ? { from: customFrom.trim(), to: customTo.trim() }
        : getBreakdownDateRangeForPreset(preset)

    try {
      const res = await window.api.projectsAdmin.employeeBreakdown({
        ...(range.from && range.to ? { from: range.from, to: range.to, tz } : {}),
        project_id: projectFilter || undefined,
        limit: PAGE_SIZE,
        offset
      })
      if (reqId !== reqIdRef.current) return
      setItems(res.items)
      setTotal(res.total)
      setGrandTotalMs(res.grand_total_duration_ms)
      setGrandOpenCount(res.grand_open_entries_count)
      setHasLoaded(true)
    } catch (err) {
      if (reqId !== reqIdRef.current) return
      setError(getIpcErrorMessage(err, 'Failed to load employee project breakdown.'))
    } finally {
      if (reqId === reqIdRef.current) {
        setLoading(false)
      }
    }
  }, [preset, customFrom, customTo, customValidation.ok, projectFilter, offset])

  useEffect(() => {
    let cancelled = false
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void loadBreakdown()
      }
    })
    return () => {
      cancelled = true
    }
  }, [loadBreakdown])

  const presetOptions: Array<{ id: BreakdownDatePreset; label: string }> = [
    { id: 'all', label: 'All time' },
    { id: 'today', label: 'Today' },
    { id: '7d', label: 'Last 7 days' },
    { id: '30d', label: 'Last 30 days' },
    { id: 'this_month', label: 'This month' },
    { id: 'custom', label: 'Custom' }
  ]

  return (
    <div className="space-y-4">
      {/* Summary Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Card>
          <CardContent className="pt-4 p-3.5">
            <div className="text-[11px] text-[var(--text-secondary)]">Grand Total Time</div>
            <div className="text-lg font-semibold text-[var(--text-primary)] tabular-nums">
              {formatTaskDuration(Math.floor(grandTotalMs / 1000))}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4 p-3.5">
            <div className="text-[11px] text-[var(--text-secondary)]">Employee-Project Pairs</div>
            <div className="text-lg font-semibold text-[var(--text-primary)] tabular-nums">
              {total}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4 p-3.5">
            <div className="text-[11px] text-[var(--text-secondary)]">Running / Paused Timers</div>
            <div className="text-lg font-semibold text-[var(--text-primary)] tabular-nums">
              {grandOpenCount}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filters + Table Card */}
      <Card>
        <CardContent className="p-0">
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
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
                    aria-label="Custom start date"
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
                    aria-label="Custom end date"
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

            {/* Type-to-filter Project Picker */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={projectSearch}
                  onChange={(e) => setProjectSearch(e.target.value)}
                  placeholder="Filter projects..."
                  aria-label="Filter projects"
                  className="w-36 pl-8 pr-2.5 py-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                />
              </div>
              <select
                aria-label="Select project"
                value={projectFilter}
                onChange={(e) => {
                  setProjectFilter(e.target.value)
                  setOffset(0)
                }}
                className="px-2.5 py-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
              >
                <option value="">All projects</option>
                {filteredProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.archived ? ' (Archived)' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {projectsLoadFailed && (
            <div className="mx-4 mt-3 text-[11px] text-[var(--text-secondary)]">
              Could not load projects; showing all projects only.
            </div>
          )}

          {preset === 'custom' && !customValidation.ok ? (
            <div className="m-4 px-3.5 py-2 rounded-[var(--radius-sm)] border border-[var(--color-warning)]/30 bg-[var(--color-warning-bg)] text-xs text-[var(--color-warning)]">
              {customValidation.error}
            </div>
          ) : (
            <>
              {loading && hasLoaded && (
                <div
                  aria-label="Refreshing employee project breakdown"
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
                  <Button size="sm" variant="outline" onClick={() => void loadBreakdown()}>
                    Retry
                  </Button>
                </div>
              )}

              {!(error && !hasLoaded) &&
                (loading && !hasLoaded ? (
                  <div className="p-4 space-y-2.5">
                    <Skeleton className="h-9 w-full" />
                    <Skeleton className="h-9 w-full" />
                    <Skeleton className="h-9 w-full" />
                  </div>
                ) : items.length === 0 ? (
                  <div className="py-12 px-4 text-center text-sm font-medium text-[var(--text-secondary)]">
                    No tracked project time matches these filters.
                  </div>
                ) : (
                  <div
                    className={`overflow-x-auto transition-opacity ${loading ? 'opacity-65' : ''}`}
                  >
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-app)]/40 text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                          <th className="py-2.5 px-4 font-semibold">Employee</th>
                          <th className="py-2.5 px-3 font-semibold">Project</th>
                          <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                            Entries
                          </th>
                          <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap">
                            Total Time
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)] text-xs">
                        {items.map((row) => (
                          <tr
                            key={`${row.user_id}:${row.project_id}`}
                            className="hover:bg-[var(--bg-row-hover)] transition-colors"
                          >
                            <td className="py-2.5 px-4 max-w-[240px]">
                              <div
                                className="font-medium text-sm text-[var(--text-primary)] truncate"
                                title={row.user_name}
                              >
                                {row.user_name}
                              </div>
                              <div
                                className="text-[11px] text-[var(--text-secondary)] truncate"
                                title={row.user_email}
                              >
                                {row.user_email}
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-medium text-[var(--text-primary)]">
                                  {row.project_name}
                                </span>
                                {row.archived && <Badge variant="neutral">Archived</Badge>}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap font-semibold text-[var(--text-primary)]">
                              {row.entry_count}
                            </td>
                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-2">
                                {row.open_entries_count > 0 && (
                                  <Badge variant="success">
                                    <Clock className="w-3 h-3 mr-1" />
                                    Timer open
                                  </Badge>
                                )}
                                <span className="font-semibold text-[var(--text-primary)] tabular-nums">
                                  {row.total_duration_ms > 0 && row.total_duration_ms < 60000
                                    ? '<1m'
                                    : formatTaskDuration(Math.floor(row.total_duration_ms / 1000))}
                                </span>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}

              <Pagination
                total={total}
                limit={PAGE_SIZE}
                offset={offset}
                disabled={loading}
                onPageChange={setOffset}
              />
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
