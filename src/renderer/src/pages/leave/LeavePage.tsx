// src/renderer/src/pages/leave/LeavePage.tsx
// Employee Leave & Holiday page (available to all authenticated roles).

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, RefreshCw, WifiOff } from 'lucide-react'
import type {
  HolidayItem,
  LeaveBalanceItem,
  LeaveHalfSlot,
  LeavePreviewResult,
  LeaveRequestItem,
  LeaveRequestStatus,
  LeaveTypeWithPolicy
} from '../../../../preload/index'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Pagination } from '../../components/ui/Pagination'
import {
  LEAVE_UUID_RE,
  canEmployeeCancelRequest,
  canRequestLeavePreview,
  canSubmitLeaveForm,
  formatFriendlyLeaveError,
  getEffectiveHalfSlots,
  isNetworkOrOfflineErrorMessage,
  validateLeaveForm
} from './leaveFormUtils'

interface LeavePageProps {
  currentUserId: string
}

const HISTORY_LIMIT = 10

function getLocalTodayIso(): string {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function getStatusBadgeVariant(
  status: LeaveRequestStatus
): 'warning' | 'success' | 'danger' | 'neutral' {
  switch (status) {
    case 'pending':
      return 'warning'
    case 'approved':
      return 'success'
    case 'rejected':
      return 'danger'
    case 'cancelled':
      return 'neutral'
  }
}

export function LeavePage({ currentUserId }: LeavePageProps): React.JSX.Element {
  const todayIso = getLocalTodayIso()
  const currentYear = new Date().getFullYear()

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  )
  const [selectedYear, setSelectedYear] = useState<number>(currentYear)
  const [todayLocalDate, setTodayLocalDate] = useState<string>(todayIso)
  const [types, setTypes] = useState<LeaveTypeWithPolicy[]>([])
  const [balances, setBalances] = useState<LeaveBalanceItem[]>([])
  const [holidays, setHolidays] = useState<HolidayItem[]>([])
  const [requests, setRequests] = useState<LeaveRequestItem[]>([])
  const [requestsTotal, setRequestsTotal] = useState<number>(0)
  const [historyOffset, setHistoryOffset] = useState<number>(0)
  const [statusFilter, setStatusFilter] = useState<LeaveRequestStatus | ''>('')

  const [loading, setLoading] = useState<boolean>(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  // Apply form state
  const [leaveTypeId, setLeaveTypeId] = useState<string>('')
  const [startDate, setStartDate] = useState<string>(todayIso)
  const [endDate, setEndDate] = useState<string>(todayIso)
  const [startHalf, setStartHalf] = useState<LeaveHalfSlot>('full')
  const [endHalf, setEndHalf] = useState<LeaveHalfSlot>('full')
  const [reason, setReason] = useState<string>('')

  const [preview, setPreview] = useState<LeavePreviewResult | null>(null)
  const [previewLoading, setPreviewLoading] = useState<boolean>(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const previewSeqRef = useRef<number>(0)

  const [submitting, setSubmitting] = useState<boolean>(false)
  const [cancellingId, setCancellingId] = useState<string | null>(null)
  const [actionMessage, setActionMessage] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const selectedPolicy = useMemo(
    () => types.find((t) => t.id === leaveTypeId),
    [types, leaveTypeId]
  )

  const effectiveHalves = useMemo(
    () => getEffectiveHalfSlots(selectedPolicy, startHalf, endHalf),
    [selectedPolicy, startHalf, endHalf]
  )

  const formState = useMemo(
    () => ({
      leaveTypeId,
      startDate,
      endDate,
      startHalf: effectiveHalves.startHalf,
      endHalf: effectiveHalves.endHalf,
      reason
    }),
    [leaveTypeId, startDate, endDate, effectiveHalves, reason]
  )

  const clientErrors = useMemo(
    () => validateLeaveForm(formState, selectedPolicy),
    [formState, selectedPolicy]
  )

  const resetAllState = useCallback(() => {
    setTypes([])
    setBalances([])
    setHolidays([])
    setRequests([])
    setRequestsTotal(0)
    setHistoryOffset(0)
    setStatusFilter('')
    setLoadError(null)
    setLeaveTypeId('')
    setStartDate(getLocalTodayIso())
    setEndDate(getLocalTodayIso())
    setStartHalf('full')
    setEndHalf('full')
    setReason('')
    setPreview(null)
    setPreviewError(null)
    setActionMessage(null)
    setActionError(null)
  }, [])

  const loadAll = useCallback(async () => {
    if (!window.api?.leave || !window.api?.holidays) return
    setLoading(true)
    setLoadError(null)
    try {
      const [typesRes, balRes, reqRes, holRes] = await Promise.all([
        window.api.leave.getTypes(),
        window.api.leave.getMyBalances(selectedYear),
        window.api.leave.listMine({
          year: selectedYear,
          status: statusFilter || undefined,
          limit: HISTORY_LIMIT,
          offset: historyOffset
        }),
        window.api.holidays.list(selectedYear)
      ])
      setTypes(typesRes.items)
      setBalances(balRes.items)
      setRequests(reqRes.items)
      setRequestsTotal(reqRes.total)
      if (reqRes.today_local_date) {
        setTodayLocalDate(reqRes.today_local_date)
      }
      setHolidays(holRes.items)
      const firstValidTypeId =
        typesRes.items.find((t) => LEAVE_UUID_RE.test(t.id))?.id ?? ''
      setLeaveTypeId((prev) => (LEAVE_UUID_RE.test(prev) ? prev : firstValidTypeId))
    } catch (err) {
      setLoadError(formatFriendlyLeaveError(err, 'Failed to load leave data'))
    } finally {
      setLoading(false)
    }
  }, [selectedYear, statusFilter, historyOffset])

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

  // Reset all state on auth:changed (logout / user switch)
  useEffect(() => {
    if (!window.api?.auth?.onChanged) return
    return window.api.auth.onChanged((status) => {
      if (!status.authenticated || status.user?.id !== currentUserId) {
        resetAllState()
      }
    })
  }, [currentUserId, resetAllState])

  // Initial load & refresh on leave:changed and window focus
  useEffect(() => {
    const t = setTimeout(() => {
      void loadAll()
    }, 0)
    return () => clearTimeout(t)
  }, [loadAll])

  useEffect(() => {
    if (!window.api?.leave?.onChanged) return
    return window.api.leave.onChanged(() => {
      void loadAll()
    })
  }, [loadAll])

  useEffect(() => {
    const onFocus = (): void => {
      if (isOnline) {
        void loadAll()
      }
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [isOnline, loadAll])

  const canPreview = canRequestLeavePreview({
    isOnline,
    leaveTypeId,
    startDate,
    endDate
  })

  // Debounced live preview via leave:preview
  useEffect(() => {
    if (!canPreview || !window.api?.leave?.preview) {
      previewSeqRef.current += 1
      return
    }

    const seq = ++previewSeqRef.current
    const timer = setTimeout(() => {
      setPreviewLoading(true)
      setPreviewError(null)
      void window.api.leave
        .preview({
          leave_type_id: leaveTypeId.trim(),
          start_date: startDate,
          end_date: endDate,
          start_half: effectiveHalves.startHalf,
          end_half: effectiveHalves.endHalf
        })
        .then((res) => {
          if (seq !== previewSeqRef.current) return
          setPreview(res)
          setPreviewError(null)
        })
        .catch((err) => {
          if (seq !== previewSeqRef.current) return
          setPreview(null)
          setPreviewError(formatFriendlyLeaveError(err, 'Unable to preview leave request'))
        })
        .finally(() => {
          if (seq === previewSeqRef.current) {
            setPreviewLoading(false)
          }
        })
    }, 300)

    return () => {
      previewSeqRef.current += 1
      clearTimeout(timer)
    }
  }, [canPreview, leaveTypeId, startDate, endDate, effectiveHalves])

  const activePreview = canPreview ? preview : null
  const activePreviewError = canPreview ? previewError : null
  const activePreviewLoading = canPreview ? previewLoading : false

  const handleApply = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (
      !canSubmitLeaveForm({
        isOnline,
        submitting,
        previewLoading: activePreviewLoading,
        form: formState,
        policy: selectedPolicy,
        preview: activePreview
      })
    ) {
      return
    }

    setSubmitting(true)
    setActionError(null)
    setActionMessage(null)
    try {
      await window.api.leave.apply({
        leave_type_id: leaveTypeId,
        start_date: startDate,
        end_date: endDate,
        start_half: effectiveHalves.startHalf,
        end_half: effectiveHalves.endHalf,
        reason: reason.trim()
      })
      setReason('')
      setActionMessage('Leave request submitted.')
      await loadAll()
    } catch (err) {
      const msg = formatFriendlyLeaveError(err, 'Failed to submit leave request')
      if (isNetworkOrOfflineErrorMessage(msg)) {
        setActionError(`${msg} Please check your leave history before retrying.`)
        await loadAll()
      } else {
        setActionError(msg)
      }
    } finally {
      setSubmitting(false)
    }
  }

  const handleCancel = async (requestId: string): Promise<void> => {
    if (!isOnline || cancellingId) return
    setCancellingId(requestId)
    setActionError(null)
    setActionMessage(null)
    try {
      await window.api.leave.cancel(requestId)
      setActionMessage('Leave request cancelled.')
      await loadAll()
    } catch (err) {
      const msg = formatFriendlyLeaveError(err, 'Failed to cancel leave request')
      if (isNetworkOrOfflineErrorMessage(msg)) {
        setActionError(`${msg} Please check your leave history before retrying.`)
        await loadAll()
      } else {
        setActionError(msg)
      }
    } finally {
      setCancellingId(null)
    }
  }

  const submitAllowed = canSubmitLeaveForm({
    isOnline,
    submitting,
    previewLoading: activePreviewLoading,
    form: formState,
    policy: selectedPolicy,
    preview: activePreview
  })

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-[var(--text-primary)] flex items-center gap-2">
            <CalendarDays className="w-5 h-5 text-[var(--accent-text)]" />
            Leave &amp; Holidays
          </h1>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            View your leave balances, apply for time off, and track request status.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Leave year"
            value={selectedYear}
            onChange={(e) => {
              setSelectedYear(Number(e.target.value))
              setHistoryOffset(0)
            }}
            className="h-9 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-primary)]"
          >
            {[currentYear - 1, currentYear, currentYear + 1].map((yr) => (
              <option key={yr} value={yr}>
                {yr}
              </option>
            ))}
          </select>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void loadAll()}
            disabled={loading || !isOnline}
          >
            <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Offline Banner */}
      {!isOnline && (
        <div
          role="alert"
          className="flex items-center gap-2.5 rounded-[var(--radius-md)] border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-300"
        >
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>
            You are offline. Leave requests and cancellations require an internet connection and are
            disabled until you reconnect.
          </span>
        </div>
      )}

      {loadError && (
        <div
          role="alert"
          className="rounded-[var(--radius-md)] border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300"
        >
          {loadError}
        </div>
      )}

      {/* Balance Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {balances.map((b) => (
          <Card key={b.leave_type_id} className="p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--text-secondary)] uppercase tracking-wide">
                {b.name}
              </span>
              <Badge variant={b.is_paid ? 'info' : 'neutral'}>
                {b.is_paid ? 'Paid' : 'Unpaid'}
              </Badge>
            </div>
            <div className="text-2xl font-bold text-[var(--text-primary)]">
              {b.remaining === null ? 'Unlimited' : `${b.remaining} d`}
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] flex flex-wrap gap-x-3 gap-y-0.5">
              {b.is_paid && (
                <span>
                  Quota: {b.allocated}
                  {b.carried_forward > 0 ? ` + ${b.carried_forward} CF` : ''}
                  {b.adjustment !== 0
                    ? ` ${b.adjustment > 0 ? '+' : ''}${b.adjustment} adj`
                    : ''}
                </span>
              )}
              <span>Used: {b.used}</span>
              <span>Pending: {b.pending}</span>
            </div>
          </Card>
        ))}
      </div>

      {/* Apply Form + Holidays */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="p-5 lg:col-span-2 space-y-4">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">Apply for Leave</h2>

          <form onSubmit={(e) => void handleApply(e)} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  Leave Type
                </label>
                <select
                  aria-label="Leave Type"
                  value={leaveTypeId}
                  onChange={(e) => {
                    const nextId = e.target.value
                    setLeaveTypeId(nextId)
                    const nextPolicy = types.find((t) => t.id === nextId)
                    if (nextPolicy && !nextPolicy.allow_half_day) {
                      setStartHalf('full')
                      setEndHalf('full')
                    }
                  }}
                  className="w-full h-9 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-primary)]"
                >
                  {types.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  Start Date
                </label>
                <input
                  type="date"
                  aria-label="Start Date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full h-9 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-primary)]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  End Date
                </label>
                <input
                  type="date"
                  aria-label="End Date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full h-9 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-primary)]"
                />
              </div>
            </div>

            {selectedPolicy?.allow_half_day && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                    Start Day Slot
                  </label>
                  <select
                    aria-label="Start Day Slot"
                    value={startHalf}
                    onChange={(e) => setStartHalf(e.target.value as LeaveHalfSlot)}
                    className="w-full h-9 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="full">Full Day</option>
                    <option value="first_half">First Half</option>
                    <option value="second_half">Second Half</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                    End Day Slot
                  </label>
                  <select
                    aria-label="End Day Slot"
                    value={endHalf}
                    onChange={(e) => setEndHalf(e.target.value as LeaveHalfSlot)}
                    className="w-full h-9 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="full">Full Day</option>
                    <option value="first_half">First Half</option>
                    <option value="second_half">Second Half</option>
                  </select>
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Reason {selectedPolicy?.reason_required ? '(required)' : '(optional)'}
              </label>
              <textarea
                aria-label="Reason"
                rows={2}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Briefly describe your leave request..."
                className="w-full rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)]"
              />
            </div>

            {/* Live Preview */}
            <div className="rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-xs space-y-1.5">
              {activePreviewLoading ? (
                <span className="text-[var(--text-secondary)]">Calculating leave days...</span>
              ) : activePreviewError ? (
                <span className="text-rose-300">{activePreviewError}</span>
              ) : activePreview ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-[var(--text-primary)]">
                      Working days requested: <strong>{activePreview.total_days}</strong>
                    </span>
                    <div className="flex flex-wrap gap-3 text-[var(--text-secondary)]">
                      {activePreview.per_year_balance_impact.map((imp) => (
                        <span key={imp.year}>
                          {imp.year} remaining after:{' '}
                          <strong className="text-[var(--text-primary)]">
                            {imp.remaining_after === null ? 'Unlimited' : `${imp.remaining_after} d`}
                          </strong>
                        </span>
                      ))}
                    </div>
                  </div>
                  {activePreview.errors.length > 0 && (
                    <ul className="list-disc list-inside text-rose-300 space-y-0.5">
                      {activePreview.errors.map((err, i) => (
                        <li key={i}>{err}</li>
                      ))}
                    </ul>
                  )}
                </>
              ) : (
                <span className="text-[var(--text-secondary)]">
                  Select valid dates to preview working days and balance impact.
                </span>
              )}
            </div>

            {clientErrors.length > 0 && (
              <ul className="list-disc list-inside text-xs text-amber-300 space-y-0.5">
                {clientErrors.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            )}

            {actionError && (
              <div
                role="alert"
                className="rounded-[var(--radius-sm)] border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
              >
                {actionError}
              </div>
            )}
            {actionMessage && (
              <div className="rounded-[var(--radius-sm)] border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                {actionMessage}
              </div>
            )}

            <div className="flex justify-end">
              <Button type="submit" variant="primary" size="sm" disabled={!submitAllowed}>
                {submitting ? 'Submitting...' : 'Submit Leave Request'}
              </Button>
            </div>
          </form>
        </Card>

        {/* Holidays Card */}
        <Card className="p-5 space-y-3">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            Company Holidays ({selectedYear})
          </h2>
          {holidays.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">No holidays configured for {selectedYear}.</p>
          ) : (
            <ul className="divide-y divide-[var(--border-subtle)] max-h-72 overflow-y-auto">
              {holidays.map((h) => (
                <li key={h.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-medium text-[var(--text-primary)]">{h.name}</div>
                    <div className="text-[11px] text-[var(--text-secondary)]">{h.holiday_date}</div>
                  </div>
                  {h.is_optional && <Badge variant="neutral">Optional</Badge>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* My Leave History */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">My Leave History</h2>
          <select
            aria-label="Filter leave history by status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as LeaveRequestStatus | '')
              setHistoryOffset(0)
            }}
            className="h-8 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-primary)]"
          >
            <option value="">All Statuses</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>

        {requests.length === 0 ? (
          <p className="text-xs text-[var(--text-secondary)]">No leave requests found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                  <th className="py-2 pr-3 font-medium">Type</th>
                  <th className="py-2 pr-3 font-medium">Dates</th>
                  <th className="py-2 pr-3 font-medium">Days</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 pr-3 font-medium">Details</th>
                  <th className="py-2 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {requests.map((req) => {
                  const isOwner = req.user_id === currentUserId
                  const canCancel =
                    isOnline && canEmployeeCancelRequest(req, currentUserId, todayLocalDate)
                  return (
                    <tr key={req.id}>
                      <td className="py-2.5 pr-3 font-medium text-[var(--text-primary)]">
                        {req.leave_name}
                      </td>
                      <td className="py-2.5 pr-3 text-[var(--text-secondary)]">
                        {req.start_date === req.end_date
                          ? req.start_date
                          : `${req.start_date} to ${req.end_date}`}
                      </td>
                      <td className="py-2.5 pr-3 text-[var(--text-primary)]">{req.total_days}</td>
                      <td className="py-2.5 pr-3">
                        <Badge variant={getStatusBadgeVariant(req.status)}>{req.status}</Badge>
                      </td>
                      <td className="py-2.5 pr-3 text-[var(--text-secondary)] max-w-xs">
                        {isOwner && req.reason && <div className="truncate">{req.reason}</div>}
                        {isOwner && req.review_note && (
                          <div className="text-[11px] text-amber-300 mt-0.5">
                            Note: {req.review_note}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 text-right">
                        {canCancel && (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={cancellingId === req.id}
                            onClick={() => void handleCancel(req.id)}
                          >
                            {cancellingId === req.id ? 'Cancelling...' : 'Cancel'}
                          </Button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        <Pagination
          total={requestsTotal}
          limit={HISTORY_LIMIT}
          offset={historyOffset}
          onPageChange={setHistoryOffset}
        />
      </Card>
    </div>
  )
}
