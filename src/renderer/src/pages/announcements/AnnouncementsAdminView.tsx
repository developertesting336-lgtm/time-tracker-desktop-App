// src/renderer/src/pages/announcements/AnnouncementsAdminView.tsx
// Shared Admin & Superadmin Announcements management view (no duplication).

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Megaphone, Pencil, Pin, Plus, Trash2, X } from 'lucide-react'
import type {
  AnnouncementAudienceType,
  AnnouncementCategory,
  AuthStatus,
  ManageAnnouncementDetail,
  ManageAnnouncementItem,
  NotificationRecipientItem
} from '../../../../preload/index'
import { getIpcErrorMessage } from '../../../../shared/ipcErrorUtils'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { useToast } from '../../components/ui/Toast'
import {
  ANNOUNCEMENT_CATEGORIES,
  ANNOUNCEMENT_CATEGORY_LABELS,
  formatAnnouncementDate,
  getCategoryBadgeVariant,
  getLocalTimeZoneName,
  toLocalDateTimeInputValue,
  validateAnnouncementForm
} from './announcementUtils'

interface AnnouncementsAdminViewProps {
  authStatus: AuthStatus
}

const PAGE_SIZE = 20

export function AnnouncementsAdminView({
  authStatus
}: AnnouncementsAdminViewProps): React.ReactElement {
  const { showToast } = useToast()
  const role = authStatus.user?.role
  const isSuperAdmin = role === 'super_admin'
  const tzLabel = getLocalTimeZoneName()

  const [scope, setScope] = useState<'mine' | 'all'>(isSuperAdmin ? 'all' : 'mine')
  const [page, setPage] = useState<number>(1)
  const [items, setItems] = useState<ManageAnnouncementItem[]>([])
  const [total, setTotal] = useState<number>(0)
  const [loading, setLoading] = useState<boolean>(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  // Form state
  const [showForm, setShowForm] = useState<boolean>(false)
  const [editingDetail, setEditingDetail] = useState<ManageAnnouncementDetail | null>(null)
  const [title, setTitle] = useState<string>('')
  const [body, setBody] = useState<string>('')
  const [category, setCategory] = useState<AnnouncementCategory>('general')
  const [isPinned, setIsPinned] = useState<boolean>(false)
  const [isImportant, setIsImportant] = useState<boolean>(false)
  const [audienceType, setAudienceType] = useState<AnnouncementAudienceType>('everyone')
  const [selectedUsers, setSelectedUsers] = useState<NotificationRecipientItem[]>([])
  const [recipientSearch, setRecipientSearch] = useState<string>('')
  const [pickerResults, setPickerResults] = useState<NotificationRecipientItem[]>([])
  const [publishMode, setPublishMode] = useState<'now' | 'schedule'>('now')
  const [publishAtLocal, setPublishAtLocal] = useState<string>('')
  const [formError, setFormError] = useState<string | null>(null)

  const [saving, setSaving] = useState<boolean>(false)
  const [confirmSaveSize, setConfirmSaveSize] = useState<number | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<ManageAnnouncementItem | null>(null)
  const [deleting, setDeleting] = useState<boolean>(false)

  const listSeqRef = useRef(0)
  const pickerSeqRef = useRef(0)

  const loadList = useCallback(async (): Promise<void> => {
    if (!window.api?.announcements?.manageList) return
    const seq = ++listSeqRef.current
    setLoading(true)
    setErrorMsg(null)
    try {
      const res = await window.api.announcements.manageList({
        page,
        pageSize: PAGE_SIZE,
        ...(isSuperAdmin ? { scope } : { scope: 'mine' })
      })
      if (seq !== listSeqRef.current) return
      setItems(res.items)
      setTotal(res.total)
    } catch (err) {
      if (seq !== listSeqRef.current) return
      setErrorMsg(getIpcErrorMessage(err, 'Failed to load managed announcements'))
    } finally {
      if (seq === listSeqRef.current) {
        setLoading(false)
      }
    }
  }, [page, isSuperAdmin, scope])

  useEffect(() => {
    const t = setTimeout(() => {
      void loadList()
    }, 0)
    return () => clearTimeout(t)
  }, [loadList])

  // Escape closes dialogs
  useEffect(() => {
    if (confirmSaveSize === null && !deleteTarget) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        if (!saving) setConfirmSaveSize(null)
        if (!deleting) setDeleteTarget(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [confirmSaveSize, deleteTarget, saving, deleting])

  // Debounced recipient picker reusing notifications.recipients
  useEffect(() => {
    if (!showForm || audienceType !== 'selected' || !window.api?.notifications?.recipients) {
      return
    }
    const t = setTimeout(() => {
      const seq = ++pickerSeqRef.current
      void window.api.notifications
        .recipients({ search: recipientSearch.trim() || undefined, limit: 20 })
        .then((res) => {
          if (seq !== pickerSeqRef.current) return
          const chosen = new Set(selectedUsers.map((u) => u.id))
          setPickerResults(res.items.filter((u) => !chosen.has(u.id)))
        })
        .catch(() => {})
    }, 250)
    return () => clearTimeout(t)
  }, [showForm, audienceType, recipientSearch, selectedUsers])

  const resetForm = (): void => {
    setEditingDetail(null)
    setTitle('')
    setBody('')
    setCategory('general')
    setIsPinned(false)
    setIsImportant(false)
    setAudienceType('everyone')
    setSelectedUsers([])
    setRecipientSearch('')
    setPickerResults([])
    setPublishMode('now')
    setPublishAtLocal('')
    setFormError(null)
    setConfirmSaveSize(null)
  }

  const openCreateForm = (): void => {
    resetForm()
    setShowForm(true)
  }

  const openEditForm = async (item: ManageAnnouncementItem): Promise<void> => {
    if (!window.api?.announcements?.manageGet) return
    setFormError(null)
    try {
      const res = await window.api.announcements.manageGet(item.id)
      const detail = res.announcement
      setEditingDetail(detail)
      setTitle(detail.title)
      setBody(detail.body)
      setCategory(detail.category)
      setIsPinned(detail.is_pinned)
      setIsImportant(detail.is_important)
      setAudienceType(detail.audience_type)
      setSelectedUsers(
        detail.selected_user_ids.map((id) => ({ id, name: id.slice(0, 8), role: 'user' }))
      )
      if (detail.status === 'scheduled') {
        setPublishMode('schedule')
        setPublishAtLocal(toLocalDateTimeInputValue(detail.publish_at))
      } else {
        setPublishMode('now')
        setPublishAtLocal(toLocalDateTimeInputValue(detail.publish_at))
      }
      setShowForm(true)
    } catch (err) {
      showToast(
        'Failed to open announcement',
        getIpcErrorMessage(err, 'Unable to load announcement details'),
        'error'
      )
    }
  }

  const isPublishedEdit = editingDetail?.status === 'published'

  const handleRequestSavePreview = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (saving || !window.api?.announcements?.preview) return
    setFormError(null)

    const validationErr = validateAnnouncementForm({
      title,
      body,
      audience_type: audienceType,
      selectedUserCount: selectedUsers.length,
      publishMode,
      publishAtLocal,
      isPublishedEdit
    })
    if (validationErr) {
      setFormError(validationErr)
      return
    }

    setSaving(true)
    try {
      const preview = await window.api.announcements.preview({
        audience_type: audienceType,
        ...(audienceType === 'selected' ? { selected_user_ids: selectedUsers.map((u) => u.id) } : {})
      })
      setConfirmSaveSize(preview.audience_size)
    } catch (err) {
      const msg = getIpcErrorMessage(err, 'Failed to preview audience')
      setFormError(msg)
      showToast('Preview failed', msg, 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleConfirmSave = async (): Promise<void> => {
    if (saving) return
    setSaving(true)
    setFormError(null)

    const publishIso = isPublishedEdit
      ? undefined
      : publishMode === 'schedule'
        ? new Date(publishAtLocal).toISOString()
        : null

    try {
      if (editingDetail) {
        await window.api.announcements.update(editingDetail.id, {
          title: title.trim(),
          body: body.trim(),
          category,
          is_pinned: isPinned,
          is_important: isImportant,
          audience_type: audienceType,
          ...(audienceType === 'selected'
            ? { selected_user_ids: selectedUsers.map((u) => u.id) }
            : {}),
          ...(publishIso !== undefined ? { publish_at: publishIso } : {})
        })
        showToast('Announcement updated', undefined, 'success')
      } else {
        await window.api.announcements.create({
          title: title.trim(),
          body: body.trim(),
          category,
          is_pinned: isPinned,
          is_important: isImportant,
          audience_type: audienceType,
          ...(audienceType === 'selected'
            ? { selected_user_ids: selectedUsers.map((u) => u.id) }
            : {}),
          publish_at: publishIso ?? null
        })
        showToast('Announcement created', undefined, 'success')
      }
      setConfirmSaveSize(null)
      setShowForm(false)
      resetForm()
      await loadList()
    } catch (err) {
      const msg = getIpcErrorMessage(err, 'Failed to save announcement')
      setConfirmSaveSize(null)
      setFormError(msg)
      showToast('Save failed', msg, 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleConfirmDelete = async (): Promise<void> => {
    if (!deleteTarget || deleting || !window.api?.announcements?.delete) return
    setDeleting(true)
    try {
      await window.api.announcements.delete(deleteTarget.id)
      showToast('Announcement deleted', undefined, 'success')
      setDeleteTarget(null)
      await loadList()
    } catch (err) {
      showToast(
        'Delete failed',
        getIpcErrorMessage(err, 'Failed to delete announcement'),
        'error'
      )
    } finally {
      setDeleting(false)
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Megaphone className="w-5 h-5 text-[var(--accent-primary)]" />
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            Manage Announcements
          </h2>
        </div>

        <div className="flex items-center gap-2">
          {isSuperAdmin && (
            <div className="inline-flex rounded-[var(--radius-sm)] border border-[var(--border-subtle)] overflow-hidden text-xs">
              <button
                type="button"
                onClick={() => {
                  setScope('all')
                  setPage(1)
                }}
                className={`px-3 py-1.5 font-medium cursor-pointer ${
                  scope === 'all'
                    ? 'bg-[var(--accent-primary)] text-white'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => {
                  setScope('mine')
                  setPage(1)
                }}
                className={`px-3 py-1.5 font-medium cursor-pointer ${
                  scope === 'mine'
                    ? 'bg-[var(--accent-primary)] text-white'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                Mine
              </button>
            </div>
          )}

          <Button type="button" variant="primary" size="sm" onClick={openCreateForm}>
            <Plus className="w-3.5 h-3.5 mr-1" />
            New Announcement
          </Button>
        </div>
      </div>

      {/* Create / Edit Form */}
      {showForm && (
        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              {editingDetail ? 'Edit Announcement' : 'Create Announcement'}
            </h3>
            <button
              type="button"
              aria-label="Close form"
              onClick={() => {
                setShowForm(false)
                resetForm()
              }}
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {formError && (
            <div className="rounded border border-[var(--color-danger)]/40 bg-[var(--color-danger-bg)] px-3 py-2 text-xs text-[var(--color-danger)]">
              {formError}
            </div>
          )}

          <form onSubmit={(e) => void handleRequestSavePreview(e)} className="space-y-4 text-xs">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="ann-title" className="text-[var(--text-secondary)] font-medium">
                  Title
                </label>
                <span className="text-[11px] text-[var(--text-muted)]">
                  {title.length} / 150
                </span>
              </div>
              <input
                id="ann-title"
                type="text"
                maxLength={150}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Announcement title"
                className="w-full h-9 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[var(--text-primary)]"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="ann-body" className="text-[var(--text-secondary)] font-medium">
                  Body
                </label>
                <span className="text-[11px] text-[var(--text-muted)]">
                  {body.length} / 5000
                </span>
              </div>
              <textarea
                id="ann-body"
                rows={5}
                maxLength={5000}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Write announcement details (plain text only)..."
                className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-[var(--text-primary)]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label
                  htmlFor="ann-category"
                  className="block text-[var(--text-secondary)] font-medium mb-1"
                >
                  Category
                </label>
                <select
                  id="ann-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as AnnouncementCategory)}
                  className="w-full h-9 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[var(--text-primary)]"
                >
                  {ANNOUNCEMENT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {ANNOUNCEMENT_CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-end pb-2">
                <label className="inline-flex items-center gap-2 text-[var(--text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isPinned}
                    onChange={(e) => setIsPinned(e.target.checked)}
                  />
                  Pin to top
                </label>
              </div>

              <div className="flex items-end pb-2">
                <label className="inline-flex items-center gap-2 text-[var(--text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isImportant}
                    onChange={(e) => setIsImportant(e.target.checked)}
                  />
                  Important (sends a notification)
                </label>
              </div>
            </div>

            {/* Audience Radio */}
            <div className="space-y-2">
              <div className="text-[var(--text-secondary)] font-medium">Audience</div>
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="ann-audience"
                    value="everyone"
                    checked={audienceType === 'everyone'}
                    onChange={() => setAudienceType('everyone')}
                  />
                  Everyone
                </label>
                {!isSuperAdmin && (
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="ann-audience"
                      value="my_team"
                      checked={audienceType === 'my_team'}
                      onChange={() => setAudienceType('my_team')}
                    />
                    My team
                  </label>
                )}
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="ann-audience"
                    value="selected"
                    checked={audienceType === 'selected'}
                    onChange={() => setAudienceType('selected')}
                  />
                  Selected users
                </label>
              </div>

              {audienceType === 'selected' && (
                <div className="space-y-2 pt-1">
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Selected ({selectedUsers.length} / 500)
                  </div>
                  {selectedUsers.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {selectedUsers.map((u) => (
                        <span
                          key={u.id}
                          className="inline-flex items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-[11px]"
                        >
                          {u.name}
                          <button
                            type="button"
                            aria-label={`Remove ${u.name}`}
                            onClick={() =>
                              setSelectedUsers((prev) => prev.filter((x) => x.id !== u.id))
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
                    aria-label="Search audience users"
                    value={recipientSearch}
                    onChange={(e) => setRecipientSearch(e.target.value)}
                    placeholder="Search employees by name..."
                    className="w-full h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[var(--text-primary)]"
                  />
                  {pickerResults.length > 0 && (
                    <ul className="max-h-36 overflow-y-auto rounded border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)]">
                      {pickerResults.map((u) => (
                        <li key={u.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedUsers((prev) => [...prev, u])
                              setPickerResults((prev) => prev.filter((x) => x.id !== u.id))
                            }}
                            className="w-full text-left px-3 py-1.5 hover:bg-[var(--bg-hover)] flex items-center justify-between cursor-pointer"
                          >
                            <span>{u.name}</span>
                            <span className="text-[11px] text-[var(--text-muted)]">{u.role}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            {/* Publish timing */}
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <span className="text-[var(--text-secondary)] font-medium">Publish</span>
                <span className="text-[11px] text-[var(--text-muted)]">({tzLabel})</span>
              </div>
              {isPublishedEdit && (
                <div className="text-[11px] text-[var(--text-muted)]">
                  Publish time cannot be changed after an announcement is published.
                </div>
              )}
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="ann-publish-mode"
                    value="now"
                    disabled={isPublishedEdit}
                    checked={publishMode === 'now'}
                    onChange={() => setPublishMode('now')}
                  />
                  Publish now
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="ann-publish-mode"
                    value="schedule"
                    disabled={isPublishedEdit}
                    checked={publishMode === 'schedule'}
                    onChange={() => setPublishMode('schedule')}
                  />
                  Schedule
                </label>
                {publishMode === 'schedule' && (
                  <input
                    type="datetime-local"
                    aria-label="Scheduled publish date and time"
                    disabled={isPublishedEdit}
                    value={publishAtLocal}
                    onChange={(e) => setPublishAtLocal(e.target.value)}
                    className="h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[var(--text-primary)]"
                  />
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={saving}
                onClick={() => {
                  setShowForm(false)
                  resetForm()
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="sm" disabled={saving}>
                {saving
                  ? 'Saving...'
                  : editingDetail
                    ? 'Save changes'
                    : 'Create announcement'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* Error */}
      {errorMsg && (
        <Card className="p-4 flex items-center justify-between text-xs text-[var(--color-danger)]">
          <span>{errorMsg}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadList()}>
            Retry
          </Button>
        </Card>
      )}

      {/* Managed Table */}
      <Card className="p-5">
        {loading && items.length === 0 ? (
          <div className="space-y-2" aria-label="Loading managed announcements">
            {[1, 2, 3].map((k) => (
              <div
                key={k}
                className="h-12 rounded bg-[var(--bg-surface)] animate-pulse border border-[var(--border-subtle)]"
              />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="text-xs text-[var(--text-muted)] py-8 text-center">
            No announcements found.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                  <th className="py-2 pr-3 font-medium">Title</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 pr-3 font-medium">Audience</th>
                  <th className="py-2 pr-3 font-medium">Reads</th>
                  <th className="py-2 pr-3 font-medium">Publish Date</th>
                  {isSuperAdmin && <th className="py-2 pr-3 font-medium">Created by</th>}
                  <th className="py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {items.map((item) => (
                  <tr key={item.id}>
                    <td className="py-2.5 pr-3">
                      <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                        {item.is_pinned && (
                          <Pin className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-label="Pinned" />
                        )}
                        <span>{item.title}</span>
                      </div>
                      <div className="flex items-center gap-1.5 mt-1">
                        <Badge variant={getCategoryBadgeVariant(item.category)}>
                          {ANNOUNCEMENT_CATEGORY_LABELS[item.category]}
                        </Badge>
                        {item.is_important && <Badge variant="danger">Important</Badge>}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <Badge variant={item.status === 'published' ? 'success' : 'warning'}>
                        {item.status === 'published' ? 'Published' : 'Scheduled'}
                      </Badge>
                    </td>
                    <td className="py-2.5 pr-3 text-[var(--text-secondary)]">
                      {item.audience_label}
                    </td>
                    <td className="py-2.5 pr-3 text-[var(--text-secondary)]">
                      {item.read_count} of {item.audience_size} read
                    </td>
                    <td className="py-2.5 pr-3 text-[var(--text-secondary)]">
                      {formatAnnouncementDate(item.publish_at)}
                    </td>
                    {isSuperAdmin && (
                      <td className="py-2.5 pr-3">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[var(--text-primary)]">
                            {item.creator_name || 'Unknown'}
                          </span>
                          {item.creator_role && (
                            <Badge variant="neutral">{item.creator_role}</Badge>
                          )}
                        </div>
                      </td>
                    )}
                    <td className="py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          aria-label={`Edit ${item.title}`}
                          onClick={() => void openEditForm(item)}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          aria-label={`Delete ${item.title}`}
                          onClick={() => setDeleteTarget(item)}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {total > PAGE_SIZE && (
          <div className="pt-3 flex items-center justify-between border-t border-[var(--border-subtle)] text-xs">
            <span className="text-[var(--text-muted)]">
              Page {page} of {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* In-app Save Confirmation Dialog */}
      {confirmSaveSize !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm announcement save"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <Card className="w-full max-w-md p-5 space-y-4">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              {editingDetail ? 'Confirm update' : 'Confirm publish'}
            </h3>
            <div className="space-y-1.5 text-xs text-[var(--text-secondary)]">
              <p>Audience size: {confirmSaveSize} active user(s).</p>
              {!editingDetail && isImportant && (
                <p className="font-medium text-[var(--text-primary)]">
                  This will notify {confirmSaveSize} people.
                </p>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={saving}
                onClick={() => setConfirmSaveSize(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={saving}
                onClick={() => void handleConfirmSave()}
              >
                {saving ? 'Saving...' : 'Confirm'}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* In-app Delete Confirmation Dialog */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm announcement delete"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <Card className="w-full max-w-md p-5 space-y-4">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Delete announcement?
            </h3>
            <p className="text-xs text-[var(--text-secondary)]">
              This will permanently delete the announcement and its read history. Sent notifications
              will remain.
            </p>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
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
