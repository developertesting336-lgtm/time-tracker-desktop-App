// src/renderer/src/pages/meetings/MeetingsAdminView.tsx
// Admin & Superadmin Meetings scheduler/manager (meet_url shown ONLY inside organizer's edit field).

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Calendar, Pencil, Plus, Trash2, X, XCircle } from 'lucide-react'
import type {
  AuthStatus,
  ManagedMeetingDetail,
  MeetingAudienceType,
  MeetingListItem,
  NotificationRecipientItem
} from '../../../../preload/index'
import { getIpcErrorMessage } from '../../../../shared/ipcErrorUtils'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Pagination } from '../../components/ui/Pagination'
import { useToast } from '../../components/ui/Toast'
import {
  computeServerClockOffset,
  formatMeetingDateTime,
  getMeetingDisplayStatus,
  getMeetingStatusBadgeVariant,
  isoToIstDateTimeInput,
  istDateTimeInputToIso,
  validateMeetingForm
} from './meetingUtils'

interface MeetingsAdminViewProps {
  authStatus: AuthStatus
}

const PAGE_SIZE = 20

export function MeetingsAdminView({
  authStatus
}: MeetingsAdminViewProps): React.ReactElement {
  const { showToast } = useToast()
  const role = authStatus.user?.role
  const isSuperAdmin = role === 'super_admin'
  const isAdmin = role === 'admin'

  const [tab, setTab] = useState<'upcoming' | 'past'>('upcoming')
  const [page, setPage] = useState<number>(1)
  const [items, setItems] = useState<MeetingListItem[]>([])
  const [total, setTotal] = useState<number>(0)
  const [loading, setLoading] = useState<boolean>(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [clockOffsetMs, setClockOffsetMs] = useState<number>(0)
  const [nowTickMs, setNowTickMs] = useState<number>(() => Date.now())

  // Form state
  const [showForm, setShowForm] = useState<boolean>(false)
  const [editingDetail, setEditingDetail] = useState<ManagedMeetingDetail | null>(null)
  const [title, setTitle] = useState<string>('')
  const [description, setDescription] = useState<string>('')
  const [meetLinkMode, setMeetLinkMode] = useState<'auto' | 'manual' | 'keep'>('auto')
  const [meetUrl, setMeetUrl] = useState<string>('')
  const [startLocal, setStartLocal] = useState<string>('')
  const [endLocal, setEndLocal] = useState<string>('')
  const [audienceType, setAudienceType] = useState<MeetingAudienceType>('all')
  const [myTeamCount, setMyTeamCount] = useState<number | null>(null)
  const [selectedRecipients, setSelectedRecipients] = useState<NotificationRecipientItem[]>([])
  const [recipientSearch, setRecipientSearch] = useState<string>('')
  const [pickerResults, setPickerResults] = useState<NotificationRecipientItem[]>([])
  const [formError, setFormError] = useState<string | null>(null)

  const [saving, setSaving] = useState<boolean>(false)
  const [cancelTarget, setCancelTarget] = useState<MeetingListItem | null>(null)
  const [cancelling, setCancelling] = useState<boolean>(false)
  const [deleteTarget, setDeleteTarget] = useState<MeetingListItem | null>(null)
  const [deleting, setDeleting] = useState<boolean>(false)

  const listSeqRef = useRef(0)
  const pickerSeqRef = useRef(0)

  const loadList = useCallback(async (): Promise<void> => {
    if (!window.api?.meetings?.list) return
    const seq = ++listSeqRef.current
    setLoading(true)
    setErrorMsg(null)
    try {
      const res = await window.api.meetings.list({ tab, page, pageSize: PAGE_SIZE })
      if (seq !== listSeqRef.current) return
      if (res.server_now) {
        setClockOffsetMs(computeServerClockOffset(res.server_now))
      }
      setNowTickMs(Date.now())
      setItems(res.items)
      setTotal(res.total)
    } catch (err) {
      if (seq !== listSeqRef.current) return
      setErrorMsg(getIpcErrorMessage(err, 'Failed to load meetings'))
    } finally {
      if (seq === listSeqRef.current) {
        setLoading(false)
      }
    }
  }, [tab, page])

  useEffect(() => {
    const t = setTimeout(() => {
      void loadList()
    }, 0)
    return () => clearTimeout(t)
  }, [loadList])

  // Escape closes cancel or delete confirm dialog
  useEffect(() => {
    if (!cancelTarget && !deleteTarget) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        if (cancelTarget && !cancelling) setCancelTarget(null)
        if (deleteTarget && !deleting) setDeleteTarget(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [cancelTarget, cancelling, deleteTarget, deleting])

  // Check my_team count for admin
  useEffect(() => {
    if (!isAdmin || !window.api?.notifications?.sendPreview) return
    let cancelled = false
    void window.api.notifications
      .sendPreview({ title: 'Team Check', message: 'Team Check', audience: 'my_team' })
      .then((res) => {
        if (!cancelled) setMyTeamCount(res.recipient_count)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [isAdmin])

  // Debounced recipient picker reusing notifications.recipients
  useEffect(() => {
    if (
      !showForm ||
      editingDetail !== null ||
      audienceType !== 'users' ||
      !window.api?.notifications?.recipients
    ) {
      return
    }
    const t = setTimeout(() => {
      const seq = ++pickerSeqRef.current
      void window.api.notifications
        .recipients({ search: recipientSearch.trim() || undefined, limit: 20 })
        .then((res) => {
          if (seq !== pickerSeqRef.current) return
          const chosen = new Set(selectedRecipients.map((r) => r.id))
          setPickerResults(res.items.filter((u) => !chosen.has(u.id)))
        })
        .catch(() => {})
    }, 200)
    return () => clearTimeout(t)
  }, [showForm, editingDetail, audienceType, recipientSearch, selectedRecipients])

  const resetForm = (): void => {
    setShowForm(false)
    setEditingDetail(null)
    setTitle('')
    setDescription('')
    setMeetLinkMode('auto')
    setMeetUrl('')
    setStartLocal('')
    setEndLocal('')
    setAudienceType('all')
    setSelectedRecipients([])
    setRecipientSearch('')
    setPickerResults([])
    setFormError(null)
  }

  const openCreateForm = (): void => {
    resetForm()
    setShowForm(true)
  }

  const openEditForm = async (item: MeetingListItem): Promise<void> => {
    if (!window.api?.meetings?.manageGet) return
    setFormError(null)
    try {
      const res = await window.api.meetings.manageGet(item.id)
      const detail = res.meeting
      setEditingDetail(detail)
      setTitle(detail.title)
      setDescription(detail.description)
      setMeetLinkMode('keep')
      setMeetUrl('')
      setStartLocal(isoToIstDateTimeInput(detail.start_at))
      setEndLocal(isoToIstDateTimeInput(detail.end_at))
      setAudienceType(detail.audience_type)
      setShowForm(true)
    } catch (err) {
      showToast('error', getIpcErrorMessage(err, 'Failed to load meeting details'))
    }
  }

  const handleFormSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    const validationErr = validateMeetingForm({
      title,
      description,
      meetLinkMode,
      meetUrl,
      startLocal,
      endLocal,
      isEditing: editingDetail !== null,
      originalStartIso: editingDetail?.start_at,
      audience_type: audienceType,
      selectedUserCount: selectedRecipients.length,
      nowMs: Date.now() + clockOffsetMs
    })
    if (validationErr) {
      setFormError(validationErr)
      return
    }
    const startIso = istDateTimeInputToIso(startLocal)!
    const endIso = istDateTimeInputToIso(endLocal)!
    if (!window.api?.meetings) return

    setSaving(true)
    setFormError(null)
    try {
      if (editingDetail) {
        await window.api.meetings.update(editingDetail.id, {
          title: title.trim(),
          description: description.trim(),
          meet_link_mode: meetLinkMode,
          ...(meetLinkMode === 'manual' ? { meet_url: meetUrl.trim() } : {}),
          start_at: startIso,
          end_at: endIso
        })
        showToast('success', 'Meeting updated')
      } else {
        const createMode: 'auto' | 'manual' = meetLinkMode === 'manual' ? 'manual' : 'auto'
        await window.api.meetings.create({
          title: title.trim(),
          description: description.trim(),
          meet_link_mode: createMode,
          ...(createMode === 'manual' ? { meet_url: meetUrl.trim() } : {}),
          start_at: startIso,
          end_at: endIso,
          audience_type: audienceType,
          ...(audienceType === 'users'
            ? { selected_user_ids: selectedRecipients.map((u) => u.id) }
            : {})
        })
        showToast('success', 'Meeting scheduled')
      }
      resetForm()
      void loadList()
    } catch (err) {
      setFormError(getIpcErrorMessage(err, 'Failed to save meeting'))
    } finally {
      setSaving(false)
    }
  }

  const handleConfirmCancel = async (): Promise<void> => {
    if (!cancelTarget || cancelling || !window.api?.meetings?.cancel) return
    setCancelling(true)
    try {
      await window.api.meetings.cancel(cancelTarget.id)
      setCancelTarget(null)
      showToast('success', 'Meeting cancelled')
      void loadList()
    } catch (err) {
      showToast('error', getIpcErrorMessage(err, 'Failed to cancel meeting'))
    } finally {
      setCancelling(false)
    }
  }

  const handleConfirmDelete = async (): Promise<void> => {
    if (!deleteTarget || deleting || !window.api?.meetings?.delete) return
    setDeleting(true)
    try {
      await window.api.meetings.delete(deleteTarget.id)
      setDeleteTarget(null)
      showToast('success', 'Meeting deleted')
      if (items.length === 1 && page > 1) {
        setPage((p) => Math.max(1, p - 1))
      } else {
        await loadList()
      }
    } catch (err) {
      showToast('error', getIpcErrorMessage(err, 'Failed to delete meeting'))
    } finally {
      setDeleting(false)
    }
  }

  const adjustedNowMs = nowTickMs + clockOffsetMs

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Calendar className="w-5 h-5 text-[var(--accent-primary)]" />
          <h2 className="text-base font-semibold text-[var(--text-primary)]">Manage Meetings</h2>
          <div className="ml-2 inline-flex rounded-[var(--radius-sm)] border border-[var(--border-subtle)] overflow-hidden text-xs">
            <button
              type="button"
              onClick={() => {
                setTab('upcoming')
                setPage(1)
              }}
              className={`px-2.5 py-1 cursor-pointer ${
                tab === 'upcoming'
                  ? 'bg-[var(--accent-primary)] text-white'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
              }`}
            >
              Upcoming
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('past')
                setPage(1)
              }}
              className={`px-2.5 py-1 cursor-pointer ${
                tab === 'past'
                  ? 'bg-[var(--accent-primary)] text-white'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
              }`}
            >
              Past
            </button>
          </div>
        </div>

        <Button type="button" size="sm" variant="primary" onClick={openCreateForm}>
          <Plus className="w-3.5 h-3.5 mr-1" />
          Schedule Meeting
        </Button>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-[var(--radius-sm)] border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300"
        >
          {errorMsg}
        </div>
      )}

      {showForm && (
        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              {editingDetail ? 'Edit Meeting' : 'Schedule Meeting'}
            </h3>
            <button
              type="button"
              onClick={resetForm}
              aria-label="Close form"
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {formError && (
            <div
              role="alert"
              className="rounded-[var(--radius-sm)] border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300"
            >
              {formError}
            </div>
          )}

          <form onSubmit={(e) => void handleFormSubmit(e)} className="space-y-3 text-xs">
            <div>
              <label className="block text-[var(--text-secondary)] mb-1">Title</label>
              <input
                type="text"
                aria-label="Meeting title"
                maxLength={150}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Meeting title (max 150 chars)"
                className="w-full h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[var(--text-primary)]"
              />
            </div>

            <div>
              <label className="block text-[var(--text-secondary)] mb-1">
                Description (optional)
              </label>
              <textarea
                aria-label="Meeting description"
                maxLength={2000}
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Agenda or notes (max 2000 chars)"
                className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 text-[var(--text-primary)]"
              />
            </div>

            <div className="space-y-2">
              <label className="block text-[var(--text-secondary)]">Meet link</label>
              <div className="flex flex-wrap items-center gap-4">
                {editingDetail ? (
                  <>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="meet-link-mode"
                        value="keep"
                        checked={meetLinkMode === 'keep'}
                        onChange={() => {
                          setMeetLinkMode('keep')
                          setMeetUrl('')
                        }}
                      />
                      <span>Keep current link</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="meet-link-mode"
                        value="manual"
                        checked={meetLinkMode === 'manual'}
                        onChange={() => setMeetLinkMode('manual')}
                      />
                      <span>Enter manually</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="meet-link-mode"
                        value="auto"
                        checked={meetLinkMode === 'auto'}
                        onChange={() => {
                          setMeetLinkMode('auto')
                          setMeetUrl('')
                        }}
                      />
                      <span>Generate a new one</span>
                    </label>
                  </>
                ) : (
                  <>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="meet-link-mode"
                        value="auto"
                        checked={meetLinkMode === 'auto'}
                        onChange={() => {
                          setMeetLinkMode('auto')
                          setMeetUrl('')
                        }}
                      />
                      <span>Generate automatically</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="meet-link-mode"
                        value="manual"
                        checked={meetLinkMode === 'manual'}
                        onChange={() => setMeetLinkMode('manual')}
                      />
                      <span>Enter manually</span>
                    </label>
                  </>
                )}
              </div>
              {meetLinkMode === 'manual' && (
                <div className="space-y-1">
                  <input
                    type="url"
                    aria-label="Google Meet link"
                    value={meetUrl}
                    onChange={(e) => setMeetUrl(e.target.value)}
                    placeholder="https://meet.google.com/xxx-xxxx-xxx"
                    className="w-full h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[var(--text-primary)]"
                  />
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Join Meet with the Gmail that created this link to be the host.
                  </p>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[var(--text-secondary)] mb-1">
                  Start (Asia/Kolkata)
                </label>
                <input
                  type="datetime-local"
                  aria-label="Meeting start time"
                  value={startLocal}
                  onChange={(e) => setStartLocal(e.target.value)}
                  className="w-full h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="block text-[var(--text-secondary)] mb-1">
                  End (Asia/Kolkata)
                </label>
                <input
                  type="datetime-local"
                  aria-label="Meeting end time"
                  value={endLocal}
                  onChange={(e) => setEndLocal(e.target.value)}
                  className="w-full h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[var(--text-primary)]"
                />
              </div>
            </div>

            {editingDetail ? (
              <div className="text-[11px] text-[var(--text-muted)]">
                Audience: <strong className="text-[var(--text-secondary)]">{editingDetail.audience_label}</strong>{' '}
                (read-only after creation)
              </div>
            ) : (
              <div className="space-y-2">
                <label className="block text-[var(--text-secondary)]">Audience</label>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="meeting-audience"
                      value="all"
                      checked={audienceType === 'all'}
                      onChange={() => setAudienceType('all')}
                    />
                    <span>Everyone</span>
                  </label>
                  {isAdmin && (
                    <label
                      className={`inline-flex items-center gap-1.5 ${
                        myTeamCount === 0 ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                      }`}
                    >
                      <input
                        type="radio"
                        name="meeting-audience"
                        value="my_team"
                        disabled={myTeamCount === 0}
                        checked={audienceType === 'my_team'}
                        onChange={() => setAudienceType('my_team')}
                      />
                      <span>{myTeamCount === 0 ? 'My team (0)' : 'My team'}</span>
                    </label>
                  )}
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="meeting-audience"
                      value="users"
                      checked={audienceType === 'users'}
                      onChange={() => setAudienceType('users')}
                    />
                    <span>Selected users</span>
                  </label>
                </div>

                {audienceType === 'users' && (
                  <div className="space-y-2 pt-1">
                    <div className="text-[11px] text-[var(--text-muted)]">
                      Selected recipients ({selectedRecipients.length} / 500)
                    </div>
                    {selectedRecipients.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {selectedRecipients.map((u) => (
                          <span
                            key={u.id}
                            className="inline-flex items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-[11px]"
                          >
                            {u.name}
                            <button
                              type="button"
                              aria-label={`Remove ${u.name}`}
                              onClick={() =>
                                setSelectedRecipients((prev) => prev.filter((x) => x.id !== u.id))
                              }
                              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    <input
                      type="text"
                      aria-label="Search recipients"
                      value={recipientSearch}
                      onChange={(e) => setRecipientSearch(e.target.value)}
                      placeholder="Search employees by name or email..."
                      disabled={selectedRecipients.length >= 500}
                      className="w-full h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[var(--text-primary)]"
                    />
                    {pickerResults.length > 0 && selectedRecipients.length < 500 && (
                      <ul className="max-h-36 overflow-y-auto rounded border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)]">
                        {pickerResults.map((u) => (
                          <li key={u.id}>
                            <button
                              type="button"
                              onClick={() => {
                                if (selectedRecipients.length < 500) {
                                  setSelectedRecipients((prev) => [...prev, u])
                                }
                              }}
                              className="w-full text-left px-2.5 py-1.5 hover:bg-[var(--bg-hover)] flex items-center justify-between cursor-pointer"
                            >
                              <span>{u.name}</span>
                              <Badge variant="neutral">{u.role}</Badge>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" size="sm" variant="secondary" onClick={resetForm}>
                Cancel
              </Button>
              <Button type="submit" size="sm" variant="primary" disabled={saving}>
                {saving ? 'Saving...' : editingDetail ? 'Save Changes' : 'Schedule Meeting'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      <Card className="p-4 space-y-4">
        {loading && items.length === 0 ? (
          <div className="space-y-2" aria-label="Loading managed meetings">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-12 rounded-[var(--radius-sm)] bg-[var(--bg-surface)] animate-pulse"
              />
            ))}
          </div>
        ) : items.length === 0 ? (
          <p className="py-8 text-center text-xs text-[var(--text-secondary)]">
            No meetings found.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                  <th className="py-2 pr-3 font-medium">Title</th>
                  {isSuperAdmin && <th className="py-2 px-3 font-medium">Created by</th>}
                  <th className="py-2 px-3 font-medium">Audience</th>
                  <th className="py-2 px-3 font-medium">Start</th>
                  <th className="py-2 px-3 font-medium">Status</th>
                  <th className="py-2 pl-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {items.map((item) => {
                  const displayStatus = getMeetingDisplayStatus(item, adjustedNowMs)
                  const canManageRow = isSuperAdmin || item.created_by === authStatus.user?.id
                  const canMutate = item.status === 'scheduled' && canManageRow
                  const canDelete =
                    canManageRow &&
                    (displayStatus === 'Cancelled' || displayStatus === 'Ended')
                  return (
                    <tr key={item.id}>
                      <td className="py-2.5 pr-3 font-medium text-[var(--text-primary)]">
                        {item.title}
                      </td>
                      {isSuperAdmin && (
                        <td className="py-2.5 px-3 text-[var(--text-secondary)]">
                          {item.organizer_name}
                        </td>
                      )}
                      <td className="py-2.5 px-3 text-[var(--text-secondary)]">
                        {item.audience_label}
                      </td>
                      <td className="py-2.5 px-3 text-[var(--text-muted)]">
                        {formatMeetingDateTime(item.start_at)}
                      </td>
                      <td className="py-2.5 px-3">
                        <Badge variant={getMeetingStatusBadgeVariant(displayStatus)}>
                          {displayStatus}
                        </Badge>
                      </td>
                      <td className="py-2.5 pl-3 text-right">
                        {(canMutate || canDelete) && (
                          <div className="inline-flex items-center gap-1.5">
                            {canMutate && (
                              <>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  aria-label={`Edit ${item.title}`}
                                  onClick={() => void openEditForm(item)}
                                >
                                  <Pencil className="w-3 h-3" />
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="danger"
                                  aria-label={`Cancel ${item.title}`}
                                  onClick={() => setCancelTarget(item)}
                                >
                                  <XCircle className="w-3 h-3" />
                                </Button>
                              </>
                            )}
                            {canDelete && (
                              <Button
                                type="button"
                                size="sm"
                                variant="danger"
                                aria-label={`Delete ${item.title}`}
                                onClick={() => setDeleteTarget(item)}
                              >
                                <Trash2 className="w-3 h-3" />
                              </Button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        <Pagination
          total={total}
          limit={PAGE_SIZE}
          offset={(page - 1) * PAGE_SIZE}
          onPageChange={(nextOffset) => setPage(Math.floor(nextOffset / PAGE_SIZE) + 1)}
          disabled={loading}
        />
      </Card>

      {cancelTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Cancel Meeting"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <Card className="w-full max-w-sm p-5 space-y-4">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">Cancel Meeting?</h3>
            <p className="text-xs text-[var(--text-secondary)]">
              Are you sure you want to cancel &ldquo;{cancelTarget.title}&rdquo;? Invited users
              will be notified and the Meet link will never be released.
            </p>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={cancelling}
                onClick={() => setCancelTarget(null)}
              >
                Keep
              </Button>
              <Button
                type="button"
                size="sm"
                variant="danger"
                disabled={cancelling}
                onClick={() => void handleConfirmCancel()}
              >
                {cancelling ? 'Cancelling...' : 'Confirm Cancel'}
              </Button>
            </div>
          </Card>
        </div>
      )}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Delete Meeting"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <Card className="w-full max-w-sm p-5 space-y-4">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">Delete Meeting?</h3>
            <p className="text-xs text-[var(--text-secondary)]">
              Are you sure you want to permanently delete &ldquo;{deleteTarget.title}&rdquo;? This
              cannot be undone.
            </p>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
              >
                Keep
              </Button>
              <Button
                type="button"
                size="sm"
                variant="danger"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
              >
                {deleting ? 'Deleting...' : 'Confirm Delete'}
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}
