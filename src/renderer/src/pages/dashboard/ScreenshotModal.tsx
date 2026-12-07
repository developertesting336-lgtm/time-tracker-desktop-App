import React, { useState, useEffect, useRef, useCallback } from 'react'
import {
  Camera,
  Image as ImageIcon,
  X,
  RefreshCw,
  Trash2,
  AlertTriangle,
  Clock,
  Download,
  Maximize2
} from 'lucide-react'
import { Modal } from '../../components/ui/Modal'
import {
  createScreenshotAutoRefreshController,
  hasScreenshotListChanged,
  resolveNextSelectedScreenshotId,
  shouldFollowAfterManualSelect
} from './screenshotAutoRefresh'

export interface ScreenshotModalTarget {
  id: string
  name: string
  handle: string
  role?: string
}

export interface ScreenshotThumbnailItem {
  id: string
  url: string
  capturedAt: string
}

interface ScreenshotModalProps {
  user: ScreenshotModalTarget | null
  screenshots?: ScreenshotThumbnailItem[]
  onClose: () => void
}

function formatCapturedDateTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

function formatThumbnailTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit'
  })
}

export function ScreenshotModal({
  user,
  screenshots: initialScreenshots = [],
  onClose
}: ScreenshotModalProps): React.JSX.Element | null {
  const [screenshots, setScreenshots] = useState<ScreenshotThumbnailItem[]>(initialScreenshots)
  const [totalCount, setTotalCount] = useState<number>(initialScreenshots.length)
  const [maxPerUser, setMaxPerUser] = useState<number>(10)
  const [selectedId, setSelectedId] = useState<string | null>(initialScreenshots[0]?.id ?? null)
  const [loading, setLoading] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const [deletingAll, setDeletingAll] = useState(false)
  const [confirmDeleteOneId, setConfirmDeleteOneId] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const [fullscreenOpen, setFullscreenOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const isMountedRef = useRef(true)
  const retriedUrlIdsRef = useRef<Set<string>>(new Set())
  const thumbnailRefs = useRef<Map<string, HTMLDivElement>>(new Map())
  const userId = user?.id ?? null
  const activeUserIdRef = useRef<string | null>(userId)
  const requestSeqRef = useRef(0)
  const screenshotsRef = useRef<ScreenshotThumbnailItem[]>(screenshots)
  const totalCountRef = useRef<number>(totalCount)
  const isMutatingRef = useRef(false)
  const followingLatestRef = useRef(true)
  const fullscreenOpenRef = useRef(false)
  const selectedIdRef = useRef<string | null>(selectedId)
  const lastRefreshLogAtRef = useRef(0)

  useEffect(() => {
    activeUserIdRef.current = userId
  }, [userId])

  useEffect(() => {
    screenshotsRef.current = screenshots
  }, [screenshots])

  useEffect(() => {
    totalCountRef.current = totalCount
  }, [totalCount])

  useEffect(() => {
    isMutatingRef.current = Boolean(deletingId) || deletingAll || Boolean(downloadingId)
  }, [deletingId, deletingAll, downloadingId])

  useEffect(() => {
    fullscreenOpenRef.current = fullscreenOpen
  }, [fullscreenOpen])

  useEffect(() => {
    selectedIdRef.current = selectedId
  }, [selectedId])

  const fetchScreenshots = useCallback(
    async (
      preferredSelectedId?: string | null,
      options?: { silent?: boolean }
    ): Promise<boolean> => {
      const targetUserId = userId
      if (!targetUserId) return true
      const silent = Boolean(options?.silent)
      if (silent && isMutatingRef.current) return true

      const reqSeq = ++requestSeqRef.current
      const isStale = (): boolean =>
        !isMountedRef.current ||
        activeUserIdRef.current !== targetUserId ||
        requestSeqRef.current !== reqSeq

      if (!silent) {
        setLoading(true)
        retriedUrlIdsRef.current.clear()
      }

      try {
        const res = await window.api.screenshots.getScreenshots({
          user_id: targetUserId,
          limit: 20
        })
        if (isStale()) return true

        const rawList = res.items ?? res.screenshots ?? []
        const rawIds = rawList.map((shot: { id: string }) => shot.id)
        const nextTotal = typeof res.total === 'number' ? res.total : rawList.length
        const prevList = screenshotsRef.current
        const prevIds = prevList.map((s) => s.id)
        const changed = hasScreenshotListChanged(prevIds, totalCountRef.current, rawIds, nextTotal)

        if (silent) {
          const now = Date.now()
          if (changed || now - lastRefreshLogAtRef.current >= 60_000) {
            lastRefreshLogAtRef.current = now
            console.debug(
              `[ScreenshotModal] silent refresh: changed=${changed} count=${rawIds.length}/${nextTotal} newest=${rawIds[0] ?? 'none'}`
            )
          }
        }

        const existingUrls = new Map<string, string>()
        for (const s of prevList) {
          if (s.url) existingUrls.set(s.id, s.url)
        }

        const nextSelectedId = resolveNextSelectedScreenshotId({
          prevIds,
          nextIds: rawIds,
          prevSelectedId: selectedIdRef.current,
          followingLatest: followingLatestRef.current,
          fullscreenOpen: fullscreenOpenRef.current,
          isMutating: isMutatingRef.current,
          isSilent: silent,
          preferredSelectedId
        })

        // On silent background follow, preload the new selected screenshot's signed URL
        // before switching selection so the main preview does not flash empty.
        if (silent && changed && nextSelectedId && !existingUrls.has(nextSelectedId)) {
          try {
            const urlRes = await window.api.screenshots.getScreenshotUrl(nextSelectedId)
            if (isStale()) return true
            if (urlRes.url) {
              existingUrls.set(nextSelectedId, urlRes.url)
            }
          } catch {
            // ignore URL fetch error; fallback to normal URL fetch below
          }
        }

        if (!silent || changed) {
          setScreenshots(
            rawList.map((shot: { id: string; captured_at: string }) => ({
              id: shot.id,
              capturedAt: shot.captured_at,
              url: existingUrls.get(shot.id) ?? ''
            }))
          )
          setTotalCount(nextTotal)
          if (typeof res.max_per_user === 'number' && res.max_per_user > 0) {
            setMaxPerUser(res.max_per_user)
          }

          setSelectedId((prevSelected) =>
            resolveNextSelectedScreenshotId({
              prevIds,
              nextIds: rawIds,
              prevSelectedId: prevSelected,
              followingLatest: followingLatestRef.current,
              fullscreenOpen: fullscreenOpenRef.current,
              isMutating: isMutatingRef.current,
              isSilent: silent,
              preferredSelectedId
            })
          )
        }

        // Fetch signed URLs only for screenshots that don't already have one
        const missingUrlIds = rawIds.filter((id: string) => !existingUrls.has(id))

        await Promise.all(
          missingUrlIds.map(async (id: string) => {
            try {
              const urlRes = await window.api.screenshots.getScreenshotUrl(id)
              if (isStale()) return
              setScreenshots((prev) =>
                prev.map((s) => (s.id === id ? { ...s, url: urlRes.url } : s))
              )
            } catch {
              // ignore individual URL fetch errors
            }
          })
        )
        return true
      } catch (err) {
        if (!silent && !isStale()) {
          setError(err instanceof Error ? err.message : 'Failed to load screenshots.')
        }
        return false
      } finally {
        if (!silent && !isStale()) {
          setLoading(false)
        }
      }
    },
    [userId]
  )

  const handleImageError = useCallback(async (screenshotId: string): Promise<void> => {
    if (retriedUrlIdsRef.current.has(screenshotId)) return
    retriedUrlIdsRef.current.add(screenshotId)
    try {
      const urlRes = await window.api.screenshots.getScreenshotUrl(screenshotId)
      if (!isMountedRef.current || !urlRes.url) return
      setScreenshots((prev) =>
        prev.map((s) => (s.id === screenshotId ? { ...s, url: urlRes.url } : s))
      )
    } catch {
      // ignore retry failure
    }
  }, [])

  const handleCaptureScreenshot = async (): Promise<void> => {
    if (!userId || capturing || deletingAll || totalCount >= maxPerUser) return
    setCapturing(true)
    setError(null)
    try {
      const captureRes = await window.api.screenshots.capture(userId)
      await fetchScreenshots(captureRes?.screenshot_id ?? null)
    } catch (err) {
      if (isMountedRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to capture screenshot.')
      }
    } finally {
      if (isMountedRef.current) {
        setCapturing(false)
      }
    }
  }

  const handleConfirmDeleteAll = async (): Promise<void> => {
    if (!userId || deletingAll) return
    setDeletingAll(true)
    setConfirmDeleteOneId(null)
    setError(null)
    try {
      await window.api.screenshots.deleteAll(userId)
      setConfirmDeleteOpen(false)
      setFullscreenOpen(false)
      await fetchScreenshots()
    } catch (err) {
      if (isMountedRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to delete screenshots.')
        setConfirmDeleteOpen(false)
      }
      await fetchScreenshots()
    } finally {
      if (isMountedRef.current) {
        setDeletingAll(false)
      }
    }
  }

  const handleRequestDeleteOne = (screenshotId: string): void => {
    setConfirmDeleteOpen(false)
    setConfirmDeleteOneId(screenshotId)
  }

  const handleConfirmDeleteOne = async (): Promise<void> => {
    const targetId = confirmDeleteOneId
    if (!targetId || deletingId || deletingAll) return
    setDeletingId(targetId)
    setError(null)
    try {
      await window.api.screenshots.deleteOne(targetId)
      if (!isMountedRef.current) return

      setConfirmDeleteOneId(null)
      if (selectedId === targetId) {
        setFullscreenOpen(false)
        followingLatestRef.current = true
      }

      setScreenshots((prev) => {
        const deletedIndex = prev.findIndex((s) => s.id === targetId)
        const nextList = prev.filter((s) => s.id !== targetId)
        setSelectedId((prevSelected) => {
          if (prevSelected !== targetId) return prevSelected
          if (nextList.length === 0) return null
          const nextShot = nextList[deletedIndex] ?? nextList[deletedIndex - 1] ?? nextList[0]
          return nextShot?.id ?? null
        })
        return nextList
      })
      setTotalCount((prev) => Math.max(0, prev - 1))
    } catch (err) {
      if (isMountedRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to delete screenshot.')
        setConfirmDeleteOneId(null)
      }
    } finally {
      if (isMountedRef.current) {
        setDeletingId(null)
      }
    }
  }

  const handleDownloadOne = async (screenshotId: string): Promise<void> => {
    if (downloadingId) return
    setDownloadingId(screenshotId)
    setError(null)
    try {
      await window.api.screenshots.download(screenshotId)
    } catch (err) {
      if (isMountedRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to download screenshot.')
      }
    } finally {
      if (isMountedRef.current) {
        setDownloadingId(null)
      }
    }
  }

  // Fetch when modal opens for a user and auto-refresh silently every 15s + on focus/visibility
  useEffect(() => {
    if (!userId) return
    followingLatestRef.current = true
    setError(null)
    setConfirmDeleteOpen(false)
    setConfirmDeleteOneId(null)
    setFullscreenOpen(false)
    setSelectedId(null)
    void fetchScreenshots()

    const controller = createScreenshotAutoRefreshController({
      onRefresh: () => fetchScreenshots(null, { silent: true }),
      isHidden: () => typeof document !== 'undefined' && document.hidden
    })
    controller.start()

    const handleFocusOrVisible = (): void => {
      if (typeof document !== 'undefined' && document.hidden) return
      controller.triggerNow()
    }

    window.addEventListener('focus', handleFocusOrVisible)
    document.addEventListener('visibilitychange', handleFocusOrVisible)

    return () => {
      requestSeqRef.current += 1
      controller.stop()
      window.removeEventListener('focus', handleFocusOrVisible)
      document.removeEventListener('visibilitychange', handleFocusOrVisible)
    }
  }, [userId, fetchScreenshots])

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  // Scroll newly selected thumbnail into view horizontally
  useEffect(() => {
    if (!selectedId) return
    const el = thumbnailRefs.current.get(selectedId)
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' })
    }
  }, [selectedId])

  // Close fullscreen overlay on Escape before Modal's Escape handler runs
  useEffect(() => {
    if (!fullscreenOpen) return
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setFullscreenOpen(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown, true)
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [fullscreenOpen])

  if (!user) return null

  const atLimit = totalCount >= maxPerUser
  const handleSelectThumbnail = (shotId: string): void => {
    const newestId = screenshots[0]?.id ?? null
    followingLatestRef.current = shouldFollowAfterManualSelect(shotId, newestId)
    setSelectedId(shotId)
  }

  const selectedShot = screenshots.find((s) => s.id === selectedId) ?? screenshots[0] ?? null
  const confirmDeleteOneIndex = confirmDeleteOneId
    ? screenshots.findIndex((s) => s.id === confirmDeleteOneId)
    : -1
  const confirmDeleteOneShot =
    confirmDeleteOneId && confirmDeleteOneIndex >= 0 ? screenshots[confirmDeleteOneIndex] : null

  return (
    <Modal
      open={true}
      onClose={onClose}
      ariaLabel={`Screen Surveillance for ${user.name}`}
      maxWidthClass="max-w-4xl"
    >
      <div className="flex flex-col max-h-[90vh]">
        {/* A) Header row */}
        <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-[var(--radius-sm)] bg-[var(--color-success-bg)] text-[var(--color-success)] border border-[var(--color-success)]/30 flex items-center justify-center shrink-0">
              <Camera className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-[var(--text-primary)] leading-tight">
                Screen Surveillance
              </h2>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5 truncate">
                Desktop view for {user.name}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-[var(--radius-full)] bg-[var(--bg-muted)] text-[var(--text-secondary)] border border-[var(--border-subtle)] text-xs font-medium">
              {user.role ? `${user.handle} (${user.role.toUpperCase()})` : user.handle}
            </span>
            <span
              className={`px-2.5 py-0.5 rounded-[var(--radius-full)] border text-xs font-medium tabular-nums ${
                atLimit
                  ? 'bg-[var(--color-warning-bg)] text-[var(--color-warning)] border-[var(--color-warning)]/30'
                  : 'bg-[var(--color-success-bg)] text-[var(--color-success)] border-[var(--color-success)]/30'
              }`}
            >
              {totalCount} / {maxPerUser} Saved in DB{atLimit ? ' (Full)' : ''}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleCaptureScreenshot()}
              disabled={capturing || deletingAll || Boolean(deletingId) || atLimit}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius-sm)] text-xs font-semibold transition-colors ${
                capturing || deletingAll || Boolean(deletingId) || atLimit
                  ? 'bg-[var(--border-strong)] text-[var(--text-muted)] cursor-not-allowed opacity-70'
                  : 'bg-[var(--color-success)] text-white cursor-pointer hover:bg-[var(--color-success)]/90'
              }`}
            >
              {capturing ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Camera className="w-3.5 h-3.5" />
              )}
              <span>{capturing ? 'Capturing…' : 'Take Screenshot'}</span>
            </button>
            {atLimit && (
              <button
                type="button"
                onClick={() => {
                  setConfirmDeleteOneId(null)
                  setConfirmDeleteOpen(true)
                }}
                disabled={deletingAll || capturing || Boolean(deletingId)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius-sm)] text-xs font-semibold bg-[var(--color-danger-bg)] text-[var(--color-danger)] border border-[var(--color-danger)]/30 hover:bg-[var(--color-danger)]/20 cursor-pointer transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void fetchScreenshots()}
              disabled={loading || capturing || deletingAll || Boolean(deletingId)}
              aria-label="Refresh screenshots"
              className="p-1.5 rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="p-1.5 rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Delete All Confirmation Banner */}
        {confirmDeleteOpen && (
          <div className="mx-5 mt-4 p-3.5 rounded-[var(--radius-md)] border border-[var(--color-danger)]/40 bg-[var(--color-danger-bg)] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs text-[var(--text-primary)]">
              <AlertTriangle className="w-4 h-4 text-[var(--color-danger)] shrink-0" />
              <span>
                Delete all {totalCount} screenshots for <strong>{user.handle}</strong>? This
                cannot be undone.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(false)}
                disabled={deletingAll}
                className="px-3 py-1.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteAll()}
                disabled={deletingAll}
                className="px-3 py-1.5 rounded-[var(--radius-sm)] bg-[var(--color-danger)] text-white text-xs font-semibold hover:opacity-90 cursor-pointer disabled:opacity-60"
              >
                {deletingAll ? 'Deleting…' : 'Confirm Delete All'}
              </button>
            </div>
          </div>
        )}

        {/* Delete Single Screenshot Confirmation Banner */}
        {confirmDeleteOneShot && (
          <div className="mx-5 mt-4 p-3.5 rounded-[var(--radius-md)] border border-[var(--color-danger)]/40 bg-[var(--color-danger-bg)] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs text-[var(--text-primary)]">
              <AlertTriangle className="w-4 h-4 text-[var(--color-danger)] shrink-0" />
              <span>
                Delete screenshot <strong>#{confirmDeleteOneIndex + 1}</strong> (captured{' '}
                {formatCapturedDateTime(confirmDeleteOneShot.capturedAt)})? This cannot be undone.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmDeleteOneId(null)}
                disabled={Boolean(deletingId)}
                className="px-3 py-1.5 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteOne()}
                disabled={Boolean(deletingId)}
                className="px-3 py-1.5 rounded-[var(--radius-sm)] bg-[var(--color-danger)] text-white text-xs font-semibold hover:opacity-90 cursor-pointer disabled:opacity-60"
              >
                {deletingId ? 'Deleting…' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        )}

        {error && (
          <div className="mx-5 mt-4 px-3 py-2 rounded-[var(--radius-sm)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-xs text-[var(--color-danger)]">
            {error}
          </div>
        )}

        {/* Modal Body */}
        <div className="p-5 space-y-4 overflow-y-auto">
          {screenshots.length === 0 ? (
            <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-app)] p-10 min-h-[300px] flex flex-col items-center justify-center text-center space-y-3">
              <div className="w-12 h-12 rounded-[var(--radius-full)] bg-[var(--bg-muted)] text-[var(--text-secondary)] flex items-center justify-center">
                <ImageIcon className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                  No screenshots yet
                </h3>
                <p className="text-xs text-[var(--text-secondary)] max-w-sm">
                  No screenshots yet. Click Take Screenshot to capture {user.name}&apos;s active
                  display.
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* B) Main large preview */}
              {selectedShot && (
                <div className="relative rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-app)] overflow-hidden h-[320px] sm:h-[380px] flex items-center justify-center">
                  {selectedShot.url ? (
                    <img
                      src={selectedShot.url}
                      alt={`Screenshot captured ${formatCapturedDateTime(selectedShot.capturedAt)}`}
                      onError={() => void handleImageError(selectedShot.id)}
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <div className="flex items-center justify-center">
                      <RefreshCw className="w-6 h-6 text-[var(--text-muted)] animate-spin" />
                    </div>
                  )}

                  {/* Bottom-left caption pill */}
                  <div className="absolute bottom-3 left-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius-full)] bg-black/75 backdrop-blur-sm border border-white/10 text-xs text-white/95 pointer-events-none">
                    <Clock className="w-3.5 h-3.5 text-[var(--color-success)] shrink-0" />
                    <span>Captured {formatCapturedDateTime(selectedShot.capturedAt)}</span>
                  </div>

                  {/* Bottom-right action buttons */}
                  <div className="absolute bottom-3 right-3 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleDownloadOne(selectedShot.id)}
                      disabled={Boolean(downloadingId) || Boolean(deletingId) || deletingAll}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[var(--radius-sm)] bg-black/75 hover:bg-black/90 backdrop-blur-sm border border-white/15 text-xs font-medium text-white cursor-pointer transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                      {downloadingId === selectedShot.id ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {downloadingId === selectedShot.id ? 'Downloading…' : 'Download'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleRequestDeleteOne(selectedShot.id)}
                      disabled={Boolean(deletingId) || deletingAll}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[var(--radius-sm)] bg-[var(--color-danger)]/90 hover:bg-[var(--color-danger)] backdrop-blur-sm border border-[var(--color-danger)] text-xs font-medium text-white cursor-pointer transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{deletingId === selectedShot.id ? 'Deleting…' : 'Delete'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setFullscreenOpen(true)}
                      disabled={!selectedShot.url}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[var(--radius-sm)] bg-black/75 hover:bg-black/90 backdrop-blur-sm border border-white/15 text-xs font-medium text-white cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                      <span>Fullscreen</span>
                    </button>
                  </div>
                </div>
              )}

              {/* C) Thumbnail strip */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                    ALL SAVED SCREENSHOTS ({totalCount} OF {maxPerUser} IN DB)
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    Click thumbnail to view • Click trash icon to delete
                  </span>
                </div>

                <div className="flex flex-nowrap gap-3 overflow-x-auto overflow-y-hidden pb-2 screenshot-strip-scroll">
                  {screenshots.map((shot, index) => {
                    const isSelected = selectedShot?.id === shot.id
                    const isDeletingThis = deletingId === shot.id
                    return (
                      <div
                        key={shot.id}
                        ref={(el) => {
                          if (el) {
                            thumbnailRefs.current.set(shot.id, el)
                          } else {
                            thumbnailRefs.current.delete(shot.id)
                          }
                        }}
                        role="button"
                        tabIndex={0}
                        onClick={() => handleSelectThumbnail(shot.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            handleSelectThumbnail(shot.id)
                          }
                        }}
                        className={`relative group flex-shrink-0 w-40 h-24 rounded-[var(--radius-sm)] bg-[var(--bg-app)] overflow-hidden cursor-pointer transition-all ${
                          isSelected
                            ? 'border-2 border-[var(--color-success)] ring-2 ring-[var(--color-success)]/30'
                            : 'border border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                        }`}
                      >
                        {shot.url ? (
                          <img
                            src={shot.url}
                            alt={`Screenshot #${index + 1} at ${shot.capturedAt}`}
                            onError={() => void handleImageError(shot.id)}
                            className="w-full h-full object-cover rounded-[var(--radius-sm)]"
                          />
                        ) : (
                          <div className="w-full h-full bg-[var(--bg-muted)] flex items-center justify-center">
                            <RefreshCw className="w-4 h-4 text-[var(--text-muted)] animate-spin" />
                          </div>
                        )}

                        {/* Top-left #N badge */}
                        <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-semibold text-white tabular-nums pointer-events-none">
                          #{index + 1}
                        </span>

                        {/* Top-right hover-only delete button */}
                        <button
                          type="button"
                          aria-label={`Delete screenshot #${index + 1}`}
                          onClick={(e) => {
                            e.stopPropagation()
                            handleRequestDeleteOne(shot.id)
                          }}
                          disabled={Boolean(deletingId) || deletingAll}
                          className="absolute top-1.5 right-1.5 p-1 rounded bg-[var(--color-danger)]/90 hover:bg-[var(--color-danger)] text-white opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>

                        {/* Bottom-right time badge */}
                        <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-medium text-white/90 tabular-nums pointer-events-none">
                          {formatThumbnailTime(shot.capturedAt)}
                        </span>

                        {/* Deleting overlay */}
                        {isDeletingThis && (
                          <div className="absolute inset-0 bg-black/65 flex items-center justify-center">
                            <RefreshCw className="w-4 h-4 text-white animate-spin" />
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Fullscreen overlay */}
      {fullscreenOpen && selectedShot?.url && (
        <div
          className="fixed inset-0 z-[60] bg-black/95 flex items-center justify-center p-6"
          onClick={() => setFullscreenOpen(false)}
        >
          <button
            type="button"
            aria-label="Close fullscreen"
            onClick={(e) => {
              e.stopPropagation()
              setFullscreenOpen(false)
            }}
            className="absolute top-4 right-4 p-2 rounded-[var(--radius-full)] bg-white/10 hover:bg-white/20 text-white cursor-pointer transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={selectedShot.url}
            alt={`Fullscreen screenshot captured ${formatCapturedDateTime(selectedShot.capturedAt)}`}
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-full object-contain rounded-[var(--radius-sm)]"
          />
        </div>
      )}
    </Modal>
  )
}
