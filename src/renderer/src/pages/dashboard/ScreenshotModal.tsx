import React, { useState, useEffect, useRef, useCallback } from 'react'
import { Camera, Image as ImageIcon, X, RefreshCw } from 'lucide-react'
import { Modal } from '../../components/ui/Modal'

export interface ScreenshotModalTarget {
  id: string
  name: string
  handle: string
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

const POLL_INTERVAL_MS = 5000

export function ScreenshotModal({
  user,
  screenshots: initialScreenshots = [],
  onClose
}: ScreenshotModalProps): React.JSX.Element | null {
  const [screenshots, setScreenshots] = useState<ScreenshotThumbnailItem[]>(initialScreenshots)
  const [error, setError] = useState<string | null>(null)
  const [requesting, setRequesting] = useState(false)
  const pollTimerRef = useRef<NodeJS.Timeout | null>(null)
  const isMountedRef = useRef(true)

  const fetchScreenshots = useCallback(async (): Promise<void> => {
    if (!user) return
    try {
      const res = await window.api.screenshots.getScreenshots({
        user_id: user.id,
        limit: 20
      })
      const items = (res.screenshots || []).map((shot: { id: string; captured_at: string }) => ({
        id: shot.id,
        capturedAt: shot.captured_at,
        url: ''
      }))
      setScreenshots(items)

      // Fetch signed URLs for each screenshot
      await Promise.all(
        items.map(async (item) => {
          try {
            const urlRes = await window.api.screenshots.getScreenshotUrl(item.id)
            setScreenshots((prev) =>
              prev.map((s) => (s.id === item.id ? { ...s, url: urlRes.url } : s))
            )
          } catch {
            // ignore individual URL fetch errors
          }
        })
      )
    } catch (err) {
      if (isMountedRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to load screenshots.')
      }
    }
  }, [user])

  const handleRequestScreenshot = async (): Promise<void> => {
    if (!user || requesting) return
    setRequesting(true)
    setError(null)
    try {
      await window.api.screenshots.requestScreenshot(user.id)
      setTimeout(() => {
        void fetchScreenshots()
      }, 2000)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to request screenshot.')
    } finally {
      setRequesting(false)
    }
  }

  // Poll for new screenshots every 5 seconds
  useEffect(() => {
    if (!user) return
    pollTimerRef.current = setInterval(() => {
      void fetchScreenshots()
    }, POLL_INTERVAL_MS)
    void (async () => {
      await fetchScreenshots()
    })()
    return () => {
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current)
      }
    }
  }, [user, fetchScreenshots])

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current)
      }
    }
  }, [])

  if (!user) return null

  return (
    <Modal
      open={true}
      onClose={onClose}
      ariaLabel={`Live Screen Monitoring for ${user.name}`}
      maxWidthClass="max-w-3xl"
    >
      <div>
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-[var(--radius-sm)] bg-[var(--color-success-bg)] text-[var(--color-success)] border border-[var(--color-success)]/30 flex items-center justify-center shrink-0">
              <Camera className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Live Screen Monitoring
                </h2>
                <span className="px-2 py-0.5 rounded-[var(--radius-full)] bg-[var(--bg-muted)] text-[var(--text-secondary)] border border-[var(--border-subtle)] text-xs font-medium">
                  {user.handle}
                </span>
                <span className="px-2 py-0.5 rounded-[var(--radius-full)] bg-[var(--color-success-bg)] text-[var(--color-success)] border border-[var(--color-success)]/30 text-xs font-medium tabular-nums">
                  {screenshots.length} saved
                </span>
              </div>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5 truncate">
                Desktop screen archive &amp; live capture for {user.name}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {error && (
              <span className="px-2 py-0.5 rounded-[var(--radius-full)] bg-[var(--color-danger-bg)] text-[var(--color-danger)] border border-[var(--color-danger)]/30 text-[10px] font-bold uppercase tracking-wider shrink-0">
                Error
              </span>
            )}
            <button
              type="button"
              onClick={handleRequestScreenshot}
              disabled={requesting}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius-sm)] text-xs font-semibold transition-colors ${
                requesting
                  ? 'bg-[var(--border-strong)] text-[var(--text-muted)] cursor-not-allowed opacity-70'
                  : 'bg-[var(--color-success)] text-white cursor-pointer hover:bg-[var(--color-success)]/90'
              }`}
            >
              {requesting ? (
                <RefreshCw className="w-3 h-3 animate-spin" />
              ) : (
                <Camera className="w-3.5 h-3.5" />
              )}
              <span>{requesting ? 'Requesting…' : 'Take Screenshot'}</span>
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

        {/* Modal Body */}
        <div className="p-5">
          {screenshots.length === 0 ? (
            <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-app)] p-10 min-h-[260px] flex flex-col items-center justify-center text-center space-y-3">
              <div className="w-12 h-12 rounded-[var(--radius-full)] bg-[var(--bg-muted)] text-[var(--text-secondary)] flex items-center justify-center">
                <ImageIcon className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                  No Screenshots Stored Yet
                </h3>
                <p className="text-xs text-[var(--text-secondary)] max-w-sm">
                  Click &quot;Take Screenshot&quot; to request a capture. Screenshots appear here
                  once the user&apos;s app uploads them.
                </p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {screenshots.map((shot) => (
                <div
                  key={shot.id}
                  className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-app)] overflow-hidden"
                >
                  {shot.url ? (
                    <img
                      src={shot.url}
                      alt={`Screenshot at ${shot.capturedAt}`}
                      className="w-full h-40 object-cover"
                    />
                  ) : (
                    <div className="w-full h-40 bg-[var(--bg-muted)] flex items-center justify-center">
                      <RefreshCw className="w-5 h-5 text-[var(--text-muted)] animate-spin" />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}
