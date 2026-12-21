// src/renderer/src/pages/announcements/AnnouncementsPage.tsx
// Reader Announcements page (all roles): category chips, unread filter, detail view, read tracking, pagination.

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, CheckCheck, Megaphone, Pin, WifiOff } from 'lucide-react'
import type {
  AnnouncementCategory,
  VisibleAnnouncementListItem
} from '../../../../preload/index'
import { getIpcErrorMessage } from '../../../../shared/ipcErrorUtils'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import {
  ANNOUNCEMENT_CATEGORIES,
  ANNOUNCEMENT_CATEGORY_LABELS,
  formatAnnouncementDate,
  getCategoryBadgeVariant
} from './announcementUtils'

interface AnnouncementsPageProps {
  currentUserId: string
  initialAnnouncementId?: string | null
  onClearInitialAnnouncement?: () => void
  onUnreadCountChanged?: () => void
}

const PAGE_SIZE = 20
const POLL_MS = 60_000

export function AnnouncementsPage({
  currentUserId,
  initialAnnouncementId,
  onClearInitialAnnouncement,
  onUnreadCountChanged
}: AnnouncementsPageProps): React.ReactElement {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  )
  const [category, setCategory] = useState<AnnouncementCategory | ''>('')
  const [unreadOnly, setUnreadOnly] = useState<boolean>(false)
  const [page, setPage] = useState<number>(1)

  const [items, setItems] = useState<VisibleAnnouncementListItem[]>([])
  const [total, setTotal] = useState<number>(0)
  const [loading, setLoading] = useState<boolean>(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [markingAll, setMarkingAll] = useState<boolean>(false)

  const [selectedItem, setSelectedItem] = useState<VisibleAnnouncementListItem | null>(null)
  const [unavailableMsg, setUnavailableMsg] = useState<string | null>(null)

  const listSeqRef = useRef(0)
  const detailSeqRef = useRef(0)
  const prevUserIdRef = useRef(currentUserId)

  const loadList = useCallback(async (): Promise<void> => {
    if (!isOnline || !window.api?.announcements?.list) return
    const seq = ++listSeqRef.current
    setLoading(true)
    setErrorMsg(null)
    try {
      const res = await window.api.announcements.list({
        page,
        pageSize: PAGE_SIZE,
        ...(category ? { category } : {}),
        unreadOnly
      })
      if (seq !== listSeqRef.current) return
      const maxPage = Math.max(1, Math.ceil(res.total / PAGE_SIZE))
      if (page > maxPage) {
        setPage(maxPage)
        return
      }
      setItems(res.items)
      setTotal(res.total)
    } catch (err) {
      if (seq !== listSeqRef.current) return
      setErrorMsg(getIpcErrorMessage(err, 'Failed to load announcements'))
    } finally {
      if (seq === listSeqRef.current) {
        setLoading(false)
      }
    }
  }, [isOnline, page, category, unreadOnly])

  const openDetail = useCallback(
    async (item: VisibleAnnouncementListItem): Promise<void> => {
      setUnavailableMsg(null)
      setSelectedItem(item)
      if (!item.is_read && isOnline && window.api?.announcements?.markRead) {
        try {
          await window.api.announcements.markRead(item.id)
          setSelectedItem((prev) => (prev && prev.id === item.id ? { ...prev, is_read: true } : prev))
          setItems((prev) =>
            prev.map((x) => (x.id === item.id ? { ...x, is_read: true } : x))
          )
          onUnreadCountChanged?.()
        } catch {
          // Non-fatal if markRead fails transiently
        }
      }
    },
    [isOnline, onUnreadCountChanged]
  )

  // Deep link / notification click support
  useEffect(() => {
    if (!initialAnnouncementId || !isOnline || !window.api?.announcements?.get) return
    const seq = ++detailSeqRef.current
    void window.api.announcements
      .get(initialAnnouncementId)
      .then((res) => {
        if (seq !== detailSeqRef.current) return
        setUnavailableMsg(null)
        void openDetail(res.announcement)
        onClearInitialAnnouncement?.()
      })
      .catch((err) => {
        if (seq !== detailSeqRef.current) return
        const msg = getIpcErrorMessage(err, '')
        if (msg.toLowerCase().includes('not found') || msg.includes('404')) {
          setSelectedItem(null)
          setUnavailableMsg('This announcement is no longer available.')
        } else {
          setErrorMsg(msg || 'Failed to load announcement')
        }
        onClearInitialAnnouncement?.()
      })
  }, [initialAnnouncementId, isOnline, openDetail, onClearInitialAnnouncement])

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

  // Reset on user change (not initial mount)
  useEffect(() => {
    if (prevUserIdRef.current === currentUserId) return
    prevUserIdRef.current = currentUserId
    listSeqRef.current += 1
    detailSeqRef.current += 1
    const t = setTimeout(() => {
      setSelectedItem(null)
      setUnavailableMsg(null)
      setPage(1)
    }, 0)
    return () => clearTimeout(t)
  }, [currentUserId])

  // Initial load + focus + socket + 60s refresh
  useEffect(() => {
    const t = setTimeout(() => {
      void loadList()
    }, 0)
    const onFocus = (): void => {
      void loadList()
    }
    window.addEventListener('focus', onFocus)
    const unsubChanged = window.api?.announcements?.onChanged?.(() => {
      void loadList()
    })
    const interval = setInterval(() => {
      void loadList()
    }, POLL_MS)
    return () => {
      clearTimeout(t)
      window.removeEventListener('focus', onFocus)
      unsubChanged?.()
      clearInterval(interval)
    }
  }, [loadList])

  const handleMarkAllRead = async (): Promise<void> => {
    if (!isOnline || markingAll || !window.api?.announcements?.markAllRead) return
    setMarkingAll(true)
    try {
      await window.api.announcements.markAllRead()
      setItems((prev) => prev.map((x) => ({ ...x, is_read: true })))
      if (selectedItem) {
        setSelectedItem({ ...selectedItem, is_read: true })
      }
      onUnreadCountChanged?.()
      if (unreadOnly) {
        void loadList()
      }
    } catch (err) {
      setErrorMsg(getIpcErrorMessage(err, 'Failed to mark all announcements as read'))
    } finally {
      setMarkingAll(false)
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  // Detail View
  if (selectedItem) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setSelectedItem(null)}
          >
            <ArrowLeft className="w-3.5 h-3.5 mr-1" />
            Back to announcements
          </Button>
        </div>

        <Card className="p-6 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {selectedItem.is_pinned && (
              <Badge variant="warning">
                <Pin className="w-3 h-3 mr-1" />
                Pinned
              </Badge>
            )}
            {selectedItem.is_important && <Badge variant="danger">Important</Badge>}
            <Badge variant={getCategoryBadgeVariant(selectedItem.category)}>
              {ANNOUNCEMENT_CATEGORY_LABELS[selectedItem.category]}
            </Badge>
          </div>

          <h1 className="text-xl font-semibold text-[var(--text-primary)]">
            {selectedItem.title}
          </h1>

          <div className="text-xs text-[var(--text-muted)]">
            Published {formatAnnouncementDate(selectedItem.publish_at)} · By{' '}
            {selectedItem.creator_name || 'Unknown'}
          </div>

          <div className="border-t border-[var(--border-subtle)] pt-4 text-sm text-[var(--text-secondary)] whitespace-pre-wrap leading-relaxed">
            {selectedItem.body}
          </div>
        </Card>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Megaphone className="w-5 h-5 text-[var(--accent-primary)]" />
          <h1 className="text-lg font-semibold text-[var(--text-primary)]">Announcements</h1>
        </div>
        <div className="flex items-center gap-3">
          <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)] cursor-pointer">
            <input
              type="checkbox"
              aria-label="Unread only"
              checked={unreadOnly}
              onChange={(e) => {
                setUnreadOnly(e.target.checked)
                setPage(1)
              }}
            />
            Unread only
          </label>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!isOnline || markingAll}
            onClick={() => void handleMarkAllRead()}
          >
            <CheckCheck className="w-3.5 h-3.5 mr-1" />
            Mark all as read
          </Button>
        </div>
      </div>

      {/* Offline Banner */}
      {!isOnline && (
        <Card className="p-3 flex items-center gap-2 text-xs text-[var(--color-warning)]">
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>You are offline. Reconnect to view company announcements.</span>
        </Card>
      )}

      {/* Unavailable Deep-Link Banner */}
      {unavailableMsg && (
        <Card className="p-3 flex items-center justify-between gap-3 text-xs text-[var(--text-secondary)]">
          <span>{unavailableMsg}</span>
          <button
            type="button"
            onClick={() => setUnavailableMsg(null)}
            className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            Dismiss
          </button>
        </Card>
      )}

      {/* Error State */}
      {errorMsg && (
        <Card className="p-4 flex items-center justify-between gap-3 text-xs text-[var(--color-danger)]">
          <span>{errorMsg}</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void loadList()}>
            Retry
          </Button>
        </Card>
      )}

      {/* Category Filter Chips */}
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Category filter">
        <button
          type="button"
          onClick={() => {
            setCategory('')
            setPage(1)
          }}
          className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
            category === ''
              ? 'bg-[var(--accent-primary)] text-white border-[var(--accent-primary)]'
              : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
          }`}
        >
          All
        </button>
        {ANNOUNCEMENT_CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => {
              setCategory(cat)
              setPage(1)
            }}
            className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
              category === cat
                ? 'bg-[var(--accent-primary)] text-white border-[var(--accent-primary)]'
                : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            {ANNOUNCEMENT_CATEGORY_LABELS[cat]}
          </button>
        ))}
      </div>

      {/* Announcements List */}
      <Card className="p-5 space-y-3">
        {loading && items.length === 0 ? (
          <div className="space-y-3" aria-label="Loading announcements">
            {[1, 2, 3].map((k) => (
              <div
                key={k}
                className="h-14 rounded bg-[var(--bg-surface)] animate-pulse border border-[var(--border-subtle)]"
              />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="text-xs text-[var(--text-muted)] py-8 text-center">
            {unreadOnly
              ? 'No unread announcements.'
              : category
                ? 'No announcements in this category.'
                : 'No announcements yet.'}
          </div>
        ) : (
          <ul className="divide-y divide-[var(--border-subtle)]">
            {items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => void openDetail(item)}
                  className="w-full text-left py-3 px-2 rounded hover:bg-[var(--bg-hover)] flex items-start gap-3 transition-colors cursor-pointer"
                >
                  <span
                    className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                      item.is_read ? 'bg-transparent' : 'bg-[var(--accent-primary)]'
                    }`}
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {item.is_pinned && (
                          <Pin className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-label="Pinned" />
                        )}
                        <span className="text-sm font-semibold text-[var(--text-primary)] truncate">
                          {item.title}
                        </span>
                      </div>
                      <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                        {formatAnnouncementDate(item.publish_at)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      {item.is_pinned && <Badge variant="warning">Pinned</Badge>}
                      {item.is_important && <Badge variant="danger">Important</Badge>}
                      <Badge variant={getCategoryBadgeVariant(item.category)}>
                        {ANNOUNCEMENT_CATEGORY_LABELS[item.category]}
                      </Badge>
                      <span className="text-[var(--text-muted)]">By {item.creator_name}</span>
                    </div>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}

        {total > PAGE_SIZE && (
          <div className="pt-3 flex items-center justify-between border-t border-[var(--border-subtle)] text-xs">
            <span className="text-[var(--text-muted)]">
              Page {page} of {totalPages} ({total} total)
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={page >= totalPages || loading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  )
}
