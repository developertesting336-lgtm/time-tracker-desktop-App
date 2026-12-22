// src/renderer/src/pages/announcements/AnnouncementsPage.tsx
// Reader Announcements page (all roles): newest-first list, unread filter, detail view, attachments, read tracking.

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, CheckCheck, Download, Megaphone, Paperclip, Search, WifiOff, X } from 'lucide-react'
import type {
  AnnouncementAttachmentItem,
  VisibleAnnouncementListItem
} from '../../../../preload/index'
import { getIpcErrorMessage } from '../../../../shared/ipcErrorUtils'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Pagination } from '../../components/ui/Pagination'
import { useDebouncedValue } from '../dashboard/teamUtils'
import { formatAnnouncementDate, formatAttachmentSize, isImageAttachment } from './announcementUtils'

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
  const [unreadOnly, setUnreadOnly] = useState<boolean>(false)
  const [searchInput, setSearchInput] = useState<string>('')
  const debouncedSearch = useDebouncedValue(searchInput, 250)
  const trimmedSearch = debouncedSearch.trim()
  const [page, setPage] = useState<number>(1)

  const [items, setItems] = useState<VisibleAnnouncementListItem[]>([])
  const [total, setTotal] = useState<number>(0)
  const [loading, setLoading] = useState<boolean>(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [markingAll, setMarkingAll] = useState<boolean>(false)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)

  const [selectedItem, setSelectedItem] = useState<VisibleAnnouncementListItem | null>(null)
  const [unavailableMsg, setUnavailableMsg] = useState<string | null>(null)
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({})
  const [imageRetryCount, setImageRetryCount] = useState<Record<string, number>>({})
  const [imageFailed, setImageFailed] = useState<Record<string, boolean>>({})
  const [lightboxImage, setLightboxImage] = useState<{ url: string; name: string } | null>(null)

  const listSeqRef = useRef(0)
  const detailSeqRef = useRef(0)
  const imageSeqRef = useRef(0)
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
        unreadOnly,
        ...(trimmedSearch ? { search: trimmedSearch } : {})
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
  }, [isOnline, page, unreadOnly, trimmedSearch])

  const openDetail = useCallback(
    async (item: VisibleAnnouncementListItem): Promise<void> => {
      setUnavailableMsg(null)
      setImageUrls({})
      setImageRetryCount({})
      setImageFailed({})
      setLightboxImage(null)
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

  const handleDownloadAttachment = async (
    announcementId: string,
    attachment: AnnouncementAttachmentItem
  ): Promise<void> => {
    if (!isOnline || !window.api?.announcements?.getAttachmentUrl) return
    setDownloadingId(attachment.id)
    setErrorMsg(null)
    try {
      const res = await window.api.announcements.getAttachmentUrl(announcementId, attachment.id)
      if (res.url && typeof window.open === 'function') {
        window.open(res.url, '_blank', 'noopener,noreferrer')
      }
    } catch (err) {
      setErrorMsg(getIpcErrorMessage(err, 'Failed to open attachment'))
    } finally {
      setDownloadingId(null)
    }
  }

  // Lazy-fetch signed URLs for image attachments only when detail view is open (never persisted)
  const selectedItemId = selectedItem?.id ?? null
  const selectedItemAttachments = selectedItem?.attachments

  useEffect(() => {
    const seq = ++imageSeqRef.current
    if (!selectedItemId || !selectedItemAttachments || !isOnline || !window.api?.announcements?.getAttachmentUrl) {
      return
    }
    const imageAtts = selectedItemAttachments.filter((att) => isImageAttachment(att))
    if (imageAtts.length === 0) return

    for (const att of imageAtts) {
      void window.api.announcements
        .getAttachmentUrl(selectedItemId, att.id)
        .then((res) => {
          if (seq !== imageSeqRef.current) return
          if (res.url) {
            setImageUrls((prev) => ({ ...prev, [att.id]: res.url }))
          } else {
            setImageFailed((prev) => ({ ...prev, [att.id]: true }))
          }
        })
        .catch(() => {
          if (seq !== imageSeqRef.current) return
          setImageFailed((prev) => ({ ...prev, [att.id]: true }))
        })
    }
  }, [selectedItemId, selectedItemAttachments, isOnline])

  // Escape closes image lightbox modal
  useEffect(() => {
    if (!lightboxImage) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setLightboxImage(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [lightboxImage])

  const handleImageLoadError = async (
    announcementId: string,
    att: AnnouncementAttachmentItem
  ): Promise<void> => {
    const retries = imageRetryCount[att.id] ?? 0
    if (retries >= 1 || !isOnline || !window.api?.announcements?.getAttachmentUrl) {
      setImageFailed((prev) => ({ ...prev, [att.id]: true }))
      return
    }
    setImageRetryCount((prev) => ({ ...prev, [att.id]: retries + 1 }))
    const seq = imageSeqRef.current
    try {
      const res = await window.api.announcements.getAttachmentUrl(announcementId, att.id)
      if (seq !== imageSeqRef.current) return
      if (res.url) {
        setImageUrls((prev) => ({ ...prev, [att.id]: res.url }))
      } else {
        setImageFailed((prev) => ({ ...prev, [att.id]: true }))
      }
    } catch {
      if (seq !== imageSeqRef.current) return
      setImageFailed((prev) => ({ ...prev, [att.id]: true }))
    }
  }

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
        setUnavailableMsg(getIpcErrorMessage(err, 'This announcement is no longer available.'))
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

  // Reset on user change / logout
  useEffect(() => {
    if (prevUserIdRef.current !== currentUserId) {
      prevUserIdRef.current = currentUserId
      listSeqRef.current += 1
      detailSeqRef.current += 1
      const t = setTimeout(() => {
        setItems([])
        setTotal(0)
        setSelectedItem(null)
        setPage(1)
        setUnreadOnly(false)
        setSearchInput('')
        setErrorMsg(null)
        setUnavailableMsg(null)
      }, 0)
      return () => clearTimeout(t)
    }
    return undefined
  }, [currentUserId])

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
    setErrorMsg(null)
    try {
      await window.api.announcements.markAllRead()
      setItems((prev) => prev.map((x) => ({ ...x, is_read: true })))
      setSelectedItem((prev) => (prev ? { ...prev, is_read: true } : prev))
      onUnreadCountChanged?.()
      if (unreadOnly) {
        void loadList()
      }
    } catch (err) {
      setErrorMsg(getIpcErrorMessage(err, 'Failed to mark all as read'))
    } finally {
      setMarkingAll(false)
    }
  }

  if (selectedItem) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => {
              imageSeqRef.current += 1
              setSelectedItem(null)
              setImageUrls({})
              setImageRetryCount({})
              setImageFailed({})
              setLightboxImage(null)
            }}
          >
            <ArrowLeft className="w-3.5 h-3.5 mr-1" />
            Back to announcements
          </Button>
        </div>

        <Card className="p-6 space-y-4">
          <h1 className="text-lg font-semibold text-[var(--text-primary)]">{selectedItem.title}</h1>
          <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-muted)]">
            <span>Posted by {selectedItem.creator_name}</span>
            <span>·</span>
            <span>{formatAnnouncementDate(selectedItem.created_at)}</span>
          </div>
          <div className="border-t border-[var(--border-subtle)] pt-4 text-sm text-[var(--text-secondary)] whitespace-pre-wrap leading-relaxed">
            {selectedItem.body}
          </div>
          {selectedItem.attachments.length > 0 && (
            <div className="border-t border-[var(--border-subtle)] pt-4 space-y-3">
              <div className="text-xs font-medium text-[var(--text-secondary)] flex items-center gap-1.5">
                <Paperclip className="w-3.5 h-3.5" />
                Attachments ({selectedItem.attachments.length})
              </div>
              <div className="space-y-3">
                {selectedItem.attachments.map((att) => {
                  const isImg = isImageAttachment(att)
                  const imgUrl = imageUrls[att.id]
                  const failed = Boolean(imageFailed[att.id])
                  if (isImg && imgUrl && !failed) {
                    return (
                      <div key={att.id} className="space-y-1.5">
                        <button
                          type="button"
                          onClick={() => setLightboxImage({ url: imgUrl, name: att.file_name })}
                          aria-label={`View ${att.file_name}`}
                          className="block rounded-[var(--radius-sm)] overflow-hidden border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] transition-colors cursor-pointer"
                        >
                          <img
                            src={imgUrl}
                            alt={att.file_name}
                            onError={() => void handleImageLoadError(selectedItem.id, att)}
                            className="max-h-[300px] w-auto object-contain rounded-[var(--radius-sm)]"
                          />
                        </button>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {att.file_name} ({formatAttachmentSize(att.size_bytes)})
                        </div>
                      </div>
                    )
                  }

                  return (
                    <div key={att.id} className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!isOnline || downloadingId === att.id}
                        onClick={() => void handleDownloadAttachment(selectedItem.id, att)}
                        className="inline-flex items-center gap-2 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-50 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                        <span>{att.file_name}</span>
                        <span className="text-[11px] text-[var(--text-muted)]">
                          ({formatAttachmentSize(att.size_bytes)})
                        </span>
                      </button>
                      {isImg && failed && (
                        <span className="text-[11px] text-[var(--text-muted)]">
                          preview unavailable
                        </span>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </Card>

        {lightboxImage && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={lightboxImage.name}
            onClick={() => setLightboxImage(null)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative max-w-[90vw] max-h-[90vh] flex flex-col items-center gap-2"
            >
              <button
                type="button"
                aria-label="Close image preview"
                onClick={() => setLightboxImage(null)}
                className="self-end rounded-full bg-[var(--bg-surface)] p-1.5 text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
              <img
                src={lightboxImage.url}
                alt={lightboxImage.name}
                className="max-h-[80vh] max-w-[90vw] object-contain rounded-[var(--radius-md)]"
              />
              <div className="text-xs text-white/80">{lightboxImage.name}</div>
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Megaphone className="w-5 h-5 text-[var(--accent-primary)]" />
          <h1 className="text-lg font-semibold text-[var(--text-primary)]">Announcements</h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              aria-label="Search announcements"
              value={searchInput}
              maxLength={100}
              onChange={(e) => {
                setSearchInput(e.target.value)
                setPage(1)
              }}
              placeholder="Search announcements..."
              className="h-8 w-48 sm:w-60 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] pl-8 pr-7 text-xs text-[var(--text-primary)]"
            />
            {searchInput && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setSearchInput('')
                  setPage(1)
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
              onChange={(e) => {
                setUnreadOnly(e.target.checked)
                setPage(1)
              }}
            />
            Unread only
          </label>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={!isOnline || markingAll}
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
          <span>Offline: Announcements require an internet connection.</span>
        </div>
      )}

      {unavailableMsg && (
        <div className="rounded-[var(--radius-sm)] border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
          {unavailableMsg}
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

      <Card className="p-4 space-y-4">
        {loading && items.length === 0 ? (
          <div className="space-y-2" aria-label="Loading announcements">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-14 rounded-[var(--radius-sm)] bg-[var(--bg-surface)] animate-pulse"
              />
            ))}
          </div>
        ) : items.length === 0 ? (
          <p className="py-8 text-center text-xs text-[var(--text-secondary)]">
            {trimmedSearch ? `No results for "${trimmedSearch}".` : 'No announcements found.'}
          </p>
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
                    aria-label={item.is_read ? undefined : 'Unread'}
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-[var(--text-primary)]">
                        {item.title}
                      </span>
                      <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                        {formatAnnouncementDate(item.created_at)}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--text-secondary)] line-clamp-2 whitespace-pre-wrap">
                      {item.body}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                      <span>By {item.creator_name}</span>
                      {item.attachments.length > 0 && (
                        <>
                          <span>·</span>
                          <span className="inline-flex items-center gap-1">
                            <Paperclip className="w-3 h-3" />
                            {item.attachments.length} attachment{item.attachments.length > 1 ? 's' : ''}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}

        <Pagination
          total={total}
          limit={PAGE_SIZE}
          offset={(page - 1) * PAGE_SIZE}
          onPageChange={(nextOffset) => setPage(Math.floor(nextOffset / PAGE_SIZE) + 1)}
          disabled={loading}
        />
      </Card>
    </div>
  )
}
