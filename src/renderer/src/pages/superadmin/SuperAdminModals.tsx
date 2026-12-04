import React, { useState, useEffect } from 'react'
import {
  Shield,
  UserPlus,
  AlertTriangle,
  Camera,
  RefreshCw,
  X,
  Clock,
  Eye,
  EyeOff
} from 'lucide-react'
import {
  AdminWithDetails,
  AuditLogItem,
  SuperAdminScreenshotItem,
  SuperAdminUserItem
} from '../../../../preload'
import { Modal } from '../../components/ui/Modal'
import { Button } from '../../components/ui/Button'
import { Input } from '../../components/ui/Input'
import { useToast } from '../../components/ui/Toast'

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function AddAdminModal({
  open,
  onClose,
  onCreated
}: {
  open: boolean
  onClose: () => void
  onCreated: () => void
}): React.JSX.Element {
  const { showToast } = useToast()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleClose = (): void => {
    setName('')
    setEmail('')
    setPassword('')
    setConfirmPassword('')
    setShowPassword(false)
    setError(null)
    onClose()
  }

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    setError(null)
    const trimmedName = name.trim()
    const normalizedEmail = email.trim().toLowerCase()
    if (!trimmedName) {
      setError('Full name is required.')
      return
    }
    if (!EMAIL_REGEX.test(normalizedEmail)) {
      setError('Enter a valid email address.')
      return
    }
    if (password !== '' || confirmPassword !== '') {
      if (password.length < 12) {
        setError('Password must be at least 12 characters.')
        return
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.')
        return
      }
    }

    const passwordToSend = password !== '' ? password : undefined
    setPassword('')
    setConfirmPassword('')
    setSubmitting(true)
    try {
      const res = await window.api.superAdmin.createAdmin({
        name: trimmedName,
        email: normalizedEmail,
        ...(passwordToSend ? { password: passwordToSend } : {})
      })
      if (!res.ok) {
        setError(res.error.message)
        return
      }
      showToast(`Administrator ${res.data.admin.name} created.`, 'success')
      handleClose()
      onCreated()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create administrator.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal open={open} onClose={handleClose} ariaLabel="Add Administrator" maxWidthClass="max-w-md">
      <form onSubmit={(e) => void handleSubmit(e)} className="p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[var(--accent-muted)] text-[var(--accent-text)] flex items-center justify-center">
              <Shield className="w-4 h-4" />
            </div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Add Administrator
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-[var(--text-secondary)]">
          Leave password blank to generate a one-time server password, or set an initial password
          (min 12 chars). Mandatory password change applies on first login.
        </p>

        {error && (
          <div className="px-3 py-2 rounded-lg border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-xs text-[var(--color-danger)]">
            {error}
          </div>
        )}

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Full Name
            </label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Ashwani Sharma"
              disabled={submitting}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Email Address
            </label>
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="e.g. ashwani@company.com"
              disabled={submitting}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Password (optional, min 12 chars)
            </label>
            <div className="relative">
              <Input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Leave blank for server-generated"
                disabled={submitting}
                className="pr-10"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Confirm Password
            </label>
            <Input
              type={showPassword ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter password"
              disabled={submitting}
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={handleClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" isLoading={submitting} disabled={submitting}>
            Create Admin
          </Button>
        </div>
      </form>
    </Modal>
  )
}

export function AddEmployeeModal({
  open,
  admins,
  onClose,
  onCreated
}: {
  open: boolean
  admins: AdminWithDetails[]
  onClose: () => void
  onCreated: () => void
}): React.JSX.Element {
  const { showToast } = useToast()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [role, setRole] = useState<'user' | 'manager'>('user')
  const [assignedAdminId, setAssignedAdminId] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const activeAdmins = admins.filter((a) => a.is_active && a.status === 'active')

  const handleClose = (): void => {
    setName('')
    setEmail('')
    setPassword('')
    setShowPassword(false)
    setRole('user')
    setAssignedAdminId('')
    setError(null)
    onClose()
  }

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    setError(null)
    const trimmedName = name.trim()
    const normalizedEmail = email.trim().toLowerCase()
    if (!trimmedName) {
      setError('Full name is required.')
      return
    }
    if (!EMAIL_REGEX.test(normalizedEmail)) {
      setError('Enter a valid email address.')
      return
    }
    if (password.length > 0 && password.length < 12) {
      setError('Password must be at least 12 characters.')
      return
    }
    if (password.length === 0 && role !== 'user') {
      setError('Managers must have a personal password (min 12 chars).')
      return
    }

    setSubmitting(true)
    const passwordToSend = password
    try {
      const createRes = await window.api.users.create({
        email: normalizedEmail,
        name: trimmedName,
        role,
        temporary_password: passwordToSend
      })
      setPassword('')
      if (!createRes.ok) {
        setError(createRes.error.message)
        return
      }

      if (assignedAdminId) {
        const assignRes = await window.api.superAdmin.assignUsers(assignedAdminId, [
          createRes.data.id
        ])
        if (!assignRes.ok) {
          showToast('User created, but not assigned to administrator.', 'info')
          handleClose()
          onCreated()
          return
        }
      }

      showToast(`${trimmedName} created.`, 'success')
      handleClose()
      onCreated()
    } catch (err) {
      setPassword('')
      setError(err instanceof Error ? err.message : 'Failed to create user.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal open={open} onClose={handleClose} ariaLabel="Add User" maxWidthClass="max-w-md">
      <form onSubmit={(e) => void handleSubmit(e)} className="p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[var(--accent-muted)] text-[var(--accent-text)] flex items-center justify-center">
              <UserPlus className="w-4 h-4" />
            </div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Add User</h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="px-3 py-2 rounded-lg border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-xs text-[var(--color-danger)]">
            {error}
          </div>
        )}

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Full Name
            </label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Rohit Sharma"
              disabled={submitting}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Email Address
            </label>
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="e.g. rohitsharma@company.com"
              disabled={submitting}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Password (leave blank to use the default password)
            </label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={submitting}
                className="w-full h-11 px-3.5 pr-10 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-input)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-focus)]"
                placeholder={
                  role === 'user'
                    ? 'Leave blank to use default password'
                    : 'Enter personal password (min 12 chars)'
                }
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                Role
              </label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as 'user' | 'manager')}
                disabled={submitting}
                className="w-full h-11 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-sm text-[var(--text-primary)] [color-scheme:dark]"
              >
                <option value="user" className="bg-[#0f1118] text-[var(--text-primary)]">
                  User
                </option>
                <option value="manager" className="bg-[#0f1118] text-[var(--text-primary)]">
                  Manager
                </option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                Assigned Admin
              </label>
              <select
                value={assignedAdminId}
                onChange={(e) => setAssignedAdminId(e.target.value)}
                disabled={submitting}
                className="w-full h-11 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-sm text-[var(--text-primary)] [color-scheme:dark]"
              >
                <option value="" className="bg-[#0f1118] text-[var(--text-primary)]">
                  Unassigned
                </option>
                {activeAdmins.map((a) => (
                  <option key={a.id} value={a.id} className="bg-[#0f1118] text-[var(--text-primary)]">
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={handleClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" isLoading={submitting} disabled={submitting}>
            Create User
          </Button>
        </div>
      </form>
    </Modal>
  )
}

export function EditUserOrAdminModal({
  target,
  admins,
  onClose,
  onSaved
}: {
  target: SuperAdminUserItem | null
  admins: AdminWithDetails[]
  onClose: () => void
  onSaved: () => void
}): React.JSX.Element | null {
  const { showToast } = useToast()
  const [name, setName] = useState('')
  const [role, setRole] = useState<'admin' | 'manager' | 'user'>('user')
  const [isActive, setIsActive] = useState(true)
  const [adminId, setAdminId] = useState<string>('')
  const [newPassword, setNewPassword] = useState('')
  const [showNewPassword, setShowNewPassword] = useState(false)
  const [confirmingReset, setConfirmingReset] = useState(false)
  const [resettingPassword, setResettingPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!target) return
    setName(target.name)
    if (target.role === 'admin' || target.role === 'manager' || target.role === 'user') {
      setRole(target.role)
    }
    setIsActive(target.is_active)
    setAdminId(target.admin_id ?? '')
    setNewPassword('')
    setShowNewPassword(false)
    setConfirmingReset(false)
    setError(null)
  }, [target])

  if (!target || target.role === 'super_admin') return null

  const activeAdmins = admins.filter(
    (a) => a.is_active && a.status === 'active' && a.id !== target.id
  )
  const handle = `@${target.email.split('@')[0] || target.email}`

  const handleClose = (): void => {
    setNewPassword('')
    setShowNewPassword(false)
    setConfirmingReset(false)
    setError(null)
    onClose()
  }

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    setError(null)
    const trimmed = name.trim()
    if (!trimmed) {
      setError('Full name is required.')
      return
    }

    setSubmitting(true)
    try {
      const res = await window.api.superAdmin.updateUser(target.id, {
        name: trimmed,
        role,
        is_active: isActive,
        admin_id: role === 'admin' ? null : adminId || null
      })

      if (!res.ok) {
        setError(res.error.message)
        return
      }
      showToast('Account updated.', 'success')
      handleClose()
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update account.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleStartReset = (): void => {
    setError(null)
    if (newPassword.length < 12) {
      setError('New password must be at least 12 characters.')
      return
    }
    setConfirmingReset(true)
  }

  const handleConfirmReset = async (): Promise<void> => {
    if (newPassword.length < 12) {
      setError('New password must be at least 12 characters.')
      setConfirmingReset(false)
      return
    }
    const passwordToSend = newPassword
    setNewPassword('')
    setResettingPassword(true)
    setError(null)
    try {
      const res = await window.api.users.resetPassword(target.id, passwordToSend)
      if (!res.ok) {
        setError(res.error.message)
        setConfirmingReset(false)
        return
      }
      showToast(`Password reset for ${target.name}. User has been signed out.`, 'success')
      setConfirmingReset(false)
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset password.')
      setConfirmingReset(false)
    } finally {
      setResettingPassword(false)
    }
  }

  const handleUseDefaultPassword = async (): Promise<void> => {
    setResettingPassword(true)
    setError(null)
    try {
      const res = await window.api.users.resetPassword(target.id, undefined, true)
      if (!res.ok) {
        setError(res.error.message)
        return
      }
      setNewPassword('')
      setConfirmingReset(false)
      showToast(`${target.name} switched to the shared default password.`, 'success')
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset to default password.')
    } finally {
      setResettingPassword(false)
    }
  }

  return (
    <Modal open={true} onClose={handleClose} ariaLabel={`Edit User: ${handle}`} maxWidthClass="max-w-md">
      <form onSubmit={(e) => void handleSubmit(e)} className="p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[var(--text-primary)] truncate">
              Edit User: {handle}
            </h2>
            <p className="text-xs text-[var(--text-secondary)] truncate">{target.email}</p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="px-3 py-2 rounded-lg border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-xs text-[var(--color-danger)]">
            {error}
          </div>
        )}

        <div>
          <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
            FULL NAME
          </label>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={submitting || resettingPassword}
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
              ACCOUNT ROLE
            </label>
            <select
              value={role}
              onChange={(e) => {
                const nextRole = e.target.value as 'admin' | 'manager' | 'user'
                setRole(nextRole)
                if (nextRole === 'admin') setAdminId('')
              }}
              disabled={submitting || resettingPassword}
              className="w-full h-11 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-sm text-[var(--text-primary)] [color-scheme:dark]"
            >
              <option value="user" className="bg-[#0f1118] text-[var(--text-primary)]">
                User
              </option>
              <option value="manager" className="bg-[#0f1118] text-[var(--text-primary)]">
                Manager
              </option>
              <option value="admin" className="bg-[#0f1118] text-[var(--text-primary)]">
                Admin
              </option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
              ASSIGNED ADMIN
            </label>
            <select
              value={role === 'admin' ? '' : adminId}
              onChange={(e) => setAdminId(e.target.value)}
              disabled={submitting || resettingPassword || role === 'admin'}
              className="w-full h-11 px-3 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-sm text-[var(--text-primary)] [color-scheme:dark] disabled:opacity-50"
            >
              <option value="" className="bg-[#0f1118] text-[var(--text-primary)]">
                {role === 'admin' ? 'N/A (Admin)' : 'Unassigned'}
              </option>
              {activeAdmins.map((a) => (
                <option key={a.id} value={a.id} className="bg-[#0f1118] text-[var(--text-primary)]">
                  {a.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
            disabled={submitting || resettingPassword}
            className="rounded border-[var(--border-strong)] bg-[var(--bg-input)]"
          />
          Account is active
        </label>

        {/* Separate Reset Password Action */}
        <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Password (leave blank to use the default password)
            </label>
            {role === 'user' && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={submitting || resettingPassword}
                onClick={() => void handleUseDefaultPassword()}
              >
                Use default password
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Input
                type={showNewPassword ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value)
                  if (confirmingReset) setConfirmingReset(false)
                }}
                placeholder="New temporary password"
                disabled={submitting || resettingPassword}
                className="pr-10"
              />
              <button
                type="button"
                onClick={() => setShowNewPassword((v) => !v)}
                aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            {!confirmingReset && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={submitting || resettingPassword || newPassword.length === 0}
                onClick={handleStartReset}
              >
                Reset Password
              </Button>
            )}
          </div>

          {confirmingReset && (
            <div className="p-3 rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] space-y-2">
              <p className="text-xs text-[var(--text-primary)]">
                Resetting this password will immediately sign <strong>{target.name}</strong> out of
                existing sessions and require a password change on next login.
              </p>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={resettingPassword}
                  onClick={() => setConfirmingReset(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  isLoading={resettingPassword}
                  disabled={resettingPassword}
                  onClick={() => void handleConfirmReset()}
                >
                  Confirm Reset
                </Button>
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="ghost"
            onClick={handleClose}
            disabled={submitting || resettingPassword}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            isLoading={submitting}
            disabled={submitting || resettingPassword}
          >
            Save Changes
          </Button>
        </div>
      </form>
    </Modal>
  )
}

export function ConfirmBlockModal({
  target,
  mode,
  affectedCount,
  loading,
  onCancel,
  onConfirm
}: {
  target: SuperAdminUserItem | null
  mode: 'block' | 'unblock'
  affectedCount?: number
  loading: boolean
  onCancel: () => void
  onConfirm: () => void
}): React.JSX.Element | null {
  if (!target || target.role === 'super_admin') return null
  const isAdmin = target.role === 'admin'
  const isBlock = mode === 'block'

  return (
    <Modal
      open={true}
      onClose={onCancel}
      ariaLabel={isBlock ? 'Confirm Block' : 'Confirm Unblock'}
      maxWidthClass="max-w-md"
    >
      <div className="p-6 space-y-4">
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              isBlock
                ? 'bg-[var(--color-danger-bg)] text-[var(--color-danger)]'
                : 'bg-[var(--color-success-bg)] text-[var(--color-success)]'
            }`}
          >
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              {isBlock ? 'Block' : 'Unblock'} {isAdmin ? 'Administrator' : 'User'}: {target.name}
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              {isBlock
                ? 'The user will immediately receive 403 ACCOUNT_BLOCKED on all API calls. Historical time entries and screenshots are preserved.'
                : 'Access will be restored without requiring re-login.'}
            </p>
            {isAdmin && isBlock && (
              <p className="text-xs text-[var(--color-warning)] pt-1">
                Cascade effect: {affectedCount ?? 0} assigned user/manager account(s) managed by{' '}
                {target.name} will also be blocked (users already individually blocked stay
                unchanged). Unblocking this administrator later restores only cascade-blocked users.
              </p>
            )}
            {isAdmin && !isBlock && (
              <p className="text-xs text-[var(--text-secondary)] pt-1">
                Cascade restore: only users who were cascade-blocked by this administrator will be
                unblocked. Individually blocked or reassigned users remain blocked.
              </p>
            )}
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onCancel} disabled={loading}>
            Cancel
          </Button>
          <Button
            type="button"
            variant={isBlock ? 'danger' : 'primary'}
            isLoading={loading}
            disabled={loading}
            onClick={onConfirm}
          >
            {isBlock ? 'Confirm Block' : 'Confirm Unblock'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

export function SuperAdminScreenshotsModal({
  open,
  title,
  adminId,
  userId,
  onClose
}: {
  open: boolean
  title: string
  adminId?: string
  userId?: string
  onClose: () => void
}): React.JSX.Element | null {
  const { showToast } = useToast()
  const [items, setItems] = useState<SuperAdminScreenshotItem[]>([])
  const [selected, setSelected] = useState<SuperAdminScreenshotItem | null>(null)
  const [signedUrl, setSignedUrl] = useState<string | null>(null)
  const [loadingList, setLoadingList] = useState(false)
  const [loadingUrl, setLoadingUrl] = useState(false)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setLoadingList(true)
    setItems([])
    setSelected(null)
    setSignedUrl(null)

    window.api.superAdmin
      .listScreenshots({ admin_id: adminId, user_id: userId, limit: 50 })
      .then((res) => {
        if (cancelled) return
        if (!res.ok) {
          showToast(res.error.message, 'error')
          return
        }
        setItems(res.data.items)
        if (res.data.items.length > 0) {
          setSelected(res.data.items[0])
        }
      })
      .catch(() => {
        if (!cancelled) showToast('Failed to load screenshots.', 'error')
      })
      .finally(() => {
        if (!cancelled) setLoadingList(false)
      })

    return () => {
      cancelled = true
    }
  }, [open, adminId, userId, showToast])

  useEffect(() => {
    if (!open || !selected) {
      setSignedUrl(null)
      return
    }
    let cancelled = false
    setLoadingUrl(true)
    setSignedUrl(null)

    window.api.superAdmin
      .getScreenshotUrl(selected.id)
      .then((res) => {
        if (cancelled) return
        if (!res.ok) {
          showToast(res.error.message, 'error')
          return
        }
        setSignedUrl(res.data.url)
      })
      .catch(() => {
        if (!cancelled) showToast('Failed to load screenshot preview.', 'error')
      })
      .finally(() => {
        if (!cancelled) setLoadingUrl(false)
      })

    return () => {
      cancelled = true
    }
  }, [open, selected, showToast])

  if (!open) return null

  return (
    <Modal open={true} onClose={onClose} ariaLabel={title} maxWidthClass="max-w-4xl">
      <div className="p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[var(--color-success-bg)] text-[var(--color-success)] flex items-center justify-center">
              <Camera className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[var(--text-primary)]">{title}</h2>
              <p className="text-xs text-[var(--text-secondary)]">
                {items.length} screenshot(s) found
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {loadingList ? (
          <div className="h-[320px] flex items-center justify-center">
            <RefreshCw className="w-6 h-6 animate-spin text-[var(--text-muted)]" />
          </div>
        ) : items.length === 0 ? (
          <div className="h-[260px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] flex items-center justify-center text-sm text-[var(--text-secondary)]">
            No screenshots found for this filter.
          </div>
        ) : (
          <div className="space-y-3">
            <div className="relative h-[340px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] flex items-center justify-center overflow-hidden">
              {loadingUrl || !signedUrl ? (
                <RefreshCw className="w-6 h-6 animate-spin text-[var(--text-muted)]" />
              ) : (
                <img
                  src={signedUrl}
                  alt={`Screenshot by ${selected?.user_name || 'user'}`}
                  className="w-full h-full object-contain"
                />
              )}
              {selected && (
                <div className="absolute bottom-3 left-3 px-3 py-1 rounded-full bg-black/75 text-xs text-white flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[var(--color-success)]" />
                  <span>
                    {selected.user_name || selected.user_email || 'User'} •{' '}
                    {new Date(selected.captured_at).toLocaleString()}
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-nowrap gap-2 overflow-x-auto pb-1 screenshot-strip-scroll">
              {items.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelected(item)}
                  className={`flex-shrink-0 px-3 py-2 rounded-lg text-left border text-xs cursor-pointer transition-colors ${
                    selected?.id === item.id
                      ? 'border-[var(--color-success)] bg-[var(--color-success-bg)] text-[var(--text-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <div className="font-semibold">
                    #{idx + 1} {item.user_name || 'User'}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {new Date(item.captured_at).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit'
                    })}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}

export function AdminEmployeePickerModal({
  admin,
  onClose,
  onSelectEmployee
}: {
  admin: AdminWithDetails | null
  onClose: () => void
  onSelectEmployee: (user: SuperAdminUserItem) => void
}): React.JSX.Element | null {
  const { showToast } = useToast()
  const [employees, setEmployees] = useState<SuperAdminUserItem[]>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!admin) return
    let cancelled = false
    setLoading(true)
    void window.api.superAdmin
      .listUsers({ admin_id: admin.id, limit: 100, offset: 0 })
      .then((res) => {
        if (cancelled) return
        if (res.ok) {
          setEmployees(res.data.items)
        } else {
          showToast(res.error.message, 'error')
        }
      })
      .catch((err) => {
        if (!cancelled) {
          showToast(err instanceof Error ? err.message : 'Failed to load employees', 'error')
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [admin, showToast])

  if (!admin) return null

  return (
    <Modal
      open={true}
      onClose={onClose}
      ariaLabel={`Select team member for ${admin.name}`}
      maxWidthClass="max-w-md"
    >
      <div className="p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <Camera className="w-4 h-4 text-emerald-400 shrink-0" />
            <h2 className="text-base font-semibold text-[var(--text-primary)] truncate">
              Screenshots — {admin.name}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-[var(--text-secondary)]">
          Choose a managed team member to open their screenshot viewer.
        </p>

        {loading ? (
          <div className="space-y-2">
            {Array.from({ length: 3 }).map((_, idx) => (
              <div
                key={idx}
                className="h-12 rounded-lg bg-[var(--bg-hover)] animate-pulse"
              />
            ))}
          </div>
        ) : employees.length === 0 ? (
          <div className="py-8 text-center text-xs text-[var(--text-secondary)]">
            No team members are currently assigned to this administrator.
          </div>
        ) : (
          <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
            {employees.map((emp) => (
              <button
                key={emp.id}
                type="button"
                onClick={() => {
                  onClose()
                  onSelectEmployee(emp)
                }}
                className="w-full px-3 py-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] hover:border-[#635bff]/60 hover:bg-[var(--bg-hover)] flex items-center justify-between gap-3 text-left cursor-pointer transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[var(--text-primary)] truncate">
                    {emp.name}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] truncate">
                    @{emp.email.split('@')[0] || emp.email}
                  </div>
                </div>
                <span className="text-xs font-medium text-emerald-400 shrink-0">View</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </Modal>
  )
}

export function ConfirmDeactivateAdminModal({
  admin,
  loading,
  onCancel,
  onConfirm
}: {
  admin: AdminWithDetails | null
  loading: boolean
  onCancel: () => void
  onConfirm: () => void
}): React.JSX.Element | null {
  if (!admin || admin.role === 'super_admin') return null

  return (
    <Modal
      open={true}
      onClose={onCancel}
      ariaLabel={`Deactivate ${admin.name}`}
      maxWidthClass="max-w-md"
    >
      <div className="p-6 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-[var(--color-danger-bg)] text-[var(--color-danger)] flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Deactivate Administrator
            </h2>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              Deactivating <strong>{admin.name}</strong> ({admin.email}) will set their account
              inactive and unassign{' '}
              <strong>
                {admin.assigned_users_count}{' '}
                {admin.assigned_users_count === 1 ? 'member' : 'members'}
              </strong>{' '}
              without deleting any history.
            </p>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onCancel} disabled={loading}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="danger"
            isLoading={loading}
            disabled={loading}
            onClick={onConfirm}
          >
            Confirm Deactivate
          </Button>
        </div>
      </div>
    </Modal>
  )
}

function normalizeAuditMetadataValue(value: unknown): unknown {
  if (value === 'employee') return 'user'
  if (Array.isArray(value)) return value.map(normalizeAuditMetadataValue)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = normalizeAuditMetadataValue(v)
    }
    return out
  }
  return value
}

function normalizeAuditMetadataForDisplay(
  metadata: Record<string, unknown>
): Record<string, unknown> {
  return normalizeAuditMetadataValue(metadata) as Record<string, unknown>
}

export function AuditLogsModal({
  open,
  onClose
}: {
  open: boolean
  onClose: () => void
}): React.JSX.Element | null {
  const { showToast } = useToast()
  const [items, setItems] = useState<AuditLogItem[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setLoading(true)
    void window.api.superAdmin
      .listAuditLogs({ limit: 50, offset: 0 })
      .then((res) => {
        if (cancelled) return
        if (res.ok) {
          setItems(res.data.items)
          setTotal(res.data.total)
        } else {
          showToast(res.error.message, 'error')
        }
      })
      .catch((err) => {
        if (!cancelled) {
          showToast(err instanceof Error ? err.message : 'Failed to load audit logs', 'error')
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, showToast])

  if (!open) return null

  return (
    <Modal open={open} onClose={onClose} ariaLabel="Superadmin Audit Logs" maxWidthClass="max-w-3xl">
      <div className="p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Clock className="w-4 h-4 text-[#a5a0ff]" />
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Audit Logs ({total})
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {loading ? (
          <div className="h-64 flex items-center justify-center text-xs text-[var(--text-secondary)]">
            Loading audit logs...
          </div>
        ) : items.length === 0 ? (
          <div className="h-40 flex items-center justify-center text-xs text-[var(--text-secondary)]">
            No audit log entries recorded yet.
          </div>
        ) : (
          <div className="max-h-96 overflow-y-auto border border-[var(--border-subtle)] rounded-lg divide-y divide-[var(--border-subtle)]">
            {items.map((log) => (
              <div key={log.id} className="p-3 text-xs space-y-1">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-[#635bff]/15 text-[#c7c3ff] font-semibold">
                      {log.action}
                    </span>
                    <span className="text-[var(--text-secondary)]">
                      by {log.actor_name || log.actor_email || log.actor_id || 'System'}
                    </span>
                  </div>
                  <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                    {new Date(log.created_at).toLocaleString()}
                  </span>
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] break-all">
                  Target: {log.target_type}
                  {log.target_id ? ` (${log.target_id})` : ''}
                </div>
                {log.metadata && Object.keys(log.metadata).length > 0 && (
                  <pre className="text-[11px] text-[var(--text-muted)] bg-[var(--bg-app)] p-2 rounded overflow-x-auto">
                    {JSON.stringify(normalizeAuditMetadataForDisplay(log.metadata))}
                  </pre>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  )
}

export function SuperAdminProfileModal({
  open,
  onClose,
  onProfileSaved
}: {
  open: boolean
  onClose: () => void
  onProfileSaved?: (user: SuperAdminUserItem) => void
}): React.JSX.Element | null {
  const { showToast } = useToast()
  const [initialName, setInitialName] = useState('')
  const [initialEmail, setInitialEmail] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [profileCurrentPassword, setProfileCurrentPassword] = useState('')
  const [savingProfile, setSavingProfile] = useState(false)
  const [profileError, setProfileError] = useState<string | null>(null)
  const [profileSuccess, setProfileSuccess] = useState<string | null>(null)

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPasswords, setShowPasswords] = useState(false)
  const [savingPassword, setSavingPassword] = useState(false)
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setProfileError(null)
    setProfileSuccess(null)
    setPasswordError(null)
    setPasswordSuccess(null)
    setProfileCurrentPassword('')
    setCurrentPassword('')
    setNewPassword('')
    setConfirmPassword('')
    setShowPasswords(false)

    void window.api?.auth?.getStatus?.().then((status) => {
      if (cancelled || !status?.user) return
      setInitialName(status.user.name)
      setInitialEmail(status.user.email)
      setName(status.user.name)
      setEmail(status.user.email)
    })

    return () => {
      cancelled = true
    }
  }, [open])

  if (!open) return null

  const normalizedEmail = email.trim().toLowerCase()
  const emailChanged = normalizedEmail !== initialEmail.trim().toLowerCase()

  const handleClose = (): void => {
    setProfileCurrentPassword('')
    setCurrentPassword('')
    setNewPassword('')
    setConfirmPassword('')
    setProfileError(null)
    setProfileSuccess(null)
    setPasswordError(null)
    setPasswordSuccess(null)
    onClose()
  }

  const handleSaveProfile = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    setProfileError(null)
    setProfileSuccess(null)

    const trimmedName = name.trim()
    if (!trimmedName) {
      setProfileError('Full name is required.')
      return
    }
    if (!EMAIL_REGEX.test(normalizedEmail)) {
      setProfileError('Enter a valid email address.')
      return
    }
    if (emailChanged && !profileCurrentPassword) {
      setProfileError('Current password is required to change your email.')
      return
    }
    if (trimmedName === initialName && !emailChanged) {
      setProfileSuccess('No changes to save.')
      return
    }

    const pwToSend = emailChanged ? profileCurrentPassword : undefined
    setProfileCurrentPassword('')
    setSavingProfile(true)
    try {
      const res = await window.api.superAdmin.updateMyProfile({
        name: trimmedName,
        email: normalizedEmail,
        ...(pwToSend ? { currentPassword: pwToSend } : {})
      })
      if (!res.ok) {
        setProfileError(res.error.message)
        return
      }
      setInitialName(res.data.user.name)
      setInitialEmail(res.data.user.email)
      setName(res.data.user.name)
      setEmail(res.data.user.email)
      setProfileSuccess('Profile updated.')
      showToast('Profile updated.', 'success')
      onProfileSaved?.(res.data.user)
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Failed to update profile.')
    } finally {
      setSavingProfile(false)
    }
  }

  const handleChangePassword = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    setPasswordError(null)
    setPasswordSuccess(null)

    if (!currentPassword) {
      setPasswordError('Current password is required.')
      return
    }
    if (newPassword.length < 12) {
      setPasswordError('New password must be at least 12 characters.')
      return
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('New passwords do not match.')
      return
    }

    const curr = currentPassword
    const next = newPassword
    setCurrentPassword('')
    setNewPassword('')
    setConfirmPassword('')
    setSavingPassword(true)
    try {
      const res = await window.api.superAdmin.changeMyPassword({
        currentPassword: curr,
        newPassword: next
      })
      if (!res.ok) {
        setPasswordError(res.error.message)
        return
      }
      setPasswordSuccess('Password updated. Other sessions have been signed out.')
      showToast('Password updated.', 'success')
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : 'Failed to change password.')
    } finally {
      setSavingPassword(false)
    }
  }

  return (
    <Modal open={open} onClose={handleClose} ariaLabel="My Profile" maxWidthClass="max-w-md">
      <div className="p-6 space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#635bff]/15 text-[#a5a0ff] flex items-center justify-center">
              <Shield className="w-4 h-4" />
            </div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">My Profile</h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSaveProfile(e)} className="space-y-3">
          {profileError && (
            <div className="px-3 py-2 rounded-lg border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-xs text-[var(--color-danger)]">
              {profileError}
            </div>
          )}
          {profileSuccess && (
            <div className="px-3 py-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-300">
              {profileSuccess}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Full Name
            </label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={savingProfile || savingPassword}
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Email Address
            </label>
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={savingProfile || savingPassword}
            />
          </div>

          {emailChanged && (
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                Current Password (required to change email)
              </label>
              <Input
                type="password"
                value={profileCurrentPassword}
                onChange={(e) => setProfileCurrentPassword(e.target.value)}
                placeholder="Enter current password"
                disabled={savingProfile || savingPassword}
              />
            </div>
          )}

          <div className="flex justify-end">
            <Button
              type="submit"
              variant="primary"
              size="sm"
              isLoading={savingProfile}
              disabled={savingProfile || savingPassword}
            >
              Save Profile
            </Button>
          </div>
        </form>

        <form
          onSubmit={(e) => void handleChangePassword(e)}
          className="pt-4 border-t border-[var(--border-subtle)] space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Change Password
            </h3>
            <button
              type="button"
              onClick={() => setShowPasswords((v) => !v)}
              className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
            >
              {showPasswords ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {showPasswords ? 'Hide' : 'Show'}
            </button>
          </div>

          {passwordError && (
            <div className="px-3 py-2 rounded-lg border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-xs text-[var(--color-danger)]">
              {passwordError}
            </div>
          )}
          {passwordSuccess && (
            <div className="px-3 py-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-300">
              {passwordSuccess}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Current Password
            </label>
            <Input
              type={showPasswords ? 'text' : 'password'}
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              disabled={savingProfile || savingPassword}
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              New Password (min 12 chars)
            </label>
            <Input
              type={showPasswords ? 'text' : 'password'}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              disabled={savingProfile || savingPassword}
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Confirm New Password
            </label>
            <Input
              type={showPasswords ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              disabled={savingProfile || savingPassword}
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleClose}
              disabled={savingProfile || savingPassword}
            >
              Close
            </Button>
            <Button
              type="submit"
              variant="secondary"
              size="sm"
              isLoading={savingPassword}
              disabled={savingProfile || savingPassword}
            >
              Update Password
            </Button>
          </div>
        </form>
      </div>
    </Modal>
  )
}

export function DefaultPasswordModal({
  open,
  onClose
}: {
  open: boolean
  onClose: () => void
}): React.JSX.Element | null {
  const { showToast } = useToast()
  const [isSet, setIsSet] = useState(false)
  const [updatedAt, setUpdatedAt] = useState<string | null>(null)
  const [loadingStatus, setLoadingStatus] = useState(false)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [signOutUsers, setSignOutUsers] = useState(false)
  const [showPasswords, setShowPasswords] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setError(null)
    setCurrentPassword('')
    setNewPassword('')
    setConfirmPassword('')
    setSignOutUsers(false)
    setShowPasswords(false)
    setLoadingStatus(true)

    void window.api.users
      .getDefaultPasswordStatus()
      .then((res) => {
        if (cancelled) return
        if (res.ok) {
          setIsSet(res.data.isSet)
          setUpdatedAt(res.data.updatedAt)
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingStatus(false)
      })

    return () => {
      cancelled = true
    }
  }, [open])

  if (!open) return null

  const handleClose = (): void => {
    setCurrentPassword('')
    setNewPassword('')
    setConfirmPassword('')
    setSignOutUsers(false)
    setShowPasswords(false)
    setError(null)
    onClose()
  }

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    setError(null)

    if (!currentPassword) {
      setError('Your current password is required.')
      return
    }
    if (newPassword.length < 12) {
      setError('Default password must be at least 12 characters.')
      return
    }
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.')
      return
    }

    const curr = currentPassword
    const next = newPassword
    const shouldSignOut = signOutUsers
    setCurrentPassword('')
    setNewPassword('')
    setConfirmPassword('')
    setSaving(true)

    try {
      const res = await window.api.users.setDefaultPassword({
        currentPassword: curr,
        newPassword: next,
        signOutUsers: shouldSignOut
      })
      if (!res.ok) {
        setError(res.error.message)
        return
      }
      setIsSet(res.data.isSet)
      setUpdatedAt(res.data.updatedAt)
      showToast('Default password updated.', 'success')
      handleClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update default password.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open={open} onClose={handleClose} ariaLabel="Default Password" maxWidthClass="max-w-md">
      <form onSubmit={(e) => void handleSubmit(e)} className="p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#635bff]/15 text-[#a5a0ff] flex items-center justify-center">
              <Shield className="w-4 h-4" />
            </div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Default Password
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-[var(--text-secondary)]">
          {loadingStatus
            ? 'Checking status...'
            : isSet && updatedAt
              ? `Last changed: ${new Date(updatedAt).toLocaleString()}`
              : 'Not configured yet. Users created with a blank password will use this shared password.'}
        </p>

        {error && (
          <div className="px-3 py-2 rounded-lg border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-xs text-[var(--color-danger)]">
            {error}
          </div>
        )}

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              Your Current Password
            </label>
            <button
              type="button"
              onClick={() => setShowPasswords((v) => !v)}
              className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
            >
              {showPasswords ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {showPasswords ? 'Hide' : 'Show'}
            </button>
          </div>
          <Input
            type={showPasswords ? 'text' : 'password'}
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="Enter your current password"
            disabled={saving}
          />

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              New Default Password (min 12 chars)
            </label>
            <Input
              type={showPasswords ? 'text' : 'password'}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Enter new shared default password"
              disabled={saving}
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Confirm Default Password
            </label>
            <Input
              type={showPasswords ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter new default password"
              disabled={saving}
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer select-none pt-1">
            <input
              type="checkbox"
              checked={signOutUsers}
              onChange={(e) => setSignOutUsers(e.target.checked)}
              disabled={saving}
            />
            Sign out users on default password
          </label>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={handleClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" isLoading={saving} disabled={saving}>
            Save Default Password
          </Button>
        </div>
      </form>
    </Modal>
  )
}
