import React, { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, RefreshCw, Sparkles, X } from 'lucide-react'
import type { AiDailySummaryResponse, DailyAttendanceItem } from '../../../../preload'
import {
  formatAttendanceDuration,
  formatTimeInTimezone,
  getAttendanceStatusMeta,
  getTodayInTimezone
} from '../../../../shared/attendanceFormat'
import { getIpcErrorMessage } from '../../../../shared/ipcErrorUtils'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'

interface AttendanceDetailDrawerProps {
  row: DailyAttendanceItem | null
  date: string
  timezone: string
  onClose: () => void
}

// Session-scoped consent and cache (reset on app restart)
let sessionConsentGranted = false
const sessionSummaryCache = new Map<string, AiDailySummaryResponse>()

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function AttendanceDetailDrawer({
  row,
  date,
  timezone,
  onClose
}: AttendanceDetailDrawerProps): React.JSX.Element | null {
  const [canUseAiSummary, setCanUseAiSummary] = useState(false)
  const [consentGranted, setConsentGranted] = useState(sessionConsentGranted)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [summaryData, setSummaryData] = useState<AiDailySummaryResponse | null>(null)

  const drawerRef = useRef<HTMLDivElement | null>(null)
  const closeBtnRef = useRef<HTMLButtonElement | null>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const reqIdRef = useRef(0)
  const activeKeyRef = useRef<string | null>(null)

  const rowKey = row && date ? `${row.user_id}|${date}` : null
  const isOpen = row !== null

  useEffect(() => {
    let active = true
    window.api.auth
      .getStatus()
      .then((res) => {
        if (!active) return
        const role = res.user?.role
        setCanUseAiSummary(role === 'admin' || role === 'super_admin')
      })
      .catch(() => {
        if (active) setCanUseAiSummary(false)
      })
    return () => {
      active = false
    }
  }, [])

  // Reset per-row AI state when rowKey changes, and load from session cache if present
  useEffect(() => {
    reqIdRef.current += 1
    activeKeyRef.current = rowKey
    let cancelled = false
    void Promise.resolve().then(() => {
      if (cancelled) return
      setLoading(false)
      setError(null)
      setConfirmOpen(false)
      setSummaryData(rowKey ? (sessionSummaryCache.get(rowKey) ?? null) : null)
    })
    return () => {
      cancelled = true
    }
  }, [rowKey])

  // Move focus into drawer on open, restore focus to opener on close, and trap Tab + Escape while open
  useEffect(() => {
    if (!isOpen) return
    previousFocusRef.current = document.activeElement as HTMLElement | null
    const focusTimer = setTimeout(() => {
      closeBtnRef.current?.focus()
    }, 0)

    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
        return
      }
      if (e.key === 'Tab' && drawerRef.current) {
        const focusables = Array.from(
          drawerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        )
        if (focusables.length === 0) return
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (e.shiftKey) {
          if (document.activeElement === first || !drawerRef.current.contains(document.activeElement)) {
            e.preventDefault()
            last.focus()
          }
        } else if (
          document.activeElement === last ||
          !drawerRef.current.contains(document.activeElement)
        ) {
          e.preventDefault()
          first.focus()
        }
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      clearTimeout(focusTimer)
      document.removeEventListener('keydown', handleKeyDown)
      previousFocusRef.current?.focus()
    }
  }, [isOpen, onClose])

  const generateSummary = useCallback(async (): Promise<void> => {
    if (!row || !date) return
    const targetKey = `${row.user_id}|${date}`
    const myReq = ++reqIdRef.current
    setLoading(true)
    setError(null)
    try {
      const res = await window.api.ai.dailySummary({ user_id: row.user_id, date })
      if (reqIdRef.current !== myReq || activeKeyRef.current !== targetKey) return
      sessionSummaryCache.set(targetKey, res)
      setSummaryData(res)
    } catch (err) {
      if (reqIdRef.current !== myReq || activeKeyRef.current !== targetKey) return
      setError(getIpcErrorMessage(err, 'Failed to generate AI summary'))
    } finally {
      if (reqIdRef.current === myReq && activeKeyRef.current === targetKey) {
        setLoading(false)
      }
    }
  }, [row, date])

  const handleGenerateClick = (): void => {
    if (!consentGranted) {
      setConfirmOpen(true)
      return
    }
    setConfirmOpen(false)
    void generateSummary()
  }

  if (!row) return null

  const statusMeta = getAttendanceStatusMeta(row.status)
  const isToday = Boolean(timezone && date === getTodayInTimezone(timezone))

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-black/50"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="attendance-drawer-title"
        className="relative z-10 w-full max-w-md h-full bg-[var(--bg-surface)] border-l border-[var(--border-subtle)] shadow-2xl flex flex-col overflow-y-auto"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 p-4 border-b border-[var(--border-subtle)]">
          <div className="min-w-0">
            <h3
              id="attendance-drawer-title"
              className="text-base font-semibold text-[var(--text-primary)] truncate"
            >
              {row.user_name}
            </h3>
            <p className="text-xs text-[var(--text-secondary)] truncate">{row.user_email}</p>
            <p className="text-[11px] text-[var(--text-muted)] mt-1 tabular-nums">Date: {date}</p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close details drawer"
            className="p-1.5 rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-5 flex-1">
          {isToday && (
            <div className="px-3 py-2 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-app)]/60 text-xs text-[var(--text-secondary)]">
              Today is still in progress; totals reflect stopped entries so far.
            </div>
          )}

          {/* Row attendance details */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs text-[var(--text-muted)]">Status</span>
              <div className="inline-flex items-center gap-1.5">
                <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                {row.has_open_entry && (
                  <Badge variant="info" dot>
                    Timer open
                  </Badge>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-2.5 rounded-[var(--radius-sm)] bg-[var(--bg-app)]/50 border border-[var(--border-subtle)]">
                <div className="text-[11px] text-[var(--text-muted)]">First check-in</div>
                <div className="font-medium text-[var(--text-primary)] mt-0.5 tabular-nums">
                  {formatTimeInTimezone(row.first_check_in, timezone)}
                </div>
              </div>
              <div className="p-2.5 rounded-[var(--radius-sm)] bg-[var(--bg-app)]/50 border border-[var(--border-subtle)]">
                <div className="text-[11px] text-[var(--text-muted)]">Last check-out</div>
                <div className="font-medium text-[var(--text-primary)] mt-0.5 tabular-nums">
                  {formatTimeInTimezone(row.last_check_out, timezone)}
                </div>
              </div>
              <div className="p-2.5 rounded-[var(--radius-sm)] bg-[var(--bg-app)]/50 border border-[var(--border-subtle)]">
                <div className="text-[11px] text-[var(--text-muted)]">Tracked time</div>
                <div className="font-semibold text-[var(--text-primary)] mt-0.5 tabular-nums">
                  {formatAttendanceDuration(row.total_duration_ms)}
                </div>
              </div>
              <div className="p-2.5 rounded-[var(--radius-sm)] bg-[var(--bg-app)]/50 border border-[var(--border-subtle)]">
                <div className="text-[11px] text-[var(--text-muted)]">Overtime</div>
                <div className="font-medium text-[var(--text-primary)] mt-0.5 tabular-nums">
                  {row.overtime_ms > 0 ? formatAttendanceDuration(row.overtime_ms) : '—'}
                </div>
              </div>
              <div className="p-2.5 rounded-[var(--radius-sm)] bg-[var(--bg-app)]/50 border border-[var(--border-subtle)]">
                <div className="text-[11px] text-[var(--text-muted)]">Early arrival</div>
                <div className="font-medium text-sky-300 mt-0.5 tabular-nums">
                  {(row.early_arrival_minutes ?? 0) > 0
                    ? formatAttendanceDuration((row.early_arrival_minutes ?? 0) * 60_000)
                    : '—'}
                </div>
              </div>
              <div className="p-2.5 rounded-[var(--radius-sm)] bg-[var(--bg-app)]/50 border border-[var(--border-subtle)]">
                <div className="text-[11px] text-[var(--text-muted)]">Late minutes</div>
                <div className="font-medium text-amber-300 mt-0.5 tabular-nums">
                  {(row.late_minutes ?? 0) > 0
                    ? formatAttendanceDuration((row.late_minutes ?? 0) * 60_000)
                    : '—'}
                </div>
              </div>
            </div>
          </div>

          {/* AI summary section (admin / super_admin only) */}
          {canUseAiSummary && (
            <div className="pt-4 border-t border-[var(--border-subtle)] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" /> AI summary
                  </h4>
                  <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                    Sends anonymized totals only: no name or email.
                  </p>
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={loading || !date}
                  onClick={handleGenerateClick}
                >
                  Generate
                </Button>
              </div>

              {confirmOpen && !consentGranted && (
                <div className="p-3 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-app)]/70 space-y-2.5 text-xs">
                  <p className="text-[var(--text-secondary)]">
                    This sends anonymized daily totals (no name, email or ID) to Google&apos;s
                    Gemini service.
                  </p>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        sessionConsentGranted = true
                        setConsentGranted(true)
                        setConfirmOpen(false)
                        void generateSummary()
                      }}
                    >
                      Send
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setConfirmOpen(false)}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              )}

              {loading && (
                <p className="text-xs text-[var(--text-muted)]">
                  Generating AI daily summary...
                </p>
              )}

              {error && (
                <div className="p-3 rounded-[var(--radius-sm)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] space-y-2 text-xs">
                  <div className="flex items-start gap-2 text-[var(--color-danger)]">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void generateSummary()}
                  >
                    <RefreshCw className="w-3.5 h-3.5 mr-1" />
                    Retry
                  </Button>
                </div>
              )}

              {summaryData && !loading && (
                <div className="p-3 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-app)]/50 space-y-2 text-xs">
                  <p className="text-[var(--text-primary)] leading-relaxed">
                    {summaryData.summary}
                  </p>
                  {summaryData.data_basis?.running_timer_excluded && (
                    <p className="text-[11px] text-sky-300">
                      An active or paused timer is currently open and excluded from these totals.
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                    <span>{summaryData.label}</span>
                    <span>·</span>
                    <span>Model: {summaryData.model}</span>
                    {summaryData.cached && <Badge variant="neutral">cached</Badge>}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
