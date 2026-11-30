import React from 'react'
import { Camera, Image as ImageIcon, X } from 'lucide-react'
import { Modal } from '../../components/ui/Modal'

export interface ScreenshotModalTarget {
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

const DISABLED_TOOLTIP = "Screenshot capture isn't enabled yet"

export function ScreenshotModal({
  user,
  screenshots = [],
  onClose
}: ScreenshotModalProps): React.JSX.Element {
  const savedCountLabel = screenshots.length > 0 ? `${screenshots.length} saved` : '0 saved'

  return (
    <Modal
      open={Boolean(user)}
      onClose={onClose}
      ariaLabel={user ? `Live Screen Monitoring for ${user.name}` : 'Live Screen Monitoring'}
      maxWidthClass="max-w-3xl"
    >
      {user ? (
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
                    {savedCountLabel}
                  </span>
                </div>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5 truncate">
                  Desktop screen archive &amp; live capture for {user.name}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled
                title={DISABLED_TOOLTIP}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius-sm)] text-xs font-semibold bg-[var(--color-success)] text-white opacity-50 cursor-not-allowed"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Take Screenshot</span>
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
                    No desktop screenshots are currently saved in the database for {user.handle}.
                  </p>
                </div>
                <button
                  type="button"
                  disabled
                  title={DISABLED_TOOLTIP}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[var(--radius-sm)] text-xs font-semibold bg-[var(--color-success)] text-white opacity-50 cursor-not-allowed mt-1"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Take Screenshot Now</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {screenshots.map((shot) => (
                  <div
                    key={shot.id}
                    className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-app)] overflow-hidden"
                  >
                    <img
                      src={shot.url}
                      alt={`Screenshot at ${shot.capturedAt}`}
                      className="w-full h-40 object-cover"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </Modal>
  )
}
