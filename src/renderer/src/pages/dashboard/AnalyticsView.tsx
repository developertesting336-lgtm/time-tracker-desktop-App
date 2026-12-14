import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  BarChart3,
  Calendar,
  Clock,
  GitCompare,
  RefreshCw,
  Search,
  TrendingUp,
  Users
} from 'lucide-react'
import type {
  AnalyticsCompareUser,
  AnalyticsMonthlyItem,
  AnalyticsMonthlyMonth,
  AnalyticsOvertimeItem,
  AnalyticsProductivityItem,
  AnalyticsWeeklyItem,
  AnalyticsWorkloadItem
} from '../../../../preload'
import {
  formatActivityScore,
  formatAnalyticsDuration,
  getAnalyticsDateRangeForPreset,
  getWorkloadStatusMeta,
  validateAnalyticsCustomRange,
  type AnalyticsDatePreset
} from '../../../../shared/analyticsUtils'
import { getIpcErrorMessage } from '../../../../shared/ipcErrorUtils'
import { PAGE_SIZE } from '../../../../shared/paginationUtils'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Card, CardContent } from '../../components/ui/Card'
import { Pagination } from '../../components/ui/Pagination'
import { Skeleton } from '../../components/ui/Skeleton'

type AnalyticsSubTab = 'productivity' | 'workload' | 'overtime' | 'comparison' | 'weekly' | 'monthly'
type ProductivitySort = 'duration_desc' | 'duration_asc' | 'name_asc'

const PRESET_OPTIONS: Array<{ id: AnalyticsDatePreset; label: string }> = [
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: 'this_month', label: 'This month' },
  { id: 'custom', label: 'Custom' }
]

const SUB_TABS: Array<{ id: AnalyticsSubTab; label: string }> = [
  { id: 'productivity', label: 'Productivity' },
  { id: 'workload', label: 'Workload' },
  { id: 'overtime', label: 'Overtime' },
  { id: 'comparison', label: 'Comparison' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' }
]

export function AnalyticsView(): React.JSX.Element {
  const [subTab, setSubTab] = useState<AnalyticsSubTab>('productivity')
  const [preset, setPreset] = useState<AnalyticsDatePreset>('30d')
  const defaultRange = useMemo(() => getAnalyticsDateRangeForPreset('30d'), [])
  const [customFrom, setCustomFrom] = useState(defaultRange.from)
  const [customTo, setCustomTo] = useState(defaultRange.to)

  const [searchInput, setSearchInput] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [sort, setSort] = useState<ProductivitySort>('duration_desc')
  const [offset, setOffset] = useState(0)

  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const reqIdRef = useRef(0)

  // User directory for Comparison & Weekly filter
  const [directoryUsers, setDirectoryUsers] = useState<
    Array<{ user_id: string; user_name: string; user_email: string }>
  >([])
  const [compareIds, setCompareIds] = useState<string[]>([])
  const [weeklyUserId, setWeeklyUserId] = useState<string>('')

  // Productivity state
  const [prodItems, setProdItems] = useState<AnalyticsProductivityItem[]>([])
  const [prodTotal, setProdTotal] = useState(0)
  const [prodSummary, setProdSummary] = useState<{
    total_duration_ms: number
    overtime_ms: number
    avg_activity_score: number | null
  }>({ total_duration_ms: 0, overtime_ms: 0, avg_activity_score: null })

  // Workload state
  const [workloadItems, setWorkloadItems] = useState<AnalyticsWorkloadItem[]>([])
  const [workloadTotal, setWorkloadTotal] = useState(0)
  const [workloadSummary, setWorkloadSummary] = useState({
    total_users: 0,
    overloaded_count: 0,
    normal_count: 0,
    avg_utilization: 0
  })

  // Overtime state
  const [overtimeItems, setOvertimeItems] = useState<AnalyticsOvertimeItem[]>([])
  const [overtimeTotal, setOvertimeTotal] = useState(0)
  const [overtimeSummary, setOvertimeSummary] = useState({
    total_overtime_ms: 0,
    users_with_overtime: 0
  })

  // Comparison state
  const [compareUsers, setCompareUsers] = useState<AnalyticsCompareUser[]>([])

  // Weekly state
  const [weeklyItems, setWeeklyItems] = useState<AnalyticsWeeklyItem[]>([])
  const [weeklyTotal, setWeeklyTotal] = useState(0)

  // Monthly state
  const [monthlyMonths, setMonthlyMonths] = useState<AnalyticsMonthlyMonth[]>([])
  const [monthlyItems, setMonthlyItems] = useState<AnalyticsMonthlyItem[]>([])
  const [monthlyTotal, setMonthlyTotal] = useState(0)
  const [monthlySummary, setMonthlySummary] = useState({
    total_duration_ms: 0,
    overtime_ms: 0,
    days_present: 0,
    late_days: 0,
    absences: 0
  })

  // Debounce search
  useEffect(() => {
    const t = setTimeout(() => {
      setSearchQuery(searchInput.trim())
      setOffset(0)
    }, 300)
    return () => clearTimeout(t)
  }, [searchInput])

  const resolvedRange = useMemo(() => {
    if (preset === 'custom') {
      const check = validateAnalyticsCustomRange(customFrom, customTo)
      if (!check.ok) {
        return { valid: false as const, error: check.error, from: customFrom, to: customTo }
      }
      return { valid: true as const, error: null, from: customFrom, to: customTo }
    }
    const r = getAnalyticsDateRangeForPreset(preset)
    return { valid: true as const, error: null, from: r.from, to: r.to }
  }, [preset, customFrom, customTo])

  // Load user directory once for Comparison and Weekly filters
  useEffect(() => {
    let active = true
    window.api.analytics
      .productivity({ limit: 100, offset: 0 })
      .then((res) => {
        if (!active) return
        const users = res.items.map((u) => ({
          user_id: u.user_id,
          user_name: u.user_name,
          user_email: u.user_email
        }))
        setDirectoryUsers(users)
        if (users.length >= 2) {
          setCompareIds((prev) => (prev.length >= 2 ? prev : [users[0].user_id, users[1].user_id]))
        }
      })
      .catch(() => {
        // Non-blocking directory load
      })
    return () => {
      active = false
    }
  }, [])

  const loadCurrentTab = useCallback(async () => {
    const myReq = ++reqIdRef.current
    if (!resolvedRange.valid) {
      setError(resolvedRange.error)
      setLoading(false)
      return
    }

    setLoading(true)
    setError(null)
    try {
      const { from, to } = resolvedRange
      if (subTab === 'productivity') {
        const res = await window.api.analytics.productivity({
          from,
          to,
          q: searchQuery || undefined,
          sort,
          limit: PAGE_SIZE,
          offset
        })
        if (reqIdRef.current !== myReq) return
        setProdItems(res.items)
        setProdTotal(res.total)
        setProdSummary(res.summary)
      } else if (subTab === 'workload') {
        const res = await window.api.analytics.workload({
          from,
          to,
          q: searchQuery || undefined,
          limit: PAGE_SIZE,
          offset
        })
        if (reqIdRef.current !== myReq) return
        setWorkloadItems(res.items)
        setWorkloadTotal(res.total)
        setWorkloadSummary(res.summary)
      } else if (subTab === 'overtime') {
        const res = await window.api.analytics.overtime({
          from,
          to,
          q: searchQuery || undefined,
          limit: PAGE_SIZE,
          offset
        })
        if (reqIdRef.current !== myReq) return
        setOvertimeItems(res.items)
        setOvertimeTotal(res.total)
        setOvertimeSummary(res.summary)
      } else if (subTab === 'comparison') {
        if (compareIds.length < 2) {
          if (reqIdRef.current !== myReq) return
          setCompareUsers([])
          return
        }
        const res = await window.api.analytics.compare({
          user_ids: compareIds,
          from,
          to
        })
        if (reqIdRef.current !== myReq) return
        setCompareUsers(res.users)
      } else if (subTab === 'weekly') {
        const res = await window.api.analytics.weekly({
          from,
          to,
          user_id: weeklyUserId || undefined,
          limit: PAGE_SIZE,
          offset
        })
        if (reqIdRef.current !== myReq) return
        setWeeklyItems(res.weeks)
        setWeeklyTotal(res.total)
      } else if (subTab === 'monthly') {
        const res = await window.api.analytics.monthly({
          from,
          to,
          q: searchQuery || undefined,
          limit: PAGE_SIZE,
          offset
        })
        if (reqIdRef.current !== myReq) return
        setMonthlyMonths(res.months)
        setMonthlyItems(res.items)
        setMonthlyTotal(res.total)
        setMonthlySummary(res.summary)
      }
    } catch (err) {
      if (reqIdRef.current !== myReq) return
      setError(getIpcErrorMessage(err, 'Failed to load analytics'))
    } finally {
      if (reqIdRef.current === myReq) {
        setLoading(false)
      }
    }
  }, [subTab, resolvedRange, searchQuery, sort, offset, compareIds, weeklyUserId])

  useEffect(() => {
    let cancelled = false
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void loadCurrentTab()
      }
    })
    return () => {
      cancelled = true
    }
  }, [loadCurrentTab])

  const handleSubTabChange = (next: AnalyticsSubTab): void => {
    setSubTab(next)
    setOffset(0)
    setError(null)
  }

  const handlePresetChange = (next: AnalyticsDatePreset): void => {
    setPreset(next)
    setOffset(0)
    if (next !== 'custom') {
      const r = getAnalyticsDateRangeForPreset(next)
      setCustomFrom(r.from)
      setCustomTo(r.to)
    }
  }

  const toggleCompareUser = (userId: string): void => {
    setCompareIds((prev) => {
      if (prev.includes(userId)) {
        return prev.filter((id) => id !== userId)
      }
      if (prev.length >= 10) return prev
      return [...prev, userId]
    })
  }

  const activeTotal =
    subTab === 'productivity'
      ? prodTotal
      : subTab === 'workload'
        ? workloadTotal
        : subTab === 'overtime'
          ? overtimeTotal
          : subTab === 'weekly'
            ? weeklyTotal
            : subTab === 'monthly'
              ? monthlyTotal
              : 0

  const maxCompareDuration = Math.max(
    1,
    ...compareUsers.map((u) => u.total_duration_ms)
  )
  const maxWeeklyDuration = Math.max(
    1,
    ...weeklyItems.map((w) => w.total_duration_ms)
  )

  return (
    <div className="space-y-4">
      {/* Header & Sub-tab switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            Advanced Analytics
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            Based on stopped time entries only; active running timers are excluded.
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => void loadCurrentTab()}
          disabled={loading}
          aria-label="Refresh analytics"
        >
          <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {/* Sub-navigation pills */}
      <div className="flex flex-wrap items-center gap-1.5 bg-[var(--bg-surface)] p-1 rounded-[var(--radius-md)] border border-[var(--border-subtle)] w-fit">
        {SUB_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => handleSubTabChange(t.id)}
            className={`px-3 py-1.5 rounded-[var(--radius-sm)] text-xs font-semibold cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
              subTab === t.id
                ? 'bg-[var(--accent-muted)] text-[var(--accent-text)] border border-[var(--accent-primary)]/40'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Filter Bar */}
      <Card>
        <CardContent className="p-3 flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5 text-[var(--text-muted)] mr-1" />
            {PRESET_OPTIONS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handlePresetChange(p.id)}
                className={`px-2.5 py-1 rounded-[var(--radius-sm)] text-xs font-medium cursor-pointer transition-colors ${
                  preset === p.id
                    ? 'bg-[var(--accent-muted)] text-[var(--accent-text)] border border-[var(--accent-primary)]/40'
                    : 'bg-[var(--bg-app)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {preset === 'custom' && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                From
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => {
                    setCustomFrom(e.target.value)
                    setOffset(0)
                  }}
                  className="bg-[var(--bg-app)] border border-[var(--border-subtle)] rounded-[var(--radius-sm)] px-2 py-1 text-xs text-[var(--text-primary)]"
                />
              </label>
              <label className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                To
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => {
                    setCustomTo(e.target.value)
                    setOffset(0)
                  }}
                  className="bg-[var(--bg-app)] border border-[var(--border-subtle)] rounded-[var(--radius-sm)] px-2 py-1 text-xs text-[var(--text-primary)]"
                />
              </label>
            </div>
          )}

          {(subTab === 'productivity' ||
            subTab === 'workload' ||
            subTab === 'overtime' ||
            subTab === 'monthly') && (
            <div className="relative flex-1 min-w-[200px] max-w-xs ml-auto">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search employee..."
                aria-label="Search employee"
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-[var(--bg-app)] border border-[var(--border-subtle)] rounded-[var(--radius-sm)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
              />
            </div>
          )}

          {subTab === 'productivity' && (
            <select
              value={sort}
              onChange={(e) => {
                setSort(e.target.value as ProductivitySort)
                setOffset(0)
              }}
              aria-label="Sort productivity"
              className="bg-[var(--bg-app)] border border-[var(--border-subtle)] rounded-[var(--radius-sm)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              <option value="duration_desc">Hours (High to Low)</option>
              <option value="duration_asc">Hours (Low to High)</option>
              <option value="name_asc">Name (A to Z)</option>
            </select>
          )}

          {subTab === 'weekly' && (
            <select
              value={weeklyUserId}
              onChange={(e) => {
                setWeeklyUserId(e.target.value)
                setOffset(0)
              }}
              aria-label="Filter weekly by employee"
              className="bg-[var(--bg-app)] border border-[var(--border-subtle)] rounded-[var(--radius-sm)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] ml-auto"
            >
              <option value="">All scoped employees</option>
              {directoryUsers.map((u) => (
                <option key={u.user_id} value={u.user_id}>
                  {u.user_name} ({u.user_email})
                </option>
              ))}
            </select>
          )}
        </CardContent>
      </Card>

      {/* Error banner */}
      {error && (
        <div className="flex items-center gap-2 p-3 rounded-[var(--radius-md)] bg-[var(--danger-muted)] border border-[var(--danger-border)] text-xs text-[var(--danger-text)]">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Loading skeleton */}
      {loading && (
        <Card>
          <CardContent className="p-4 space-y-2">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
          </CardContent>
        </Card>
      )}

      {/* PRODUCTIVITY VIEW */}
      {!loading && !error && subTab === 'productivity' && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" /> Total Tracked Hours
                </div>
                <div className="text-lg font-semibold text-[var(--text-primary)] mt-1 tabular-nums">
                  {formatAnalyticsDuration(prodSummary.total_duration_ms)}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5" /> Total Overtime
                </div>
                <div className="text-lg font-semibold text-[var(--text-primary)] mt-1 tabular-nums">
                  {formatAnalyticsDuration(prodSummary.overtime_ms)}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
                  <BarChart3 className="w-3.5 h-3.5" /> Avg Activity Score (Informational)
                </div>
                <div className="text-lg font-semibold text-[var(--text-primary)] mt-1 tabular-nums">
                  {formatActivityScore(prodSummary.avg_activity_score)}
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                    <th className="py-2.5 px-4 font-medium">Employee</th>
                    <th className="py-2.5 px-4 font-medium text-right">Total Hours</th>
                    <th className="py-2.5 px-4 font-medium text-right">Entries</th>
                    <th className="py-2.5 px-4 font-medium text-right">Active Days</th>
                    <th className="py-2.5 px-4 font-medium text-right">Overtime</th>
                    <th className="py-2.5 px-4 font-medium text-right">
                      Activity Score (Informational)
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {prodItems.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-[var(--text-muted)]">
                        No productivity records match these filters.
                      </td>
                    </tr>
                  ) : (
                    prodItems.map((row) => (
                      <tr
                        key={row.user_id}
                        className="border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-hover)]/40"
                      >
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-[var(--text-primary)]">{row.user_name}</div>
                          <div className="text-[11px] text-[var(--text-muted)]">{row.user_email}</div>
                        </td>
                        <td className="py-2.5 px-4 text-right font-medium tabular-nums">
                          {formatAnalyticsDuration(row.total_duration_ms)}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums">{row.entries_count}</td>
                        <td className="py-2.5 px-4 text-right tabular-nums">{row.active_days}</td>
                        <td className="py-2.5 px-4 text-right tabular-nums">
                          {formatAnalyticsDuration(row.overtime_ms)}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums text-[var(--text-secondary)]">
                          {formatActivityScore(row.activity_score)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </>
      )}

      {/* WORKLOAD VIEW */}
      {!loading && !error && subTab === 'workload' && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)]">Overloaded (&gt;110%)</div>
                <div className="text-lg font-semibold text-[var(--danger-text)] mt-1 tabular-nums">
                  {workloadSummary.overloaded_count}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)]">Normal Workload</div>
                <div className="text-lg font-semibold text-[var(--text-primary)] mt-1 tabular-nums">
                  {workloadSummary.normal_count}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)]">Avg Utilization</div>
                <div className="text-lg font-semibold text-[var(--text-primary)] mt-1 tabular-nums">
                  {workloadSummary.avg_utilization}%
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                    <th className="py-2.5 px-4 font-medium">Employee</th>
                    <th className="py-2.5 px-4 font-medium text-right">Actual</th>
                    <th className="py-2.5 px-4 font-medium text-right">Expected (to today)</th>
                    <th className="py-2.5 px-4 font-medium w-44">Utilization</th>
                    <th className="py-2.5 px-4 font-medium text-right">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {workloadItems.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-[var(--text-muted)]">
                        No workload records match these filters.
                      </td>
                    </tr>
                  ) : (
                    workloadItems.map((row) => {
                      const meta = getWorkloadStatusMeta(row.status)
                      const barPct = Math.min(100, Math.max(0, row.utilization_pct))
                      return (
                        <tr
                          key={row.user_id}
                          className="border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-hover)]/40"
                        >
                          <td className="py-2.5 px-4">
                            <div className="font-medium text-[var(--text-primary)]">{row.user_name}</div>
                            <div className="text-[11px] text-[var(--text-muted)]">{row.user_email}</div>
                          </td>
                          <td className="py-2.5 px-4 text-right font-medium tabular-nums">
                            {formatAnalyticsDuration(row.total_duration_ms)}
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums text-[var(--text-secondary)]">
                            {formatAnalyticsDuration(row.expected_ms)}
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="flex items-center gap-2">
                              <div className="flex-1 h-2 rounded-full bg-[var(--bg-app)] overflow-hidden border border-[var(--border-subtle)]">
                                <div
                                  className={`h-full rounded-full ${
                                    row.status === 'overloaded'
                                      ? 'bg-[var(--danger-text)]'
                                      : 'bg-[var(--accent-primary)]'
                                  }`}
                                  style={{ width: `${barPct}%` }}
                                />
                              </div>
                              <span className="tabular-nums w-12 text-right font-medium">
                                {row.utilization_pct}%
                              </span>
                            </div>
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <Badge variant={meta.variant}>{meta.label}</Badge>
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </>
      )}

      {/* OVERTIME VIEW */}
      {!loading && !error && subTab === 'overtime' && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)]">Total Overtime</div>
                <div className="text-lg font-semibold text-[var(--text-primary)] mt-1 tabular-nums">
                  {formatAnalyticsDuration(overtimeSummary.total_overtime_ms)}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)]">Employees With Overtime</div>
                <div className="text-lg font-semibold text-[var(--text-primary)] mt-1 tabular-nums">
                  {overtimeSummary.users_with_overtime}
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                    <th className="py-2.5 px-4 font-medium">Employee</th>
                    <th className="py-2.5 px-4 font-medium text-right">Total Hours</th>
                    <th className="py-2.5 px-4 font-medium text-right">Regular Hours</th>
                    <th className="py-2.5 px-4 font-medium text-right">Overtime</th>
                    <th className="py-2.5 px-4 font-medium text-right">Overtime Days</th>
                  </tr>
                </thead>
                <tbody>
                  {overtimeItems.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-[var(--text-muted)]">
                        No overtime records match these filters.
                      </td>
                    </tr>
                  ) : (
                    overtimeItems.map((row) => (
                      <tr
                        key={row.user_id}
                        className="border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-hover)]/40"
                      >
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-[var(--text-primary)]">{row.user_name}</div>
                          <div className="text-[11px] text-[var(--text-muted)]">{row.user_email}</div>
                        </td>
                        <td className="py-2.5 px-4 text-right font-medium tabular-nums">
                          {formatAnalyticsDuration(row.total_duration_ms)}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums text-[var(--text-secondary)]">
                          {formatAnalyticsDuration(row.regular_ms)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-semibold tabular-nums text-[var(--warning-text)]">
                          {formatAnalyticsDuration(row.overtime_ms)}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums">{row.overtime_days}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </>
      )}

      {/* COMPARISON VIEW */}
      {!loading && !error && subTab === 'comparison' && (
        <div className="space-y-4">
          <Card>
            <CardContent className="p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[var(--text-primary)] flex items-center gap-1.5">
                  <GitCompare className="w-3.5 h-3.5" /> Select 2 to 10 Employees to Compare
                </span>
                <span className="text-[var(--text-muted)]">{compareIds.length} selected</span>
              </div>
              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                {directoryUsers.map((u) => {
                  const selected = compareIds.includes(u.user_id)
                  return (
                    <button
                      key={u.user_id}
                      type="button"
                      onClick={() => toggleCompareUser(u.user_id)}
                      className={`px-2.5 py-1 rounded-[var(--radius-sm)] text-xs cursor-pointer border transition-colors ${
                        selected
                          ? 'bg-[var(--accent-muted)] text-[var(--accent-text)] border-[var(--accent-primary)]/40 font-medium'
                          : 'bg-[var(--bg-app)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {u.user_name}
                    </button>
                  )
                })}
              </div>
              {compareIds.length < 2 && (
                <p className="text-xs text-[var(--warning-text)]">
                  Select at least 2 employees to run a comparison.
                </p>
              )}
            </CardContent>
          </Card>

          {compareIds.length >= 2 && (
            <Card>
              <CardContent className="p-0 overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                      <th className="py-2.5 px-4 font-medium">Employee</th>
                      <th className="py-2.5 px-4 font-medium w-44">Hours Comparison</th>
                      <th className="py-2.5 px-4 font-medium text-right">Overtime</th>
                      <th className="py-2.5 px-4 font-medium text-right">Days Present</th>
                      <th className="py-2.5 px-4 font-medium text-right">Late Days</th>
                      <th className="py-2.5 px-4 font-medium text-right">Absences</th>
                      <th className="py-2.5 px-4 font-medium text-right">
                        Activity Score (Informational)
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {compareUsers.map((u) => {
                      const pct = Math.round((u.total_duration_ms / maxCompareDuration) * 100)
                      return (
                        <tr
                          key={u.user_id}
                          className="border-b border-[var(--border-subtle)] last:border-b-0"
                        >
                          <td className="py-2.5 px-4">
                            <div className="font-medium text-[var(--text-primary)]">{u.user_name}</div>
                            <div className="text-[11px] text-[var(--text-muted)]">{u.user_email}</div>
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="flex items-center gap-2">
                              <div className="flex-1 h-2 rounded-full bg-[var(--bg-app)] overflow-hidden border border-[var(--border-subtle)]">
                                <div
                                  className="h-full rounded-full bg-[var(--accent-primary)]"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <span className="tabular-nums font-medium w-14 text-right">
                                {formatAnalyticsDuration(u.total_duration_ms)}
                              </span>
                            </div>
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums">
                            {formatAnalyticsDuration(u.overtime_ms)}
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums">{u.days_present}</td>
                          <td className="py-2.5 px-4 text-right tabular-nums">{u.late_days}</td>
                          <td className="py-2.5 px-4 text-right tabular-nums">{u.absences}</td>
                          <td className="py-2.5 px-4 text-right tabular-nums text-[var(--text-secondary)]">
                            {formatActivityScore(u.activity_score)}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* WEEKLY VIEW */}
      {!loading && !error && subTab === 'weekly' && (
        <Card>
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                  <th className="py-2.5 px-4 font-medium">Week</th>
                  <th className="py-2.5 px-4 font-medium w-48">Total Hours</th>
                  <th className="py-2.5 px-4 font-medium text-right">Entries</th>
                  <th className="py-2.5 px-4 font-medium text-right">Active Employees</th>
                  <th className="py-2.5 px-4 font-medium text-right">
                    Activity Score (Informational)
                  </th>
                </tr>
              </thead>
              <tbody>
                {weeklyItems.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[var(--text-muted)]">
                      No weekly records for this range.
                    </td>
                  </tr>
                ) : (
                  weeklyItems.map((w) => {
                    const pct = Math.round((w.total_duration_ms / maxWeeklyDuration) * 100)
                    return (
                      <tr
                        key={w.week_start}
                        className="border-b border-[var(--border-subtle)] last:border-b-0"
                      >
                        <td className="py-2.5 px-4 font-medium text-[var(--text-primary)]">
                          <div className="flex items-center gap-2">
                            <span className="tabular-nums">
                              {w.week_start} – {w.week_end}
                            </span>
                            {w.partial && <Badge variant="warning">Partial</Badge>}
                          </div>
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="flex items-center gap-2">
                            <div className="flex-1 h-2 rounded-full bg-[var(--bg-app)] overflow-hidden border border-[var(--border-subtle)]">
                              <div
                                className="h-full rounded-full bg-[var(--accent-primary)]"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span className="tabular-nums font-medium w-14 text-right">
                              {formatAnalyticsDuration(w.total_duration_ms)}
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums">{w.entries_count}</td>
                        <td className="py-2.5 px-4 text-right tabular-nums">{w.active_users}</td>
                        <td className="py-2.5 px-4 text-right tabular-nums text-[var(--text-secondary)]">
                          {formatActivityScore(w.activity_score)}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* MONTHLY VIEW */}
      {!loading && !error && subTab === 'monthly' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)]">Total Hours</div>
                <div className="text-lg font-semibold text-[var(--text-primary)] mt-1 tabular-nums">
                  {formatAnalyticsDuration(monthlySummary.total_duration_ms)}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)]">Overtime</div>
                <div className="text-lg font-semibold text-[var(--text-primary)] mt-1 tabular-nums">
                  {formatAnalyticsDuration(monthlySummary.overtime_ms)}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)]">Days Present / Late</div>
                <div className="text-lg font-semibold text-[var(--text-primary)] mt-1 tabular-nums">
                  {monthlySummary.days_present} / {monthlySummary.late_days}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)]">Absences</div>
                <div className="text-lg font-semibold text-[var(--text-primary)] mt-1 tabular-nums">
                  {monthlySummary.absences}
                </div>
              </CardContent>
            </Card>
          </div>

          {monthlyMonths.length > 0 && (
            <Card>
              <CardContent className="p-3 space-y-2">
                <div className="text-xs font-medium text-[var(--text-primary)] flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5" /> Monthly Trend Breakdown
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {monthlyMonths.map((m) => (
                    <div
                      key={m.month}
                      className="p-2.5 rounded-[var(--radius-sm)] bg-[var(--bg-app)] border border-[var(--border-subtle)] text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[var(--text-primary)]">{m.month}</span>
                        {m.partial && <Badge variant="warning">Partial</Badge>}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {m.from} – {m.to}
                      </div>
                      <div className="flex justify-between pt-1">
                        <span>Hours: {formatAnalyticsDuration(m.total_duration_ms)}</span>
                        <span>OT: {formatAnalyticsDuration(m.overtime_ms)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                    <th className="py-2.5 px-4 font-medium">Employee</th>
                    <th className="py-2.5 px-4 font-medium text-right">Total Hours</th>
                    <th className="py-2.5 px-4 font-medium text-right">Overtime</th>
                    <th className="py-2.5 px-4 font-medium text-right">Days Present</th>
                    <th className="py-2.5 px-4 font-medium text-right">Late Days</th>
                    <th className="py-2.5 px-4 font-medium text-right">Absences</th>
                  </tr>
                </thead>
                <tbody>
                  {monthlyItems.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-[var(--text-muted)]">
                        No monthly records match these filters.
                      </td>
                    </tr>
                  ) : (
                    monthlyItems.map((row) => (
                      <tr
                        key={row.user_id}
                        className="border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-hover)]/40"
                      >
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-[var(--text-primary)]">{row.user_name}</div>
                          <div className="text-[11px] text-[var(--text-muted)]">{row.user_email}</div>
                        </td>
                        <td className="py-2.5 px-4 text-right font-medium tabular-nums">
                          {formatAnalyticsDuration(row.total_duration_ms)}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums">
                          {formatAnalyticsDuration(row.overtime_ms)}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums">{row.days_present}</td>
                        <td className="py-2.5 px-4 text-right tabular-nums">{row.late_days}</td>
                        <td className="py-2.5 px-4 text-right tabular-nums">{row.absences}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Pagination for paged tabs */}
      {!loading && !error && subTab !== 'comparison' && activeTotal > 0 && (
        <Pagination
          total={activeTotal}
          offset={offset}
          onPageChange={setOffset}
        />
      )}
    </div>
  )
}
