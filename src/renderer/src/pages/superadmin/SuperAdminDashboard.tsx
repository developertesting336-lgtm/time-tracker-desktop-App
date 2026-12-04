import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Shield,
  ShieldAlert,
  Users,
  Clock,
  RefreshCw,
  UserPlus,
  Camera,
  Pencil,
  UserX,
  UserCheck,
  Search,
  Eye,
  MousePointerClick,
  Keyboard,
  FileText,
  PowerOff
} from 'lucide-react'
import {
  AdminWithDetails,
  SuperAdminDashboardStats,
  SuperAdminUserItem
} from '../../../../preload'
import { Button } from '../../components/ui/Button'
import { useToast } from '../../components/ui/Toast'
import { ScreenshotModal, ScreenshotModalTarget } from '../dashboard/ScreenshotModal'
import { UserDetailsModal, UserDetailsTarget } from '../dashboard/UserDetailsModal'
import {
  AddAdminModal,
  AddEmployeeModal,
  AdminEmployeePickerModal,
  AuditLogsModal,
  ConfirmBlockModal,
  ConfirmDeactivateAdminModal,
  DefaultPasswordModal,
  EditUserOrAdminModal,
  SuperAdminProfileModal
} from './SuperAdminModals'

const AUTO_REFRESH_MS = 30_000
const SEARCH_DEBOUNCE_MS = 300
const PAGE_SIZE = 10

function formatDuration(ms: number | undefined): string {
  const safeMs = typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? ms : 0
  const totalSeconds = Math.floor(safeMs / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) return `${hours}h ${minutes}m`
  if (minutes > 0) return `${minutes}m ${seconds}s`
  return `${seconds}s`
}

function formatHandle(email: string): string {
  const local = email.split('@')[0] || email
  return `@${local}`
}

function getInitial(name: string, email: string): string {
  const source = (name || email || '?').trim()
  return source.charAt(0).toUpperCase() || '?'
}

function getClientTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata'
  } catch {
    return 'Asia/Kolkata'
  }
}

export function SuperAdminDashboard(): React.JSX.Element {
  const { showToast } = useToast()

  const [stats, setStats] = useState<SuperAdminDashboardStats | null>(null)
  const [admins, setAdmins] = useState<AdminWithDetails[]>([])
  const [users, setUsers] = useState<SuperAdminUserItem[]>([])
  const [usersTotal, setUsersTotal] = useState<number>(0)

  const [initialLoading, setInitialLoading] = useState<boolean>(true)
  const [refreshing, setRefreshing] = useState<boolean>(false)
  const [isFetchingUsers, setIsFetchingUsers] = useState<boolean>(false)

  const [adminFilter, setAdminFilter] = useState<string>('')
  const [searchInput, setSearchInput] = useState<string>('')
  const [debouncedSearch, setDebouncedSearch] = useState<string>('')
  const [page, setPage] = useState<number>(1)

  const [showAddAdmin, setShowAddAdmin] = useState<boolean>(false)
  const [showAddEmployee, setShowAddEmployee] = useState<boolean>(false)
  const [showAuditLogs, setShowAuditLogs] = useState<boolean>(false)
  const [showMyProfile, setShowMyProfile] = useState<boolean>(false)
  const [showDefaultPassword, setShowDefaultPassword] = useState<boolean>(false)
  const [currentUserId, setCurrentUserId] = useState<string | null>(null)
  const [editTarget, setEditTarget] = useState<SuperAdminUserItem | null>(null)
  const [blockTarget, setBlockTarget] = useState<{
    user: SuperAdminUserItem
    mode: 'block' | 'unblock'
    affectedCount?: number
  } | null>(null)
  const [blockLoading, setBlockLoading] = useState<boolean>(false)
  const [deactivateTarget, setDeactivateTarget] = useState<AdminWithDetails | null>(null)
  const [deactivateLoading, setDeactivateLoading] = useState<boolean>(false)

  const [adminPickerTarget, setAdminPickerTarget] = useState<AdminWithDetails | null>(null)
  const [employeeScreenshotTarget, setEmployeeScreenshotTarget] =
    useState<ScreenshotModalTarget | null>(null)
  const [detailsTarget, setDetailsTarget] = useState<UserDetailsTarget | null>(null)

  const isMountedRef = useRef(true)
  const summaryInFlightRef = useRef(false)
  const hasLoadedUsersRef = useRef(false)
  const usersRequestIdRef = useRef(0)
  const tz = useMemo(() => getClientTimeZone(), [])

  useEffect(() => {
    isMountedRef.current = true
    void window.api?.auth?.getStatus?.().then((status) => {
      if (isMountedRef.current && status?.user?.id) {
        setCurrentUserId(status.user.id)
      }
    })
    return () => {
      isMountedRef.current = false
    }
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim())
      setPage(1)
    }, SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [searchInput])

  const buildUsersQuery = useCallback(
    () => ({
      search: debouncedSearch || undefined,
      admin_id: adminFilter && adminFilter !== '__unassigned__' ? adminFilter : undefined,
      unassigned: adminFilter === '__unassigned__' ? true : undefined,
      tz,
      limit: PAGE_SIZE,
      offset: (page - 1) * PAGE_SIZE
    }),
    [adminFilter, debouncedSearch, page, tz]
  )

  const fetchUsers = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!window.api?.superAdmin) return
      const reqId = ++usersRequestIdRef.current
      if (!opts?.silent && hasLoadedUsersRef.current) {
        setIsFetchingUsers(true)
      }
      try {
        const res = await window.api.superAdmin.listUsers(buildUsersQuery())
        if (!isMountedRef.current || reqId !== usersRequestIdRef.current) return
        if (res.ok) {
          setUsers(res.data.items)
          setUsersTotal(res.data.total)
          hasLoadedUsersRef.current = true
        } else if (!opts?.silent) {
          showToast(res.error.message || 'Failed to load managed employees', 'error')
        }
      } catch (err) {
        if (isMountedRef.current && reqId === usersRequestIdRef.current && !opts?.silent) {
          showToast(err instanceof Error ? err.message : 'Failed to load employees', 'error')
        }
      } finally {
        if (isMountedRef.current && reqId === usersRequestIdRef.current) {
          setIsFetchingUsers(false)
          setInitialLoading(false)
        }
      }
    },
    [buildUsersQuery, showToast]
  )

  const fetchSummaryAndAdmins = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!window.api?.superAdmin) return
      if (summaryInFlightRef.current) return
      summaryInFlightRef.current = true
      if (!opts?.silent) setRefreshing(true)

      try {
        const [dashRes, adminsRes] = await Promise.all([
          window.api.superAdmin.dashboard(),
          window.api.superAdmin.listAdmins()
        ])

        if (!isMountedRef.current) return

        if (dashRes.ok) {
          setStats(dashRes.data)
        } else if (!opts?.silent) {
          showToast(dashRes.error.message || 'Failed to load dashboard stats', 'error')
        }

        if (adminsRes.ok) {
          setAdmins(adminsRes.data.admins)
        } else if (!opts?.silent) {
          showToast(adminsRes.error.message || 'Failed to load administrators', 'error')
        }
      } catch (err) {
        if (isMountedRef.current && !opts?.silent) {
          showToast(
            err instanceof Error ? err.message : 'Failed to refresh Superadmin Console',
            'error'
          )
        }
      } finally {
        summaryInFlightRef.current = false
        if (isMountedRef.current) {
          setRefreshing(false)
        }
      }
    },
    [showToast]
  )

  const fetchOverview = useCallback(
    async (opts?: { silent?: boolean }) => {
      await Promise.all([fetchSummaryAndAdmins(opts), fetchUsers(opts)])
    },
    [fetchSummaryAndAdmins, fetchUsers]
  )

  useEffect(() => {
    void fetchSummaryAndAdmins()
  }, [fetchSummaryAndAdmins])

  useEffect(() => {
    void fetchUsers()
  }, [fetchUsers])

  useEffect(() => {
    let intervalId: ReturnType<typeof setInterval> | null = null

    const startPolling = (): void => {
      if (intervalId !== null || document.hidden) return
      intervalId = setInterval(() => {
        if (!document.hidden) {
          fetchOverview({ silent: true })
        }
      }, AUTO_REFRESH_MS)
    }

    const stopPolling = (): void => {
      if (intervalId !== null) {
        clearInterval(intervalId)
        intervalId = null
      }
    }

    const handleVisibilityChange = (): void => {
      if (document.hidden) {
        stopPolling()
      } else {
        fetchOverview({ silent: true })
        startPolling()
      }
    }

    startPolling()
    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      stopPolling()
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [fetchOverview])

  const handleConfirmBlock = async (): Promise<void> => {
    if (!blockTarget || !window.api?.superAdmin) return
    if (blockTarget.user.role === 'super_admin') return

    setBlockLoading(true)
    try {
      const res =
        blockTarget.mode === 'block'
          ? await window.api.superAdmin.blockUser(blockTarget.user.id)
          : await window.api.superAdmin.unblockUser(blockTarget.user.id)

      if (!res.ok) {
        showToast(res.error.message || 'Action failed', 'error')
        return
      }

      showToast(
        blockTarget.mode === 'block'
          ? `${blockTarget.user.name} has been blocked`
          : `${blockTarget.user.name} has been unblocked`,
        'success'
      )
      setBlockTarget(null)
      await fetchOverview({ silent: true })
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Action failed', 'error')
    } finally {
      if (isMountedRef.current) setBlockLoading(false)
    }
  }

  const handleConfirmDeactivate = async (): Promise<void> => {
    if (!deactivateTarget || !window.api?.superAdmin) return
    if (deactivateTarget.role === 'super_admin') return

    setDeactivateLoading(true)
    try {
      const res = await window.api.superAdmin.deactivateAdmin(deactivateTarget.id)
      if (!res.ok) {
        showToast(res.error.message || 'Failed to deactivate administrator', 'error')
        return
      }
      showToast(
        `${deactivateTarget.name} deactivated (${res.data.unassigned_count} unassigned).`,
        'success'
      )
      setDeactivateTarget(null)
      await fetchOverview({ silent: true })
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to deactivate administrator', 'error')
    } finally {
      if (isMountedRef.current) setDeactivateLoading(false)
    }
  }

  const totalPages = Math.max(1, Math.ceil(usersTotal / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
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

  const adminNameById = useMemo(() => {
    const map = new Map<string, AdminWithDetails>()
    for (const a of admins) {
      map.set(a.id, a)
    }
    return map
  }, [admins])

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="w-11 h-11 rounded-[var(--radius-lg)] bg-[#635bff]/15 border border-[#635bff]/40 flex items-center justify-center shrink-0">
            <Shield className="w-5 h-5 text-[#a5a0ff]" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl font-bold text-[var(--text-primary)] tracking-tight">
                Superadmin Control Center
              </h1>
              <span className="text-[0.625rem] font-bold uppercase tracking-wider px-2 py-0.5 rounded-[var(--radius-full)] bg-[#635bff]/20 text-[#b8b3ff] border border-[#635bff]/40">
                MASTER ROOT
              </span>
            </div>
            <p className="text-xs text-[var(--text-secondary)] mt-1">
              Hierarchical administrator oversight, cascade blocking controls, and live desktop
              screen surveillance.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 whitespace-nowrap overflow-x-auto">
          <Button
            variant="secondary"
            size="sm"
            className="whitespace-nowrap"
            onClick={() => setShowDefaultPassword(true)}
          >
            <Shield className="w-3.5 h-3.5 text-[#a5a0ff]" />
            Default Password
          </Button>
          <Button
            variant="secondary"
            size="sm"
            className="whitespace-nowrap"
            onClick={() => setShowAuditLogs(true)}
          >
            <FileText className="w-3.5 h-3.5" />
            Audit Logs
          </Button>
          <Button
            variant="secondary"
            size="sm"
            className="whitespace-nowrap"
            disabled={refreshing || initialLoading}
            onClick={() => fetchOverview()}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button
            variant="secondary"
            size="sm"
            className="border-[#635bff]/45 text-[#c7c3ff] hover:border-[#635bff] whitespace-nowrap"
            onClick={() => setShowAddAdmin(true)}
          >
            <Shield className="w-3.5 h-3.5" />
            Add Admin
          </Button>
          <Button
            variant="primary"
            size="sm"
            className="bg-[#635bff] hover:bg-[#5249f5] whitespace-nowrap"
            onClick={() => setShowAddEmployee(true)}
          >
            <UserPlus className="w-3.5 h-3.5" />
            Add Employee
          </Button>
        </div>
      </div>

      {/* Stat Cards */}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-4">
        {initialLoading && !stats ? (
          Array.from({ length: 4 }).map((_, idx) => (
            <div
              key={idx}
              className="h-24 rounded-[var(--radius-lg)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 animate-pulse"
            >
              <div className="h-3 w-28 bg-[var(--bg-hover)] rounded mb-4" />
              <div className="h-6 w-20 bg-[var(--bg-hover)] rounded" />
            </div>
          ))
        ) : (
          <>
            <div className="rounded-[var(--radius-lg)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 flex items-start justify-between">
              <div>
                <p className="text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  Administrators
                </p>
                <div className="flex items-baseline gap-2 mt-2">
                  <span className="text-2xl font-bold text-[var(--text-primary)] tabular-nums">
                    {stats?.total_admins ?? 0}
                  </span>
                  <span className="text-xs text-[var(--text-secondary)]">
                    ({stats?.active_admins ?? 0} active, {stats?.blocked_admins ?? 0} blocked)
                  </span>
                </div>
              </div>
              <div className="w-8 h-8 rounded-[var(--radius-md)] bg-[#635bff]/15 border border-[#635bff]/30 flex items-center justify-center">
                <Shield className="w-4 h-4 text-[#a5a0ff]" />
              </div>
            </div>

            <div className="rounded-[var(--radius-lg)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 flex items-start justify-between">
              <div>
                <p className="text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  Total Employees
                </p>
                <div className="flex items-baseline gap-2 mt-2">
                  <span className="text-2xl font-bold text-[var(--text-primary)] tabular-nums">
                    {stats?.total_employees ?? 0}
                  </span>
                  <span className="text-xs text-[var(--text-secondary)]">
                    ({stats?.active_employees ?? 0} active)
                  </span>
                </div>
              </div>
              <div className="w-8 h-8 rounded-[var(--radius-md)] bg-[#635bff]/15 border border-[#635bff]/30 flex items-center justify-center">
                <Users className="w-4 h-4 text-[#a5a0ff]" />
              </div>
            </div>

            <div className="rounded-[var(--radius-lg)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 flex items-start justify-between">
              <div>
                <p className="text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  Active Live Now
                </p>
                <div className="flex items-baseline gap-2 mt-2">
                  <span className="text-2xl font-bold text-emerald-400 tabular-nums">
                    {stats?.live_sessions ?? stats?.active_timers ?? 0}
                  </span>
                  <span className="text-xs text-[var(--text-secondary)]">tracking sessions</span>
                </div>
              </div>
              <div className="w-8 h-8 rounded-[var(--radius-md)] bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
                <Clock className="w-4 h-4 text-emerald-400" />
              </div>
            </div>

            <div className="rounded-[var(--radius-lg)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 flex items-start justify-between">
              <div>
                <p className="text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  Suspended / Blocked
                </p>
                <div className="flex items-baseline gap-2 mt-2">
                  <span className="text-2xl font-bold text-rose-400 tabular-nums">
                    {stats?.blocked_users ?? 0}
                  </span>
                  <span className="text-xs text-[var(--text-secondary)]">accounts blocked</span>
                </div>
              </div>
              <div className="w-8 h-8 rounded-[var(--radius-md)] bg-rose-500/15 border border-rose-500/30 flex items-center justify-center">
                <ShieldAlert className="w-4 h-4 text-rose-400" />
              </div>
            </div>
          </>
        )}
      </div>

      {/* Administrators Directory */}
      <section className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#a5a0ff]" />
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Administrators Directory
            </h2>
            <span className="text-[0.6875rem] font-medium px-2 py-0.5 rounded-[var(--radius-full)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
              {admins.length} Total
            </span>
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            Blocking an administrator automatically blocks all employees managed by them.
            Unblocking restores only cascade-blocked users.
          </p>
        </div>

        {initialLoading && admins.length === 0 ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(20rem,1fr))] gap-4">
            {Array.from({ length: 3 }).map((_, idx) => (
              <div
                key={idx}
                className="h-40 rounded-[var(--radius-lg)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 animate-pulse"
              />
            ))}
          </div>
        ) : admins.length === 0 ? (
          <div className="rounded-[var(--radius-lg)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-8 text-center">
            <p className="text-sm text-[var(--text-secondary)]">
              No administrators found. Click &ldquo;Add Admin&rdquo; to create one.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(20rem,1fr))] gap-4">
            {admins.map((admin) => {
              const isBlocked = admin.status === 'blocked'
              const isSuperAdmin = admin.role === 'super_admin'
              return (
                <div
                  key={admin.id}
                  className="rounded-[var(--radius-lg)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 flex flex-col justify-between gap-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-full bg-[#635bff]/20 border border-[#635bff]/40 flex items-center justify-center text-sm font-bold text-[#c7c3ff] shrink-0">
                        {getInitial(admin.name, admin.email)}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-sm font-semibold text-[var(--text-primary)] truncate">
                            {admin.name}
                          </span>
                          <span className="text-[0.625rem] font-bold uppercase px-1.5 py-0.5 rounded bg-[#635bff]/20 text-[#b8b3ff] border border-[#635bff]/30">
                            ADMIN
                          </span>
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] truncate">
                          {formatHandle(admin.email)}
                        </p>
                      </div>
                    </div>

                    <span
                      className={`text-[0.625rem] font-bold uppercase tracking-wider px-2 py-0.5 rounded-[var(--radius-full)] border shrink-0 ${
                        isBlocked
                          ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                          : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                      }`}
                    >
                      {isBlocked ? 'BLOCKED' : 'ACTIVE'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-xs text-[var(--text-secondary)] pt-1">
                    <span className="flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-[#a5a0ff]" />
                      <strong className="text-[var(--text-primary)] font-semibold">
                        {admin.assigned_users_count}
                      </strong>{' '}
                      managed employees
                    </span>
                    <span className="flex items-center gap-1.5 text-emerald-400 tabular-nums">
                      <Clock className="w-3.5 h-3.5" />
                      {formatDuration(admin.total_duration_ms)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
                    <div className="flex items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        className="text-emerald-300 border-emerald-500/30 hover:border-emerald-500/60"
                        onClick={() => setAdminPickerTarget(admin)}
                      >
                        <Camera className="w-3.5 h-3.5" />
                        Screenshots
                      </Button>

                      {!isSuperAdmin && (
                        <>
                          <button
                            type="button"
                            title="Edit administrator"
                            onClick={() => setEditTarget(admin)}
                            className="p-2 rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          {admin.is_active && (
                            <button
                              type="button"
                              title="Deactivate administrator"
                              onClick={() => setDeactivateTarget(admin)}
                              className="p-2 rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:text-amber-300 hover:bg-amber-500/10 transition-colors cursor-pointer"
                            >
                              <PowerOff className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </>
                      )}
                    </div>

                    {!isSuperAdmin && (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={blockLoading}
                        className={
                          isBlocked
                            ? 'text-emerald-300 border-emerald-500/40 hover:border-emerald-500'
                            : 'text-rose-300 border-rose-500/40 hover:border-rose-500'
                        }
                        onClick={() =>
                          setBlockTarget({
                            user: admin,
                            mode: isBlocked ? 'unblock' : 'block',
                            affectedCount: admin.assigned_users_count
                          })
                        }
                      >
                        {isBlocked ? (
                          <>
                            <UserCheck className="w-3.5 h-3.5" />
                            Unblock Admin
                          </>
                        ) : (
                          <>
                            <UserX className="w-3.5 h-3.5" />
                            Block Admin
                          </>
                        )}
                      </Button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* All Managed Employees Table */}
      <section className="rounded-[var(--radius-lg)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] overflow-hidden">
        <div className="p-4 border-b border-[var(--border-subtle)] flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#a5a0ff]" />
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              All Managed Employees
            </h2>
            <span className="text-[0.6875rem] font-medium px-2 py-0.5 rounded-[var(--radius-full)] bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
              {users.length} of {usersTotal}
            </span>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <label
                htmlFor="superadmin-admin-filter"
                className="text-xs text-[var(--text-secondary)]"
              >
                Admin:
              </label>
              <select
                id="superadmin-admin-filter"
                value={adminFilter}
                onChange={(e) => {
                  setAdminFilter(e.target.value)
                  setPage(1)
                }}
                className="h-9 px-3 rounded-[var(--radius-md)] bg-[var(--bg-input)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)] [color-scheme:dark] focus:outline-none focus:border-[#635bff]"
              >
                <option value="" className="bg-[#0f1118] text-[var(--text-primary)]">
                  All Administrators
                </option>
                <option value="__unassigned__" className="bg-[#0f1118] text-[var(--text-primary)]">
                  Unassigned
                </option>
                {admins.map((a) => (
                  <option
                    key={a.id}
                    value={a.id}
                    className="bg-[#0f1118] text-[var(--text-primary)]"
                  >
                    {a.name} ({formatHandle(a.email)})
                  </option>
                ))}
              </select>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--text-secondary)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search employees..."
                className="h-9 pl-8 pr-3 w-56 rounded-[var(--radius-md)] bg-[var(--bg-input)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[#635bff]"
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto relative">
          {isFetchingUsers && !initialLoading && (
            <div
              aria-label="Loading employees page"
              className="h-0.5 w-full bg-[#635bff]/20 overflow-hidden"
            >
              <div className="h-full w-1/3 bg-[#635bff] animate-pulse" />
            </div>
          )}
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                <th className="py-3 px-4">Employee</th>
                <th className="py-3 px-4">Assigned Admin</th>
                <th className="py-3 px-4">Account Status</th>
                <th className="py-3 px-4">Today (by start time)</th>
                <th className="py-3 px-4">Total Time</th>
                <th className="py-3 px-4">Activity (Clicks / Keys)</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody
              className={`divide-y divide-[var(--border-subtle)] text-xs transition-opacity duration-150 ${
                isFetchingUsers && !initialLoading ? 'opacity-50 pointer-events-none' : ''
              }`}
            >
              {initialLoading ? (
                Array.from({ length: 4 }).map((_, idx) => (
                  <tr key={idx} className="animate-pulse">
                    <td className="py-3.5 px-4" colSpan={7}>
                      <div className="h-5 bg-[var(--bg-hover)] rounded w-full" />
                    </td>
                  </tr>
                ))
              ) : users.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="py-10 px-4 text-center text-sm text-[var(--text-secondary)]"
                  >
                    No employees match the current filter.
                  </td>
                </tr>
              ) : (
                users.map((user) => {
                  const isBlocked = user.status === 'blocked'
                  const isSuperAdmin = user.role === 'super_admin'
                  const assignedAdmin =
                    user.admin_id && adminNameById.get(user.admin_id)
                      ? adminNameById.get(user.admin_id)
                      : null
                  const assignedHandle = user.admin_email
                    ? formatHandle(user.admin_email)
                    : assignedAdmin
                      ? formatHandle(assignedAdmin.email)
                      : null

                  return (
                    <tr
                      key={user.id}
                      className="hover:bg-[var(--bg-hover)]/40 transition-colors"
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-full bg-[#635bff]/20 border border-[#635bff]/35 flex items-center justify-center text-xs font-bold text-[#c7c3ff] shrink-0">
                            {getInitial(user.name, user.email)}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-[var(--text-primary)] truncate">
                                {user.name}
                              </span>
                              {user.role !== 'employee' && (
                                <span className="text-[0.5625rem] font-bold uppercase px-1.5 py-0.5 rounded bg-[var(--bg-hover)] text-[var(--text-secondary)] border border-[var(--border-subtle)]">
                                  {user.role}
                                </span>
                              )}
                            </div>
                            <p className="text-[0.6875rem] text-[var(--text-secondary)] truncate">
                              {formatHandle(user.email)}
                            </p>
                          </div>
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        {assignedHandle ? (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-[var(--radius-full)] text-[0.6875rem] font-medium bg-[#635bff]/20 text-[#c7c3ff] border border-[#635bff]/35">
                            {assignedHandle}
                          </span>
                        ) : (
                          <span className="text-[var(--text-muted)]">Unassigned</span>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-[var(--radius-full)] text-[0.625rem] font-bold uppercase tracking-wider border ${
                              isBlocked
                                ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                                : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                            }`}
                          >
                            {isBlocked ? 'BLOCKED' : 'ACTIVE'}
                          </span>
                          {isBlocked && user.cascade_blocked_by && (
                            <span className="text-[0.625rem] text-[var(--text-secondary)]">
                              (Cascade)
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-4 font-semibold text-[var(--text-primary)] tabular-nums">
                        {formatDuration(user.today_duration_ms)}
                      </td>

                      <td className="py-3 px-4 font-semibold text-[var(--text-primary)] tabular-nums">
                        {formatDuration(user.total_duration_ms)}
                      </td>

                      <td className="py-3 px-4 tabular-nums">
                        <div className="flex items-center gap-3 text-[var(--text-secondary)]">
                          <span className="inline-flex items-center gap-1">
                            <MousePointerClick className="w-3.5 h-3.5 text-[#a5a0ff]" />
                            {user.total_clicks ?? 0}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Keyboard className="w-3.5 h-3.5 text-emerald-400" />
                            {user.total_keys ?? 0}
                          </span>
                        </div>
                      </td>

                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setEmployeeScreenshotTarget({
                                id: user.id,
                                name: user.name,
                                handle: formatHandle(user.email),
                                role: user.role
                              })
                            }
                            className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300 font-medium cursor-pointer"
                          >
                            <Camera className="w-3.5 h-3.5" />
                            Screenshots
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              setDetailsTarget({
                                id: user.id,
                                name: user.name,
                                handle: formatHandle(user.email),
                                role: user.role
                              })
                            }
                            className="inline-flex items-center gap-1 text-[#a5a0ff] hover:text-[#c7c3ff] font-medium cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Details
                          </button>

                          {(!isSuperAdmin || user.id === currentUserId) && (
                            <button
                              type="button"
                              title={isSuperAdmin ? 'Edit my profile' : 'Edit user'}
                              onClick={() =>
                                isSuperAdmin ? setShowMyProfile(true) : setEditTarget(user)
                              }
                              className="p-1.5 rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {!isSuperAdmin && (
                            <button
                              type="button"
                              title={isBlocked ? 'Unblock user' : 'Block user'}
                              disabled={blockLoading}
                              onClick={() =>
                                setBlockTarget({
                                  user,
                                  mode: isBlocked ? 'unblock' : 'block'
                                })
                              }
                              className={`p-1.5 rounded-[var(--radius-sm)] cursor-pointer ${
                                isBlocked
                                  ? 'text-emerald-400 hover:bg-emerald-500/15'
                                  : 'text-rose-400 hover:bg-rose-500/15'
                              }`}
                            >
                              {isBlocked ? (
                                <UserCheck className="w-3.5 h-3.5" />
                              ) : (
                                <UserX className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination & Count Footer */}
        <div className="border-t border-[var(--border-subtle)] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-[var(--text-secondary)] tabular-nums flex items-center gap-2">
            {isFetchingUsers && !initialLoading && (
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#a5a0ff]" />
            )}
            {usersTotal === 0 ? (
              'Showing 0 of 0'
            ) : (
              <>
                Showing{' '}
                <strong className="text-[var(--text-primary)]">
                  {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, usersTotal)}
                </strong>{' '}
                of {usersTotal} {debouncedSearch ? 'matching employees' : 'employees'}
              </>
            )}
          </span>

          {usersTotal > PAGE_SIZE && (
            <div className="flex items-center gap-1.5">
              <Button
                variant="outline"
                size="sm"
                disabled={safePage <= 1 || isFetchingUsers}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </Button>

              {pageNumbers.map((item, idx) =>
                item === 'ellipsis' ? (
                  <span key={`ellipsis-${idx}`} className="px-1.5 text-xs text-[var(--text-muted)]">
                    …
                  </span>
                ) : (
                  <button
                    key={item}
                    type="button"
                    disabled={isFetchingUsers}
                    onClick={() => setPage(item)}
                    aria-current={item === safePage ? 'page' : undefined}
                    className={`min-w-[2rem] h-8 px-2 rounded-[var(--radius-sm)] text-xs font-semibold tabular-nums cursor-pointer transition-colors ${
                      item === safePage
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
                disabled={safePage >= totalPages || isFetchingUsers}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
              </Button>
            </div>
          )}
        </div>
      </section>

      {/* Modals */}
      <AddAdminModal
        open={showAddAdmin}
        onClose={() => setShowAddAdmin(false)}
        onCreated={() => {
          fetchOverview({ silent: true })
        }}
      />

      <AddEmployeeModal
        open={showAddEmployee}
        admins={admins}
        onClose={() => setShowAddEmployee(false)}
        onCreated={() => {
          fetchOverview({ silent: true })
        }}
      />

      <EditUserOrAdminModal
        target={editTarget}
        admins={admins}
        onClose={() => setEditTarget(null)}
        onSaved={() => {
          setEditTarget(null)
          fetchOverview({ silent: true })
        }}
      />

      <ConfirmBlockModal
        target={blockTarget?.user ?? null}
        mode={blockTarget?.mode ?? 'block'}
        affectedCount={blockTarget?.affectedCount}
        loading={blockLoading}
        onCancel={() => {
          if (!blockLoading) setBlockTarget(null)
        }}
        onConfirm={handleConfirmBlock}
      />

      <AdminEmployeePickerModal
        admin={adminPickerTarget}
        onClose={() => setAdminPickerTarget(null)}
        onSelectEmployee={(user) =>
          setEmployeeScreenshotTarget({
            id: user.id,
            name: user.name,
            handle: formatHandle(user.email),
            role: user.role
          })
        }
      />

      <ConfirmDeactivateAdminModal
        admin={deactivateTarget}
        loading={deactivateLoading}
        onCancel={() => {
          if (!deactivateLoading) setDeactivateTarget(null)
        }}
        onConfirm={() => void handleConfirmDeactivate()}
      />

      <AuditLogsModal open={showAuditLogs} onClose={() => setShowAuditLogs(false)} />

      <DefaultPasswordModal
        open={showDefaultPassword}
        onClose={() => setShowDefaultPassword(false)}
      />

      <SuperAdminProfileModal
        open={showMyProfile}
        onClose={() => setShowMyProfile(false)}
        onProfileSaved={(updated) => {
          setUsers((prev) =>
            prev.map((u) =>
              u.id === updated.id ? { ...u, name: updated.name, email: updated.email } : u
            )
          )
        }}
      />

      <ScreenshotModal
        user={employeeScreenshotTarget}
        onClose={() => {
          setEmployeeScreenshotTarget(null)
        }}
      />

      <UserDetailsModal
        user={detailsTarget}
        onClose={() => setDetailsTarget(null)}
      />
    </div>
  )
}
