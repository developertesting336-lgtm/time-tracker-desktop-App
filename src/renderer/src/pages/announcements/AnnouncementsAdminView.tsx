// src/renderer/src/pages/announcements/AnnouncementsAdminView.tsx
// Shared Admin & Superadmin Announcements management view (title, message, up to 3 file attachments).

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Megaphone, Paperclip, Pencil, Plus, Trash2, X } from 'lucide-react'
import type {
  AnnouncementAttachmentItem,
  AnnouncementAttachmentUploadInput,
  AnnouncementAudienceType,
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
  MAX_ANNOUNCEMENT_ATTACHMENTS,
  formatAnnouncementDate,
  formatAttachmentSize,
  isImageAttachment,
  validateAnnouncementAttachmentFile,
  validateAnnouncementForm
} from './announcementUtils'

interface AnnouncementsAdminViewProps {
  authStatus: AuthStatus
}

interface PendingAttachment {
  key: string
  name: string
  sizeBytes: number
  data: Uint8Array
  previewUrl?: string
}

const PAGE_SIZE = 20

export function AnnouncementsAdminView({
  authStatus
}: AnnouncementsAdminViewProps): React.ReactElement {
  const { showToast } = useToast()
  const role = authStatus.user?.role
  const isSuperAdmin = role === 'super_admin'
  const isAdmin = role === 'admin'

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
  const [audienceType, setAudienceType] = useState<AnnouncementAudienceType>('all')
  const [myTeamCount, setMyTeamCount] = useState<number | null>(null)
  const [selectedRecipients, setSelectedRecipients] = useState<NotificationRecipientItem[]>([])
  const [recipientSearch, setRecipientSearch] = useState<string>('')
  const [pickerResults, setPickerResults] = useState<NotificationRecipientItem[]>([])
  const [keptAttachments, setKeptAttachments] = useState<AnnouncementAttachmentItem[]>([])
  const [keptThumbUrls, setKeptThumbUrls] = useState<Record<string, string>>({})
  const [newAttachments, setNewAttachments] = useState<PendingAttachment[]>([])
  const [formError, setFormError] = useState<string | null>(null)

  const [saving, setSaving] = useState<boolean>(false)
  const [deleteTarget, setDeleteTarget] = useState<ManageAnnouncementItem | null>(null)
  const [deleting, setDeleting] = useState<boolean>(false)

  const listSeqRef = useRef(0)
  const pickerSeqRef = useRef(0)
  const newAttachmentsRef = useRef<PendingAttachment[]>([])

  useEffect(() => {
    newAttachmentsRef.current = newAttachments
  }, [newAttachments])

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

  // Escape closes delete dialog
  useEffect(() => {
    if (!deleteTarget) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !deleting) {
        setDeleteTarget(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [deleteTarget, deleting])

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

  // Revoke any remaining object URLs on unmount
  useEffect(() => {
    return () => {
      for (const att of newAttachmentsRef.current) {
        if (att.previewUrl) {
          URL.revokeObjectURL(att.previewUrl)
        }
      }
    }
  }, [])

  const revokePreviewUrls = (list: PendingAttachment[]): void => {
    for (const att of list) {
      if (att.previewUrl) {
        URL.revokeObjectURL(att.previewUrl)
      }
    }
  }

  const resetForm = (): void => {
    revokePreviewUrls(newAttachmentsRef.current)
    setShowForm(false)
    setEditingDetail(null)
    setTitle('')
    setBody('')
    setAudienceType('all')
    setSelectedRecipients([])
    setRecipientSearch('')
    setPickerResults([])
    setKeptAttachments([])
    setKeptThumbUrls({})
    setNewAttachments([])
    setFormError(null)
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
      revokePreviewUrls(newAttachmentsRef.current)
      setEditingDetail(detail)
      setTitle(detail.title)
      setBody(detail.body)
      const existingAtts = detail.attachments ?? []
      setKeptAttachments(existingAtts)
      setKeptThumbUrls({})
      setNewAttachments([])
      setShowForm(true)

      if (window.api?.announcements?.getAttachmentUrl) {
        for (const att of existingAtts) {
          if (!isImageAttachment(att)) continue
          void window.api.announcements
            .getAttachmentUrl(detail.id, att.id)
            .then((urlRes) => {
              if (urlRes.url) {
                setKeptThumbUrls((prev) => ({ ...prev, [att.id]: urlRes.url }))
              }
            })
            .catch(() => {})
        }
      }
    } catch (err) {
      showToast('error', getIpcErrorMessage(err, 'Failed to load announcement details'))
    }
  }

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const picked = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (picked.length === 0) return

    const totalAfter = keptAttachments.length + newAttachments.length + picked.length
    if (totalAfter > MAX_ANNOUNCEMENT_ATTACHMENTS) {
      setFormError(`Maximum ${MAX_ANNOUNCEMENT_ATTACHMENTS} attachments allowed per announcement.`)
      return
    }

    const added: PendingAttachment[] = []
    for (const file of picked) {
      const err = validateAnnouncementAttachmentFile({ name: file.name, size: file.size })
      if (err) {
        setFormError(err)
        return
      }
      const buf = new Uint8Array(await file.arrayBuffer())
      const previewUrl =
        isImageAttachment({ content_type: file.type, file_name: file.name }) &&
        typeof URL.createObjectURL === 'function'
          ? URL.createObjectURL(file)
          : undefined
      added.push({
        key: `${file.name}-${file.size}-${Date.now()}-${Math.random()}`,
        name: file.name,
        sizeBytes: file.size,
        data: buf,
        previewUrl
      })
    }

    setFormError(null)
    setNewAttachments((prev) => [...prev, ...added])
  }

  const handleFormSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    const totalAttachments = keptAttachments.length + newAttachments.length
    const validationErr = validateAnnouncementForm({
      title,
      body,
      attachmentCount: totalAttachments,
      isEditing: editingDetail !== null,
      audience_type: audienceType,
      selectedUserCount: selectedRecipients.length
    })
    if (validationErr) {
      setFormError(validationErr)
      return
    }
    if (!window.api?.announcements) return

    setSaving(true)
    setFormError(null)
    const files: AnnouncementAttachmentUploadInput[] = newAttachments.map((f) => ({
      name: f.name,
      data: f.data
    }))

    try {
      if (editingDetail) {
        await window.api.announcements.update(editingDetail.id, {
          title: title.trim(),
          body: body.trim(),
          keep_attachment_ids: keptAttachments.map((a) => a.id),
          ...(files.length > 0 ? { files } : {})
        })
        showToast('success', 'Announcement updated')
      } else {
        await window.api.announcements.create({
          title: title.trim(),
          body: body.trim(),
          audience_type: audienceType,
          ...(audienceType === 'users'
            ? { selected_user_ids: selectedRecipients.map((u) => u.id) }
            : {}),
          ...(files.length > 0 ? { files } : {})
        })
        showToast('success', 'Announcement created')
      }
      resetForm()
      void loadList()
    } catch (err) {
      setFormError(getIpcErrorMessage(err, 'Failed to save announcement'))
    } finally {
      setSaving(false)
    }
  }

  const handleConfirmDelete = async (): Promise<void> => {
    if (!deleteTarget || deleting || !window.api?.announcements?.delete) return
    setDeleting(true)
    try {
      await window.api.announcements.delete(deleteTarget.id)
      setDeleteTarget(null)
      showToast('success', 'Announcement deleted')
      void loadList()
    } catch (err) {
      showToast('error', getIpcErrorMessage(err, 'Failed to delete announcement'))
    } finally {
      setDeleting(false)
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const remainingSlots = Math.max(
    0,
    MAX_ANNOUNCEMENT_ATTACHMENTS - keptAttachments.length - newAttachments.length
  )

  return (
    <div className="space-y-5">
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
                className={`px-2.5 py-1 cursor-pointer ${
                  scope === 'all'
                    ? 'bg-[var(--accent-primary)] text-white'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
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
                className={`px-2.5 py-1 cursor-pointer ${
                  scope === 'mine'
                    ? 'bg-[var(--accent-primary)] text-white'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
              >
                Created by me
              </button>
            </div>
          )}
          <Button type="button" size="sm" variant="primary" onClick={openCreateForm}>
            <Plus className="w-3.5 h-3.5 mr-1" />
            New Announcement
          </Button>
        </div>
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
              {editingDetail ? 'Edit Announcement' : 'Create Announcement'}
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
                aria-label="Announcement title"
                maxLength={150}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Announcement title (max 150 chars)"
                className="w-full h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[var(--text-primary)]"
              />
            </div>

            <div>
              <label className="block text-[var(--text-secondary)] mb-1">Message</label>
              <textarea
                aria-label="Announcement message"
                maxLength={5000}
                rows={4}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Announcement message (max 5000 chars)"
                className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 text-[var(--text-primary)]"
              />
            </div>

            {editingDetail === null && (
              <div className="space-y-2">
                <label className="block text-[var(--text-secondary)]">Audience</label>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="announcement-audience"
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
                        name="announcement-audience"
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
                      name="announcement-audience"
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

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[var(--text-secondary)] flex items-center gap-1.5">
                  <Paperclip className="w-3.5 h-3.5" />
                  Attachments ({keptAttachments.length + newAttachments.length} /{' '}
                  {MAX_ANNOUNCEMENT_ATTACHMENTS})
                </label>
                <span className="text-[11px] text-[var(--text-muted)]">
                  PDF, DOCX, XLSX, PNG, JPG · max 5 MB each
                </span>
              </div>

              {(keptAttachments.length > 0 || newAttachments.length > 0) && (
                <ul className="space-y-1.5">
                  {keptAttachments.map((att) => (
                    <li
                      key={att.id}
                      className="flex items-center justify-between gap-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {keptThumbUrls[att.id] && (
                          <img
                            src={keptThumbUrls[att.id]}
                            alt={att.file_name}
                            className="w-10 h-10 object-cover rounded border border-[var(--border-subtle)] shrink-0"
                          />
                        )}
                        <span className="truncate">
                          {att.file_name}{' '}
                          <span className="text-[var(--text-muted)]">
                            ({formatAttachmentSize(att.size_bytes)})
                          </span>
                        </span>
                      </div>
                      <button
                        type="button"
                        aria-label={`Remove ${att.file_name}`}
                        onClick={() =>
                          setKeptAttachments((prev) => prev.filter((x) => x.id !== att.id))
                        }
                        className="text-[var(--text-muted)] hover:text-red-300 cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  ))}
                  {newAttachments.map((att) => (
                    <li
                      key={att.key}
                      className="flex items-center justify-between gap-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {att.previewUrl && (
                          <img
                            src={att.previewUrl}
                            alt={att.name}
                            className="w-10 h-10 object-cover rounded border border-[var(--border-subtle)] shrink-0"
                          />
                        )}
                        <span className="truncate">
                          {att.name}{' '}
                          <span className="text-[var(--text-muted)]">
                            ({formatAttachmentSize(att.sizeBytes)})
                          </span>
                        </span>
                      </div>
                      <button
                        type="button"
                        aria-label={`Remove ${att.name}`}
                        onClick={() => {
                          if (att.previewUrl) {
                            URL.revokeObjectURL(att.previewUrl)
                          }
                          setNewAttachments((prev) => prev.filter((x) => x.key !== att.key))
                        }}
                        className="text-[var(--text-muted)] hover:text-red-300 cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {remainingSlots > 0 && (
                <input
                  type="file"
                  aria-label="Add attachments"
                  multiple
                  accept=".pdf,.docx,.xlsx,.png,.jpg,.jpeg"
                  onChange={(e) => void handleFilePick(e)}
                  className="block w-full text-xs text-[var(--text-secondary)] file:mr-3 file:rounded file:border file:border-[var(--border-subtle)] file:bg-[var(--bg-surface)] file:px-2.5 file:py-1 file:text-xs file:text-[var(--text-primary)] hover:file:bg-[var(--bg-hover)] cursor-pointer"
                />
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" size="sm" variant="secondary" onClick={resetForm}>
                Cancel
              </Button>
              <Button type="submit" size="sm" variant="primary" disabled={saving}>
                {saving ? 'Saving...' : editingDetail ? 'Save Changes' : 'Publish Announcement'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      <Card className="p-4 space-y-4">
        {loading && items.length === 0 ? (
          <div className="space-y-2" aria-label="Loading managed announcements">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-12 rounded-[var(--radius-sm)] bg-[var(--bg-surface)] animate-pulse"
              />
            ))}
          </div>
        ) : items.length === 0 ? (
          <p className="py-8 text-center text-xs text-[var(--text-secondary)]">
            No announcements created yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                  <th className="py-2 pr-3 font-medium">Title</th>
                  <th className="py-2 px-3 font-medium">Audience</th>
                  <th className="py-2 px-3 font-medium">Attachments</th>
                  <th className="py-2 px-3 font-medium">Reads</th>
                  <th className="py-2 px-3 font-medium">Posted</th>
                  <th className="py-2 pl-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {items.map((item) => (
                  <tr key={item.id}>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-[var(--text-primary)]">{item.title}</div>
                      {isSuperAdmin && (
                        <div className="text-[11px] text-[var(--text-muted)]">
                          By {item.creator_name}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-[var(--text-secondary)]">
                      {item.audience_label}
                    </td>
                    <td className="py-2.5 px-3 text-[var(--text-secondary)]">
                      {item.attachment_count}
                    </td>
                    <td className="py-2.5 px-3 text-[var(--text-secondary)]">{item.read_count}</td>
                    <td className="py-2.5 px-3 text-[var(--text-muted)]">
                      {formatAnnouncementDate(item.created_at)}
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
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
                          aria-label={`Delete ${item.title}`}
                          onClick={() => setDeleteTarget(item)}
                        >
                          <Trash2 className="w-3 h-3" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {totalPages > 1 && (
          <div className="pt-4 flex items-center justify-between border-t border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
            <span>
              Page {page} of {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={page >= totalPages || loading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </Card>

      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Delete Announcement"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <Card className="w-full max-w-sm p-5 space-y-4">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Delete Announcement?
            </h3>
            <p className="text-xs text-[var(--text-secondary)]">
              Are you sure you want to delete &ldquo;{deleteTarget.title}&rdquo;? This cannot be
              undone.
            </p>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                variant="danger"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
              >
                {deleting ? 'Deleting...' : 'Delete'}
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}
