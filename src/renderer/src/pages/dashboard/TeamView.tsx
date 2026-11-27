import React, { useState, useEffect, useCallback, useMemo } from 'react'
import { AlertCircle, CheckCircle2, Eye, EyeOff, Plus, Search, X } from 'lucide-react'
import { AuthStatus, TeamUser, UserRole } from '../../../../preload'
import { Card, CardContent } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { DashboardTopBar } from './DashboardTopBar'
import {
  TeamRoleFilter,
  TeamSortOption,
  TeamStatusFilter,
  filterAndSortUsers,
  getPasswordStrengthHint,
  useDebouncedValue
} from './teamUtils'

interface TeamViewProps {
  authStatus: AuthStatus
}

type PendingAction =
  | { kind: 'toggle-active'; user: TeamUser; nextActive: boolean }
  | { kind: 'change-role'; user: TeamUser; nextRole: UserRole }

const PAGE_SIZE = 20

export function TeamView({ authStatus }: TeamViewProps): React.JSX.Element {
  const isAdmin = authStatus.user?.role === 'admin'
  const currentUserId = authStatus.user?.id ?? ''

  const [users, setUsers] = useState<TeamUser[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null)
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null)

  const [searchInput, setSearchInput] = useState('')
  const debouncedSearch = useDebouncedValue(searchInput, 250)
  const [roleFilter, setRoleFilter] = useState<TeamRoleFilter>('all')
  const [statusFilter, setStatusFilter] = useState<TeamStatusFilter>('all')
  const [sortBy, setSortBy] = useState<TeamSortOption>('created_desc')
  const [page, setPage] = useState(0)

  // Add User Modal state
  const [showAddModal, setShowAddModal] = useState(false)
  const [newName, setNewName] = useState('')
  const [newEmail, setNewEmail] = useState('')
  const [newRole, setNewRole] = useState<UserRole>('employee')
  const [newTempPassword, setNewTempPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [addError, setAddError] = useState<string | null>(null)
  const [addSubmitting, setAddSubmitting] = useState(false)

  // Confirm Dialog state
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null)
  const [actionBusy, setActionBusy] = useState(false)

  const loadUsers = useCallback(async (): Promise<void> => {
    if (!isAdmin) {
      setError('Forbidden: Team management requires admin role.')
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const res = await window.api.users.list()
      if (!res.ok) {
        setError(res.error.message)
        return
      }
      setUsers(res.data)
      setLastUpdatedAt(new Date())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load team members.')
    } finally {
      setLoading(false)
    }
  }, [isAdmin])

  useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) {
        void loadUsers()
      }
    })
    return () => {
      cancelled = true
    }
  }, [loadUsers])

  const filteredUsers = useMemo(
    () =>
      filterAndSortUsers(users, {
        search: debouncedSearch,
        role: roleFilter,
        status: statusFilter,
        sort: sortBy
      }),
    [users, debouncedSearch, roleFilter, statusFilter, sortBy]
  )

  const totalFiltered = filteredUsers.length
  const totalPages = Math.max(1, Math.ceil(totalFiltered / PAGE_SIZE))
  const safePage = Math.min(page, totalPages - 1)
  const pageItems = filteredUsers.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)

  const passwordHint = getPasswordStrengthHint(newTempPassword)

  const closeAddModal = (): void => {
    setShowAddModal(false)
    setNewName('')
    setNewEmail('')
    setNewRole('employee')
    setNewTempPassword('')
    setShowPassword(false)
    setAddError(null)
  }

  const handleAddUserSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    setAddError(null)

    if (!newName.trim()) {
      setAddError('Name is required.')
      return
    }
    if (!newEmail.trim()) {
      setAddError('Email is required.')
      return
    }
    if (newTempPassword.length < 12) {
      setAddError('Temporary password must be at least 12 characters.')
      return
    }

    setAddSubmitting(true)
    const passwordToSubmit = newTempPassword
    try {
      const res = await window.api.users.create({
        name: newName.trim(),
        email: newEmail.trim(),
        role: newRole,
        temporary_password: passwordToSubmit
      })
      setNewTempPassword('')
      if (!res.ok) {
        setAddError(res.error.message)
        return
      }
      setUsers((prev) => [res.data, ...prev])
      setBannerSuccess(`Created user ${res.data.name} (${res.data.email}).`)
      closeAddModal()
    } catch (err) {
      setNewTempPassword('')
      setAddError(err instanceof Error ? err.message : 'Failed to create user.')
    } finally {
      setAddSubmitting(false)
    }
  }

  const handleConfirmPendingAction = async (): Promise<void> => {
    if (!pendingAction) return
    setActionBusy(true)
    setError(null)
    setBannerSuccess(null)
    try {
      const payload =
        pendingAction.kind === 'toggle-active'
          ? { is_active: pendingAction.nextActive }
          : { role: pendingAction.nextRole }

      const res = await window.api.users.update(pendingAction.user.id, payload)
      if (!res.ok) {
        setError(res.error.message)
        setPendingAction(null)
        return
      }

      setUsers((prev) => prev.map((u) => (u.id === res.data.id ? res.data : u)))
      if (pendingAction.kind === 'toggle-active') {
        setBannerSuccess(
          `${res.data.name} has been ${res.data.is_active ? 'activated' : 'deactivated'}.`
        )
      } else {
        setBannerSuccess(`Updated ${res.data.name}'s role to ${res.data.role}.`)
      }
      setPendingAction(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user.')
      setPendingAction(null)
    } finally {
      setActionBusy(false)
    }
  }

  if (!isAdmin) {
    return (
      <div className="px-4 py-3 rounded-xl border border-rose-500/30 bg-rose-950/35 text-rose-200 flex items-center gap-2.5 text-sm">
        <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
        <span>Forbidden: Team management requires admin role.</span>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <DashboardTopBar
        title="Team"
        subtitle="Manage team members, roles, and account status."
        showDateRange={false}
        loading={loading}
        lastUpdatedAt={lastUpdatedAt}
        onRefresh={() => void loadUsers()}
      />

      {error && (
        <div className="px-4 py-3 rounded-xl border border-rose-500/30 bg-rose-950/35 text-rose-200 flex items-center justify-between gap-2.5 text-sm">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-rose-300 hover:text-rose-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {bannerSuccess && (
        <div className="px-4 py-3 rounded-xl border border-emerald-500/30 bg-emerald-950/35 text-emerald-200 flex items-center justify-between gap-2.5 text-sm">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
            <span>{bannerSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerSuccess(null)}
            className="text-emerald-300 hover:text-emerald-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Controls Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-[#64748b] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value)
                setPage(0)
              }}
              placeholder="Search name or email…"
              className="pl-9 pr-3 py-2 rounded-xl border border-[#2e354a] bg-[#0f1118] text-sm text-[#f8fafc] w-60 placeholder:text-[#64748b]"
            />
          </div>

          <select
            value={roleFilter}
            onChange={(e) => {
              setRoleFilter(e.target.value as TeamRoleFilter)
              setPage(0)
            }}
            className="px-3 py-2 rounded-xl border border-[#2e354a] bg-[#0f1118] text-sm text-[#f8fafc]"
          >
            <option value="all">All roles</option>
            <option value="admin">Admin</option>
            <option value="manager">Manager</option>
            <option value="employee">Employee</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as TeamStatusFilter)
              setPage(0)
            }}
            className="px-3 py-2 rounded-xl border border-[#2e354a] bg-[#0f1118] text-sm text-[#f8fafc]"
          >
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => {
              setSortBy(e.target.value as TeamSortOption)
              setPage(0)
            }}
            className="px-3 py-2 rounded-xl border border-[#2e354a] bg-[#0f1118] text-sm text-[#f8fafc]"
          >
            <option value="created_desc">Newest first</option>
            <option value="name_asc">Name (A–Z)</option>
            <option value="name_desc">Name (Z–A)</option>
            <option value="role_asc">Role</option>
          </select>
        </div>

        <Button
          size="sm"
          onClick={() => {
            setBannerSuccess(null)
            setAddError(null)
            setShowAddModal(true)
          }}
          className="gap-1.5"
        >
          <Plus className="w-4 h-4" />
          <span>Add User</span>
        </Button>
      </div>

      {/* Team Table */}
      <Card>
        <CardContent className="pt-4">
          {loading && users.length === 0 ? (
            <div className="text-sm text-[#94a3b8] py-10 text-center">Loading team members…</div>
          ) : pageItems.length === 0 ? (
            <div className="text-sm text-[#94a3b8] py-10 text-center">
              No team members match the current filters.
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="text-xs uppercase text-[#94a3b8] border-b border-[#1e2333]">
                    <tr>
                      <th className="px-4 py-3">Member</th>
                      <th className="px-4 py-3">Role</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1e2333]">
                    {pageItems.map((user) => {
                      const isSelf = user.id === currentUserId
                      return (
                        <tr key={user.id} className="hover:bg-[#131622] transition-colors">
                          <td className="px-4 py-3">
                            <div className="font-medium text-[#f8fafc]">
                              {user.name}
                              {isSelf && (
                                <span className="ml-2 text-[11px] text-[#94a3b8]">(You)</span>
                              )}
                            </div>
                            <div className="text-xs text-[#94a3b8]">{user.email}</div>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`px-2 py-0.5 rounded-full text-xs font-medium border uppercase tracking-wider ${
                                user.role === 'admin'
                                  ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
                                  : user.role === 'manager'
                                    ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                                    : 'bg-slate-500/15 text-slate-300 border-slate-500/30'
                              }`}
                            >
                              {user.role}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`px-2 py-0.5 rounded-full text-xs font-medium border ${
                                  user.is_active
                                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                    : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                                }`}
                              >
                                {user.is_active ? 'Active' : 'Inactive'}
                              </span>
                              {user.must_change_password && (
                                <span className="px-2 py-0.5 rounded-full text-[11px] bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                  Password change pending
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-2">
                              <select
                                aria-label={`Change role for ${user.name}`}
                                value={user.role}
                                disabled={isSelf || actionBusy}
                                title={
                                  isSelf ? 'You cannot demote your own account' : 'Change user role'
                                }
                                onChange={(e) => {
                                  const nextRole = e.target.value as UserRole
                                  if (nextRole !== user.role) {
                                    setPendingAction({ kind: 'change-role', user, nextRole })
                                  }
                                }}
                                className="px-2.5 py-1 rounded-lg border border-[#2e354a] bg-[#0f1118] text-xs text-[#f8fafc] disabled:opacity-40 disabled:cursor-not-allowed"
                              >
                                <option value="employee">employee</option>
                                <option value="manager">manager</option>
                                <option value="admin">admin</option>
                              </select>

                              <Button
                                variant="outline"
                                size="sm"
                                disabled={isSelf || actionBusy}
                                title={
                                  isSelf
                                    ? 'You cannot deactivate your own account'
                                    : user.is_active
                                      ? 'Deactivate user'
                                      : 'Activate user'
                                }
                                onClick={() =>
                                  setPendingAction({
                                    kind: 'toggle-active',
                                    user,
                                    nextActive: !user.is_active
                                  })
                                }
                              >
                                {user.is_active ? 'Deactivate' : 'Activate'}
                              </Button>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between pt-4 mt-4 border-t border-[#1e2333] text-xs text-[#94a3b8]">
                <span>
                  Showing {safePage * PAGE_SIZE + 1}–
                  {Math.min((safePage + 1) * PAGE_SIZE, totalFiltered)} of {totalFiltered}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                    disabled={safePage <= 0}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                    disabled={safePage >= totalPages - 1}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Add User Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#1e2333] bg-[#0f1118] p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-[#f8fafc]">Add User</h2>
              <button
                type="button"
                onClick={closeAddModal}
                className="text-[#94a3b8] hover:text-[#f8fafc] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-[#94a3b8]">
              The new user will be required to change this temporary password at first login.
            </p>

            {addError && (
              <div className="px-3 py-2 rounded-lg border border-rose-500/30 bg-rose-950/40 text-rose-200 text-xs">
                {addError}
              </div>
            )}

            <form onSubmit={(e) => void handleAddUserSubmit(e)} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-[#cbd5e1] mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#2e354a] bg-[#090a0f] text-sm text-[#f8fafc]"
                  placeholder="Jane Doe"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#cbd5e1] mb-1">Email</label>
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#2e354a] bg-[#090a0f] text-sm text-[#f8fafc]"
                  placeholder="jane@company.com"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#cbd5e1] mb-1">Role</label>
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as UserRole)}
                  className="w-full px-3 py-2 rounded-xl border border-[#2e354a] bg-[#090a0f] text-sm text-[#f8fafc]"
                >
                  <option value="employee">Employee</option>
                  <option value="manager">Manager</option>
                  <option value="admin">Admin</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#cbd5e1] mb-1">
                  Temporary Password
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={12}
                    value={newTempPassword}
                    onChange={(e) => setNewTempPassword(e.target.value)}
                    className="w-full pl-3 pr-10 py-2 rounded-xl border border-[#2e354a] bg-[#090a0f] text-sm text-[#f8fafc]"
                    placeholder="At least 12 characters"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#94a3b8] hover:text-[#f8fafc] cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <p
                  className={`text-[11px] mt-1 ${
                    passwordHint.valid ? 'text-emerald-400' : 'text-[#94a3b8]'
                  }`}
                >
                  {passwordHint.label}
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <Button type="button" variant="outline" size="sm" onClick={closeAddModal}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={addSubmitting}>
                  {addSubmitting ? 'Creating…' : 'Create User'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirmation Dialog */}
      {pendingAction && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#1e2333] bg-[#0f1118] p-6 shadow-xl space-y-4">
            <h2 className="text-lg font-semibold text-[#f8fafc]">
              {pendingAction.kind === 'toggle-active'
                ? pendingAction.nextActive
                  ? 'Activate User'
                  : 'Deactivate User'
                : 'Change User Role'}
            </h2>

            {pendingAction.kind === 'toggle-active' ? (
              <div className="space-y-2 text-sm text-[#cbd5e1]">
                <p>
                  {pendingAction.nextActive
                    ? `Activate ${pendingAction.user.name} (${pendingAction.user.email})?`
                    : `Deactivate ${pendingAction.user.name} (${pendingAction.user.email})?`}
                </p>
                {!pendingAction.nextActive && (
                  <p className="text-xs text-amber-300">
                    Deactivating this user will also permanently delete their screenshots.
                  </p>
                )}
              </div>
            ) : (
              <p className="text-sm text-[#cbd5e1]">
                Change {pendingAction.user.name}&apos;s role from{' '}
                <span className="font-semibold">{pendingAction.user.role}</span> to{' '}
                <span className="font-semibold">{pendingAction.nextRole}</span>?
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={actionBusy}
                onClick={() => setPendingAction(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={actionBusy}
                onClick={() => void handleConfirmPendingAction()}
              >
                {actionBusy ? 'Saving…' : 'Confirm'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
