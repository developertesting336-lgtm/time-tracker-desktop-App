import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, Search, UserPlus, Users, X } from 'lucide-react'
import { AssignableProjectUser, ManagedProject, ProjectMemberItem } from '../../../../preload'
import { getIpcErrorMessage } from '../../../../shared/ipcErrorUtils'
import { clampOffsetAfterRemoval, PAGE_SIZE, paginateArray } from '../../../../shared/paginationUtils'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { Pagination } from '../../components/ui/Pagination'
import { Skeleton } from '../../components/ui/Skeleton'

interface ProjectMembersModalProps {
  project: ManagedProject | null
  onClose: () => void
  onChanged: () => void
}

export function ProjectMembersModal({
  project,
  onClose,
  onChanged
}: ProjectMembersModalProps): React.JSX.Element {
  const [members, setMembers] = useState<ProjectMemberItem[]>([])
  const [membersOffset, setMembersOffset] = useState(0)
  const [hasLoadedMembers, setHasLoadedMembers] = useState(false)
  const [loadingMembers, setLoadingMembers] = useState(false)
  const [membersError, setMembersError] = useState<string | null>(null)
  const membersReqRef = useRef(0)

  const [searchInput, setSearchInput] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [assignableUsers, setAssignableUsers] = useState<AssignableProjectUser[]>([])
  const [assignableTotal, setAssignableTotal] = useState(0)
  const [assignableOffset, setAssignableOffset] = useState(0)
  const [hasLoadedAssignable, setHasLoadedAssignable] = useState(false)
  const [loadingAssignable, setLoadingAssignable] = useState(false)
  const [assignableError, setAssignableError] = useState<string | null>(null)
  const assignableReqRef = useRef(0)

  const [mutationError, setMutationError] = useState<string | null>(null)
  const [addingUserId, setAddingUserId] = useState<string | null>(null)
  const [confirmRemoveUserId, setConfirmRemoveUserId] = useState<string | null>(null)
  const [removingUserId, setRemovingUserId] = useState<string | null>(null)

  const searchInputRef = useRef<HTMLInputElement>(null)
  const projectIdRef = useRef<string | null>(project?.id ?? null)
  projectIdRef.current = project?.id ?? null

  useEffect(() => {
    membersReqRef.current += 1
    assignableReqRef.current += 1
    setMembers([])
    setAssignableUsers([])
    setAssignableTotal(0)
    setHasLoadedMembers(false)
    setHasLoadedAssignable(false)
    setLoadingMembers(false)
    setLoadingAssignable(false)
    setMembersError(null)
    setAssignableError(null)
    setMutationError(null)
    setConfirmRemoveUserId(null)
    setAddingUserId(null)
    setRemovingUserId(null)
    if (!project) return
    setMembersOffset(0)
    setSearchInput('')
    setDebouncedQuery('')
    setAssignableOffset(0)
  }, [project])

  useEffect(() => {
    const timer = setTimeout(() => {
      const next = searchInput.trim()
      if (next !== debouncedQuery) {
        setDebouncedQuery(next)
        setAssignableOffset(0)
      }
    }, 250)
    return () => clearTimeout(timer)
  }, [searchInput, debouncedQuery])

  const loadMembers = useCallback(async (): Promise<void> => {
    if (!project) return
    const reqId = ++membersReqRef.current
    setLoadingMembers(true)
    setMembersError(null)
    try {
      const res = await window.api.projectsAdmin.listMembers(project.id)
      if (reqId !== membersReqRef.current) return
      setMembers(res.members)
      setMembersOffset((prev) => clampOffsetAfterRemoval(res.members.length, PAGE_SIZE, prev))
      setHasLoadedMembers(true)
    } catch (err) {
      if (reqId !== membersReqRef.current) return
      setMembersError(getIpcErrorMessage(err, 'Failed to load project members.'))
    } finally {
      if (reqId === membersReqRef.current) {
        setLoadingMembers(false)
      }
    }
  }, [project])

  const loadAssignableUsers = useCallback(async (): Promise<void> => {
    if (!project || project.archived) return
    const reqId = ++assignableReqRef.current
    let clampedRedirect = false
    setLoadingAssignable(true)
    setAssignableError(null)
    try {
      const res = await window.api.projectsAdmin.listAssignableUsers(project.id, {
        q: debouncedQuery || undefined,
        limit: PAGE_SIZE,
        offset: assignableOffset
      })
      if (reqId !== assignableReqRef.current) return
      const nextOffset = clampOffsetAfterRemoval(res.total, PAGE_SIZE, assignableOffset)
      if (nextOffset !== assignableOffset) {
        clampedRedirect = true
        setAssignableOffset(nextOffset)
        return
      }
      setAssignableUsers(res.users)
      setAssignableTotal(res.total)
      setHasLoadedAssignable(true)
    } catch (err) {
      if (reqId !== assignableReqRef.current) return
      setAssignableError(getIpcErrorMessage(err, 'Failed to load assignable employees.'))
    } finally {
      if (reqId === assignableReqRef.current && !clampedRedirect) {
        setLoadingAssignable(false)
      }
    }
  }, [project, debouncedQuery, assignableOffset])

  useEffect(() => {
    if (!project) return
    void loadMembers()
  }, [project, loadMembers])

  useEffect(() => {
    if (!project || project.archived) return
    void loadAssignableUsers()
  }, [project, loadAssignableUsers])

  const effectiveMembersOffset = useMemo(
    () => clampOffsetAfterRemoval(members.length, PAGE_SIZE, membersOffset),
    [members.length, membersOffset]
  )
  const pagedMembers = useMemo(
    () => paginateArray(members, PAGE_SIZE, effectiveMembersOffset),
    [members, effectiveMembersOffset]
  )

  const handleAddMember = async (userId: string): Promise<void> => {
    if (!project || addingUserId !== null || removingUserId !== null) return
    const activeProjectId = project.id
    setMutationError(null)
    setAddingUserId(userId)
    try {
      await window.api.projectsAdmin.addMember(activeProjectId, userId, 'member')
      onChanged()
      if (projectIdRef.current === activeProjectId) {
        await Promise.all([loadMembers(), loadAssignableUsers()])
      }
    } catch (err) {
      if (projectIdRef.current === activeProjectId) {
        setMutationError(getIpcErrorMessage(err, 'Failed to add member.'))
        void loadAssignableUsers()
      }
    } finally {
      if (projectIdRef.current === activeProjectId) {
        setAddingUserId(null)
      }
    }
  }

  const handleRemoveMember = async (userId: string): Promise<void> => {
    if (!project || addingUserId !== null || removingUserId !== null) return
    const activeProjectId = project.id
    setMutationError(null)
    setRemovingUserId(userId)
    try {
      await window.api.projectsAdmin.removeMember(activeProjectId, userId)
      onChanged()
      if (projectIdRef.current === activeProjectId) {
        setConfirmRemoveUserId(null)
        await Promise.all([loadMembers(), loadAssignableUsers()])
      }
    } catch (err) {
      if (projectIdRef.current === activeProjectId) {
        setConfirmRemoveUserId(null)
        setMutationError(getIpcErrorMessage(err, 'Failed to remove member.'))
        void loadMembers()
      }
    } finally {
      if (projectIdRef.current === activeProjectId) {
        setRemovingUserId(null)
      }
    }
  }

  return (
    <Modal
      open={project !== null}
      onClose={onClose}
      ariaLabel="Project Members"
      maxWidthClass="max-w-2xl"
      initialFocusRef={!project?.archived ? searchInputRef : undefined}
    >
      <div className="p-5 max-h-[85vh] overflow-y-auto space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Users className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-[var(--text-primary)] truncate">
                Project Members — {project?.name}
              </h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Employees will see the change within a few minutes.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-[var(--radius-sm)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {mutationError && (
          <div className="px-3 py-2 rounded-[var(--radius-sm)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-[var(--text-primary)] flex items-center gap-2 text-xs">
            <AlertCircle className="w-4 h-4 text-[var(--color-danger)] shrink-0" />
            <span>{mutationError}</span>
          </div>
        )}

        {/* Current Members */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Current Members ({members.length})
            </h3>
          </div>

          {membersError && (
            <div className="px-3 py-2 rounded-[var(--radius-sm)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-[var(--text-primary)] flex items-center justify-between gap-2 text-xs">
              <span>{membersError}</span>
              <Button size="sm" variant="outline" onClick={() => void loadMembers()}>
                Retry
              </Button>
            </div>
          )}

          {!(membersError && !hasLoadedMembers) && (
            <div className="rounded-[var(--radius-sm)] border border-[var(--border-subtle)] overflow-hidden">
              {loadingMembers && hasLoadedMembers && (
                <div
                  aria-label="Refreshing members"
                  className="h-0.5 w-full bg-[var(--accent-primary)]/20 overflow-hidden"
                >
                  <div className="h-full w-1/3 bg-[var(--accent-primary)] animate-pulse" />
                </div>
              )}

              {loadingMembers && !hasLoadedMembers ? (
                <div className="p-3 space-y-2">
                  <Skeleton className="h-8 w-full" />
                  <Skeleton className="h-8 w-full" />
                </div>
              ) : members.length === 0 ? (
                <div className="py-6 px-4 text-center text-xs text-[var(--text-secondary)]">
                  No members assigned to this project yet.
                </div>
              ) : (
                <>
                  <div
                    className={`divide-y divide-[var(--border-subtle)] transition-opacity ${
                      loadingMembers ? 'opacity-65' : ''
                    }`}
                  >
                    {pagedMembers.map((m) => {
                      const isConfirming = confirmRemoveUserId === m.user_id
                      const isRemoving = removingUserId === m.user_id
                      return (
                        <div
                          key={m.user_id}
                          className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-[var(--bg-row-hover)] transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-[var(--text-primary)] truncate">
                              {m.name}
                            </div>
                            <div className="text-[11px] text-[var(--text-secondary)] truncate">
                              {m.email}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Badge variant={m.role_in_project === 'manager' ? 'warning' : 'neutral'}>
                              {m.role_in_project}
                            </Badge>
                            {isConfirming ? (
                              <div className="flex items-center gap-1.5">
                                <Button
                                  size="sm"
                                  variant="danger"
                                  disabled={isRemoving}
                                  onClick={() => void handleRemoveMember(m.user_id)}
                                >
                                  {isRemoving ? 'Removing…' : 'Confirm'}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={isRemoving}
                                  onClick={() => setConfirmRemoveUserId(null)}
                                >
                                  Cancel
                                </Button>
                              </div>
                            ) : (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={removingUserId !== null || addingUserId !== null}
                                onClick={() => {
                                  setMutationError(null)
                                  setConfirmRemoveUserId(m.user_id)
                                }}
                              >
                                Remove
                              </Button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                  <Pagination
                    total={members.length}
                    limit={PAGE_SIZE}
                    offset={effectiveMembersOffset}
                    onPageChange={setMembersOffset}
                  />
                </>
              )}
            </div>
          )}
        </div>

        {/* Add Member Section */}
        {project?.archived ? (
          <div className="px-3.5 py-2.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-app)] text-xs text-[var(--text-secondary)]">
            This project is archived. New members cannot be added, though existing members can still be removed.
          </div>
        ) : (
          <div className="space-y-2.5 pt-2 border-t border-[var(--border-subtle)]">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Add Member
            </h3>

            <div className="relative">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search employees by name or email..."
                aria-label="Search assignable employees"
                className="w-full pl-9 pr-3 py-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
              />
            </div>

            {assignableError && (
              <div className="px-3 py-2 rounded-[var(--radius-sm)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-[var(--text-primary)] flex items-center justify-between gap-2 text-xs">
                <span>{assignableError}</span>
                <Button size="sm" variant="outline" onClick={() => void loadAssignableUsers()}>
                  Retry
                </Button>
              </div>
            )}

            <div className="rounded-[var(--radius-sm)] border border-[var(--border-subtle)] overflow-hidden">
              {loadingAssignable && hasLoadedAssignable && (
                <div
                  aria-label="Refreshing employees"
                  className="h-0.5 w-full bg-[var(--accent-primary)]/20 overflow-hidden"
                >
                  <div className="h-full w-1/3 bg-[var(--accent-primary)] animate-pulse" />
                </div>
              )}

              {loadingAssignable && !hasLoadedAssignable ? (
                <div className="p-3 space-y-2">
                  <Skeleton className="h-8 w-full" />
                  <Skeleton className="h-8 w-full" />
                </div>
              ) : assignableUsers.length === 0 ? (
                <div className="py-6 px-4 text-center text-xs text-[var(--text-secondary)]">
                  {debouncedQuery
                    ? 'No matching employees available to add.'
                    : 'All eligible employees are already members.'}
                </div>
              ) : (
                <>
                  <div
                    className={`divide-y divide-[var(--border-subtle)] transition-opacity ${
                      loadingAssignable ? 'opacity-65' : ''
                    }`}
                  >
                    {assignableUsers.map((u) => {
                      const isAdding = addingUserId === u.id
                      return (
                        <div
                          key={u.id}
                          className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-[var(--bg-row-hover)] transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-[var(--text-primary)] truncate">
                              {u.name}
                            </div>
                            <div className="text-[11px] text-[var(--text-secondary)] truncate">
                              {u.email}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Badge variant="neutral">{u.global_role}</Badge>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={addingUserId !== null || removingUserId !== null}
                              onClick={() => void handleAddMember(u.id)}
                              className="gap-1"
                            >
                              <UserPlus className="w-3.5 h-3.5" />
                              {isAdding ? 'Adding…' : 'Add'}
                            </Button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                  <Pagination
                    total={assignableTotal}
                    limit={PAGE_SIZE}
                    offset={assignableOffset}
                    disabled={loadingAssignable}
                    onPageChange={setAssignableOffset}
                  />
                </>
              )}
            </div>
          </div>
        )}

        <div className="flex justify-end pt-1">
          <Button variant="outline" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Modal>
  )
}
