import React, { useCallback, useEffect, useState } from 'react'
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  Edit3,
  FolderKanban,
  Plus,
  Search,
  Trash2,
  Users,
  X
} from 'lucide-react'
import { AuthStatus, ManagedProject, ProjectManageStatus } from '../../../../preload'
import { clampOffsetAfterRemoval, PAGE_SIZE } from '../../../../shared/paginationUtils'
import { formatTaskDuration } from '../../../../shared/taskUtils'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Card, CardContent } from '../../components/ui/Card'
import { Modal } from '../../components/ui/Modal'
import { Pagination } from '../../components/ui/Pagination'
import { Skeleton } from '../../components/ui/Skeleton'
import { useToast } from '../../components/ui/Toast'
import { CreateProjectModal } from './CreateProjectModal'
import { EditProjectModal } from './EditProjectModal'
import { EmployeeProjectBreakdownView } from './EmployeeProjectBreakdownView'
import { ProjectMembersModal } from './ProjectMembersModal'

interface ProjectsManageViewProps {
  authStatus: AuthStatus
}

type ProjectsSubTab = 'manage' | 'breakdown'

export function ProjectsManageView({ authStatus }: ProjectsManageViewProps): React.JSX.Element {
  const { showToast } = useToast()
  const isReadOnly = authStatus.user?.role === 'manager'
  const canManageMembers =
    authStatus.user?.role === 'admin' || authStatus.user?.role === 'super_admin'

  const [subTab, setSubTab] = useState<ProjectsSubTab>('manage')
  const [statusFilter, setStatusFilter] = useState<ProjectManageStatus>('active')
  const [searchInput, setSearchInput] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [offset, setOffset] = useState(0)

  const [projects, setProjects] = useState<ManagedProject[]>([])
  const [totalProjects, setTotalProjects] = useState(0)
  const [hasLoaded, setHasLoaded] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const requestIdRef = React.useRef(0)

  const [createOpen, setCreateOpen] = useState(false)
  const [editingProject, setEditingProject] = useState<ManagedProject | null>(null)
  const [membersProject, setMembersProject] = useState<ManagedProject | null>(null)
  const [archivingProject, setArchivingProject] = useState<{
    project: ManagedProject
    action: 'archive' | 'restore'
  } | null>(null)
  const [archivingBusy, setArchivingBusy] = useState(false)

  const [deletingProject, setDeletingProject] = useState<ManagedProject | null>(null)
  const [deletingBusy, setDeletingBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  useEffect(() => {
    const timer = setTimeout(() => {
      const next = searchInput.trim()
      setDebouncedQuery((prev) => {
        if (prev !== next) setOffset(0)
        return next
      })
    }, 250)
    return () => clearTimeout(timer)
  }, [searchInput])

  const loadProjects = useCallback(async (): Promise<void> => {
    const reqId = ++requestIdRef.current
    setLoading(true)
    setError(null)
    try {
      const res = await window.api.projectsAdmin.list({
        q: debouncedQuery || undefined,
        status: statusFilter,
        limit: PAGE_SIZE,
        offset
      })
      if (reqId !== requestIdRef.current) return
      const nextOffset = clampOffsetAfterRemoval(res.total, PAGE_SIZE, offset)
      if (nextOffset !== offset) {
        setOffset(nextOffset)
        return
      }
      setProjects(res.items)
      setTotalProjects(res.total)
      setHasLoaded(true)
    } catch (err) {
      if (reqId !== requestIdRef.current) return
      const msg = err instanceof Error ? err.message : 'Failed to load projects'
      setError(msg)
      showToast(msg, 'error')
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false)
      }
    }
  }, [debouncedQuery, statusFilter, offset, showToast])

  useEffect(() => {
    void loadProjects()
  }, [loadProjects])

  const handleConfirmArchiveOrRestore = async (): Promise<void> => {
    if (!archivingProject || archivingBusy) return
    setArchivingBusy(true)
    try {
      if (archivingProject.action === 'archive') {
        await window.api.projectsAdmin.archive(archivingProject.project.id)
        showToast(`Archived "${archivingProject.project.name}"`, 'success')
      } else {
        await window.api.projectsAdmin.restore(archivingProject.project.id)
        showToast(`Restored "${archivingProject.project.name}"`, 'success')
      }
      setArchivingProject(null)
      await loadProjects()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Project update failed'
      showToast(msg, 'error')
    } finally {
      setArchivingBusy(false)
    }
  }

  const handleConfirmDelete = async (): Promise<void> => {
    if (!deletingProject || deletingBusy) return
    setDeletingBusy(true)
    setDeleteError(null)
    try {
      await window.api.projectsAdmin.delete(deletingProject.id)
      showToast(`Deleted "${deletingProject.name}"`, 'success')
      setDeletingProject(null)
      await loadProjects()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete project'
      if (/archive it instead/i.test(msg)) {
        setDeleteError(msg)
      } else {
        showToast(msg, 'error')
        setDeleteError(msg)
      }
    } finally {
      setDeletingBusy(false)
    }
  }

  const emptyLabel =
    statusFilter === 'all' && !debouncedQuery ? 'No projects yet.' : 'No projects in this tab.'

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <FolderKanban className="w-5 h-5 text-[var(--accent-primary)]" />
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Projects</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              {isReadOnly
                ? 'Read-only view of projects you manage.'
                : 'Create, rename, archive, restore, or delete team projects.'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-app)] p-0.5">
            {(
              [
                { id: 'manage', label: 'Project Catalog' },
                { id: 'breakdown', label: 'Employee Breakdown' }
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`px-2.5 py-1 rounded-[6px] text-xs font-medium cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                  subTab === t.id
                    ? 'bg-[var(--accent-primary)] text-white'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          {!isReadOnly && subTab === 'manage' && (
            <Button size="sm" onClick={() => setCreateOpen(true)} className="gap-1.5">
              <Plus className="w-3.5 h-3.5" />
              New Project
            </Button>
          )}
        </div>
      </div>

      {subTab === 'breakdown' ? (
        <EmployeeProjectBreakdownView />
      ) : (
        <>
          {/* Projects Card (Toolbar + Progress + Table + Pagination, matching OverviewView) */}
          <Card>
            <CardContent className="p-0">
              <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
                <div className="relative min-w-[220px] flex-1 max-w-xs">
                  <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="Search projects..."
                    aria-label="Search projects"
                    className="w-full pl-9 pr-3 py-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                  />
                </div>

                <div className="flex items-center rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-app)] p-0.5">
                  {(
                    [
                      { id: 'active', label: 'Active' },
                      { id: 'archived', label: 'Archived' },
                      { id: 'all', label: 'All' }
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setStatusFilter(tab.id)
                        setOffset(0)
                      }}
                      className={`px-2.5 py-1 rounded-[6px] text-xs font-medium cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                        statusFilter === tab.id
                          ? 'bg-[var(--accent-primary)] text-white'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {loading && hasLoaded && (
                <div
                  aria-label="Refreshing projects"
                  className="h-0.5 w-full bg-[var(--accent-primary)]/20 overflow-hidden"
                >
                  <div className="h-full w-1/3 bg-[var(--accent-primary)] animate-pulse" />
                </div>
              )}

              {error && (
                <div className="mx-4 mt-3 px-3.5 py-2.5 rounded-[var(--radius-sm)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-[var(--text-primary)] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-[var(--color-danger)] shrink-0" />
                    <span>{error}</span>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => void loadProjects()}>
                    Retry
                  </Button>
                </div>
              )}

              {loading && !hasLoaded ? (
                <div className="p-4 space-y-2.5">
                  <Skeleton className="h-9 w-full" />
                  <Skeleton className="h-9 w-full" />
                  <Skeleton className="h-9 w-full" />
                </div>
              ) : projects.length === 0 ? (
                <div className="py-12 px-4 text-center text-sm font-medium text-[var(--text-secondary)]">
                  {emptyLabel}
                </div>
              ) : (
                <div
                  className={`overflow-x-auto transition-opacity ${loading ? 'opacity-65' : ''}`}
                >
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-app)]/40 text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                        <th className="py-2.5 px-4 font-semibold">Project</th>
                        <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Status</th>
                        <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                          Members
                        </th>
                        <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                          Tasks
                        </th>
                        <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                          Tracked Time
                        </th>
                        {!isReadOnly && (
                          <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap">
                            Actions
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)] text-xs">
                      {projects.map((p) => {
                        const canDelete = p.task_count === 0 && p.tracked_seconds === 0
                        return (
                          <tr
                            key={p.id}
                            className="hover:bg-[var(--bg-row-hover)] transition-colors"
                          >
                            <td className="py-2.5 px-4 max-w-[260px]">
                              <div
                                className="font-medium text-sm text-[var(--text-primary)] truncate"
                                title={p.name}
                              >
                                {p.name}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <Badge variant={p.archived ? 'neutral' : 'success'}>
                                {p.archived ? 'Archived' : 'Active'}
                              </Badge>
                            </td>
                            <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap font-semibold text-[var(--text-primary)]">
                              {p.member_count}
                            </td>
                            <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap font-semibold text-[var(--text-primary)]">
                              {p.task_count}
                            </td>
                            <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap font-semibold text-[var(--text-primary)]">
                              {formatTaskDuration(p.tracked_seconds)}
                            </td>
                            {!isReadOnly && (
                              <td className="py-2.5 px-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  {canManageMembers && (
                                    <button
                                      type="button"
                                      onClick={() => setMembersProject(p)}
                                      aria-label={`Members of ${p.name}`}
                                      title={`Members of ${p.name}`}
                                      className="p-1.5 rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                                    >
                                      <Users className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setEditingProject(p)}
                                    aria-label={`Edit ${p.name}`}
                                    title={`Edit ${p.name}`}
                                    className="p-1.5 rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setArchivingProject({
                                        project: p,
                                        action: p.archived ? 'restore' : 'archive'
                                      })
                                    }
                                    aria-label={`${p.archived ? 'Restore' : 'Archive'} ${p.name}`}
                                    title={`${p.archived ? 'Restore' : 'Archive'} ${p.name}`}
                                    className="p-1.5 rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                                  >
                                    {p.archived ? (
                                      <ArchiveRestore className="w-3.5 h-3.5" />
                                    ) : (
                                      <Archive className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                  {canDelete && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setDeleteError(null)
                                        setDeletingProject(p)
                                      }}
                                      aria-label={`Delete ${p.name}`}
                                      title={`Delete ${p.name}`}
                                      className="p-1.5 rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:text-[var(--color-danger)] hover:bg-[var(--color-danger-bg)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            )}
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Pagination */}
              <Pagination
                total={totalProjects}
                limit={PAGE_SIZE}
                offset={offset}
                disabled={loading}
                onPageChange={(nextOffset) => setOffset(nextOffset)}
              />
            </CardContent>
          </Card>
        </>
      )}

      {/* Create & Edit Modals */}
      <CreateProjectModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={() => {
          showToast('Project created', 'success')
          void loadProjects()
        }}
      />

      <EditProjectModal
        project={editingProject}
        onClose={() => setEditingProject(null)}
        onUpdated={() => {
          showToast('Project updated', 'success')
          void loadProjects()
        }}
      />

      <ProjectMembersModal
        project={membersProject}
        onClose={() => setMembersProject(null)}
        onChanged={() => void loadProjects()}
      />

      {/* Archive / Restore Confirmation Modal */}
      <Modal
        open={archivingProject !== null}
        onClose={() => !archivingBusy && setArchivingProject(null)}
        ariaLabel={archivingProject?.action === 'archive' ? 'Archive Project' : 'Restore Project'}
        maxWidthClass="max-w-md"
      >
        <div className="p-5 max-h-[85vh] overflow-y-auto space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              {archivingProject?.action === 'archive' ? 'Archive Project' : 'Restore Project'}
            </h2>
            <button
              type="button"
              onClick={() => !archivingBusy && setArchivingProject(null)}
              aria-label="Close modal"
              className="p-1.5 rounded-[var(--radius-sm)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {archivingProject?.action === 'archive' ? (
            <div className="space-y-2 text-xs text-[var(--text-secondary)]">
              <p>
                Archive{' '}
                <strong className="text-[var(--text-primary)]">
                  {archivingProject.project.name}
                </strong>
                ?
              </p>
              <p className="text-[var(--text-muted)]">
                Running timers on this project are not stopped and existing time history, tasks, and
                reports are kept. Archived projects will no longer appear when starting a new timer
                or creating a task.
              </p>
            </div>
          ) : (
            <p className="text-xs text-[var(--text-secondary)]">
              Restore{' '}
              <strong className="text-[var(--text-primary)]">
                {archivingProject?.project.name}
              </strong>{' '}
              so team members can select it again for timers and tasks?
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              disabled={archivingBusy}
              onClick={() => setArchivingProject(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={archivingBusy}
              onClick={() => void handleConfirmArchiveOrRestore()}
            >
              {archivingBusy
                ? archivingProject?.action === 'archive'
                  ? 'Archiving...'
                  : 'Restoring...'
                : archivingProject?.action === 'archive'
                  ? 'Archive Project'
                  : 'Restore Project'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        open={deletingProject !== null}
        onClose={() => !deletingBusy && setDeletingProject(null)}
        ariaLabel="Delete Project"
        maxWidthClass="max-w-md"
      >
        <div className="p-5 max-h-[85vh] overflow-y-auto space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Delete Project</h2>
            <button
              type="button"
              onClick={() => !deletingBusy && setDeletingProject(null)}
              aria-label="Close modal"
              className="p-1.5 rounded-[var(--radius-sm)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <p className="text-xs text-[var(--text-secondary)]">
            Permanently delete{' '}
            <strong className="text-[var(--text-primary)]">{deletingProject?.name}</strong>? This
            cannot be undone.
          </p>

          {deleteError && (
            <div className="p-2.5 rounded-[var(--radius-sm)] bg-[var(--danger-muted)] border border-[var(--danger)]/40 text-xs text-[var(--danger-text)]">
              {deleteError}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              disabled={deletingBusy}
              onClick={() => setDeletingProject(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={deletingBusy}
              onClick={() => void handleConfirmDelete()}
            >
              {deletingBusy ? 'Deleting...' : 'Delete Project'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
