// src/renderer/src/pages/holidays/HolidayYearView.tsx
// Read-only employee Holidays page: 12 responsive month cards with structured holiday rows.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, WifiOff } from 'lucide-react'
import type { HolidayItem } from '../../../../preload/index'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { formatFriendlyLeaveError } from '../leave/leaveFormUtils'
import {
  MAX_HOLIDAY_YEAR,
  MIN_HOLIDAY_YEAR,
  clampHolidayYear,
  groupHolidaysByMonth
} from './holidayViewUtils'

interface HolidayYearViewProps {
  currentUserId: string
}

const SKELETON_CARD_INDEXES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]

export function HolidayYearView({ currentUserId }: HolidayYearViewProps): React.ReactElement {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  )
  const [selectedYear, setSelectedYear] = useState<number>(() =>
    clampHolidayYear(new Date().getUTCFullYear())
  )
  const [scheduleTodayDate, setScheduleTodayDate] = useState<string | null>(null)
  const [scheduleDateError, setScheduleDateError] = useState<boolean>(false)

  const [yearCache, setYearCache] = useState<Record<number, HolidayItem[]>>({})
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const yearSeqRef = useRef<Record<number, number>>({})
  const cacheRef = useRef<Record<number, HolidayItem[]>>({})
  const scheduleSeqRef = useRef<number>(0)
  const currentMonthRef = useRef<HTMLElement | null>(null)
  const hasScrolledInitialRef = useRef<boolean>(false)

  const currentScheduleYear = scheduleTodayDate
    ? clampHolidayYear(Number(scheduleTodayDate.slice(0, 4)))
    : null
  const currentScheduleMonthIdx = scheduleTodayDate
    ? Number(scheduleTodayDate.slice(5, 7)) - 1
    : null

  const fetchScheduleTodayDate = useCallback(async (): Promise<void> => {
    if (!window.api?.leave?.listMine) return
    const nextSeq = ++scheduleSeqRef.current
    setScheduleDateError(false)
    try {
      const res = await window.api.leave.listMine({ limit: 1, offset: 0 })
      if (scheduleSeqRef.current !== nextSeq) return
      if (res.today_local_date) {
        setScheduleTodayDate(res.today_local_date)
        setSelectedYear((prev) =>
          hasScrolledInitialRef.current
            ? prev
            : clampHolidayYear(Number(res.today_local_date!.slice(0, 4)))
        )
      } else {
        setScheduleDateError(true)
      }
    } catch {
      if (scheduleSeqRef.current !== nextSeq) return
      setScheduleDateError(true)
    }
  }, [])

  const fetchYear = useCallback(async (year: number, force = false): Promise<void> => {
    if (!window.api?.holidays) return
    if (!force && cacheRef.current[year]) return

    const nextSeq = (yearSeqRef.current[year] ?? 0) + 1
    yearSeqRef.current[year] = nextSeq
    setErrorMsg(null)

    try {
      const res = await window.api.holidays.list(year)
      if (yearSeqRef.current[year] !== nextSeq) return
      const items = res.items ?? []
      cacheRef.current = { ...cacheRef.current, [year]: items }
      setYearCache((prev) => ({ ...prev, [year]: items }))
    } catch (err) {
      if (yearSeqRef.current[year] !== nextSeq) return
      setErrorMsg(formatFriendlyLeaveError(err, 'Failed to load holidays'))
    }
  }, [])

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

  // Reset cache and state on logout / user switch
  useEffect(() => {
    if (!window.api?.auth?.onChanged) return
    return window.api.auth.onChanged((status) => {
      if (!status.authenticated || status.user?.id !== currentUserId) {
        cacheRef.current = {}
        yearSeqRef.current = {}
        scheduleSeqRef.current += 1
        hasScrolledInitialRef.current = false
        setScheduleTodayDate(null)
        setScheduleDateError(false)
        setYearCache({})
        setErrorMsg(null)
      }
    })
  }, [currentUserId])

  // Initial schedule date fetch when online
  useEffect(() => {
    if (!isOnline) return
    const t = setTimeout(() => {
      void fetchScheduleTodayDate()
    }, 0)
    return () => clearTimeout(t)
  }, [isOnline, fetchScheduleTodayDate])

  // Fetch selected year
  useEffect(() => {
    if (!isOnline) return
    const t = setTimeout(() => {
      void fetchYear(selectedYear)
    }, 0)
    return () => clearTimeout(t)
  }, [isOnline, selectedYear, fetchYear])

  // Clear cache and refetch on leave:changed (Main broadcasts 'leave:changed' for holiday mutations)
  useEffect(() => {
    if (!window.api?.leave?.onChanged) return
    return window.api.leave.onChanged(() => {
      cacheRef.current = {}
      setYearCache({})
      if (!isOnline) return
      void fetchYear(selectedYear, true)
    })
  }, [isOnline, selectedYear, fetchYear])

  // Scroll current month into view only on first open and only when viewing current year
  useEffect(() => {
    if (
      hasScrolledInitialRef.current ||
      !scheduleTodayDate ||
      currentScheduleYear === null ||
      selectedYear !== currentScheduleYear
    ) {
      return
    }
    if (currentMonthRef.current && typeof currentMonthRef.current.scrollIntoView === 'function') {
      currentMonthRef.current.scrollIntoView({ block: 'nearest' })
      hasScrolledInitialRef.current = true
    }
  }, [scheduleTodayDate, currentScheduleYear, selectedYear, yearCache])

  const selectedHolidays = yearCache[selectedYear] ?? []
  const isYearLoading = isOnline && !yearCache[selectedYear] && !errorMsg

  const sections = useMemo(
    () => groupHolidaysByMonth(selectedHolidays, selectedYear),
    [selectedHolidays, selectedYear]
  )

  return (
    <div className="space-y-5">
      {/* Page Header & Year Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <CalendarDays className="w-5 h-5 text-[var(--accent-primary)]" />
          <h1 className="text-lg font-semibold text-[var(--text-primary)]">
            Company Holidays ({selectedYear})
          </h1>
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            aria-label="Previous year"
            disabled={selectedYear <= MIN_HOLIDAY_YEAR}
            onClick={() => setSelectedYear((y) => clampHolidayYear(y - 1))}
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={currentScheduleYear === null || selectedYear === currentScheduleYear}
            onClick={() => {
              if (currentScheduleYear !== null) setSelectedYear(currentScheduleYear)
            }}
          >
            This year
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            aria-label="Next year"
            disabled={selectedYear >= MAX_HOLIDAY_YEAR}
            onClick={() => setSelectedYear((y) => clampHolidayYear(y + 1))}
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </Button>
        </div>
      </div>

      {/* Explicit Offline State */}
      {!isOnline && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-[var(--radius-md)] border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-300"
        >
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>Offline: Holidays cannot be loaded while disconnected.</span>
        </div>
      )}

      {/* Schedule Date Failure Note (still renders 12 month cards below without current/today marks) */}
      {isOnline && scheduleDateError && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300"
        >
          <span>Couldn&apos;t load today&apos;s date</span>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => void fetchScheduleTodayDate()}
          >
            Retry
          </Button>
        </div>
      )}

      {/* Error State for Year Fetch */}
      {errorMsg && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300"
        >
          <span>{errorMsg}</span>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={!isOnline}
            onClick={() => void fetchYear(selectedYear, true)}
          >
            Retry
          </Button>
        </div>
      )}

      {/* Body: 12-Month Responsive Card Grid */}
      {!isOnline && !yearCache[selectedYear] ? null : isYearLoading ? (
        <div
          className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4"
          aria-label="Loading holidays"
        >
          {SKELETON_CARD_INDEXES.map((i) => (
            <Card key={i} className="min-h-[11rem] p-4 space-y-3">
              <div className="h-4 w-28 rounded bg-[var(--bg-surface)] animate-pulse" />
              <div className="space-y-2 pt-2">
                <div className="h-6 rounded bg-[var(--bg-surface)] animate-pulse" />
                <div className="h-6 rounded bg-[var(--bg-surface)] animate-pulse" />
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {sections.map((sec) => {
            const isCurrentMonth =
              scheduleTodayDate !== null &&
              currentScheduleYear === selectedYear &&
              currentScheduleMonthIdx === sec.monthIndex
            return (
              <section
                key={`${sec.year}-${sec.monthIndex}`}
                ref={isCurrentMonth ? currentMonthRef : undefined}
                aria-label={`${sec.monthName} ${sec.year}`}
                className="flex"
              >
                <Card
                  className={`w-full min-h-[11rem] flex flex-col p-4 ${
                    isCurrentMonth
                      ? 'border-[var(--accent-primary)]/50 bg-[var(--accent-muted)]/20'
                      : ''
                  }`}
                >
                  {/* Card Header */}
                  <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[var(--border-subtle)]/70">
                    <h3 className="text-sm font-semibold text-[var(--text-primary)] flex items-baseline gap-1.5">
                      <span>{sec.monthName}</span>
                      <span className="text-xs font-normal text-[var(--text-muted)]">
                        {sec.year}
                      </span>
                    </h3>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isCurrentMonth && <Badge variant="info">Current</Badge>}
                      {sec.countLabel && <Badge variant="neutral">{sec.countLabel}</Badge>}
                    </div>
                  </div>

                  {/* Card Body */}
                  {sec.rows.length === 0 ? (
                    <div className="flex-1 flex items-center justify-center py-6">
                      <p className="text-xs text-[var(--text-muted)] opacity-60">No holidays</p>
                    </div>
                  ) : (
                    <ul className="divide-y divide-[var(--border-subtle)]/60 pt-1">
                      {sec.rows.map((row) => {
                        const isToday =
                          scheduleTodayDate !== null &&
                          scheduleTodayDate >= row.startDate &&
                          scheduleTodayDate <= row.endDate
                        const isPast =
                          scheduleTodayDate !== null && row.endDate < scheduleTodayDate
                        return (
                          <li
                            key={row.key}
                            className={`min-h-[2.25rem] py-2 flex items-center gap-2.5 text-xs ${
                              isPast ? 'opacity-55' : ''
                            }`}
                          >
                            <span className="w-24 shrink-0 tabular-nums font-medium text-[var(--text-primary)]">
                              {row.dateLabel}
                            </span>
                            <div className="flex-1 min-w-0 flex items-center gap-1.5">
                              <span
                                title={row.name}
                                className="truncate font-medium text-[var(--text-primary)]"
                              >
                                {row.name}
                              </span>
                              {isToday && <Badge variant="success">Today</Badge>}
                            </div>
                            <span className="shrink-0 text-[11px] text-[var(--text-secondary)]">
                              {row.weekdayLabel}
                            </span>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </Card>
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}
