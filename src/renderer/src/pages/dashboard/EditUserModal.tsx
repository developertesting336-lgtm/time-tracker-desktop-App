import React, { useState, useRef, useEffect, useCallback } from 'react'
import { Pencil, X, Eye, EyeOff, Camera } from 'lucide-react'
import {
  ScreenshotSettingsState,
  UserRole
} from '../../../../preload'
import { Modal } from '../../components/ui/Modal'
import { Button } from '../../components/ui/Button'
import {
  hasConsentPending,
  isScreenMonitoringEnabled,
  optimisticUpdateSettings,
  rollbackSettings
} from './screenshotSettingsUtils'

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
  const [showPassword, setShowPassword] = useState(false)
  const [role, setRole] = useState<UserRole>(user.role)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [screenshotSettings, setScreenshotSettings] = useState<
    ScreenshotSettingsState | null
  >(null)
  const [screenshotLoading, setScreenshotLoading] = useState(false)
  const [screenshotError, setScreenshotError] = useState<string | null>(null)
  const [screenshotUpdating, setScreenshotUpdating] = useState(false)

  const nameInputRef = useRef<HTMLInputElement>(null)
  const isSelf = user.id === currentUserId

  useEffect(() => {
    const loadSettings = async (): Promise<void> => {
      setScreenshotLoading(true)
      setScreenshotError(null)
      try {
        const res = await window.api.screenshots.getUserScreenshotSettings(
          user.id
        )
        setScreenshotSettings(res.settings)
      } catch (err) {
        setScreenshotError(
          err instanceof Error ? err.message : 'Failed to load screenshot settings.'
        )
      } finally {
        setScreenshotLoading(false)
      }
    }
    void loadSettings()
  }, [user.id])

  const handleClose = (): void => {
    setNewPassword('')
    setShowPassword(false)
    setError(null)
    onClose()
  }

  const handleScreenshotToggle = useCallback(async (): Promise<void> => {
    if (screenshotUpdating || !screenshotSettings) return

    const current = screenshotSettings.enabled
    const next = !current
    const prevSettings = screenshotSettings

    const optimisticSettings = optimisticUpdateSettings(prevSettings, next)
    setScreenshotSettings(optimisticSettings)
    setScreenshotUpdating(true)
    setScreenshotError(null)

    try {
      await window.api.screenshots.updateScreenshotSettings(user.id, next)
      const res = await window.api.screenshots.getUserScreenshotSettings(user.id)
      setScreenshotSettings(res.settings)
    } catch (err) {
      const rolledBack = rollbackSettings(
        new Map([[user.id, prevSettings]]),
        user.id,
        prevSettings
      )
      setScreenshotSettings(rolledBack.get(user.id) ?? null)
      setScreenshotError(
        err instanceof Error ? err.message : 'Failed to update screenshot settings.'
      )
    } finally {
      setScreenshotUpdating(false)
    }
  }, [screenshotUpdating, screenshotSettings, user.id])

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    setError(null)

    const trimmedName = fullName.trim()
    if (!trimmedName) {
      setError('Full name is required.')
      return
    }
    if (newPassword !== '' && newPassword.length < 12) {
      setError('New password must be at least 12 characters.')
      return
    }
    if (isSelf && role !== user.role) {
      setError('Admins cannot demote themselves.')
      return
    }

    const updates: { name?: string; role?: UserRole } = {}
    if (trimmedName !== user.name) updates.name = trimmedName
    if (role !== user.role) updates.role = role

    if (Object.keys(updates).length === 0 && newPassword === '') {
      handleClose()
      return
    }

    setSubmitting(true)
    const passwordToReset = newPassword
    try {
      if (Object.keys(updates).length > 0) {
        const updateRes = await window.api.users.update(user.id, updates)
        if (!updateRes.ok) {
          setNewPassword('')
          setError(updateRes.error.message)
          return
        }
      }

      if (passwordToReset !== '') {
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
            NEW PASSWORD (LEAVE BLANK TO KEEP CURRENT)
          </label>
          <div className="relative">
            <input
              type={showPassword ? 'text' : 'password'}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="••••••••••••"
              className="w-full pl-3 pr-9 py-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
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

        <div className="pt-3 border-t border-[var(--border-subtle)]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-8 h-8 rounded-[var(--radius-full)] bg-[var(--accent-muted)] text-[var(--accent-text)] flex items-center justify-center text-xs font-bold shrink-0">
                <Camera className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <div className="text-base font-semibold text-[var(--text-primary)]">
                    Screen Monitoring
                  </div>
                  <span className="px-2 py-0.5 rounded-[var(--radius-full)] bg-[var(--bg-muted)] text-[var(--text-secondary)] border border-[var(--border-strong)] text-xs font-medium shrink-0">
                    {user.role}
                  </span>
                </div>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Enable or disable screen monitoring for this user. When enabled
                  but consent has not been accepted, captures will not occur.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              {screenshotLoading ? (
                <span className="text-xs text-[var(--text-secondary)]">Loading…</span>
              ) : screenshotError ? (
                <>
                  <span
                    className="text-xs font-medium shrink-0 text-[var(--color-danger)]"
                  >
                    Error
                  </span>
                  <button
                    type="button"
                    onClick={handleScreenshotToggle}
                    disabled={screenshotUpdating}
                    className="text-xs text-[var(--color-danger)] underline underline-offset-4 hover:text-[var(--color-danger)]/80 cursor-pointer"
                  >
                    Retry
                  </button>
                </>
              ) : screenshotSettings ? (
                <>
                  <span
                    className={`text-xs font-medium shrink-0 ${
                      isScreenMonitoringEnabled(screenshotSettings)
                        ? 'text-emerald-600'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    {isScreenMonitoringEnabled(screenshotSettings)
                      ? 'Enabled'
                      : 'Disabled'}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isScreenMonitoringEnabled(screenshotSettings)}
                    aria-label="Screen monitoring toggle"
                    onClick={handleScreenshotToggle}
                    disabled={screenshotUpdating}
                    className={`relative inline-flex w-11 h-6 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] focus-visible:ring-offset-2 ${
                      isScreenMonitoringEnabled(screenshotSettings)
                        ? 'bg-emerald-600'
                        : 'bg-[var(--border-strong)]'
                    }`}
                  >
                    <span
                      className={`block h-4 w-4 rounded-full bg-white transition-transform ${
                        isScreenMonitoringEnabled(screenshotSettings)
                          ? 'translate-x-6'
                          : 'translate-x-1'
                      }`}
                    />
                  </button>
                  {hasConsentPending(screenshotSettings) && (
                    <span
                      className="px-2 py-0.5 rounded-[var(--radius-full)] bg-[var(--color-warning-bg)] text-[var(--color-warning)] border border-[var(--color-warning)]/30 text-[10px] font-bold uppercase tracking-wider shrink-0"
                    >
                      Consent pending
                    </span>
                  )}
                </>
              ) : null}
            </div>
          </div>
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