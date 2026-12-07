import React, { useEffect, useRef, useState } from 'react'
import { Clock, BarChart2, X, AlertCircle, ArrowLeft, ChevronRight } from 'lucide-react'
import { UserActivitySegmentItem, UserDetailsResponse, UserSessionItem } from '../../../../preload'
import { formatDuration, getSessionDurationDisplay } from '../../../../shared/timeUtils'
import { Modal } from '../../components/ui/Modal'
import { Button } from '../../components/ui/Button'

export interface UserDetailsTarget {
  id: string | null
  name: string
  handle: string
  role: string
}

interface UserDetailsModalProps {
  user: UserDetailsTarget | null
  onClose: () => void
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'U'
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase()
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
}

const tickSubscribers = new Set<(nowMs: number) => void>()
let sharedTickInterval: ReturnType<typeof setInterval> | null = null

function subscribeOneSecondTick(listener: (nowMs: number) => void): () => void {
  tickSubscribers.add(listener)
  if (sharedTickInterval === null) {
    sharedTickInterval = setInterval(() => {
      const now = Date.now()
      for (const cb of tickSubscribers) {
        cb(now)
      }
    }, 1000)
  }
  return () => {
    tickSubscribers.delete(listener)
    if (tickSubscribers.size === 0 && sharedTickInterval !== null) {
      clearInterval(sharedTickInterval)
      sharedTickInterval = null
    }
  }
}

function SessionStatusBadge({ status }: { status: string }): React.JSX.Element {
  return (
    <span
      className={`px-2 py-0.5 rounded-[var(--radius-sm)] text-[11px] font-medium border ${
        status === 'running'
          ? 'bg-[var(--color-success-bg)] text-[var(--color-success)] border-[var(--color-success)]/30'
          : status === 'paused'
            ? 'bg-[var(--color-warning-bg)] text-[var(--color-warning)] border-[var(--color-warning)]/30'
            : 'bg-[var(--bg-muted)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
      }`}
    >
      {status}
    </span>
  )
}

function RunningDurationCell({ session }: { session: UserSessionItem }): React.JSX.Element {
  const [nowMs, setNowMs] = useState(() => Date.now())
  const initialDisplay = getSessionDurationDisplay(session, nowMs)
  const shouldTick = initialDisplay.isLiveTicking

  useEffect(() => {
    if (!shouldTick) return
    return subscribeOneSecondTick(setNowMs)
  }, [shouldTick])

  const display = shouldTick ? getSessionDurationDisplay(session, nowMs) : initialDisplay

  return (
    <span title={display.tooltip} className={display.tooltip ? 'underline decoration-dotted underline-offset-2' : undefined}>
      {display.text}
    </span>
  )
}

function getSessionSegments(
  session: UserSessionItem,
  allSegments: UserActivitySegmentItem[]
): UserActivitySegmentItem[] {
  if (Array.isArray(session.segments)) {
    return session.segments
  }
  return allSegments.filter((seg) => seg.entry_id === session.id)
}

export function UserDetailsModal({
  user,
  onClose
}: UserDetailsModalProps): React.JSX.Element {
  return (
    <Modal
      open={Boolean(user)}
      onClose={onClose}
      ariaLabel={user ? `Details for ${user.name}` : 'User details'}
      maxWidthClass="max-w-4xl"
    >
      {user ? <UserDetailsContent key={user.id ?? user.handle} user={user} onClose={onClose} /> : null}
    </Modal>
  )
}

function UserDetailsContent({
  user,
  onClose
}: {
  user: UserDetailsTarget
  onClose: () => void
}): React.JSX.Element {
  const [data, setData] = useState<UserDetailsResponse | null>(null)
  const [loading, setLoading] = useState(Boolean(user.id))
  const [error, setError] = useState<string | null>(null)
  const [selectedSession, setSelectedSession] = useState<UserSessionItem | null>(null)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const savedScrollTopRef = useRef(0)

  useEffect(() => {
    if (!user.id) return
    let cancelled = false
    Promise.resolve()
      .then(() => window.api.reports.userDetails(user.id!))
      .then((res) => {
        if (cancelled) return
        if (!res.ok) {
          setError(res.error.message)
          return
        }
        setData(res.data)
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load user activity.')
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [user.id])

  const openSessionDetail = (session: UserSessionItem): void => {
    savedScrollTopRef.current = scrollContainerRef.current?.scrollTop ?? 0
    setSelectedSession(session)
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0
    }
  }

  const closeSessionDetail = (): void => {
    setSelectedSession(null)
    requestAnimationFrame(() => {
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = savedScrollTopRef.current
      }
    })
  }

  const sessions = data?.sessions ?? []
  const segments = data?.segments ?? []
  const selectedSegments = selectedSession ? getSessionSegments(selectedSession, segments) : []

  return (
    <div className="flex flex-col max-h-[85vh]">
      {/* Fixed Header */}
      <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-[var(--radius-sm)] bg-[var(--accent-muted)] text-[var(--accent-text)] border border-[var(--accent-primary)]/30 flex items-center justify-center text-sm font-bold shrink-0">
            {getInitials(user.name)}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-[var(--text-primary)] truncate">
                {user.name} <span className="font-normal text-[var(--text-secondary)]">({user.handle})</span>
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-0.5">
              <p className="text-xs text-[var(--text-secondary)]">
                Detailed User Work Activity &amp; Sessions
              </p>
              <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-[var(--radius-full)] bg-[var(--accent-muted)] text-[var(--accent-text)] border border-[var(--accent-primary)]/30">
                {user.role}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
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

      {/* Scrollable Body */}
      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto p-5 space-y-6">
        {error && (
          <div className="px-4 py-3 rounded-[var(--radius-md)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-[var(--text-primary)] flex items-center gap-2.5 text-sm">
            <AlertCircle className="w-4 h-4 text-[var(--color-danger)] shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {loading ? (
          <div className="space-y-4 animate-pulse" aria-busy="true">
            <div className="h-4 w-48 rounded bg-[var(--bg-muted)]" />
            <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-app)] p-4 space-y-3">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-4 w-full rounded bg-[var(--bg-muted)]" />
              ))}
            </div>
            <div className="h-4 w-56 rounded bg-[var(--bg-muted)]" />
            <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-app)] p-4 space-y-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-4 w-full rounded bg-[var(--bg-muted)]" />
              ))}
            </div>
          </div>
        ) : selectedSession ? (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <Button type="button" variant="outline" size="sm" onClick={closeSessionDetail}>
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back
                </Button>
                <span className="font-mono text-xs font-semibold text-[var(--text-primary)]">
                  {new Date(selectedSession.started_at).toLocaleString()}
                </span>
                <SessionStatusBadge status={selectedSession.status} />
                <span className="text-xs font-semibold tabular-nums text-[var(--color-success)]">
                  <RunningDurationCell session={selectedSession} />
                </span>
              </div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                {selectedSegments.length} {selectedSegments.length === 1 ? 'SEGMENT' : 'SEGMENTS'}
              </span>
            </div>

            <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-app)] overflow-hidden">
              {selectedSegments.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)] py-6 text-center">
                  No applications recorded during this session.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="text-[11px] text-[var(--text-secondary)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                      <tr>
                        <th className="px-4 py-2.5">Application</th>
                        <th className="px-4 py-2.5">Window Title</th>
                        <th className="px-4 py-2.5">Duration</th>
                        <th className="px-4 py-2.5">Timestamp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {selectedSegments.map((seg) => (
                        <tr key={seg.id} className="hover:bg-[var(--bg-row-hover)]">
                          <td className="px-4 py-2.5 font-semibold text-[var(--text-primary)] whitespace-nowrap">
                            {seg.app_name || 'Unknown'}
                          </td>
                          <td
                            className="px-4 py-2.5 text-[var(--text-secondary)] max-w-[320px] truncate"
                            title={seg.window_title}
                          >
                            {seg.window_title || '—'}
                          </td>
                          <td className="px-4 py-2.5 font-semibold tabular-nums text-[var(--color-success)] whitespace-nowrap">
                            {formatDuration(Math.floor(Math.max(0, seg.duration_ms) / 1000))}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[var(--text-muted)] whitespace-nowrap">
                            {new Date(seg.started_at).toLocaleTimeString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        ) : (
          <>
            {/* Section 1: Recent Work Sessions */}
            <section className="space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                <Clock className="w-3.5 h-3.5 text-[var(--color-info)]" />
                <span>RECENT WORK SESSIONS ({sessions.length})</span>
              </div>

              <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-app)] overflow-hidden">
                {sessions.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)] py-6 text-center">
                    {data && !data.supported
                      ? 'Per-user session history requires admin access.'
                      : 'No recent work sessions recorded for this user.'}
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="text-[11px] text-[var(--text-secondary)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                        <tr>
                          <th className="px-4 py-2.5">Session Date/Time</th>
                          <th className="px-4 py-2.5">Status</th>
                          <th className="px-4 py-2.5">Duration</th>
                          <th className="px-4 py-2.5">Clicks</th>
                          <th className="px-4 py-2.5">Keystrokes</th>
                          <th className="px-4 py-2.5">Mouse Moves</th>
                          <th className="px-2 py-2.5 w-6" aria-hidden="true" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)]">
                        {sessions.map((s) => (
                          <tr
                            key={s.id}
                            role="button"
                            tabIndex={0}
                            onClick={() => openSessionDetail(s)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault()
                                openSessionDetail(s)
                              }
                            }}
                            className="hover:bg-[var(--bg-row-hover)] cursor-pointer transition-colors focus-visible:outline-none focus-visible:bg-[var(--bg-row-hover)]"
                          >
                            <td className="px-4 py-2.5 font-mono text-[var(--text-primary)] whitespace-nowrap">
                              {new Date(s.started_at).toLocaleString()}
                            </td>
                            <td className="px-4 py-2.5 whitespace-nowrap">
                              <SessionStatusBadge status={s.status} />
                            </td>
                            <td className="px-4 py-2.5 font-semibold tabular-nums text-[var(--text-primary)] whitespace-nowrap">
                              <RunningDurationCell session={s} />
                            </td>
                            <td className="px-4 py-2.5 font-semibold tabular-nums text-[var(--accent-text)] whitespace-nowrap">
                              {s.click_count.toLocaleString()}
                            </td>
                            <td className="px-4 py-2.5 font-semibold tabular-nums text-[var(--color-info)] whitespace-nowrap">
                              {s.key_count.toLocaleString()}
                            </td>
                            <td className="px-4 py-2.5 tabular-nums text-[var(--text-secondary)] whitespace-nowrap">
                              {s.mouse_active_seconds.toLocaleString()}s
                            </td>
                            <td className="px-2 py-2.5 text-[var(--text-muted)]">
                              <ChevronRight className="w-3.5 h-3.5" />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>

            {/* Section 2: Application Focus Breakdown */}
            <section className="space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                <BarChart2 className="w-3.5 h-3.5 text-[var(--color-success)]" />
                <span>APPLICATION FOCUS BREAKDOWN ({segments.length} SEGMENTS)</span>
              </div>

              <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-app)] overflow-hidden">
                {segments.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)] py-6 text-center">
                    App activity isn&apos;t available for this user yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="text-[11px] text-[var(--text-secondary)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                        <tr>
                          <th className="px-4 py-2.5">Application</th>
                          <th className="px-4 py-2.5">Window Title</th>
                          <th className="px-4 py-2.5">Duration</th>
                          <th className="px-4 py-2.5">Timestamp</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)]">
                        {segments.map((seg) => (
                          <tr key={seg.id} className="hover:bg-[var(--bg-row-hover)]">
                            <td className="px-4 py-2.5 font-semibold text-[var(--text-primary)] whitespace-nowrap">
                              {seg.app_name || 'Unknown'}
                            </td>
                            <td
                              className="px-4 py-2.5 text-[var(--text-secondary)] max-w-[320px] truncate"
                              title={seg.window_title}
                            >
                              {seg.window_title || '—'}
                            </td>
                            <td className="px-4 py-2.5 font-semibold tabular-nums text-[var(--color-success)] whitespace-nowrap">
                              {formatDuration(Math.floor(Math.max(0, seg.duration_ms) / 1000))}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-[var(--text-muted)] whitespace-nowrap">
                              {new Date(seg.started_at).toLocaleTimeString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>
          </>
        )}
      </div>

      {/* Fixed Footer */}
      <div className="px-5 py-3 border-t border-[var(--border-subtle)] flex justify-end shrink-0">
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  )
}
