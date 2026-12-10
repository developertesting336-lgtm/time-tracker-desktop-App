import React, { useEffect, useRef, useState } from 'react'
import { Edit3, X } from 'lucide-react'
import { ManagedProject } from '../../../../preload'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'

interface EditProjectModalProps {
  project: ManagedProject | null
  onClose: () => void
  onUpdated: () => void
}

export function EditProjectModal({
  project,
  onClose,
  onUpdated
}: EditProjectModalProps): React.JSX.Element {
  const [name, setName] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [nameError, setNameError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const nameInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!project) return
    setName(project.name)
    setNameError(null)
    setError(null)
  }, [project])

  const dirty = project !== null && name.trim() !== project.name

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!project) return
    setNameError(null)
    setError(null)

    const trimmed = name.trim()
    if (!trimmed) {
      setNameError('Project name is required.')
      nameInputRef.current?.focus()
      return
    }
    if (trimmed.length > 120) {
      setNameError('Project name must be 120 characters or fewer.')
      nameInputRef.current?.focus()
      return
    }

    setSubmitting(true)
    try {
      await window.api.projectsAdmin.update(project.id, { name: trimmed })
      onUpdated()
      onClose()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update project.'
      if (/already exists|duplicate/i.test(msg)) {
        setNameError(msg)
        nameInputRef.current?.focus()
      } else {
        setError(msg)
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open={project !== null}
      onClose={onClose}
      ariaLabel="Edit Project"
      dirty={dirty}
      maxWidthClass="max-w-md"
      initialFocusRef={nameInputRef}
    >
      <div className="p-5 max-h-[85vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Edit3 className="w-4 h-4 text-[var(--accent-primary)]" />
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Edit Project</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-[var(--radius-sm)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="p-2.5 rounded-[var(--radius-sm)] bg-[var(--danger-muted)] border border-[var(--danger)]/40 text-xs text-[var(--danger-text)]">
              {error}
            </div>
          )}

          <div>
            <label
              htmlFor="edit-project-name"
              className="block text-xs font-medium text-[var(--text-secondary)] mb-1"
            >
              Project Name <span className="text-[var(--danger)]">*</span>
            </label>
            <input
              id="edit-project-name"
              ref={nameInputRef}
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value)
                if (nameError) setNameError(null)
              }}
              maxLength={120}
              placeholder="Project name"
              className="w-full h-9 px-3 rounded-[var(--radius-md)] bg-[var(--bg-app)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-primary)]"
            />
            {nameError && (
              <p className="mt-1 text-xs text-[var(--danger-text)]">{nameError}</p>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={onClose} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : 'Save Changes'}
            </Button>
          </div>
        </form>
      </div>
    </Modal>
  )
}
