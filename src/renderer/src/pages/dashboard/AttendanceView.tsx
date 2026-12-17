import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  Bell,
  Calendar,
  CheckCircle2,
  Clock,
  RefreshCw,
  Search,
  Settings2
} from 'lucide-react'
import type {
  AttendanceAlertItem,
  AttendanceSchedule,
  AttendanceStatus,
  DailyAttendanceItem,
  DailyAttendanceSummary,
  MonthlyAttendanceItem
} from '../../../../preload'
import {
  formatAttendanceDuration,
  formatTimeInTimezone,
  getAlertReasonMeta,
  getAttendanceStatusMeta,
  getCurrentMonthInTimezone,
  getTimezoneSelectOptions,
  getTodayInTimezone,
  normalizeAttendanceTimezone,
  runTrackedLoad
} from '../../../../shared/attendanceFormat'
import { getIpcErrorMessage } from '../../../../shared/ipcErrorUtils'
import { PAGE_SIZE } from '../../../../shared/paginationUtils'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Card, CardContent } from '../../components/ui/Card'
import { Pagination } from '../../components/ui/Pagination'
import { Skeleton } from '../../components/ui/Skeleton'
import { AttendanceDetailDrawer } from './AttendanceDetailDrawer'

type AttendanceSubTab = 'daily' | 'monthly' | 'alerts' | 'schedule'

const DAILY_STATUS_OPTIONS: AttendanceStatus[] = [
  'present',
  'late',
  'early_departure',
  'late_early',
  'absent',
  'not_checked_in',
  'in_progress',
  'incomplete',
  'on_leave',
  'half_day_leave',
  'holiday',
  'off_day'
]

const ISO_WEEKDAYS: Array<{ iso: number; label: string }> = [
  { iso: 1, label: 'Mon' },
  { iso: 2, label: 'Tue' },
  { iso: 3, label: 'Wed' },
  { iso: 4, label: 'Thu' },
  { iso: 5, label: 'Fri' },
  { iso: 6, label: 'Sat' },
  { iso: 7, label: 'Sun' }
]

const TIME_HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/
const FOCUS_THROTTLE_MS = 60_000

const EMPTY_SUMMARY: DailyAttendanceSummary = {
  present: 0,
  late: 0,
  early_departure: 0,
  late_early: 0,
  absent: 0,
  not_checked_in: 0,
  in_progress: 0,
  incomplete: 0,
  off_day: 0,
  early_arrival: 0,
  checked_in: 0,
  total: 0
}

function normalizeTimeValue(time: string): string {
  const match = time.trim().match(/^(\d{2}:\d{2})/)
  return match ? match[1] : '09:00'
}

export function AttendanceView(): React.JSX.Element {
  const [subTab, setSubTab] = useState<AttendanceSubTab>('daily')

  // Schedule & timezone state
  const [schedule, setSchedule] = useState<AttendanceSchedule | null>(null)
  const [scheduleLoading, setScheduleLoading] = useState(true)
  const [scheduleSettled, setScheduleSettled] = useState(false)
  const [scheduleLoadError, setScheduleLoadError] = useState<string | null>(null)

  const scheduleTz = schedule?.timezone ?? ''
  const maxTodayDate = useMemo(
    () => (scheduleTz ? getTodayInTimezone(scheduleTz) : ''),
    [scheduleTz]
  )
  const maxCurrentMonth = useMemo(
    () => (scheduleTz ? getCurrentMonthInTimezone(scheduleTz) : ''),
    [scheduleTz]
  )

  // Daily tab state
  const [dailyDate, setDailyDate] = useState('')
  const dailyDateTouchedRef = useRef(false)
  const [dailyStatus, setDailyStatus] = useState<AttendanceStatus | ''>('')
  const [dailySearchInput, setDailySearchInput] = useState('')
  const [dailyDebouncedQ, setDailyDebouncedQ] = useState('')
  const [dailyOffset, setDailyOffset] = useState(0)
  const [dailyItems, setDailyItems] = useState<DailyAttendanceItem[]>([])
  const [dailySummary, setDailySummary] = useState<DailyAttendanceSummary>(EMPTY_SUMMARY)
  const [dailyTotal, setDailyTotal] = useState(0)
  const [dailyHasLoaded, setDailyHasLoaded] = useState(false)
  const [dailyLoading, setDailyLoading] = useState(true)
  const [dailyError, setDailyError] = useState<string | null>(null)
  const dailyReqIdRef = useRef(0)
  const [selectedDailyUserId, setSelectedDailyUserId] = useState<string | null>(null)
  const selectedDailyRow = useMemo(
    () =>
      selectedDailyUserId
        ? (dailyItems.find((r) => r.user_id === selectedDailyUserId) ?? null)
        : null,
    [dailyItems, selectedDailyUserId]
  )
  const handleCloseDailyDrawer = useCallback(() => {
    setSelectedDailyUserId(null)
  }, [])
  useEffect(() => {
    void Promise.resolve().then(() => setSelectedDailyUserId(null))
  }, [dailyDate, dailyOffset, dailyStatus, dailySearchInput])

  // Monthly tab state
  const [monthlyMonth, setMonthlyMonth] = useState('')
  const monthlyMonthTouchedRef = useRef(false)
  const [monthlySearchInput, setMonthlySearchInput] = useState('')
  const [monthlyDebouncedQ, setMonthlyDebouncedQ] = useState('')
  const [monthlyOffset, setMonthlyOffset] = useState(0)
  const [monthlyItems, setMonthlyItems] = useState<MonthlyAttendanceItem[]>([])
  const [monthlyTotal, setMonthlyTotal] = useState(0)
  const [monthlyHasLoaded, setMonthlyHasLoaded] = useState(false)
  const [monthlyLoading, setMonthlyLoading] = useState(false)
  const [monthlyError, setMonthlyError] = useState<string | null>(null)
  const monthlyReqIdRef = useRef(0)

  // Alerts state
  const [alertsCount, setAlertsCount] = useState<number>(0)
  const [alertsOffset, setAlertsOffset] = useState(0)
  const [alertsItems, setAlertsItems] = useState<AttendanceAlertItem[]>([])
  const [alertsTotal, setAlertsTotal] = useState(0)
  const [alertsHasLoaded, setAlertsHasLoaded] = useState(false)
  const [alertsLoading, setAlertsLoading] = useState(false)
  const [alertsError, setAlertsError] = useState<string | null>(null)
  const alertsReqIdRef = useRef(0)
  const alertsSummaryReqIdRef = useRef(0)
  const lastBadgeRefreshRef = useRef(0)

  // Schedule form state
  const [formStartTime, setFormStartTime] = useState('09:00')
  const [formEndTime, setFormEndTime] = useState('18:00')
  const [formGraceMinutes, setFormGraceMinutes] = useState('15')
  const [formWorkingDays, setFormWorkingDays] = useState<number[]>([1, 2, 3, 4, 5])
  const [formTimezone, setFormTimezone] = useState('Asia/Kolkata')
  const [formStandardHours, setFormStandardHours] = useState('8')
  const [formMinEntrySeconds, setFormMinEntrySeconds] = useState('60')
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false)
  const [savingSchedule, setSavingSchedule] = useState(false)
  const [scheduleFormError, setScheduleFormError] = useState<string | null>(null)
  const [scheduleSaveSuccess, setScheduleSaveSuccess] = useState<string | null>(null)

  const timezoneOptions = useMemo(
    () => getTimezoneSelectOptions(schedule?.timezone, formTimezone),
    [schedule?.timezone, formTimezone]
  )

  const applyScheduleToForm = useCallback((sched: AttendanceSchedule): void => {
    setFormStartTime(normalizeTimeValue(sched.start_time))
    setFormEndTime(normalizeTimeValue(sched.end_time))
    setFormGraceMinutes(String(sched.grace_minutes))
    setFormWorkingDays([...sched.working_days].sort((a, b) => a - b))
    setFormTimezone(normalizeAttendanceTimezone(sched.timezone))
    setFormStandardHours(String(Number((sched.standard_daily_minutes / 60).toFixed(2))))
    setFormMinEntrySeconds(String(sched.min_entry_seconds))
  }, [])

  const loadSchedule = useCallback(async (): Promise<void> => {
    setScheduleLoading(true)
    setScheduleLoadError(null)
    try {
      const res = await window.api.attendance.getSchedule()
      setSchedule(res.schedule)
      applyScheduleToForm(res.schedule)
      if (!dailyDateTouchedRef.current) {
        setDailyDate(getTodayInTimezone(res.schedule.timezone))
      }
      if (!monthlyMonthTouchedRef.current) {
        setMonthlyMonth(getCurrentMonthInTimezone(res.schedule.timezone))
      }
    } catch (err) {
      setScheduleLoadError(getIpcErrorMessage(err, 'Failed to load attendance schedule'))
    } finally {
      setScheduleLoading(false)
      setScheduleSettled(true)
    }
  }, [applyScheduleToForm])

  const loadAlertsSummary = useCallback(async (): Promise<void> => {
    const reqId = ++alertsSummaryReqIdRef.current
    try {
      const res = await window.api.attendance.alertsSummary()
      if (reqId !== alertsSummaryReqIdRef.current) return
      setAlertsCount(res.count)
      lastBadgeRefreshRef.current = Date.now()
    } catch {
      // Keep previous badge count on background summary failure
    }
  }, [])

  const loadDaily = useCallback(async (): Promise<void> => {
    await runTrackedLoad(dailyReqIdRef, setDailyLoading, async (isLatest) => {
      setDailyError(null)
      try {
        const res = await window.api.attendance.daily({
          date: dailyDate || undefined,
          status: dailyStatus || undefined,
          q: dailyDebouncedQ || undefined,
          limit: PAGE_SIZE,
          offset: dailyOffset
        })
        if (!isLatest()) return
        if (!dailyDateTouchedRef.current && !dailyDate) {
          setDailyDate(res.date)
        }
        setDailyItems(res.items)
        setDailySummary(res.summary)
        setDailyTotal(res.total)
        setDailyHasLoaded(true)
      } catch (err) {
        if (!isLatest()) return
        setDailyError(getIpcErrorMessage(err, 'Failed to load daily attendance'))
      }
    })
  }, [dailyDate, dailyStatus, dailyDebouncedQ, dailyOffset])

  const loadMonthly = useCallback(async (): Promise<void> => {
    await runTrackedLoad(monthlyReqIdRef, setMonthlyLoading, async (isLatest) => {
      setMonthlyError(null)
      try {
        const res = await window.api.attendance.monthly({
          month: monthlyMonth || undefined,
          q: monthlyDebouncedQ || undefined,
          limit: PAGE_SIZE,
          offset: monthlyOffset
        })
        if (!isLatest()) return
        if (!monthlyMonthTouchedRef.current && !monthlyMonth) {
          setMonthlyMonth(res.month)
        }
        setMonthlyItems(res.items)
        setMonthlyTotal(res.total)
        setMonthlyHasLoaded(true)
      } catch (err) {
        if (!isLatest()) return
        setMonthlyError(getIpcErrorMessage(err, 'Failed to load monthly attendance'))
      }
    })
  }, [monthlyMonth, monthlyDebouncedQ, monthlyOffset])

  const loadAlerts = useCallback(async (): Promise<void> => {
    await runTrackedLoad(alertsReqIdRef, setAlertsLoading, async (isLatest) => {
      setAlertsError(null)
      try {
        const res = await window.api.attendance.alerts({
          date: dailyDate || undefined,
          limit: PAGE_SIZE,
          offset: alertsOffset
        })
        if (!isLatest()) return
        setAlertsItems(res.items)
        setAlertsTotal(res.total)
        setAlertsHasLoaded(true)
      } catch (err) {
        if (!isLatest()) return
        setAlertsError(getIpcErrorMessage(err, 'Failed to load attendance alerts'))
      }
    })
  }, [dailyDate, alertsOffset])

  // Debounce daily search
  useEffect(() => {
    const timer = setTimeout(() => {
      const next = dailySearchInput.trim()
      setDailyDebouncedQ((prev) => {
        if (prev !== next) setDailyOffset(0)
        return next
      })
    }, 250)
    return () => clearTimeout(timer)
  }, [dailySearchInput])

  // Debounce monthly search
  useEffect(() => {
    const timer = setTimeout(() => {
      const next = monthlySearchInput.trim()
      setMonthlyDebouncedQ((prev) => {
        if (prev !== next) setMonthlyOffset(0)
        return next
      })
    }, 250)
    return () => clearTimeout(timer)
  }, [monthlySearchInput])

  // Initial schedule load on mount
  useEffect(() => {
    void Promise.resolve().then(() => loadSchedule())
  }, [loadSchedule])

  // Refresh alerts badge on mount & on window focus (throttled to 60s)
  useEffect(() => {
    void Promise.resolve().then(() => loadAlertsSummary())
    const onFocus = (): void => {
      if (Date.now() - lastBadgeRefreshRef.current >= FOCUS_THROTTLE_MS) {
        void loadAlertsSummary()
      }
    }
    window.addEventListener('focus', onFocus)
    return () => {
      window.removeEventListener('focus', onFocus)
    }
  }, [loadAlertsSummary])

  const scheduleLoaded = schedule !== null
  const scheduleUpdatedAt = schedule?.updated_at ?? ''

  // Load active sub-tab data after initial schedule load settles (and schedule loaded)
  useEffect(() => {
    if (!scheduleSettled || !scheduleLoaded) return
    if (subTab === 'daily') {
      void Promise.resolve().then(() => loadDaily())
    } else if (subTab === 'monthly') {
      void Promise.resolve().then(() => loadMonthly())
    } else if (subTab === 'alerts') {
      void Promise.resolve().then(() => loadAlerts())
    }
  }, [
    scheduleSettled,
    scheduleLoaded,
    scheduleTz,
    scheduleUpdatedAt,
    subTab,
    loadDaily,
    loadMonthly,
    loadAlerts
  ])

  const handleManualRefresh = (): void => {
    void loadAlertsSummary()
    if (subTab === 'daily') {
      void loadDaily()
    } else if (subTab === 'monthly') {
      void loadMonthly()
    } else if (subTab === 'alerts') {
      void loadAlerts()
    } else {
      void loadSchedule()
    }
  }

  const toggleWorkingDay = (iso: number): void => {
    setScheduleFormError(null)
    setScheduleSaveSuccess(null)
    setConfirmSaveOpen(false)
    setFormWorkingDays((prev) =>
      prev.includes(iso) ? prev.filter((d) => d !== iso) : [...prev, iso].sort((a, b) => a - b)
    )
  }

  const validateScheduleForm = ():
    | {
        ok: true
        payload: {
          start_time: string
          end_time: string
          grace_minutes: number
          working_days: number[]
          timezone: string
          standard_daily_minutes: number
          min_entry_seconds: number
        }
      }
    | { ok: false; error: string } => {
    const start = formStartTime.trim()
    const end = formEndTime.trim()
    if (!TIME_HHMM_REGEX.test(start) || !TIME_HHMM_REGEX.test(end)) {
      return { ok: false, error: 'Start and end time must use HH:MM (24-hour) format.' }
    }
    if (start >= end) {
      return { ok: false, error: 'Start time must be earlier than end time.' }
    }

    const grace = Number(formGraceMinutes)
    if (!Number.isInteger(grace) || grace < 0 || grace > 120) {
      return { ok: false, error: 'Grace period must be a whole number between 0 and 120 minutes.' }
    }

    if (formWorkingDays.length === 0) {
      return { ok: false, error: 'Select at least one working day.' }
    }

    const tz = normalizeAttendanceTimezone(formTimezone)
    if (!tz) {
      return { ok: false, error: 'Please select a timezone.' }
    }

    const hours = Number(formStandardHours)
    if (!Number.isFinite(hours) || hours < 0.5 || hours > 24) {
      return { ok: false, error: 'Standard daily hours must be between 0.5 and 24.' }
    }
    const standardMinutes = Math.round(hours * 60)
    if (standardMinutes < 30 || standardMinutes > 1440) {
      return { ok: false, error: 'Standard daily hours must be between 0.5 and 24.' }
    }

    const minSeconds = Number(formMinEntrySeconds)
    if (!Number.isInteger(minSeconds) || minSeconds < 0 || minSeconds > 3600) {
      return {
        ok: false,
        error: 'Minimum timer length must be a whole number between 0 and 3600 seconds.'
      }
    }

    return {
      ok: true,
      payload: {
        start_time: start,
        end_time: end,
        grace_minutes: grace,
        working_days: [...formWorkingDays].sort((a, b) => a - b),
        timezone: tz,
        standard_daily_minutes: standardMinutes,
        min_entry_seconds: minSeconds
      }
    }
  }

  const handleRequestSaveSchedule = (e: React.FormEvent): void => {
    e.preventDefault()
    setScheduleFormError(null)
    setScheduleSaveSuccess(null)
    const validation = validateScheduleForm()
    if (!validation.ok) {
      setScheduleFormError(validation.error)
      return
    }
    setConfirmSaveOpen(true)
  }

  const handleConfirmSaveSchedule = async (): Promise<void> => {
    const validation = validateScheduleForm()
    if (!validation.ok) {
      setScheduleFormError(validation.error)
      setConfirmSaveOpen(false)
      return
    }
    setSavingSchedule(true)
    setScheduleFormError(null)
    setScheduleSaveSuccess(null)
    try {
      const res = await window.api.attendance.updateSchedule(validation.payload)
      setSchedule(res.schedule)
      applyScheduleToForm(res.schedule)
      setConfirmSaveOpen(false)
      setScheduleSaveSuccess(
        'Work schedule saved. Attendance reports will reflect the updated rules.'
      )
      void loadAlertsSummary()
    } catch (err) {
      setScheduleFormError(getIpcErrorMessage(err, 'Failed to update schedule'))
      setConfirmSaveOpen(false)
    } finally {
      setSavingSchedule(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* Header + Segmented Switcher + Alerts Badge + Manual Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base font-bold text-[var(--text-primary)] tracking-tight">
              Attendance
            </h2>
            <Badge variant="outline" className="text-[11px] font-medium">
              <Clock className="w-3 h-3" />
              Timezone: {scheduleTz || '—'}
            </Badge>
            <button
              type="button"
              onClick={() => setSubTab('alerts')}
              aria-label={`View attendance alerts (${alertsCount})`}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
            >
              <Bell className="w-3.5 h-3.5 text-[var(--color-warning)]" />
              <span>Alerts</span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[11px] tabular-nums font-bold ${
                  alertsCount > 0
                    ? 'bg-[var(--color-danger)]/20 text-[var(--color-danger)]'
                    : 'bg-[var(--bg-hover)] text-[var(--text-muted)]'
                }`}
              >
                {alertsCount}
              </span>
            </button>
          </div>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            Based on synced entries. A running timer counts as checked in; its hours are added when
            it stops.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-app)] p-0.5">
            {(
              [
                { id: 'daily', label: 'Daily' },
                { id: 'monthly', label: 'Monthly' },
                { id: 'alerts', label: 'Alerts', count: alertsCount },
                { id: 'schedule', label: 'Schedule' }
              ] as Array<{ id: AttendanceSubTab; label: string; count?: number }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`px-3 py-1.5 rounded-[var(--radius-sm)] text-xs font-semibold cursor-pointer transition-colors inline-flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                  subTab === tab.id
                    ? 'bg-[var(--accent-muted)] text-[var(--accent-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span>{tab.label}</span>
                {typeof tab.count === 'number' && (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] tabular-nums font-bold ${
                      tab.count > 0
                        ? 'bg-[var(--color-danger)]/20 text-[var(--color-danger)]'
                        : 'bg-[var(--bg-hover)] text-[var(--text-muted)]'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            ))}
          </div>

          <Button
            size="sm"
            variant="outline"
            disabled={savingSchedule}
            onClick={handleManualRefresh}
            aria-label="Refresh attendance"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </Button>
        </div>
      </div>

      {scheduleLoadError && !schedule ? (
        <Card>
          <CardContent className="p-5">
            <div className="px-3.5 py-3 rounded-[var(--radius-sm)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-[var(--text-primary)] flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-[var(--color-danger)] shrink-0" />
                <span>{scheduleLoadError}</span>
              </div>
              <Button size="sm" variant="outline" onClick={() => void loadSchedule()}>
                Retry
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : !schedule ? (
        <Card>
          <CardContent className="p-5 space-y-3">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
          </CardContent>
        </Card>
      ) : (
        <>
          {/* DAILY TAB */}
          {subTab === 'daily' && (
            <div className="space-y-4">
              {/* Summary cards */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                <Card>
                  <CardContent className="p-3.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Employees
                    </div>
                    <div className="text-lg font-bold text-[var(--text-primary)] mt-1 tabular-nums">
                      {dailySummary.total}
                    </div>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-3.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Present
                    </div>
                    <div className="text-lg font-bold text-emerald-300 mt-1 tabular-nums">
                      {dailySummary.checked_in ?? dailySummary.present}
                    </div>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-3.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Early arrivals
                    </div>
                    <div className="text-lg font-bold text-sky-300 mt-1 tabular-nums">
                      {dailySummary.early_arrival ?? 0}
                    </div>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-3.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Late / Early
                    </div>
                    <div className="text-lg font-bold text-amber-300 mt-1 tabular-nums">
                      {dailySummary.late + dailySummary.early_departure + dailySummary.late_early}
                    </div>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-3.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Absent / Not Checked In
                    </div>
                    <div className="text-lg font-bold text-rose-300 mt-1 tabular-nums">
                      {dailySummary.absent + dailySummary.not_checked_in}
                    </div>
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardContent className="p-0">
                  {/* Filters */}
                  <div className="p-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <div className="flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                        <input
                          type="date"
                          aria-label="Daily attendance date"
                          value={dailyDate || maxTodayDate}
                          max={maxTodayDate}
                          onChange={(e) => {
                            dailyDateTouchedRef.current = true
                            setDailyDate(e.target.value)
                            setDailyOffset(0)
                            setAlertsOffset(0)
                          }}
                          className="px-2.5 py-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                        />
                      </div>

                      <select
                        aria-label="Filter by status"
                        value={dailyStatus}
                        onChange={(e) => {
                          setDailyStatus(e.target.value as AttendanceStatus | '')
                          setDailyOffset(0)
                        }}
                        className="px-2.5 py-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                      >
                        <option value="">All statuses</option>
                        {DAILY_STATUS_OPTIONS.map((st) => (
                          <option key={st} value={st}>
                            {getAttendanceStatusMeta(st).label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={dailySearchInput}
                        onChange={(e) => setDailySearchInput(e.target.value)}
                        placeholder="Search employees..."
                        aria-label="Search employees"
                        className="w-52 pl-8 pr-2.5 py-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                      />
                    </div>
                  </div>

                  {dailyLoading && dailyHasLoaded && (
                    <div
                      aria-label="Refreshing daily attendance"
                      className="h-0.5 w-full bg-[var(--accent-primary)]/20 overflow-hidden"
                    >
                      <div className="h-full w-1/3 bg-[var(--accent-primary)] animate-pulse" />
                    </div>
                  )}

                  {dailyError && (
                    <div className="mx-4 mt-3 px-3.5 py-2.5 rounded-[var(--radius-sm)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-[var(--text-primary)] flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 text-[var(--color-danger)] shrink-0" />
                        <span>{dailyError}</span>
                      </div>
                      <Button size="sm" variant="outline" onClick={() => void loadDaily()}>
                        Retry
                      </Button>
                    </div>
                  )}

                  {!(dailyError && !dailyHasLoaded) &&
                    (dailyLoading && !dailyHasLoaded ? (
                      <div className="p-4 space-y-2.5">
                        <Skeleton className="h-9 w-full" />
                        <Skeleton className="h-9 w-full" />
                        <Skeleton className="h-9 w-full" />
                      </div>
                    ) : dailyItems.length === 0 ? (
                      <div className="py-12 px-4 text-center text-sm font-medium text-[var(--text-secondary)]">
                        No employees match the selected filters.
                      </div>
                    ) : (
                      <div
                        className={`overflow-x-auto transition-opacity ${dailyLoading ? 'opacity-65' : ''}`}
                      >
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-app)]/40 text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                              <th className="py-2.5 px-4 font-semibold">Employee</th>
                              <th className="py-2.5 px-3 font-semibold whitespace-nowrap">
                                First check-in
                              </th>
                              <th className="py-2.5 px-3 font-semibold whitespace-nowrap">
                                Last check-out
                              </th>
                              <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                                Total hours
                              </th>
                              <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                                Overtime
                              </th>
                              <th className="py-2.5 px-4 font-semibold whitespace-nowrap">
                                Status
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--border-subtle)] text-xs">
                            {dailyItems.map((row) => {
                              const meta = getAttendanceStatusMeta(row.status)
                              return (
                                <tr
                                  key={row.user_id}
                                  className="hover:bg-[var(--bg-row-hover)] transition-colors"
                                >
                                  <td className="py-2.5 px-4 max-w-[240px]">
                                    <button
                                      type="button"
                                      onClick={() => setSelectedDailyUserId(row.user_id)}
                                      className="font-medium text-sm text-[var(--text-primary)] hover:text-[var(--accent-text)] hover:underline truncate block max-w-full text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] rounded-[var(--radius-xs)]"
                                      title={row.user_name}
                                    >
                                      {row.user_name}
                                    </button>
                                    <div
                                      className="text-[11px] text-[var(--text-secondary)] truncate"
                                      title={row.user_email}
                                    >
                                      {row.user_email}
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3 tabular-nums whitespace-nowrap text-[var(--text-primary)]">
                                    <div>
                                      {formatTimeInTimezone(row.first_check_in, scheduleTz)}
                                    </div>
                                    {(row.early_arrival_minutes ?? 0) > 0 && (
                                      <div className="text-[11px] text-sky-300">
                                        {formatAttendanceDuration(
                                          (row.early_arrival_minutes ?? 0) * 60_000
                                        )}{' '}
                                        early
                                      </div>
                                    )}
                                    {(row.late_minutes ?? 0) > 0 && (
                                      <div className="text-[11px] text-amber-300">
                                        {formatAttendanceDuration((row.late_minutes ?? 0) * 60_000)}{' '}
                                        late
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-3 tabular-nums whitespace-nowrap text-[var(--text-primary)]">
                                    {formatTimeInTimezone(row.last_check_out, scheduleTz)}
                                  </td>
                                  <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap font-semibold text-[var(--text-primary)]">
                                    {formatAttendanceDuration(row.total_duration_ms)}
                                  </td>
                                  <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap text-[var(--text-secondary)]">
                                    {row.overtime_ms > 0
                                      ? formatAttendanceDuration(row.overtime_ms)
                                      : '—'}
                                  </td>
                                  <td className="py-2.5 px-4 whitespace-nowrap">
                                    <div className="inline-flex items-center gap-1.5">
                                      <Badge variant={meta.variant}>{meta.label}</Badge>
                                      {row.has_open_entry && (
                                        <Badge variant="info" dot>
                                          Timer open
                                        </Badge>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              )
                            })}
                          </tbody>
                        </table>
                      </div>
                    ))}

                  <Pagination
                    total={dailyTotal}
                    limit={PAGE_SIZE}
                    offset={dailyOffset}
                    disabled={dailyLoading}
                    onPageChange={setDailyOffset}
                  />
                </CardContent>
              </Card>
            </div>
          )}

          {/* MONTHLY TAB */}
          {subTab === 'monthly' && (
            <Card>
              <CardContent className="p-0">
                <div className="p-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    <input
                      type="month"
                      aria-label="Monthly attendance month"
                      value={monthlyMonth || maxCurrentMonth}
                      max={maxCurrentMonth}
                      onChange={(e) => {
                        monthlyMonthTouchedRef.current = true
                        setMonthlyMonth(e.target.value)
                        setMonthlyOffset(0)
                      }}
                      className="px-2.5 py-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                    />
                  </div>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={monthlySearchInput}
                      onChange={(e) => setMonthlySearchInput(e.target.value)}
                      placeholder="Search employees..."
                      aria-label="Search monthly employees"
                      className="w-52 pl-8 pr-2.5 py-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                    />
                  </div>
                </div>

                {monthlyLoading && monthlyHasLoaded && (
                  <div
                    aria-label="Refreshing monthly attendance"
                    className="h-0.5 w-full bg-[var(--accent-primary)]/20 overflow-hidden"
                  >
                    <div className="h-full w-1/3 bg-[var(--accent-primary)] animate-pulse" />
                  </div>
                )}

                {monthlyError && (
                  <div className="mx-4 mt-3 px-3.5 py-2.5 rounded-[var(--radius-sm)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-[var(--text-primary)] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-[var(--color-danger)] shrink-0" />
                      <span>{monthlyError}</span>
                    </div>
                    <Button size="sm" variant="outline" onClick={() => void loadMonthly()}>
                      Retry
                    </Button>
                  </div>
                )}

                {!(monthlyError && !monthlyHasLoaded) &&
                  (monthlyLoading && !monthlyHasLoaded ? (
                    <div className="p-4 space-y-2.5">
                      <Skeleton className="h-9 w-full" />
                      <Skeleton className="h-9 w-full" />
                      <Skeleton className="h-9 w-full" />
                    </div>
                  ) : monthlyItems.length === 0 ? (
                    <div className="py-12 px-4 text-center text-sm font-medium text-[var(--text-secondary)]">
                      No employees found for this month.
                    </div>
                  ) : (
                    <div
                      className={`overflow-x-auto transition-opacity ${monthlyLoading ? 'opacity-65' : ''}`}
                    >
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-app)]/40 text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                            <th className="py-2.5 px-4 font-semibold">Employee</th>
                            <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                              Working days
                            </th>
                            <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                              Days present
                            </th>
                            <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                              Late days
                            </th>
                            <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                              Early departures
                            </th>
                            <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                              Absences
                            </th>
                            <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                              Incomplete
                            </th>
                            <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                              Leave days
                            </th>
                            <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                              Unpaid
                            </th>
                            <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                              Total hours
                            </th>
                            <th className="py-2.5 px-4 font-semibold text-right whitespace-nowrap">
                              Overtime hours
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-subtle)] text-xs">
                          {monthlyItems.map((row) => (
                            <tr
                              key={row.user_id}
                              className="hover:bg-[var(--bg-row-hover)] transition-colors"
                            >
                              <td className="py-2.5 px-4 max-w-[220px]">
                                <div
                                  className="font-medium text-sm text-[var(--text-primary)] truncate"
                                  title={row.user_name}
                                >
                                  {row.user_name}
                                </div>
                                <div
                                  className="text-[11px] text-[var(--text-secondary)] truncate"
                                  title={row.user_email}
                                >
                                  {row.user_email}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap text-[var(--text-secondary)]">
                                {row.working_days}
                              </td>
                              <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap font-semibold text-[var(--text-primary)]">
                                {row.days_present}
                              </td>
                              <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap text-[var(--text-secondary)]">
                                {row.late_days}
                              </td>
                              <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap text-[var(--text-secondary)]">
                                {row.early_departures}
                              </td>
                              <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap text-[var(--text-secondary)]">
                                {row.absences}
                              </td>
                              <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap text-[var(--text-secondary)]">
                                {row.incomplete_days}
                              </td>
                              <td
                                className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap text-[var(--text-secondary)]"
                                title={
                                  row.leave_days
                                    ? `Casual: ${row.leave_days.casual}, Sick: ${row.leave_days.sick}, Paid: ${row.leave_days.paid}, Unpaid: ${row.leave_days.unpaid}`
                                    : undefined
                                }
                              >
                                {row.leave_days?.total ?? 0}
                              </td>
                              <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap text-[var(--text-secondary)]">
                                {row.unpaid_leave_days ?? row.leave_days?.unpaid ?? 0}
                              </td>
                              <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap font-semibold text-[var(--text-primary)]">
                                {formatAttendanceDuration(row.total_duration_ms)}
                              </td>
                              <td className="py-2.5 px-4 text-right tabular-nums whitespace-nowrap text-[var(--text-secondary)]">
                                {row.overtime_ms > 0
                                  ? formatAttendanceDuration(row.overtime_ms)
                                  : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))}

                <Pagination
                  total={monthlyTotal}
                  limit={PAGE_SIZE}
                  offset={monthlyOffset}
                  disabled={monthlyLoading}
                  onPageChange={setMonthlyOffset}
                />
              </CardContent>
            </Card>
          )}

          {/* ALERTS TAB */}
          {subTab === 'alerts' && (
            <Card>
              <CardContent className="p-0">
                <div className="p-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <Bell className="w-4 h-4 text-[var(--color-warning)]" />
                    <span>
                      Missing-attendance alerts for{' '}
                      <strong className="text-[var(--text-primary)]">
                        {dailyDate || maxTodayDate}
                      </strong>
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="attendance-alerts-date"
                      className="text-xs font-medium text-[var(--text-secondary)]"
                    >
                      Date (shared with Daily)
                    </label>
                    <input
                      id="attendance-alerts-date"
                      type="date"
                      aria-label="Date (shared with Daily)"
                      value={dailyDate || maxTodayDate}
                      max={maxTodayDate}
                      onChange={(e) => {
                        dailyDateTouchedRef.current = true
                        setDailyDate(e.target.value)
                        setAlertsOffset(0)
                        setDailyOffset(0)
                      }}
                      className="px-2.5 py-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
                    />
                  </div>
                </div>

                {alertsLoading && alertsHasLoaded && (
                  <div
                    aria-label="Refreshing attendance alerts"
                    className="h-0.5 w-full bg-[var(--accent-primary)]/20 overflow-hidden"
                  >
                    <div className="h-full w-1/3 bg-[var(--accent-primary)] animate-pulse" />
                  </div>
                )}

                {alertsError && (
                  <div className="mx-4 mt-3 px-3.5 py-2.5 rounded-[var(--radius-sm)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-[var(--text-primary)] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-[var(--color-danger)] shrink-0" />
                      <span>{alertsError}</span>
                    </div>
                    <Button size="sm" variant="outline" onClick={() => void loadAlerts()}>
                      Retry
                    </Button>
                  </div>
                )}

                {!(alertsError && !alertsHasLoaded) &&
                  (alertsLoading && !alertsHasLoaded ? (
                    <div className="p-4 space-y-2.5">
                      <Skeleton className="h-9 w-full" />
                      <Skeleton className="h-9 w-full" />
                    </div>
                  ) : alertsItems.length === 0 ? (
                    <div className="py-12 px-4 text-center text-sm font-medium text-[var(--text-secondary)]">
                      No attendance alerts for this date.
                    </div>
                  ) : (
                    <div
                      className={`overflow-x-auto transition-opacity ${alertsLoading ? 'opacity-65' : ''}`}
                    >
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-app)]/40 text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                            <th className="py-2.5 px-4 font-semibold">Employee</th>
                            <th className="py-2.5 px-4 font-semibold">Reason</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-subtle)] text-xs">
                          {alertsItems.map((item) => {
                            const meta = getAlertReasonMeta(item.reason)
                            return (
                              <tr
                                key={item.user_id}
                                className="hover:bg-[var(--bg-row-hover)] transition-colors"
                              >
                                <td className="py-2.5 px-4">
                                  <div className="font-medium text-sm text-[var(--text-primary)]">
                                    {item.user_name}
                                  </div>
                                  <div className="text-[11px] text-[var(--text-secondary)]">
                                    {item.user_email}
                                  </div>
                                </td>
                                <td className="py-2.5 px-4">
                                  <Badge variant={meta.variant}>{meta.label}</Badge>
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  ))}

                <Pagination
                  total={alertsTotal}
                  limit={PAGE_SIZE}
                  offset={alertsOffset}
                  disabled={alertsLoading}
                  onPageChange={setAlertsOffset}
                />
              </CardContent>
            </Card>
          )}

          {/* SCHEDULE TAB */}
          {subTab === 'schedule' && (
            <Card>
              <CardContent className="p-5">
                <div className="flex items-center gap-2 mb-4">
                  <Settings2 className="w-4 h-4 text-[var(--accent-text)]" />
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    Work Schedule Configuration
                  </h3>
                </div>

                {scheduleLoadError && (
                  <div className="mb-4 px-3.5 py-2.5 rounded-[var(--radius-sm)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-[var(--text-primary)] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-[var(--color-danger)] shrink-0" />
                      <span>{scheduleLoadError}</span>
                    </div>
                    <Button size="sm" variant="outline" onClick={() => void loadSchedule()}>
                      Retry
                    </Button>
                  </div>
                )}

                {scheduleLoading ? (
                  <div className="space-y-3">
                    <Skeleton className="h-9 w-full" />
                    <Skeleton className="h-9 w-full" />
                    <Skeleton className="h-9 w-full" />
                  </div>
                ) : (
                  <form onSubmit={handleRequestSaveSchedule} className="space-y-4 max-w-2xl">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                          Start time
                        </label>
                        <input
                          type="time"
                          value={formStartTime}
                          disabled={savingSchedule}
                          onChange={(e) => {
                            setFormStartTime(e.target.value)
                            setConfirmSaveOpen(false)
                            setScheduleSaveSuccess(null)
                          }}
                          className="w-full px-2.5 py-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] disabled:opacity-60"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                          End time
                        </label>
                        <input
                          type="time"
                          value={formEndTime}
                          disabled={savingSchedule}
                          onChange={(e) => {
                            setFormEndTime(e.target.value)
                            setConfirmSaveOpen(false)
                            setScheduleSaveSuccess(null)
                          }}
                          className="w-full px-2.5 py-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] disabled:opacity-60"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                          Grace period (minutes)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={120}
                          step={1}
                          value={formGraceMinutes}
                          disabled={savingSchedule}
                          onChange={(e) => {
                            setFormGraceMinutes(e.target.value)
                            setConfirmSaveOpen(false)
                            setScheduleSaveSuccess(null)
                          }}
                          className="w-full px-2.5 py-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] disabled:opacity-60"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                        Working days
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {ISO_WEEKDAYS.map((day) => {
                          const active = formWorkingDays.includes(day.iso)
                          return (
                            <button
                              key={day.iso}
                              type="button"
                              disabled={savingSchedule}
                              onClick={() => toggleWorkingDay(day.iso)}
                              aria-pressed={active}
                              className={`px-3 py-1.5 rounded-[var(--radius-sm)] text-xs font-semibold border cursor-pointer transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${
                                active
                                  ? 'bg-[var(--accent-muted)] text-[var(--accent-text)] border-[var(--accent-primary)]/40'
                                  : 'bg-[var(--bg-app)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              {day.label}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                          Schedule timezone
                        </label>
                        <select
                          aria-label="Schedule timezone"
                          value={formTimezone}
                          disabled={savingSchedule}
                          onChange={(e) => {
                            setFormTimezone(e.target.value)
                            setConfirmSaveOpen(false)
                            setScheduleSaveSuccess(null)
                          }}
                          className="w-full px-2.5 py-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] disabled:opacity-60"
                        >
                          {timezoneOptions.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="space-y-3">
                        <div>
                          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                            Standard daily hours
                          </label>
                          <input
                            type="number"
                            min={0.5}
                            max={24}
                            step={0.5}
                            value={formStandardHours}
                            disabled={savingSchedule}
                            onChange={(e) => {
                              setFormStandardHours(e.target.value)
                              setConfirmSaveOpen(false)
                              setScheduleSaveSuccess(null)
                            }}
                            className="w-full px-2.5 py-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] disabled:opacity-60"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                            Minimum timer length (seconds)
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={3600}
                            step={1}
                            value={formMinEntrySeconds}
                            disabled={savingSchedule}
                            onChange={(e) => {
                              setFormMinEntrySeconds(e.target.value)
                              setConfirmSaveOpen(false)
                              setScheduleSaveSuccess(null)
                            }}
                            className="w-full px-2.5 py-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] disabled:opacity-60"
                          />
                        </div>
                      </div>
                    </div>

                    {scheduleFormError && (
                      <div className="px-3.5 py-2 rounded-[var(--radius-sm)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-xs text-[var(--text-primary)] flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 text-[var(--color-danger)] shrink-0" />
                        <span>{scheduleFormError}</span>
                      </div>
                    )}

                    {scheduleSaveSuccess && (
                      <div className="px-3.5 py-2 rounded-[var(--radius-sm)] border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-300 flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>{scheduleSaveSuccess}</span>
                      </div>
                    )}

                    {confirmSaveOpen ? (
                      <div className="px-3.5 py-3 rounded-[var(--radius-sm)] border border-[var(--color-warning)]/30 bg-[var(--color-warning-bg)] text-xs text-[var(--text-primary)] space-y-2">
                        <p>
                          Changing the schedule recalculates past attendance reports using the new
                          rules. Confirm saving these changes?
                        </p>
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            disabled={savingSchedule}
                            onClick={() => void handleConfirmSaveSchedule()}
                          >
                            {savingSchedule ? 'Saving...' : 'Confirm & Save'}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={savingSchedule}
                            onClick={() => setConfirmSaveOpen(false)}
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center gap-3 pt-1">
                        <Button type="submit" size="sm" disabled={savingSchedule}>
                          Save Schedule
                        </Button>
                        <span className="text-[11px] text-[var(--text-muted)]">
                          Changing the schedule recalculates past attendance reports.
                        </span>
                      </div>
                    )}
                  </form>
                )}
              </CardContent>
            </Card>
          )}
        </>
      )}

      <AttendanceDetailDrawer
        row={selectedDailyRow}
        date={dailyDate}
        timezone={scheduleTz}
        onClose={handleCloseDailyDrawer}
      />
    </div>
  )
}
