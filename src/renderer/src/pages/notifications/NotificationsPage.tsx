// src/renderer/src/pages/notifications/NotificationsPage.tsx
// Full Notifications inbox page + admin/super_admin Send Notification form (roles: user, admin, super_admin).

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Bell, CheckCheck, Search, Send, WifiOff, X } from 'lucide-react'
import type {
  AuthStatus,
  NotificationAudience,
  NotificationItem,
  NotificationLink,
  NotificationRecipientItem,
  NotificationSendType
} from '../../../../preload/index'
import { getIpcErrorMessage } from '../../../../shared/ipcErrorUtils'
import type { NavTab } from '../../components/layout/TopBar'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { useDebouncedValue } from '../dashboard/teamUtils'
import {
  appendNotificationsById,
  formatRelativeNotificationTime,
  getNotificationTypeBadge,
  mergeNotificationsById
} from './notificationUtils'

interface NotificationsPageProps {
  authStatus: AuthStatus
  currentUserId: string
  onSelectTab: (tab: NavTab) => void
}

const PAGE_LIMIT = 20

export function NotificationsPage({
  authStatus,
  currentUserId,
  onSelectTab
}: NotificationsPageProps): React.ReactElement {
  const role = authStatus.user?.role
  const canSend = role === 'admin' || role === 'super_admin'
  const isAdmin = role === 'admin'

  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  )
  const [items, setItems] = useState<NotificationItem[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [unreadOnly, setUnreadOnly] = useState<boolean>(false)
  const [searchInput, setSearchInput] = useState<string>('')
  const debouncedSearch = useDebouncedValue(searchInput, 250)
  const trimmedSearch = debouncedSearch.trim()
  const [loading, setLoading] = useState<boolean>(false)
  const [loadingMore, setLoadingMore] = useState<boolean>(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  // Send notification form state (admin / super_admin only)
  const [audience, setAudience] = useState<NotificationAudience>('all')
  const [sendType, setSendType] = useState<NotificationSendType>('general')
  const [myTeamCount, setMyTeamCount] = useState<number | null>(null)
  const [title, setTitle] = useState<string>('')
  const [message, setMessage] = useState<string>('')
  const [link, setLink] = useState<NotificationLink | ''>('')
  const [recipientSearch, setRecipientSearch] = useState<string>('')
  const [pickerResults, setPickerResults] = useState<NotificationRecipientItem[]>([])
  const [selectedRecipients, setSelectedRecipients] = useState<NotificationRecipientItem[]>([])
  const [sendBusy, setSendBusy] = useState<boolean>(false)
  const [previewConfirmCount, setPreviewConfirmCount] = useState<number | null>(null)

  const listSeqRef = useRef<number>(0)
  const pickerSeqRef = useRef<number>(0)

  const loadInitial = useCallback(async (): Promise<void> => {
    if (!isOnline || !window.api?.notifications?.list) return
    const seq = ++listSeqRef.current
    setLoading(true)
    setErrorMsg(null)
    try {
      const res = await window.api.notifications.list({
        limit: PAGE_LIMIT,
        unread_only: unreadOnly,
        ...(trimmedSearch ? { search: trimmedSearch } : {})
      })
      if (seq !== listSeqRef.current) return
      setItems(res.items)
      setNextCursor(res.next_cursor)
    } catch (err) {
      if (seq !== listSeqRef.current) return
      setErrorMsg(getIpcErrorMessage(err, 'Failed to load notifications'))
    } finally {
      if (seq === listSeqRef.current) {
        setLoading(false)
      }
    }
  }, [isOnline, unreadOnly, trimmedSearch])

  const handleLoadMore = async (): Promise<void> => {
    if (!isOnline || !nextCursor || loadingMore || !window.api?.notifications?.list) return
    setLoadingMore(true)
    setErrorMsg(null)
    try {
      const res = await window.api.notifications.list({
        limit: PAGE_LIMIT,
        cursor: nextCursor,
        unread_only: unreadOnly,
        ...(trimmedSearch ? { search: trimmedSearch } : {})
      })
      setItems((prev) => appendNotificationsById(prev, res.items))
      setNextCursor(res.next_cursor)
    } catch (err) {
      setErrorMsg(getIpcErrorMessage(err, 'Failed to load more notifications'))
    } finally {
      setLoadingMore(false)
    }
  }

  // Online / offline listeners
  useEffect(() => {
    const onOnline = (): void => setIsOnline(true)
    const onOffline = (): void => setIsOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])

  // Reset on logout / user switch
  useEffect(() => {
    if (!window.api?.auth?.onChanged) return
    return window.api.auth.onChanged((status) => {
      if (!status.authenticated || status.user?.id !== currentUserId) {
        listSeqRef.current += 1
        pickerSeqRef.current += 1
        setItems([])
        setNextCursor(null)
        setSearchInput('')
        setTitle('')
        setMessage('')
        setLink('')
        setSelectedRecipients([])
        setPickerResults([])
        setPreviewConfirmCount(null)
        setErrorMsg(null)
        setSuccessMsg(null)
      }
    })
  }, [currentUserId])

  useEffect(() => {
    const t = setTimeout(() => {
      void loadInitial()
    }, 0)
    return () => clearTimeout(t)
  }, [loadInitial])

  // Check my_team count for admin
  useEffect(() => {
    if (!isAdmin || !isOnline || !window.api?.notifications?.sendPreview) return
    let cancelled = false
    void window.api.notifications
      .sendPreview({ title: 'Team Check', message: 'Team Check', audience: 'my_team' })
      .then((res) => {
        if (!cancelled) {
          setMyTeamCount(res.recipient_count)
        }
      })
      .catch(() => { })
    return () => {
      cancelled = true
    }
  }, [isAdmin, isOnline])

  // Searchable recipients picker (debounced)
  useEffect(() => {
    if (!canSend || audience !== 'users' || !isOnline || !window.api?.notifications?.recipients) {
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
        .catch(() => { })
    }, 250)
    return () => clearTimeout(t)
  }, [canSend, audience, isOnline, recipientSearch, selectedRecipients])

  // Live socket updates (dedupe by id)
  useEffect(() => {
    if (!window.api?.notifications?.onEvent) return
    return window.api.notifications.onEvent((ev) => {
      if (ev.type === 'notification:read_all') {
        setItems((prev) =>
          prev.map((it) => ({ ...it, read_at: it.read_at ?? new Date().toISOString() }))
        )
        return
      }
      if (ev.type === 'notification:new') {
        const nextItem: NotificationItem = {
          id: ev.payload.id,
          user_id: ev.payload.user_id,
          type: ev.payload.type,
          title: ev.payload.title,
          message: ev.payload.message,
          link: ev.payload.link,
          sender_id: ev.payload.sender_id,
          sender_name: ev.payload.sender_name,
          created_at: ev.payload.created_at,
          read_at: ev.payload.read_at ?? null
        }
        setItems((prev) => mergeNotificationsById(prev, [nextItem]))
      }
    })
  }, [])

  const handleMarkReadAndNavigate = async (item: NotificationItem): Promise<void> => {
    if (!item.read_at && isOnline && window.api?.notifications?.markRead) {
      try {
        const res = await window.api.notifications.markRead(item.id)
        setItems((prev) => prev.map((it) => (it.id === item.id ? res.notification : it)))
      } catch {
        // ignore
      }
    }
    const knownTabs: readonly string[] = [
      'leave',
      'holidays',
      'notifications',
      'announcements',
      'meetings'
    ]
    if (item.link && knownTabs.includes(item.link)) {
      onSelectTab(item.link as NavTab)
    }
  }

  const handleMarkAllRead = async (): Promise<void> => {
    if (!isOnline || !window.api?.notifications?.markAllRead) return
    try {
      await window.api.notifications.markAllRead()
      setItems((prev) =>
        prev.map((it) => ({ ...it, read_at: it.read_at ?? new Date().toISOString() }))
      )
    } catch (err) {
      setErrorMsg(getIpcErrorMessage(err, 'Failed to mark all notifications as read'))
    }
  }

  const handlePreviewSend = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!canSend || !isOnline || sendBusy || !window.api?.notifications?.sendPreview) return
    const cleanTitle = title.trim()
    const cleanMessage = message.trim()
    if (!cleanTitle || !cleanMessage) {
      setErrorMsg('Title and message are required.')
      return
    }
    if (audience === 'users' && selectedRecipients.length === 0) {
      setErrorMsg('Select at least one recipient.')
      return
    }

    setSendBusy(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    try {
      const preview = await window.api.notifications.sendPreview({
        title: cleanTitle,
        message: cleanMessage,
        link: link || null,
        audience,
        ...(sendType !== 'general' ? { type: sendType } : {}),
        ...(audience === 'users' ? { user_ids: selectedRecipients.map((r) => r.id) } : {})
      })
      setPreviewConfirmCount(preview.recipient_count)
    } catch (err) {
      setErrorMsg(getIpcErrorMessage(err, 'Failed to preview recipients'))
    } finally {
      setSendBusy(false)
    }
  }

  const handleConfirmSend = async (): Promise<void> => {
    if (!canSend || !isOnline || sendBusy || !window.api?.notifications?.send) return
    setSendBusy(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    try {
      const res = await window.api.notifications.send({
        title: title.trim(),
        message: message.trim(),
        link: link || null,
        audience,
        ...(sendType !== 'general' ? { type: sendType } : {}),
        ...(audience === 'users' ? { user_ids: selectedRecipients.map((r) => r.id) } : {})
      })
      setPreviewConfirmCount(null)
      setTitle('')
      setMessage('')
      setLink('')
      setSendType('general')
      setSelectedRecipients([])
      setSuccessMsg(`Notification sent to ${res.sent_count} recipient(s).`)
      void loadInitial()
    } catch (err) {
      setPreviewConfirmCount(null)
      setErrorMsg(getIpcErrorMessage(err, 'Failed to send notification'))
    } finally {
      setSendBusy(false)
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Bell className="w-5 h-5 text-[var(--accent-primary)]" />
          <h1 className="text-lg font-semibold text-[var(--text-primary)]">Notifications</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              aria-label="Search notifications"
              value={searchInput}
              maxLength={100}
              onChange={(e) => {
                setSearchInput(e.target.value)
                setNextCursor(null)
              }}
              placeholder="Search notifications..."
              className="h-8 w-48 sm:w-60 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] pl-8 pr-7 text-xs text-[var(--text-primary)]"
            />
            {searchInput && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setSearchInput('')
                  setNextCursor(null)
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)] cursor-pointer">
            <input
              type="checkbox"
              aria-label="Unread only"
              checked={unreadOnly}
              onChange={(e) => setUnreadOnly(e.target.checked)}
            />
            Unread only
          </label>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={!isOnline}
            onClick={() => void handleMarkAllRead()}
          >
            <CheckCheck className="w-3.5 h-3.5 mr-1" />
            Mark all read
          </Button>
        </div>
      </div>

      {!isOnline && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-[var(--radius-md)] border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-300"
        >
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>Offline: Notifications require an internet connection.</span>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="rounded-[var(--radius-sm)] border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300"
        >
          {errorMsg}
        </div>
      )}
      {successMsg && (
        <div className="rounded-[var(--radius-sm)] border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
          {successMsg}
        </div>
      )}

      {/* Admin / Super Admin Send Notification Form */}
      {canSend && (
        <Card className="p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Send className="w-4 h-4 text-[var(--accent-primary)]" />
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">Send notification</h2>
          </div>

          <form onSubmit={(e) => void handlePreviewSend(e)} className="space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[var(--text-secondary)] mb-1">Type</label>
                <select
                  aria-label="Notification type"
                  value={sendType}
                  onChange={(e) => setSendType(e.target.value as NotificationSendType)}
                  className="w-full h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[var(--text-primary)]"
                >
                  <option value="general">General</option>
                  <option value="meeting">Meeting</option>
                  <option value="announcement">Announcement</option>
                </select>
              </div>
              <div>
                <label className="block text-[var(--text-secondary)] mb-1">Audience</label>
                <select
                  aria-label="Notification audience"
                  value={audience}
                  onChange={(e) => setAudience(e.target.value as NotificationAudience)}
                  className="w-full h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[var(--text-primary)]"
                >
                  <option value="all">Everyone</option>
                  {isAdmin && (
                    <option value="my_team" disabled={myTeamCount === 0}>
                      {myTeamCount === 0 ? 'My team (0)' : 'My team'}
                    </option>
                  )}
                  <option value="users">Selected users</option>
                </select>
              </div>
              {/* <div>
                <label className="block text-[var(--text-secondary)] mb-1">
                  Link page (optional)
                </label>
                <select
                  aria-label="Notification link"
                  value={link}
                  onChange={(e) => setLink(e.target.value as NotificationLink | '')}
                  className="w-full h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[var(--text-primary)]"
                >
                  <option value="">None</option>
                  <option value="leave">Leave</option>
                  <option value="holidays">Holidays</option>
                  <option value="announcements">Announcements</option>
                  <option value="notifications">Notifications</option>
                </select>
              </div> */}
            </div>

            {audience === 'users' && (
              <div className="space-y-2">
                <label className="block text-[var(--text-secondary)]">
                  Select recipients ({selectedRecipients.length} / 200)
                </label>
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
                  disabled={selectedRecipients.length >= 200}
                  className="w-full h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2"
                />
                {pickerResults.length > 0 && selectedRecipients.length < 200 && (
                  <ul className="max-h-36 overflow-y-auto rounded border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)]">
                    {pickerResults.map((u) => (
                      <li key={u.id}>
                        <button
                          type="button"
                          onClick={() => {
                            if (selectedRecipients.length < 200) {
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

            <div>
              <label className="block text-[var(--text-secondary)] mb-1">Title</label>
              <input
                type="text"
                aria-label="Notification title"
                maxLength={100}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Short title (max 100 chars)"
                className="w-full h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2"
              />
            </div>

            <div>
              <label className="block text-[var(--text-secondary)] mb-1">Message</label>
              <textarea
                aria-label="Notification message"
                maxLength={500}
                rows={3}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Message (max 500 chars)"
                className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2"
              />
            </div>

            <div className="flex justify-end">
              <Button type="submit" size="sm" variant="primary" disabled={sendBusy || !isOnline}>
                {sendBusy ? 'Preparing...' : 'Send notification'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* History List */}
      <Card className="p-5 space-y-3">
        {loading && items.length === 0 ? (
          <div className="space-y-2" aria-label="Loading notifications">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-12 rounded-[var(--radius-sm)] bg-[var(--bg-surface)] animate-pulse"
              />
            ))}
          </div>
        ) : items.length === 0 ? (
          <p className="py-6 text-center text-xs text-[var(--text-secondary)]">
            {trimmedSearch ? `No results for "${trimmedSearch}".` : 'No notifications found.'}
          </p>
        ) : (
          <ul className="divide-y divide-[var(--border-subtle)]">
            {items.map((item) => {
              const typeBadge = getNotificationTypeBadge(item.type)
              const isSentByYou = item.sender_id !== null && item.sender_id === currentUserId
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => void handleMarkReadAndNavigate(item)}
                    className="w-full text-left py-3 px-2 rounded hover:bg-[var(--bg-hover)] flex items-start gap-3 transition-colors cursor-pointer"
                  >
                    <span
                      className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${item.read_at ? 'bg-transparent' : 'bg-[var(--accent-primary)]'
                        }`}
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-xs font-semibold text-[var(--text-primary)]">
                            {item.title}
                          </span>
                          {typeBadge && <Badge variant={typeBadge.variant}>{typeBadge.label}</Badge>}
                        </div>
                        <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                          {formatRelativeNotificationTime(item.created_at)}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--text-secondary)]">{item.message}</p>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                        {isSentByYou ? (
                          <span>Sent by you</span>
                        ) : (
                          item.sender_name && <span>Sent by {item.sender_name}</span>
                        )}
                        {item.link && <Badge variant="neutral">{item.link}</Badge>}
                      </div>
                    </div>
                  </button>
                </li>
              )
            })}
          </ul>
        )}

        {nextCursor && (
          <div className="pt-2 flex justify-center">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={loadingMore || !isOnline}
              onClick={() => void handleLoadMore()}
            >
              {loadingMore ? 'Loading...' : 'Load more'}
            </Button>
          </div>
        )}
      </Card>

      {/* Send Preview Confirmation Dialog */}
      {previewConfirmCount !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Send Notification"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <Card className="w-full max-w-sm p-5 space-y-4">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">Confirm Send</h3>
            <p className="text-xs text-[var(--text-secondary)]">
              This will notify {previewConfirmCount} people.
            </p>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={sendBusy}
                onClick={() => setPreviewConfirmCount(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                variant="primary"
                disabled={sendBusy || !isOnline}
                onClick={() => void handleConfirmSend()}
              >
                {sendBusy ? 'Sending...' : 'Confirm'}
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}
