import React, { useState } from 'react'
import { AlertTriangle, X } from 'lucide-react'
import { Modal } from '../../components/ui/Modal'
import { Button } from '../../components/ui/Button'

export interface DeactivateUserTarget {
  id: string
  name: string
  handle: string
}

interface DeactivateUserModalProps {
  user: DeactivateUserTarget | null
  onClose: () => void
  onDeactivated: () => void
}

export function DeactivateUserModal({
  user,
  onClose,
  onDeactivated
}: DeactivateUserModalProps): React.JSX.Element {
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleClose = (): void => {
    setError(null)
    onClose()
  }

  const handleConfirm = async (): Promise<void> => {
    if (!user) return
    setSubmitting(true)
    setError(null)
    try {
      const res = await window.api.users.update(user.id, { is_active: false })
      if (!res.ok) {
        setError(res.error.message)
        return
      }
      handleClose()
      onDeactivated()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to deactivate user.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open={Boolean(user)}
      onClose={handleClose}
      ariaLabel={user ? `Deactivate ${user.handle}` : 'Deactivate user'}
      maxWidthClass="max-w-md"
    >
      {user ? (
        <div className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-[var(--radius-sm)] bg-[var(--color-danger-bg)] text-[var(--color-danger)] flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                Deactivate {user.handle}?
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

          <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
            Deactivate {user.handle}? They will no longer be able to sign in. Their time history is
            kept.
          </p>

          {error && (
            <div className="px-3 py-2 rounded-[var(--radius-sm)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-[var(--text-primary)] text-xs">
              {error}
            </div>
          )}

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
            <Button
              type="button"
              variant="danger"
              size="sm"
              disabled={submitting}
              isLoading={submitting}
              onClick={() => void handleConfirm()}
            >
              Deactivate
            </Button>
          </div>
        </div>
      ) : null}
    </Modal>
  )
}
