import React, { useState, useRef } from 'react'
import { Pencil, X, Eye, EyeOff } from 'lucide-react'
import { UserRole } from '../../../../preload'
import { Modal } from '../../components/ui/Modal'
import { Button } from '../../components/ui/Button'

export interface EditableUserTarget {
  id: string
  name: string
  handle: string
  role: UserRole
}

interface EditUserModalProps {
  user: EditableUserTarget | null
  currentUserId: string
  onClose: () => void
  onSaved: () => void
}

export function EditUserModal({
  user,
  currentUserId,
  onClose,
  onSaved
}: EditUserModalProps): React.JSX.Element {
  return (
    <Modal
      open={Boolean(user)}
      onClose={onClose}
      ariaLabel={user ? `Edit User: ${user.handle}` : 'Edit User'}
      maxWidthClass="max-w-md"
    >
      {user ? (
        <EditUserForm
          key={user.id}
          user={user}
          currentUserId={currentUserId}
          onClose={onClose}
          onSaved={onSaved}
        />
      ) : null}
    </Modal>
  )
}

function EditUserForm({
  user,
  currentUserId,
  onClose,
  onSaved
}: {
  user: EditableUserTarget
  currentUserId: string
  onClose: () => void
  onSaved: () => void
}): React.JSX.Element {
  const [fullName, setFullName] = useState(user.name)
  const [newPassword, setNewPassword] = useState('')
  const [useDefaultPassword, setUseDefaultPassword] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [role, setRole] = useState<UserRole>(user.role)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const nameInputRef = useRef<HTMLInputElement>(null)
  const isSelf = user.id === currentUserId

  const handleClose = (): void => {
    setNewPassword('')
    setUseDefaultPassword(false)
    setShowPassword(false)
    setError(null)
    onClose()
  }

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    setError(null)

    const trimmedName = fullName.trim()
    if (!trimmedName) {
      setError('Full name is required.')
      return
    }
    if (!useDefaultPassword && newPassword !== '' && newPassword.length < 12) {
      setError('New password must be at least 12 characters.')
      return
    }
    if (useDefaultPassword && role !== 'employee') {
      setError('Only employee accounts can use the default password.')
      return
    }
    if (isSelf && role !== user.role) {
      setError('Admins cannot demote themselves.')
      return
    }

    const updates: { name?: string; role?: UserRole } = {}
    if (trimmedName !== user.name) updates.name = trimmedName
    if (role !== user.role) updates.role = role

    if (Object.keys(updates).length === 0 && newPassword === '' && !useDefaultPassword) {
      handleClose()
      return
    }

    setSubmitting(true)
    const passwordToReset = newPassword
    const shouldUseDefault = useDefaultPassword
    try {
      if (Object.keys(updates).length > 0) {
        const updateRes = await window.api.users.update(user.id, updates)
        if (!updateRes.ok) {
          setNewPassword('')
          setError(updateRes.error.message)
          return
        }
      }

      if (shouldUseDefault) {
        setNewPassword('')
        const pwRes = await window.api.users.resetPassword(user.id, undefined, true)
        if (!pwRes.ok) {
          setError(pwRes.error.message)
          return
        }
      } else if (passwordToReset !== '') {
        setNewPassword('')
        const pwRes = await window.api.users.resetPassword(user.id, passwordToReset)
        if (!pwRes.ok) {
          setError(pwRes.error.message)
          return
        }
      }

      handleClose()
      onSaved()
    } catch (err) {
      setNewPassword('')
      setError(err instanceof Error ? err.message : 'Failed to save changes.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="p-5 space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5 min-w-0">
          <Pencil className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
          <h2 className="text-base font-semibold text-[var(--text-primary)] truncate">
            Edit User: {user.handle}
          </h2>
        </div>
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close modal"
          className="p-1 rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {error && (
        <div className="px-3 py-2 rounded-[var(--radius-sm)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-[var(--text-primary)] text-xs">
          {error}
        </div>
      )}

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
        <div>
          <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
            FULL NAME
          </label>
          <input
            ref={nameInputRef}
            type="text"
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className="w-full px-3 py-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-sm text-[var(--text-primary)]"
          />
        </div>

        <div>
          <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
            Password (leave blank to use the default password)
          </label>
          <div className="relative">
            <input
              type={showPassword ? 'text' : 'password'}
              value={newPassword}
              disabled={useDefaultPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder={
                useDefaultPassword ? 'Will reset to shared default password' : 'Leave blank to keep current'
              }
              className="w-full pl-3 pr-9 py-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] disabled:opacity-50"
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          {role === 'employee' && (
            <label className="mt-2 flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={useDefaultPassword}
                onChange={(e) => {
                  setUseDefaultPassword(e.target.checked)
                  if (e.target.checked) setNewPassword('')
                }}
              />
              Use default password
            </label>
          )}
        </div>

        <div>
          <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
            ACCOUNT ROLE
          </label>
          <select
            value={role}
            disabled={isSelf}
            title={isSelf ? 'You cannot demote your own account' : 'Account Role'}
            onChange={(e) => setRole(e.target.value as UserRole)}
            className="w-full px-3 py-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-sm text-[var(--text-primary)] disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <option value="employee">User (Standard Time Tracker)</option>
            <option value="manager">Manager</option>
            <option value="admin">Admin</option>
          </select>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={submitting}
            onClick={handleClose}
          >
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={submitting} isLoading={submitting}>
            Save Changes
          </Button>
        </div>
      </form>
    </div>
  )
}