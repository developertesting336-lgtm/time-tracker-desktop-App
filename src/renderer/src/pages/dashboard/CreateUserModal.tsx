import React, { useState, useRef } from 'react'
import { UserPlus, X, Eye, EyeOff } from 'lucide-react'
import { UserRole } from '../../../../preload'
import { Modal } from '../../components/ui/Modal'
import { Button } from '../../components/ui/Button'

interface CreateUserModalProps {
  open: boolean
  onClose: () => void
  onCreated: () => void
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function CreateUserModal({
  open,
  onClose,
  onCreated
}: CreateUserModalProps): React.JSX.Element {
  const [username, setUsername] = useState('')
  const [fullName, setFullName] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [role, setRole] = useState<UserRole>('employee')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const usernameInputRef = useRef<HTMLInputElement>(null)
  const dirty =
    username.trim() !== '' || fullName.trim() !== '' || password !== '' || role !== 'employee'

  const resetAndClose = (): void => {
    setUsername('')
    setFullName('')
    setPassword('')
    setShowPassword(false)
    setRole('employee')
    setError(null)
    onClose()
  }

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    setError(null)

    const normalizedEmail = username.trim().toLowerCase()
    const normalizedName = fullName.trim()

    if (!normalizedEmail || !EMAIL_REGEX.test(normalizedEmail)) {
      setError('Enter a valid email username (e.g. rohitsharma@company.com).')
      return
    }
    if (!normalizedName) {
      setError('Full name is required.')
      return
    }
    if (password.length > 0 && password.length < 12) {
      setError('Password must be at least 12 characters.')
      return
    }
    if (password.length === 0 && role !== 'employee') {
      setError('Admins and managers must have a personal password (min 12 chars).')
      return
    }

    setSubmitting(true)
    const passwordToSend = password
    try {
      const res = await window.api.users.create({
        email: normalizedEmail,
        name: normalizedName,
        role,
        temporary_password: passwordToSend
      })
      setPassword('')
      if (!res.ok) {
        setError(res.error.message)
        return
      }
      resetAndClose()
      onCreated()
    } catch (err) {
      setPassword('')
      setError(err instanceof Error ? err.message : 'Failed to create user.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={resetAndClose}
      ariaLabel="Create New User Account"
      dirty={dirty}
      maxWidthClass="max-w-md"
      initialFocusRef={usernameInputRef}
    >
      <div className="p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <UserPlus className="w-4 h-4 text-[var(--accent-text)]" />
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Create New User Account
            </h2>
          </div>
          <button
            type="button"
            onClick={resetAndClose}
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
              USERNAME <span className="text-[var(--color-danger)]">*</span>
            </label>
            <input
              ref={usernameInputRef}
              type="email"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. rohitsharma@company.com"
              className="w-full px-3 py-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
            <p className="text-[11px] text-[var(--text-muted)] mt-1">
              User will use this username to sign in to Time Tracker.
            </p>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
              FULL NAME
            </label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Rohit Sharma"
              className="w-full px-3 py-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
              Password (leave blank to use the default password)
            </label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  role === 'employee'
                    ? 'Leave blank to use default password'
                    : 'Create a strong password (min 12 chars)'
                }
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
              onChange={(e) => setRole(e.target.value as UserRole)}
              className="w-full px-3 py-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-sm text-[var(--text-primary)]"
            >
              <option value="employee">Employee (Standard Time Tracker)</option>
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
              onClick={resetAndClose}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={submitting} isLoading={submitting}>
              Create User
            </Button>
          </div>
        </form>
      </div>
    </Modal>
  )
}
