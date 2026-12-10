import React, { useEffect, useRef, useState } from 'react'
import { ClipboardList, X } from 'lucide-react'
import { Project, TeamUser } from '../../../../preload'
import { parseEstimateToSeconds, sanitizeIntegerInput } from '../../../../shared/taskUtils'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'

interface CreateTaskModalProps {
  open: boolean
  onClose: () => void
  onCreated: () => void
}

export function CreateTaskModal({
  open,
  onClose,
  onCreated
}: CreateTaskModalProps): React.JSX.Element {
  const [projects, setProjects] = useState<Project[]>([])
  const [users, setUsers] = useState<TeamUser[]>([])
  const [projectSearch, setProjectSearch] = useState('')
  const [userSearch, setUserSearch] = useState('')
  const [loadingOptions, setLoadingOptions] = useState(false)
  const [projectId, setProjectId] = useState('')
  const [assigneeId, setAssigneeId] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [estHours, setEstHours] = useState('1')
  const [estMinutes, setEstMinutes] = useState('0')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [titleError, setTitleError] = useState<string | null>(null)

  const titleInputRef = useRef<HTMLInputElement>(null)
  const dirty =
    title.trim() !== '' ||
    description.trim() !== '' ||
    estHours !== '1' ||
    estMinutes !== '0'

  useEffect(() => {
    if (!open) return
    let mounted = true
    setLoadingOptions(true)
    void Promise.all([window.api.projects.getAll(), window.api.users.list()])
      .then(([projList, usersRes]) => {
        if (!mounted) return
        const activeProjects = projList.filter((p) => !p.archived)
        setProjects(activeProjects)
        setProjectId((prev) =>
          prev && activeProjects.some((p) => p.id === prev)
            ? prev
            : activeProjects[0]?.id ?? ''
        )
        if (usersRes.ok) {
          const employees = usersRes.data.filter(
            (u) => u.role === 'user' && u.is_active !== false
          )
          setUsers(employees)
          setAssigneeId((prev) =>
            prev && employees.some((u) => u.id === prev) ? prev : employees[0]?.id ?? ''
          )
        }
      })
      .catch(() => {
        if (mounted) {
          setError('Failed to load projects or employees.')
        }
      })
      .finally(() => {
        if (mounted) setLoadingOptions(false)
      })
    return () => {
      mounted = false
    }
  }, [open])

  const resetAndClose = (): void => {
    setTitle('')
    setDescription('')
    setEstHours('1')
    setEstMinutes('0')
    setProjectSearch('')
    setUserSearch('')
    setError(null)
    setTitleError(null)
    onClose()
  }

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    setError(null)
    setTitleError(null)

    if (!projectId) {
      setError('Please select a project.')
      return
    }
    if (!assigneeId) {
      setError('Please select an employee.')
      return
    }
    if (!title.trim()) {
      setTitleError('Task title is required.')
      titleInputRef.current?.focus()
      return
    }

    const estimatedSeconds = parseEstimateToSeconds(estHours, estMinutes)

    setSubmitting(true)
    try {
      await window.api.tasks.adminCreate({
        project_id: projectId,
        assignee_id: assigneeId,
        title: title.trim(),
        description: description.trim(),
        estimated_seconds: estimatedSeconds
      })
      resetAndClose()
      onCreated()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create task')
    } finally {
      setSubmitting(false)
    }
  }

  const inputClass =
    'w-full px-3 py-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]'
  const labelClass =
    'block text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)] mb-1'

  const noOptions = !loadingOptions && (projects.length === 0 || users.length === 0)

  return (
    <Modal
      open={open}
      onClose={resetAndClose}
      ariaLabel="Create Task"
      dirty={dirty}
      maxWidthClass="max-w-md"
      initialFocusRef={titleInputRef}
    >
      <div className="p-5 space-y-4 max-h-[85vh] overflow-y-auto">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <ClipboardList className="w-4 h-4 text-[var(--accent-text)]" />
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Create Task</h2>
          </div>
          <button
            type="button"
            onClick={resetAndClose}
            aria-label="Close modal"
            className="p-1 rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="px-3 py-2 rounded-[var(--radius-sm)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-[var(--text-primary)] text-xs">
            {error}
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5" noValidate>
          <div>
            <label className={labelClass}>
              Project <span className="text-[var(--color-danger)]">*</span>
            </label>
            {!loadingOptions && projects.length > 5 && (
              <input
                type="text"
                value={projectSearch}
                onChange={(e) => setProjectSearch(e.target.value)}
                placeholder="Filter projects..."
                aria-label="Filter projects"
                className={`${inputClass} mb-1.5`}
              />
            )}
            <select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              disabled={loadingOptions || projects.length === 0}
              className={inputClass}
            >
              {loadingOptions ? (
                <option value="">Loading projects...</option>
              ) : projects.length === 0 ? (
                <option value="">No projects available</option>
              ) : (
                projects
                  .filter(
                    (p) =>
                      !projectSearch.trim() ||
                      p.id === projectId ||
                      p.name.toLowerCase().includes(projectSearch.trim().toLowerCase())
                  )
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))
              )}
            </select>
          </div>

          <div>
            <label className={labelClass}>
              Assignee (Employee) <span className="text-[var(--color-danger)]">*</span>
            </label>
            {!loadingOptions && users.length > 5 && (
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Filter employees..."
                aria-label="Filter employees"
                className={`${inputClass} mb-1.5`}
              />
            )}
            <select
              value={assigneeId}
              onChange={(e) => setAssigneeId(e.target.value)}
              disabled={loadingOptions || users.length === 0}
              className={inputClass}
            >
              {loadingOptions ? (
                <option value="">Loading employees...</option>
              ) : users.length === 0 ? (
                <option value="">No employees available</option>
              ) : (
                users
                  .filter((u) => {
                    const q = userSearch.trim().toLowerCase()
                    return (
                      !q ||
                      u.id === assigneeId ||
                      u.name.toLowerCase().includes(q) ||
                      u.email.toLowerCase().includes(q)
                    )
                  })
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.email})
                    </option>
                  ))
              )}
            </select>
          </div>

          <div>
            <label className={labelClass}>
              Title <span className="text-[var(--color-danger)]">*</span>
            </label>
            <input
              ref={titleInputRef}
              type="text"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value)
                if (titleError) setTitleError(null)
              }}
              placeholder="e.g. Implement billing export"
              maxLength={200}
              className={inputClass}
            />
            {titleError && (
              <p className="text-[11px] text-[var(--color-danger)] mt-1">{titleError}</p>
            )}
          </div>

          <div>
            <label className={labelClass}>Description</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional scope or acceptance criteria"
              rows={3}
              maxLength={2000}
              className={inputClass}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Estimated Hours</label>
              <input
                type="text"
                inputMode="numeric"
                value={estHours}
                onChange={(e) => setEstHours(sanitizeIntegerInput(e.target.value, 999))}
                placeholder="0"
                className={`${inputClass} tabular-nums`}
              />
            </div>
            <div>
              <label className={labelClass}>Estimated Minutes (0–59)</label>
              <input
                type="text"
                inputMode="numeric"
                value={estMinutes}
                onChange={(e) => setEstMinutes(sanitizeIntegerInput(e.target.value, 59))}
                placeholder="0"
                className={`${inputClass} tabular-nums`}
              />
            </div>
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">
            0h 0m = No estimate (displays as &ldquo;—&rdquo; and is never flagged over-estimate).
          </p>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" size="sm" onClick={resetAndClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={submitting || loadingOptions || noOptions}
            >
              {submitting ? 'Creating…' : 'Create Task'}
            </Button>
          </div>
        </form>
      </div>
    </Modal>
  )
}
