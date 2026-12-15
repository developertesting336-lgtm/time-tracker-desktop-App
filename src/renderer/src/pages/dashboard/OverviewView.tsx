import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import {
  AlertCircle,
  Clock,
  Activity,
  Users,
  Search,
  MousePointerClick,
  Keyboard,
  Camera,
  Eye,
  Pencil,
  Trash2,
  Square,
  Play,
  Pause
} from 'lucide-react'
import {
  AdminUserListItem,
  AuthStatus,
  ReportByUserItem,
  ReportSummaryResponse,
  UserRole
} from '../../../../preload'
import { formatDurationHhMm } from '../../../../shared/timeUtils'
import { Card, CardContent } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { DashboardTopBar } from './DashboardTopBar'
import { DatePreset, getLocalDateRangeForPreset } from './datePresets'
import { useDebouncedValue } from './teamUtils'
import { CreateUserModal } from './CreateUserModal'
import { EditUserModal, EditableUserTarget } from './EditUserModal'
import { DeactivateUserModal, DeactivateUserTarget } from './DeactivateUserModal'
import { ScreenshotModal, ScreenshotModalTarget } from './ScreenshotModal'
import { UserDetailsModal, UserDetailsTarget } from './UserDetailsModal'

interface OverviewViewProps {
  authStatus: AuthStatus
  onAddNewUser?: () => void
}

interface TeamActivityRow {
  key: string
  userId: string | null
  name: string
  email: string | null
  role: string
  isActive: boolean
  trackingStatus: 'running' | 'paused' | 'stopped'
  todayDurationMs: number
  totalDurationMs: number
  todayClicks: number
  totalClicks: number
  todayKeys: number
  totalKeys: number
  todayMouseSeconds: number
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'U'
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase()
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
}

function getHandle(email: string | null, name: string): string {
  if (email && email.includes('@')) {
    return `@${email.split('@')[0]}`
  }
  return `@${name.trim().toLowerCase().replace(/\s+/g, '') || 'user'}`
}

export function OverviewView({
  authStatus,
  onAddNewUser
}: OverviewViewProps): React.JSX.Element {
  const isAdmin = authStatus.user?.role === 'admin' || authStatus.user?.role === 'super_admin'
  const canAutoRefresh =
    authStatus.user?.role === 'admin' ||
    authStatus.user?.role === 'super_admin' ||
    authStatus.user?.role === 'manager'
  const currentUserId = authStatus.user?.id ?? ''
  const userTimeZone = useMemo(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    []
  )
  const initialRange = getLocalDateRangeForPreset('7d')

  const [preset, setPreset] = useState<DatePreset>('7d')
  const [fromDate, setFromDate] = useState(initialRange.from)
  const [toDate, setToDate] = useState(initialRange.to)
  const [searchQuery, setSearchQuery] = useState('')
  const debouncedSearch = useDebouncedValue(searchQuery, 300)
  const [roleFilter, setRoleFilter] = useState<'' | 'admin' | 'manager' | 'user'>('')
  const [statusFilter, setStatusFilter] = useState<'' | 'active' | 'blocked'>('')
  const [sortBy, setSortBy] = useState<string>('created_at_desc')
  const [page, setPage] = useState(1)
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [editingUser, setEditingUser] = useState<EditableUserTarget | null>(null)
  const [deactivatingUser, setDeactivatingUser] = useState<DeactivateUserTarget | null>(null)
  const [screenshotUser, setScreenshotUser] = useState<ScreenshotModalTarget | null>(null)
  const [detailsUser, setDetailsUser] = useState<UserDetailsTarget | null>(null)

  const [summary, setSummary] = useState<ReportSummaryResponse | null>(null)
  const [totalMembers, setTotalMembers] = useState<number | null>(null)
  const [adminItems, setAdminItems] = useState<AdminUserListItem[]>([])
  const [usersTotal, setUsersTotal] = useState(0)
  const [byUserRange, setByUserRange] = useState<ReportByUserItem[]>([])
  const [byUserToday, setByUserToday] = useState<ReportByUserItem[]>([])
  const [initialLoading, setInitialLoading] = useState(true)
  const [isFetchingSummary, setIsFetchingSummary] = useState(false)
  const [isFetchingUsers, setIsFetchingUsers] = useState(false)
  const isMountedRef = useRef(true)
  const hasLoadedSummaryRef = useRef(false)
  const hasLoadedUsersRef = useRef(false)
  const summaryRequestIdRef = useRef(0)
  const usersRequestIdRef = useRef(0)
  const inFlightCountRef = useRef(0)
  const lastLoadAtRef = useRef(0)
  const [error, setError] = useState<string | null>(null)
  const [usersError, setUsersError] = useState<string | null>(null)
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  const loadSummary = useCallback(
    async (options?: { silent?: boolean; showFetching?: boolean }): Promise<void> => {
      const silent = options?.silent ?? false
      const showFetching = options?.showFetching ?? !silent
      const reqId = ++summaryRequestIdRef.current
      inFlightCountRef.current += 1
      if (showFetching && hasLoadedSummaryRef.current) {
        setIsFetchingSummary(true)
      }
      if (!silent) {
        setError(null)
      }
      try {
        const [summaryRes, countRes] = await Promise.all([
          window.api.reports.summary({ from: fromDate, to: toDate, tz: userTimeZone }),
          isAdmin
            ? window.api.admins.listUsers({ page: 1, pageSize: 1, tz: userTimeZone })
            : Promise.resolve(null)
        ])

        if (!isMountedRef.current || reqId !== summaryRequestIdRef.current) return

        if (!summaryRes.ok) {
          if (!silent) {
            setError(summaryRes.error.message)
          }
          return
        }
        setError(null)
        setSummary(summaryRes.data)
        if (isAdmin && countRes && countRes.ok) {
          setTotalMembers(countRes.data.total)
        }
        hasLoadedSummaryRef.current = true
        setLastUpdatedAt(new Date())
      } catch (err) {
        if (isMountedRef.current && reqId === summaryRequestIdRef.current && !silent) {
          setError(err instanceof Error ? err.message : 'Failed to load overview.')
        }
      } finally {
        inFlightCountRef.current = Math.max(0, inFlightCountRef.current - 1)
        lastLoadAtRef.current = Date.now()
        if (isMountedRef.current && reqId === summaryRequestIdRef.current) {
          setIsFetchingSummary(false)
          if (!isAdmin || hasLoadedUsersRef.current) {
            setInitialLoading(false)
          }
        }
      }
    },
    [fromDate, toDate, userTimeZone, isAdmin]
  )

  const loadUsersPage = useCallback(
    async (options?: { silent?: boolean; showFetching?: boolean }): Promise<void> => {
      const silent = options?.silent ?? false
      const showFetching = options?.showFetching ?? !silent
      const reqId = ++usersRequestIdRef.current
      inFlightCountRef.current += 1
      if (showFetching && hasLoadedUsersRef.current) {
        setIsFetchingUsers(true)
      }
      if (!silent) {
        setUsersError(null)
      }
      try {
        if (isAdmin) {
          const res = await window.api.admins.listUsers({
            search: debouncedSearch.trim() || undefined,
            role: roleFilter || undefined,
            status: statusFilter || undefined,
            page,
            pageSize: 10,
            sort: sortBy,
            from: fromDate,
            to: toDate,
            tz: userTimeZone
          })

          if (!isMountedRef.current || reqId !== usersRequestIdRef.current) return

          if (!res.ok) {
            if (!silent) {
              setUsersError(res.error.message)
            }
            return
          }
          setUsersError(null)
          setAdminItems(res.data.items)
          setUsersTotal(res.data.total)
          if (res.data.page !== page) {
            setPage(res.data.page)
          }
          hasLoadedUsersRef.current = true
          setLastUpdatedAt(new Date())
        } else {
          const todayRange = getLocalDateRangeForPreset('today')
          const [rangeUsersRes, todayUsersRes] = await Promise.all([
            window.api.reports.byUser({
              from: fromDate,
              to: toDate,
              tz: userTimeZone,
              limit: 200,
              offset: 0
            }),
            window.api.reports.byUser({
              from: todayRange.from,
              to: todayRange.to,
              tz: userTimeZone,
              limit: 200,
              offset: 0
            })
          ])

          if (!isMountedRef.current || reqId !== usersRequestIdRef.current) return

          if (!rangeUsersRes.ok) {
            if (!silent) {
              setUsersError(rangeUsersRes.error.message)
            }
            return
          }
          setUsersError(null)
          setByUserRange(rangeUsersRes.data.items)
          setByUserToday(todayUsersRes.ok ? todayUsersRes.data.items : [])
          hasLoadedUsersRef.current = true
          setLastUpdatedAt(new Date())
        }
      } catch (err) {
        if (isMountedRef.current && reqId === usersRequestIdRef.current && !silent) {
          setUsersError(err instanceof Error ? err.message : 'Failed to load team list.')
        }
      } finally {
        inFlightCountRef.current = Math.max(0, inFlightCountRef.current - 1)
        lastLoadAtRef.current = Date.now()
        if (isMountedRef.current && reqId === usersRequestIdRef.current) {
          setIsFetchingUsers(false)
          setInitialLoading(false)
        }
      }
    },
    [
      isAdmin,
      debouncedSearch,
      roleFilter,
      statusFilter,
      page,
      sortBy,
      fromDate,
      toDate,
      userTimeZone
    ]
  )

  const loadOverview = useCallback(
    async (options?: { silent?: boolean; showFetching?: boolean }): Promise<void> => {
      await Promise.all([loadSummary(options), loadUsersPage(options)])
    },
    [loadSummary, loadUsersPage]
  )

  useEffect(() => {
    if (!canAutoRefresh) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && inFlightCountRef.current === 0) {
        void loadOverview({ silent: true })
      }
    }, 60_000)

    const handleVisibilityChange = (): void => {
      if (
        document.visibilityState === 'visible' &&
        inFlightCountRef.current === 0 &&
        Date.now() - lastLoadAtRef.current > 60_000
      ) {
        void loadOverview({ silent: true })
      }
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [canAutoRefresh, loadOverview])

  useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) {
        void loadSummary()
      }
    })
    return () => {
      cancelled = true
    }
  }, [loadSummary])

  useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) {
        void loadUsersPage()
      }
    })
    return () => {
      cancelled = true
    }
  }, [loadUsersPage])

  const openEntries = useMemo(() => summary?.open_entries.entries ?? [], [summary])
  const workingNowCount = openEntries.filter((e) => e.status === 'running').length

  const totalActivityCount = summary
    ? summary.totals.input_totals.click_count + summary.totals.input_totals.key_count
    : 0

  const rows = useMemo<TeamActivityRow[]>(() => {
    if (isAdmin) {
      return adminItems.map((u) => ({
        key: u.id,
        userId: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        isActive: u.is_active,
        trackingStatus: u.tracking_status,
        todayDurationMs: u.today_duration_ms,
        totalDurationMs: u.total_duration_ms,
        todayClicks: u.today_clicks,
        totalClicks: u.total_clicks,
        todayKeys: u.today_keys,
        totalKeys: u.total_keys,
        todayMouseSeconds: u.today_mouse_seconds
      }))
    }

    const todayMap = new Map<string, ReportByUserItem>()
    for (const item of byUserToday) {
      if (item.user_id) todayMap.set(item.user_id, item)
    }

    const openStatusMap = new Map<string, 'running' | 'paused'>()
    for (const entry of openEntries) {
      if (!entry.user_id) continue
      const existing = openStatusMap.get(entry.user_id)
      if (entry.status === 'running' || existing !== 'running') {
        openStatusMap.set(entry.user_id, entry.status === 'running' ? 'running' : 'paused')
      }
    }

    return byUserRange.map((item, idx) => {
      const todayStats = item.user_id ? todayMap.get(item.user_id) : undefined
      return {
        key: item.user_id ?? `report-user-${idx}`,
        userId: item.user_id,
        name: item.user_name || 'Unknown',
        email: item.user_email,
        role: 'member',
        isActive: true,
        trackingStatus: (item.user_id && openStatusMap.get(item.user_id)) || 'stopped',
        todayDurationMs: todayStats?.total_duration_ms ?? 0,
        totalDurationMs: item.total_duration_ms,
        todayClicks: todayStats?.input_totals.click_count ?? 0,
        totalClicks: item.input_totals.click_count,
        todayKeys: todayStats?.input_totals.key_count ?? 0,
        totalKeys: item.input_totals.key_count,
        todayMouseSeconds: todayStats?.input_totals.mouse_active_seconds ?? 0
      }
    })
  }, [isAdmin, adminItems, byUserRange, byUserToday, openEntries])

  const filteredRows = useMemo(() => {
    if (isAdmin) return rows
    const q = debouncedSearch.trim().toLowerCase()
    if (!q) return rows
    return rows.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        (r.email && r.email.toLowerCase().includes(q)) ||
        r.role.toLowerCase().includes(q)
    )
  }, [isAdmin, rows, debouncedSearch])

  const PAGE_SIZE = 10
  const effectiveTotal = isAdmin ? usersTotal : filteredRows.length
  const totalPages = Math.max(1, Math.ceil(effectiveTotal / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages)
    }
  }, [page, totalPages])
  const pagedRows = useMemo(() => {
    if (isAdmin) return rows
    const start = (safePage - 1) * PAGE_SIZE
    return filteredRows.slice(start, start + PAGE_SIZE)
  }, [isAdmin, rows, filteredRows, safePage])

  const pageNumbers = useMemo<Array<number | 'ellipsis'>>(() => {
    if (totalPages <= 7) {
      return Array.from({ length: totalPages }, (_, i) => i + 1)
    }
    const pages = new Set<number>([1, totalPages, safePage - 1, safePage, safePage + 1])
    const sorted = Array.from(pages)
      .filter((p) => p >= 1 && p <= totalPages)
      .sort((a, b) => a - b)

    const result: Array<number | 'ellipsis'> = []
    for (let i = 0; i < sorted.length; i++) {
      if (i > 0 && sorted[i] - sorted[i - 1] > 1) {
        result.push('ellipsis')
      }
      result.push(sorted[i])
    }
    return result
  }, [totalPages, safePage])

  return (
    <div className="space-y-4">
      <DashboardTopBar
        title="Admin Dashboard & Team Activity"
        subtitle={`Monitor real-time tracking status, clicks, keystrokes, and work time (${userTimeZone}).`}
        loading={initialLoading || isFetchingSummary || isFetchingUsers}
        lastUpdatedAt={lastUpdatedAt}
        onRefresh={() => void loadOverview()}
        onAddNewUser={
          isAdmin ? () => (onAddNewUser ? onAddNewUser() : setShowCreateModal(true)) : undefined
        }
      />

      {error && (
        <div className="px-4 py-3 rounded-[var(--radius-md)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-[var(--text-primary)] flex flex-wrap items-center justify-between gap-3 text-sm">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-5 h-5 text-[var(--color-danger)] shrink-0" />
            <span>{error}</span>
          </div>
          <Button variant="outline" size="sm" onClick={() => void loadOverview()}>
            Retry
          </Button>
        </div>
      )}

      {!error && initialLoading && !summary ? (
        <div className="space-y-4" aria-busy="true" aria-label="Loading dashboard">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-[var(--grid-gap)]">
            {[0, 1, 2, 3].map((idx) => (
              <Card key={idx}>
                <CardContent className="p-5 space-y-3 animate-pulse">
                  <div className="flex items-center justify-between">
                    <div className="h-3 w-24 rounded bg-[var(--bg-muted)]" />
                    <div className="h-4 w-4 rounded-full bg-[var(--bg-muted)]" />
                  </div>
                  <div className="h-7 w-20 rounded bg-[var(--bg-muted)]" />
                </CardContent>
              </Card>
            ))}
          </div>

          <Card>
            <CardContent className="p-4 space-y-3 animate-pulse">
              <div className="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
                <div className="h-9 w-64 rounded-[var(--radius-sm)] bg-[var(--bg-muted)]" />
                <div className="h-4 w-36 rounded bg-[var(--bg-muted)]" />
              </div>
              {[0, 1, 2, 3, 4].map((rowIdx) => (
                <div key={rowIdx} className="flex items-center justify-between py-2.5 gap-4">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-[var(--radius-full)] bg-[var(--bg-muted)]" />
                    <div className="space-y-1.5">
                      <div className="h-3.5 w-28 rounded bg-[var(--bg-muted)]" />
                      <div className="h-2.5 w-20 rounded bg-[var(--bg-muted)]" />
                    </div>
                  </div>
                  <div className="h-5 w-20 rounded-[var(--radius-full)] bg-[var(--bg-muted)]" />
                  <div className="h-4 w-14 rounded bg-[var(--bg-muted)]" />
                  <div className="h-4 w-14 rounded bg-[var(--bg-muted)]" />
                  <div className="h-4 w-16 rounded bg-[var(--bg-muted)]" />
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      ) : summary ? (
        <div className="space-y-4">
          {/* Four KPI Cards */}
          <div
            className={`grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-[var(--grid-gap)] transition-opacity duration-150 ${
              isFetchingSummary && !initialLoading ? 'opacity-60' : ''
            }`}
          >
            <Card className="hover:border-[var(--border-strong)]">
              <CardContent className="p-5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                    TOTAL TEAM
                  </span>
                  <Users className="w-4 h-4 text-[var(--accent-text)]" />
                </div>
                <div className="mt-3 flex items-baseline gap-2">
                  <span className="text-[26px] leading-none font-bold tabular-nums text-[var(--text-primary)]">
                    {isAdmin && totalMembers !== null ? totalMembers : 'n/a'}
                  </span>
                  <span className="text-xs text-[var(--text-muted)]">
                    {isAdmin ? 'Registered Users' : 'Admin only'}
                  </span>
                </div>
              </CardContent>
            </Card>

            <Card className="hover:border-[var(--border-strong)]">
              <CardContent className="p-5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                    ACTIVE NOW
                  </span>
                  <span
                    className="w-2.5 h-2.5 rounded-[var(--radius-full)] bg-[var(--color-success)]"
                    aria-hidden="true"
                  />
                </div>
                <div className="mt-3 flex items-baseline gap-2">
                  <span className="text-[26px] leading-none font-bold tabular-nums text-[var(--color-success)]">
                    {workingNowCount}
                  </span>
                  <span className="text-xs text-[var(--text-muted)]">Tracking live</span>
                </div>
              </CardContent>
            </Card>

            <Card className="hover:border-[var(--border-strong)]">
              <CardContent className="p-5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                    {preset === 'today' ? "TODAY'S TEAM TIME" : 'TEAM TIME (RANGE)'}
                  </span>
                  <Clock className="w-4 h-4 text-[var(--color-info)]" />
                </div>
                <div className="mt-3 flex items-baseline gap-2">
                  <span className="text-[26px] leading-none font-bold tabular-nums text-[var(--text-primary)]">
                    {formatDurationHhMm(summary.totals.total_duration_ms)}
                  </span>
                  <span className="text-xs text-[var(--text-muted)]">
                    {preset === 'today' ? 'Logged today' : 'Closed entries'}
                  </span>
                </div>
              </CardContent>
            </Card>

            <Card className="hover:border-[var(--border-strong)]">
              <CardContent className="p-5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                    TOTAL ACTIVITY
                  </span>
                  <Activity className="w-4 h-4 text-[var(--color-warning)]" />
                </div>
                <div className="mt-3 flex items-baseline gap-2">
                  <span className="text-[26px] leading-none font-bold tabular-nums text-[var(--text-primary)]">
                    {totalActivityCount.toLocaleString()}
                  </span>
                  <span className="text-xs text-[var(--text-muted)]">Clicks &amp; Keys</span>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Team Activity Table Card */}
          <Card className="overflow-hidden">
            <CardContent className="p-0">
              <div className="p-4 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)]">
                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[16rem]">
                  <div className="relative w-full sm:w-64">
                    <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => {
                        setSearchQuery(e.target.value)
                        setPage(1)
                      }}
                      placeholder="Search by name or email..."
                      className="w-full pl-9 pr-3 py-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                    />
                  </div>

                  {isAdmin && (
                    <>
                      <select
                        aria-label="Filter by role"
                        value={roleFilter}
                        onChange={(e) => {
                          setRoleFilter(e.target.value as '' | 'admin' | 'manager' | 'user')
                          setPage(1)
                        }}
                        className="px-2.5 py-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)]"
                      >
                        <option value="">All Roles</option>
                        <option value="user">User</option>
                        <option value="manager">Manager</option>
                        <option value="admin">Admin</option>
                      </select>

                      <select
                        aria-label="Filter by status"
                        value={statusFilter}
                        onChange={(e) => {
                          setStatusFilter(e.target.value as '' | 'active' | 'blocked')
                          setPage(1)
                        }}
                        className="px-2.5 py-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)]"
                      >
                        <option value="">All Statuses</option>
                        <option value="active">Active</option>
                        <option value="blocked">Blocked</option>
                      </select>

                      <select
                        aria-label="Sort users"
                        value={sortBy}
                        onChange={(e) => {
                          setSortBy(e.target.value)
                          setPage(1)
                        }}
                        className="px-2.5 py-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)]"
                      >
                        <option value="created_at_desc">Newest First</option>
                        <option value="created_at_asc">Oldest First</option>
                        <option value="today_time_desc">Today&apos;s Time (High–Low)</option>
                        <option value="total_time_desc">Total Time (High–Low)</option>
                        <option value="name_asc">Name (A–Z)</option>
                        <option value="name_desc">Name (Z–A)</option>
                        <option value="role_asc">Role</option>
                        <option value="status_asc">Status</option>
                      </select>
                    </>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-app)] p-0.5">
                    {(
                      [
                        { id: 'today', label: 'Today' },
                        { id: '7d', label: '7 days' },
                        { id: '30d', label: '30 days' },
                        { id: 'custom', label: 'Custom' }
                      ] as const
                    ).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setPreset(p.id)
                          setPage(1)
                          if (p.id !== 'custom') {
                            const r = getLocalDateRangeForPreset(p.id)
                            setFromDate(r.from)
                            setToDate(r.to)
                          }
                        }}
                        className={`px-2.5 py-1 rounded-[6px] text-xs font-medium cursor-pointer transition-colors ${preset === p.id
                          ? 'bg-[var(--accent-primary)] text-white'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  {preset === 'custom' && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        type="date"
                        aria-label="From date"
                        value={fromDate}
                        onChange={(e) => {
                          setPreset('custom')
                          setPage(1)
                          setFromDate(e.target.value)
                        }}
                        className="px-2 py-1 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)]"
                      />
                      <span className="text-xs text-[var(--text-muted)]">–</span>
                      <input
                        type="date"
                        aria-label="To date"
                        value={toDate}
                        onChange={(e) => {
                          setPreset('custom')
                          setPage(1)
                          setToDate(e.target.value)
                        }}
                        className="px-2 py-1 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)]"
                      />
                    </div>
                  )}
                </div>
              </div>

              {isFetchingUsers && !initialLoading && (
                <div
                  aria-label="Refreshing team activity"
                  className="h-0.5 w-full bg-[var(--accent-primary)]/20 overflow-hidden"
                >
                  <div className="h-full w-1/3 bg-[var(--accent-primary)] animate-pulse" />
                </div>
              )}

              {usersError && (
                <div className="mx-4 mt-3 px-3.5 py-2.5 rounded-[var(--radius-sm)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-[var(--text-primary)] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-[var(--color-danger)] shrink-0" />
                    <span>{usersError}</span>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => void loadUsersPage()}>
                    Retry
                  </Button>
                </div>
              )}

              {!initialLoading && !isFetchingUsers && pagedRows.length === 0 ? (
                <div className="py-12 px-4 text-center space-y-2">
                  <p className="text-sm font-medium text-[var(--text-primary)]">
                    {effectiveTotal === 0 &&
                    !debouncedSearch.trim() &&
                    !roleFilter &&
                    !statusFilter
                      ? 'No team activity recorded yet for this UTC range.'
                      : 'No team members match your filters.'}
                  </p>
                  <p className="text-xs text-[var(--text-muted)]">
                    {effectiveTotal === 0 &&
                    !debouncedSearch.trim() &&
                    !roleFilter &&
                    !statusFilter
                      ? 'Try expanding the date range or adding a team member.'
                      : 'Adjust or clear your search or filters to see all members.'}
                  </p>
                  {(searchQuery.trim() !== '' || roleFilter !== '' || statusFilter !== '') && (
                    <div className="pt-1">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setSearchQuery('')
                          setRoleFilter('')
                          setStatusFilter('')
                          setPage(1)
                        }}
                      >
                        Clear filters
                      </Button>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="table-fixed w-full min-w-[920px] text-sm text-left border-collapse">
                      <thead className="sticky top-0 z-10 bg-[var(--bg-surface)] text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)] border-b border-[var(--border-subtle)]">
                        <tr>
                          <th className="w-[22%] px-3 py-3 leading-tight">User</th>
                          <th className="w-[11%] px-3 py-3 leading-tight">Tracking Status</th>
                          <th className="w-[8%] px-3 py-3 leading-tight">Today&apos;s Time</th>
                          <th className="w-[8%] px-3 py-3 leading-tight">Total Time</th>
                          <th className="w-[10%] px-3 py-3 leading-tight">Clicks (Today / Total)</th>
                          <th className="w-[10%] px-3 py-3 leading-tight">Keys (Today / Total)</th>
                          <th className="w-[10%] px-3 py-3 leading-tight">Mouse Motion</th>
                          <th className="w-[22%] px-3 py-3 text-right leading-tight sticky right-0 z-20 bg-[var(--bg-surface)] border-l border-[var(--border-subtle)] shadow-[var(--shadow-sm)]">
                            Actions
                          </th>
                        </tr>
                      </thead>
                      <tbody
                        className={`divide-y divide-[var(--border-subtle)] transition-opacity duration-150 ${
                          isFetchingUsers && !initialLoading ? 'opacity-50 pointer-events-none' : ''
                        }`}
                      >
                        {pagedRows.map((row) => {
                          const isSelf = row.userId === currentUserId
                          const handle = getHandle(row.email, row.name)
                          return (
                            <tr
                              key={row.key}
                              className="group hover:bg-[var(--bg-row-hover)] transition-colors"
                            >
                              <td className="px-3 py-2.5">
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <div className="w-8 h-8 rounded-[var(--radius-full)] bg-[var(--accent-muted)] text-[var(--accent-text)] flex items-center justify-center text-xs font-bold shrink-0">
                                    {getInitials(row.name)}
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <span
                                        className="font-medium text-[var(--text-primary)] truncate"
                                        title={row.name}
                                      >
                                        {row.name}
                                      </span>
                                      <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-[var(--radius-full)] bg-[var(--bg-muted)] text-[var(--text-secondary)] border border-[var(--border-strong)] shrink-0">
                                        {row.role}
                                      </span>
                                      {!row.isActive && (
                                        <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-[var(--radius-full)] bg-[var(--color-danger-bg)] text-[var(--color-danger)] border border-[var(--color-danger)]/30 shrink-0">
                                          Inactive
                                        </span>
                                      )}
                                    </div>
                                    <div
                                      className="text-xs text-[var(--text-muted)] truncate"
                                      title={row.email ?? handle}
                                    >
                                      {handle}
                                    </div>
                                  </div>
                                </div>
                              </td>

                              <td className="px-3 py-2.5 whitespace-nowrap">
                                {row.trackingStatus === 'running' ? (
                                  <span
                                    title="In progress"
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[var(--radius-full)] text-xs font-medium bg-[var(--color-success-bg)] text-[var(--color-success)] border border-[var(--color-success)]/30"
                                  >
                                    <Play className="w-3 h-3 shrink-0" />
                                    <span>Running</span>
                                  </span>
                                ) : row.trackingStatus === 'paused' ? (
                                  <span
                                    title="In progress"
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[var(--radius-full)] text-xs font-medium bg-[var(--color-warning-bg)] text-[var(--color-warning)] border border-[var(--color-warning)]/30"
                                  >
                                    <Pause className="w-3 h-3 shrink-0" />
                                    <span>Paused</span>
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[var(--radius-full)] text-xs font-medium bg-[var(--bg-muted)] text-[var(--text-secondary)] border border-[var(--border-subtle)]">
                                    <Square className="w-3 h-3 shrink-0" />
                                    <span>Stopped</span>
                                  </span>
                                )}
                              </td>

                              <td className="px-3 py-2.5 font-semibold tabular-nums text-xs text-[var(--text-primary)] whitespace-nowrap">
                                {row.trackingStatus !== 'stopped' && row.todayDurationMs === 0 ? (
                                  <span className="text-[var(--text-muted)] font-normal">
                                    In progress
                                  </span>
                                ) : (
                                  formatDurationHhMm(row.todayDurationMs)
                                )}
                              </td>

                              <td className="px-3 py-2.5 font-semibold tabular-nums text-xs text-[var(--text-primary)] whitespace-nowrap">
                                {row.trackingStatus !== 'stopped' && row.totalDurationMs === 0 ? (
                                  <span className="text-[var(--text-muted)] font-normal">
                                    In progress
                                  </span>
                                ) : (
                                  formatDurationHhMm(row.totalDurationMs)
                                )}
                              </td>

                              <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">
                                <div className="inline-flex items-center gap-1 text-xs">
                                  <MousePointerClick className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
                                  <span className="font-semibold text-[var(--text-primary)]">
                                    {row.todayClicks.toLocaleString()}
                                  </span>
                                  <span className="text-[var(--text-muted)]">
                                    / {row.totalClicks.toLocaleString()}
                                  </span>
                                </div>
                              </td>

                              <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">
                                <div className="inline-flex items-center gap-1 text-xs">
                                  <Keyboard className="w-3.5 h-3.5 text-[var(--color-info)] shrink-0" />
                                  <span className="font-semibold text-[var(--text-primary)]">
                                    {row.todayKeys.toLocaleString()}
                                  </span>
                                  <span className="text-[var(--text-muted)]">
                                    / {row.totalKeys.toLocaleString()}
                                  </span>
                                </div>
                              </td>

                              <td className="px-3 py-2.5 text-xs tabular-nums text-[var(--text-secondary)] whitespace-nowrap">
                                {row.todayMouseSeconds.toLocaleString()}s
                              </td>

                              <td className="px-3 py-2.5 sticky right-0 z-10 bg-[var(--bg-surface)] group-hover:bg-[var(--bg-row-hover)] border-l border-[var(--border-subtle)] shadow-[var(--shadow-sm)] transition-colors">
                                <div className="flex items-center justify-end gap-2 flex-nowrap">
                                  <button
                                    type="button"
                                    title="Screenshots"
                                    aria-label={`Screenshots for ${row.name}`}
                                    onClick={() =>
                                      setScreenshotUser({
                                        name: row.name,
                                        handle: getHandle(row.email, row.name),
                                        id: row.userId ?? ''
                                      })
                                    }
                                    className="inline-flex items-center gap-1 p-1.5 xl:px-1.5 xl:py-1 rounded-[var(--radius-sm)] text-xs font-medium text-[var(--color-success)] hover:bg-[var(--color-success-bg)] cursor-pointer transition-colors"
                                  >
                                    <Camera className="w-3.5 h-3.5 shrink-0" />
                                    <span className="hidden xl:inline">Screenshots</span>
                                  </button>

                                  <button
                                    type="button"
                                    title="Details"
                                    aria-label={`Details for ${row.name}`}
                                    onClick={() =>
                                      setDetailsUser({
                                        id: row.userId,
                                        name: row.name,
                                        handle,
                                        role: row.role
                                      })
                                    }
                                    className="inline-flex items-center gap-1 p-1.5 xl:px-1.5 xl:py-1 rounded-[var(--radius-sm)] text-xs font-medium text-[var(--accent-text)] hover:bg-[var(--accent-muted)] cursor-pointer transition-colors"
                                  >
                                    <Eye className="w-3.5 h-3.5 shrink-0" />
                                    <span className="hidden xl:inline">Details</span>
                                  </button>

                                  {isAdmin && (
                                    <>
                                      <button
                                        type="button"
                                        disabled={!row.userId}
                                        onClick={() => {
                                          if (!row.userId) return
                                          setEditingUser({
                                            id: row.userId,
                                            name: row.name,
                                            handle,
                                            role: row.role as UserRole
                                          })
                                        }}
                                        title="Edit user"
                                        aria-label={`Edit ${row.name}`}
                                        className="p-1.5 rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
                                      >
                                        <Pencil className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (!row.userId) return
                                          setDeactivatingUser({
                                            id: row.userId,
                                            name: row.name,
                                            handle
                                          })
                                        }}
                                        disabled={isSelf || !row.userId || !row.isActive}
                                        title={
                                          isSelf
                                            ? 'You cannot deactivate your own account'
                                            : !row.isActive
                                              ? 'User is already deactivated'
                                              : 'Deactivate user'
                                        }
                                        aria-label={`Deactivate ${row.name}`}
                                        className="p-1.5 rounded-[var(--radius-sm)] text-[var(--color-danger)] hover:bg-[var(--color-danger-bg)] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Pagination & Count Footer */}
                  <div className="border-t border-[var(--border-subtle)] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-[var(--text-secondary)] tabular-nums">
                      Showing{' '}
                      <strong className="text-[var(--text-primary)]">
                        {effectiveTotal === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1}–
                        {Math.min(safePage * PAGE_SIZE, effectiveTotal)}
                      </strong>{' '}
                      of {effectiveTotal}{' '}
                      {debouncedSearch.trim() || roleFilter || statusFilter
                        ? 'matching members'
                        : 'team members'}
                    </span>

                    {effectiveTotal > PAGE_SIZE && (
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={safePage <= 1}
                          onClick={() => setPage((p) => Math.max(1, p - 1))}
                        >
                          Previous
                        </Button>

                        {pageNumbers.map((item, idx) =>
                          item === 'ellipsis' ? (
                            <span
                              key={`ellipsis-${idx}`}
                              className="px-1.5 text-xs text-[var(--text-muted)]"
                            >
                              …
                            </span>
                          ) : (
                            <button
                              key={item}
                              type="button"
                              onClick={() => setPage(item)}
                              aria-current={item === safePage ? 'page' : undefined}
                              className={`min-w-[32px] h-8 px-2 rounded-[var(--radius-sm)] text-xs font-semibold tabular-nums cursor-pointer transition-colors ${item === safePage
                                ? 'bg-[var(--accent-primary)] text-white'
                                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)]'
                                }`}
                            >
                              {item}
                            </button>
                          )
                        )}

                        <Button
                          variant="outline"
                          size="sm"
                          disabled={safePage >= totalPages}
                          onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        >
                          Next
                        </Button>
                      </div>
                    )}
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          {/* Currently Open Timers (separate from closed totals) */}
          {/* {openEntries.length > 0 && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">
                  Currently open ({summary.open_entries.count}) — In progress
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="text-[11px] uppercase tracking-wider text-[var(--text-secondary)] border-b border-[var(--border-subtle)]">
                      <tr>
                        <th className="px-4 py-2.5">User</th>
                        <th className="px-4 py-2.5">Project</th>
                        <th className="px-4 py-2.5">Status</th>
                        <th className="px-4 py-2.5">Started At (UTC)</th>
                        {hasDeviceColumn && <th className="px-4 py-2.5">Device</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {openEntries.map((entry) => (
                        <tr key={entry.id} className="hover:bg-[var(--bg-row-hover)] transition-colors">
                          <td className="px-4 py-2.5 font-medium">
                            {entry.user_name || entry.user_email || 'Unknown'}
                          </td>
                          <td className="px-4 py-2.5 text-[var(--text-secondary)]">
                            {entry.project_name || 'No Project'}
                          </td>
                          <td className="px-4 py-2.5">
                            <span
                              className={`px-2 py-0.5 rounded-[var(--radius-full)] text-xs font-medium border ${
                                entry.status === 'running'
                                  ? 'bg-[var(--color-success-bg)] text-[var(--color-success)] border-[var(--color-success)]/30'
                                  : 'bg-[var(--color-warning-bg)] text-[var(--color-warning)] border-[var(--color-warning)]/30'
                              }`}
                            >
                              {entry.status} · In progress
                            </span>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-xs text-[var(--text-secondary)]">
                            {new Date(entry.started_at).toISOString()}
                          </td>
                          {hasDeviceColumn && (
                            <td className="px-4 py-2.5 text-[var(--text-secondary)]">
                              {entry.device_name || '—'}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )} */}
        </div>
      ) : null}

      {isAdmin && (
        <>
          <CreateUserModal
            open={showCreateModal}
            onClose={() => setShowCreateModal(false)}
            onCreated={() => void loadOverview({ silent: true, showFetching: true })}
          />
          <EditUserModal
            user={editingUser}
            currentUserId={currentUserId}
            onClose={() => setEditingUser(null)}
            onSaved={() => void loadOverview({ silent: true, showFetching: true })}
          />
          <DeactivateUserModal
            user={deactivatingUser}
            onClose={() => setDeactivatingUser(null)}
            onDeactivated={() => void loadOverview({ silent: true, showFetching: true })}
          />
        </>
      )}

      <ScreenshotModal
        user={screenshotUser}
        onClose={() => setScreenshotUser(null)}
      />
      <UserDetailsModal
        user={detailsUser}
        from={fromDate}
        to={toDate}
        onClose={() => setDetailsUser(null)}
      />
    </div>
  )
}
