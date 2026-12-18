// src/renderer/src/pages/leave/LeaveAdminView.tsx
// Admin & Manager Leave & Holiday Management view (manager = strictly read-only).

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Calendar, RefreshCw, Search, ShieldAlert, WifiOff } from 'lucide-react'
import type {
  AllocateYearlyLeaveResult,
  AuthStatus,
  HolidayItem,
  LeaveCalendarEntry,
  LeaveRequestItem,
  LeaveRequestStatus,
  LeaveTypeWithPolicy,
  PaginatedTeamUserBalances
} from '../../../../preload/index'
import { getIpcErrorMessage } from '../../../../shared/ipcErrorUtils'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Pagination } from '../../components/ui/Pagination'

interface LeaveAdminViewProps {
  authStatus: AuthStatus
}

type AdminLeaveSubTab = 'requests' | 'calendar' | 'balances' | 'policies' | 'holidays'

const PAGE_LIMIT = 10

function getCurrentMonthValue(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function getMonthRange(ym: string): { from: string; to: string } {
  const [yStr, mStr] = ym.split('-')
  const year = Number(yStr)
  const month = Number(mStr)
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return { from: `${new Date().getFullYear()}-01-01`, to: `${new Date().getFullYear()}-01-31` }
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return {
    from: `${yStr}-${mStr}-01`,
    to: `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`
  }
}

function getStatusVariant(status: LeaveRequestStatus): 'warning' | 'success' | 'danger' | 'neutral' {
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

export function LeaveAdminView({ authStatus }: LeaveAdminViewProps): React.JSX.Element {
  const role = authStatus.user?.role
  const currentUserId = authStatus.user?.id ?? ''
  const isAdmin = role === 'admin' || role === 'super_admin'
  const isSuperAdmin = role === 'super_admin'
  const currentYear = new Date().getFullYear()

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  )
  const [subTab, setSubTab] = useState<AdminLeaveSubTab>('requests')
  const [selectedYear, setSelectedYear] = useState<number>(currentYear)
  const [loading, setLoading] = useState<boolean>(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  // Requests queue state
  const [statusFilter, setStatusFilter] = useState<LeaveRequestStatus | ''>('pending')
  const [requests, setRequests] = useState<LeaveRequestItem[]>([])
  const [requestsTotal, setRequestsTotal] = useState<number>(0)
  const [requestsOffset, setRequestsOffset] = useState<number>(0)
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({})
  const [inFlightRequestId, setInFlightRequestId] = useState<string | null>(null)

  // Calendar state
  const [calendarMonth, setCalendarMonth] = useState<string>(getCurrentMonthValue)
  const [calendarHolidays, setCalendarHolidays] = useState<HolidayItem[]>([])
  const [calendarLeaves, setCalendarLeaves] = useState<LeaveCalendarEntry[]>([])

  // Policies & Balances state
  const [types, setTypes] = useState<LeaveTypeWithPolicy[]>([])
  const [policyDrafts, setPolicyDrafts] = useState<Record<string, LeaveTypeWithPolicy>>({})
  const [savingPolicyId, setSavingPolicyId] = useState<string | null>(null)

  // Paginated Team Balances state
  const [balancesPage, setBalancesPage] = useState<number>(1)
  const [balancesSearchInput, setBalancesSearchInput] = useState<string>('')
  const [balancesSearch, setBalancesSearch] = useState<string>('')
  const [teamUsers, setTeamUsers] = useState<PaginatedTeamUserBalances[]>([])
  const [teamTotal, setTeamTotal] = useState<number>(0)
  const [balancesLoading, setBalancesLoading] = useState<boolean>(false)
  const [balancesInitialLoaded, setBalancesInitialLoaded] = useState<boolean>(false)
  const [balancesError, setBalancesError] = useState<string | null>(null)
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null)
  const balancesReqSeqRef = useRef(0)

  // Allocation / Adjustment / Rollover state
  const [allocYear, setAllocYear] = useState<number>(currentYear)
  const [allocTypeId, setAllocTypeId] = useState<string>('')
  const [allocOverwriteExisting, setAllocOverwriteExisting] = useState<boolean>(false)
  const [allocPreview, setAllocPreview] = useState<AllocateYearlyLeaveResult | null>(null)
  const [allocating, setAllocating] = useState<boolean>(false)

  const [adjustTypeId, setAdjustTypeId] = useState<string>('')
  const [adjustDelta, setAdjustDelta] = useState<string>('1')
  const [adjustNote, setAdjustNote] = useState<string>('')
  const [adjustForce, setAdjustForce] = useState<boolean>(false)
  const [adjusting, setAdjusting] = useState<boolean>(false)

  const [rolloverFromYear, setRolloverFromYear] = useState<number>(currentYear - 1)
  const [rollingOver, setRollingOver] = useState<boolean>(false)

  // Holidays state
  const [holidays, setHolidays] = useState<HolidayItem[]>([])
  const [holidayRangeMode, setHolidayRangeMode] = useState<boolean>(false)
  const [skipExistingHolidays, setSkipExistingHolidays] = useState<boolean>(false)
  const [newHolidayDate, setNewHolidayDate] = useState<string>('')
  const [newHolidayStartDate, setNewHolidayStartDate] = useState<string>('')
  const [newHolidayEndDate, setNewHolidayEndDate] = useState<string>('')
  const [newHolidayName, setNewHolidayName] = useState<string>('')
  const [editingHolidayId, setEditingHolidayId] = useState<string | null>(null)
  const [editHolidayDate, setEditHolidayDate] = useState<string>('')
  const [editHolidayName, setEditHolidayName] = useState<string>('')
  const [holidayConfirm, setHolidayConfirm] = useState<
    | {
        kind: 'delete'
        holiday: HolidayItem
        affected_leave_requests: number
        affected_users: number
      }
    | {
        kind: 'bulk-delete'
        holidayIds: string[]
        count: number
        affected_leave_requests: number
        affected_users: number
      }
    | {
        kind: 'edit'
        holidayId: string
        old_date: string
        holiday_date: string
        name: string
        affected_leave_requests: number
        affected_users: number
        old_date_affected_leave_requests: number
        old_date_affected_users: number
        new_date_affected_leave_requests: number
        new_date_affected_users: number
      }
    | null
  >(null)
  const [holidayBusy, setHolidayBusy] = useState<boolean>(false)
  const [selectedHolidayIds, setSelectedHolidayIds] = useState<string[]>([])

  const resetAllState = useCallback(() => {
    setRequests([])
    setRequestsTotal(0)
    setRequestsOffset(0)
    setReviewNotes({})
    setCalendarHolidays([])
    setCalendarLeaves([])
    setTypes([])
    setPolicyDrafts({})
    setTeamUsers([])
    setTeamTotal(0)
    setBalancesPage(1)
    setBalancesSearchInput('')
    setBalancesSearch('')
    setBalancesInitialLoaded(false)
    setBalancesError(null)
    setSelectedUserId(null)
    balancesReqSeqRef.current += 1
    setHolidays([])
    setSelectedHolidayIds([])
    setEditingHolidayId(null)
    setHolidayConfirm(null)
    setErrorMsg(null)
    setSuccessMsg(null)
  }, [])

  const loadData = useCallback(async (preserveError = false) => {
    if (!window.api?.leave || !window.api?.holidays) return
    setLoading(true)
    if (!preserveError) setErrorMsg(null)
    try {
      const { from, to } = getMonthRange(calendarMonth)
      const [reqRes, typesRes, holRes, calRes] = await Promise.all([
        window.api.leave.listTeamRequests({
          status: statusFilter || undefined,
          year: selectedYear,
          limit: PAGE_LIMIT,
          offset: requestsOffset
        }),
        window.api.leave.getTypes(),
        window.api.holidays.list(selectedYear),
        window.api.leave.getCalendar({ from, to })
      ])
      setRequests(reqRes.items)
      setRequestsTotal(reqRes.total)
      setTypes(typesRes.items)
      setPolicyDrafts(
        Object.fromEntries(typesRes.items.map((t) => [t.id, { ...t }]))
      )
      setHolidays(holRes.items)
      setCalendarHolidays(calRes.holidays)
      setCalendarLeaves(calRes.leaves)
    } catch (err) {
      setErrorMsg(getIpcErrorMessage(err, 'Failed to load leave management data'))
    } finally {
      setLoading(false)
    }
  }, [calendarMonth, statusFilter, selectedYear, requestsOffset])

  const loadTeamBalances = useCallback(async () => {
    if (!window.api?.leave?.teamBalances) return
    const reqSeq = ++balancesReqSeqRef.current
    setBalancesLoading(true)
    setBalancesError(null)
    try {
      const res = await window.api.leave.teamBalances({
        year: selectedYear,
        search: balancesSearch || undefined,
        page: balancesPage,
        page_size: PAGE_LIMIT
      })
      if (reqSeq !== balancesReqSeqRef.current) return
      if (balancesPage > 1 && res.items.length === 0 && res.total > 0) {
        setBalancesPage(Math.max(1, Math.ceil(res.total / PAGE_LIMIT)))
        return
      }
      setTeamUsers(res.items)
      setTeamTotal(res.total)
      setBalancesInitialLoaded(true)
    } catch (err) {
      if (reqSeq !== balancesReqSeqRef.current) return
      setBalancesError(getIpcErrorMessage(err, 'Failed to load team balances'))
    } finally {
      if (reqSeq === balancesReqSeqRef.current) {
        setBalancesLoading(false)
      }
    }
  }, [selectedYear, balancesSearch, balancesPage])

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

  useEffect(() => {
    if (!window.api?.auth?.onChanged) return
    return window.api.auth.onChanged((status) => {
      if (!status.authenticated || status.user?.id !== currentUserId) {
        resetAllState()
      }
    })
  }, [currentUserId, resetAllState])

  useEffect(() => {
    const t = setTimeout(() => {
      void loadData()
    }, 0)
    return () => clearTimeout(t)
  }, [loadData])

  useEffect(() => {
    if (!window.api?.leave?.onChanged) return
    return window.api.leave.onChanged(() => {
      void loadData()
      if (subTab === 'balances') {
        void loadTeamBalances()
      }
    })
  }, [loadData, loadTeamBalances, subTab])

  useEffect(() => {
    const onFocus = (): void => {
      if (isOnline) {
        void loadData()
        if (subTab === 'balances') {
          void loadTeamBalances()
        }
      }
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [isOnline, loadData, loadTeamBalances, subTab])

  useEffect(() => {
    const t = setTimeout(() => {
      setBalancesSearch((prev) => {
        const next = balancesSearchInput.trim()
        if (prev !== next) {
          setBalancesPage(1)
        }
        return next
      })
    }, 300)
    return () => clearTimeout(t)
  }, [balancesSearchInput])

  useEffect(() => {
    if (subTab !== 'balances') return
    const t = setTimeout(() => {
      void loadTeamBalances()
    }, 0)
    return () => clearTimeout(t)
  }, [subTab, loadTeamBalances])

  const selectedUser = teamUsers.find((u) => u.id === selectedUserId) ?? null

  const handleReviewAction = async (
    requestId: string,
    action: 'approve' | 'reject' | 'cancel'
  ): Promise<void> => {
    if (!isAdmin || !isOnline || inFlightRequestId) return
    if (action === 'cancel') {
      const confirmed = window.confirm('Cancel this approved leave request?')
      if (!confirmed) return
    }

    setInFlightRequestId(requestId)
    setErrorMsg(null)
    setSuccessMsg(null)
    try {
      const note = reviewNotes[requestId]?.trim() || undefined
      if (action === 'approve') {
        await window.api.leave.approve(requestId, note)
        setSuccessMsg('Leave request approved.')
      } else if (action === 'reject') {
        await window.api.leave.reject(requestId, note)
        setSuccessMsg('Leave request rejected.')
      } else {
        await window.api.leave.cancel(requestId)
        setSuccessMsg('Approved leave request cancelled.')
      }
      await loadData()
    } catch (err) {
      const msg = getIpcErrorMessage(err, `Failed to ${action} request`)
      setErrorMsg(msg)
      // Always refetch on conflict/error so queue reflects authoritative server state
      await loadData(true)
    } finally {
      setInFlightRequestId(null)
    }
  }

  const handleSavePolicy = async (typeId: string): Promise<void> => {
    if (!isAdmin || !isOnline) return
    const original = types.find((t) => t.id === typeId)
    const draft = policyDrafts[typeId]
    if (!original || !draft) return

    if (
      draft.yearly_quota < 0 ||
      draft.yearly_quota > 365 ||
      draft.min_notice_days < 0 ||
      draft.min_notice_days > 365 ||
      draft.carry_forward_max < 0 ||
      draft.carry_forward_max > 365 ||
      (draft.max_consecutive_days !== null &&
        (draft.max_consecutive_days < 1 || draft.max_consecutive_days > 365))
    ) {
      setErrorMsg('Policy values must be within valid ranges (0-365).')
      return
    }

    if (draft.yearly_quota < original.yearly_quota) {
      const ok = window.confirm(
        `You are reducing yearly quota for ${original.name} from ${original.yearly_quota} to ${draft.yearly_quota} days. Save changes?`
      )
      if (!ok) return
    }

    setSavingPolicyId(typeId)
    setErrorMsg(null)
    setSuccessMsg(null)
    try {
      await window.api.leave.updatePolicy(typeId, {
        yearly_quota: draft.yearly_quota,
        allow_half_day: draft.allow_half_day,
        max_consecutive_days: draft.max_consecutive_days,
        min_notice_days: draft.min_notice_days,
        carry_forward_max: draft.carry_forward_max,
        reason_required: draft.reason_required
      })
      setSuccessMsg(`Updated policy for ${original.name}.`)
      await loadData()
    } catch (err) {
      setErrorMsg(getIpcErrorMessage(err, 'Failed to update leave policy'))
    } finally {
      setSavingPolicyId(null)
    }
  }

  const handlePreviewAllocation = async (): Promise<void> => {
    if (!isAdmin || !isOnline || allocating) return
    setAllocating(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    try {
      const preview = await window.api.leave.allocatePreview({
        year: allocYear,
        leave_type_id: allocTypeId || undefined
      })
      setAllocPreview(preview)
    } catch (err) {
      setErrorMsg(getIpcErrorMessage(err, 'Failed to preview yearly allocation'))
    } finally {
      setAllocating(false)
    }
  }

  const handleCommitAllocation = async (): Promise<void> => {
    if (!isAdmin || !isOnline || allocating) return
    if (
      allocOverwriteExisting &&
      !window.confirm(
        `Overwrite existing allocated quotas for ${allocYear}? (Rows below used+pending will be skipped.)`
      )
    ) {
      return
    }
    setAllocating(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    try {
      const res = await window.api.leave.allocate({
        year: allocYear,
        leave_type_id: allocTypeId || undefined,
        overwrite_existing: allocOverwriteExisting
      })
      setAllocPreview(null)
      const skippedMsg =
        res.skipped_below_committed && res.skipped_below_committed.length > 0
          ? ` (${res.skipped_below_committed.length} skipped below committed usage)`
          : ''
      setSuccessMsg(
        `Allocated leave balances (${res.updated_count} row(s) updated for ${allocYear}${skippedMsg}).`
      )
      await loadData()
    } catch (err) {
      setErrorMsg(getIpcErrorMessage(err, 'Failed to allocate yearly leaves'))
    } finally {
      setAllocating(false)
    }
  }

  const handleAdjustBalance = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!isAdmin || !isOnline || adjusting || !selectedUserId) return
    const delta = Number(adjustDelta)
    if (!adjustTypeId || !Number.isFinite(delta) || delta === 0) {
      setErrorMsg('Select a leave type and a non-zero adjustment delta.')
      return
    }
    if (!adjustNote.trim()) {
      setErrorMsg('An audit note is required for manual balance adjustments.')
      return
    }

    setAdjusting(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    try {
      await window.api.leave.adjustBalance({
        user_id: selectedUserId,
        leave_type_id: adjustTypeId,
        year: selectedYear,
        adjustment_delta: delta,
        adjustment_note: adjustNote.trim(),
        ...(isSuperAdmin ? { force: adjustForce } : {})
      })
      setAdjustNote('')
      setAdjustForce(false)
      setSuccessMsg('Leave balance adjusted.')
      await Promise.all([loadTeamBalances(), loadData()])
    } catch (err) {
      setErrorMsg(getIpcErrorMessage(err, 'Failed to adjust leave balance'))
    } finally {
      setAdjusting(false)
    }
  }

  const handleRollover = async (): Promise<void> => {
    if (!isAdmin || !isOnline || rollingOver) return
    const toYear = rolloverFromYear + 1
    const ok = window.confirm(
      `Roll over eligible unused balances from ${rolloverFromYear} to ${toYear} (capped by carry_forward_max)?`
    )
    if (!ok) return

    setRollingOver(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    try {
      const res = await window.api.leave.rollover({
        from_year: rolloverFromYear,
        to_year: toYear
      })
      setSuccessMsg(
        `Rolled over ${res.rolled_over_count} balance record(s) from ${rolloverFromYear} to ${toYear}.`
      )
      await loadData()
    } catch (err) {
      setErrorMsg(getIpcErrorMessage(err, 'Failed to roll over leave balances'))
    } finally {
      setRollingOver(false)
    }
  }

  const handleCreateHoliday = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!isAdmin || !isOnline || holidayBusy) return
    const cleanName = newHolidayName.trim()
    if (!cleanName) {
      setErrorMsg('Holiday name is required.')
      return
    }
    if (holidayRangeMode) {
      if (!newHolidayStartDate || !newHolidayEndDate) {
        setErrorMsg('Start date and end date are required.')
        return
      }
    } else if (!newHolidayDate) {
      setErrorMsg('Holiday date and name are required.')
      return
    }

    setHolidayBusy(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    try {
      const res = holidayRangeMode
        ? await window.api.holidays.create({
            start_date: newHolidayStartDate,
            end_date: newHolidayEndDate,
            skip_existing: skipExistingHolidays,
            name: cleanName
          })
        : await window.api.holidays.create({
            holiday_date: newHolidayDate,
            name: cleanName
          })
      setNewHolidayDate('')
      setNewHolidayStartDate('')
      setNewHolidayEndDate('')
      setNewHolidayName('')
      setSkipExistingHolidays(false)
      if (res.holidays && res.holidays.length > 0) {
        const skippedCount = res.skipped_dates?.length ?? 0
        setSuccessMsg(
          skippedCount > 0
            ? `Created ${res.holidays.length} holidays, skipped ${skippedCount} (already existed).`
            : `Added ${res.holidays.length} holiday(s).`
        )
      } else {
        setSuccessMsg('Holiday added.')
      }
      await loadData()
    } catch (err) {
      setErrorMsg(getIpcErrorMessage(err, 'Failed to add holiday'))
    } finally {
      setHolidayBusy(false)
    }
  }

  const handleStartEditHoliday = (h: HolidayItem): void => {
    setEditingHolidayId(h.id)
    setEditHolidayDate(h.holiday_date)
    setEditHolidayName(h.name)
    setErrorMsg(null)
  }

  const handleSaveEditHoliday = async (h: HolidayItem): Promise<void> => {
    if (!isAdmin || !isOnline || holidayBusy) return
    const cleanName = editHolidayName.trim()
    if (!editHolidayDate || !cleanName) {
      setErrorMsg('Holiday date and name are required.')
      return
    }
    setHolidayBusy(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    try {
      const dry = await window.api.holidays.update(h.id, {
        holiday_date: editHolidayDate,
        name: cleanName,
        dry_run: true
      })
      setHolidayConfirm({
        kind: 'edit',
        holidayId: h.id,
        old_date: h.holiday_date,
        holiday_date: editHolidayDate,
        name: cleanName,
        affected_leave_requests: dry.affected_leave_requests,
        affected_users: dry.affected_users,
        old_date_affected_leave_requests: dry.old_date_affected_leave_requests,
        old_date_affected_users: dry.old_date_affected_users,
        new_date_affected_leave_requests: dry.new_date_affected_leave_requests,
        new_date_affected_users: dry.new_date_affected_users
      })
    } catch (err) {
      setErrorMsg(getIpcErrorMessage(err, 'Failed to check holiday update impact'))
    } finally {
      setHolidayBusy(false)
    }
  }

  const handleDeleteHoliday = async (h: HolidayItem): Promise<void> => {
    if (!isAdmin || !isOnline || holidayBusy) return
    setHolidayBusy(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    try {
      const dry = await window.api.holidays.delete(h.id, { dry_run: true })
      setHolidayConfirm({
        kind: 'delete',
        holiday: h,
        affected_leave_requests: dry.affected_leave_requests,
        affected_users: dry.affected_users
      })
    } catch (err) {
      setErrorMsg(getIpcErrorMessage(err, 'Failed to check holiday delete impact'))
    } finally {
      setHolidayBusy(false)
    }
  }

  const toggleHolidaySelected = (holidayId: string): void => {
    setSelectedHolidayIds((prev) =>
      prev.includes(holidayId) ? prev.filter((id) => id !== holidayId) : [...prev, holidayId]
    )
  }

  const handleToggleAllHolidays = (): void => {
    if (holidays.length === 0) return
    if (selectedHolidayIds.length === holidays.length) {
      setSelectedHolidayIds([])
    } else {
      setSelectedHolidayIds(holidays.map((h) => h.id))
    }
  }

  const handleBulkDeleteHolidays = async (): Promise<void> => {
    if (!isAdmin || !isOnline || holidayBusy || selectedHolidayIds.length === 0) return
    setHolidayBusy(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    try {
      const dry = await window.api.holidays.bulkDelete({
        holiday_ids: selectedHolidayIds,
        dry_run: true
      })
      setHolidayConfirm({
        kind: 'bulk-delete',
        holidayIds: [...selectedHolidayIds],
        count: dry.count ?? selectedHolidayIds.length,
        affected_leave_requests: dry.affected_leave_requests,
        affected_users: dry.affected_users
      })
    } catch (err) {
      setErrorMsg(getIpcErrorMessage(err, 'Failed to check holiday delete impact'))
    } finally {
      setHolidayBusy(false)
    }
  }

  const handleConfirmHolidayAction = async (): Promise<void> => {
    if (!holidayConfirm || !isAdmin || !isOnline || holidayBusy) return
    setHolidayBusy(true)
    setErrorMsg(null)
    setSuccessMsg(null)
    try {
      if (holidayConfirm.kind === 'delete') {
        await window.api.holidays.delete(holidayConfirm.holiday.id, { dry_run: false })
        setSelectedHolidayIds((prev) => prev.filter((id) => id !== holidayConfirm.holiday.id))
        setSuccessMsg('Holiday deleted.')
      } else if (holidayConfirm.kind === 'bulk-delete') {
        const res = await window.api.holidays.bulkDelete({
          holiday_ids: holidayConfirm.holidayIds,
          dry_run: false
        })
        setSelectedHolidayIds([])
        setSuccessMsg(`Deleted ${res.deleted_count ?? holidayConfirm.count} holiday(s).`)
      } else {
        await window.api.holidays.update(holidayConfirm.holidayId, {
          holiday_date: holidayConfirm.holiday_date,
          name: holidayConfirm.name,
          dry_run: false
        })
        setEditingHolidayId(null)
        setSuccessMsg('Holiday updated.')
      }
      setHolidayConfirm(null)
      await loadData()
    } catch (err) {
      setErrorMsg(
        getIpcErrorMessage(
          err,
          holidayConfirm.kind === 'edit' ? 'Failed to update holiday' : 'Failed to delete holiday'
        )
      )
    } finally {
      setHolidayBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      {/* Header & Sub-tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'requests', label: 'Requests Queue' },
              { id: 'calendar', label: 'Team Calendar' },
              { id: 'balances', label: 'Team Balances' },
              { id: 'policies', label: 'Policies & Balances' },
              { id: 'holidays', label: 'Holidays' }
            ] as Array<{ id: AdminLeaveSubTab; label: string }>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`px-3 py-1.5 rounded-[var(--radius-sm)] text-xs font-semibold cursor-pointer ${
                subTab === t.id
                  ? 'bg-[var(--accent-muted)] text-[var(--accent-text)] border border-[var(--accent-primary)]/40'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {!isAdmin && <Badge variant="neutral">Read-only (Manager)</Badge>}
          <select
            aria-label="Management year"
            value={selectedYear}
            onChange={(e) => {
              setSelectedYear(Number(e.target.value))
              setRequestsOffset(0)
              setBalancesPage(1)
            }}
            className="h-8 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)]"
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
            onClick={() => {
              void loadData()
              if (subTab === 'balances') {
                void loadTeamBalances()
              }
            }}
            disabled={loading || balancesLoading || !isOnline}
          >
            <RefreshCw className={`w-3.5 h-3.5 mr-1 ${loading || balancesLoading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {!isOnline && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-[var(--radius-md)] border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-300"
        >
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>Offline: Leave management actions are disabled until you reconnect.</span>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-[var(--radius-md)] border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300"
        >
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="rounded-[var(--radius-md)] border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          {successMsg}
        </div>
      )}

      {/* 1. Requests Queue */}
      {subTab === 'requests' && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Team Leave Requests
            </h2>
            <select
              aria-label="Filter team requests by status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as LeaveRequestStatus | '')
                setRequestsOffset(0)
              }}
              className="h-8 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)]"
            >
              <option value="">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>

          {requests.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">No matching leave requests.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                    <th className="py-2 pr-3 font-medium">Employee</th>
                    <th className="py-2 pr-3 font-medium">Type</th>
                    <th className="py-2 pr-3 font-medium">Dates</th>
                    <th className="py-2 pr-3 font-medium">Days</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    {isAdmin && <th className="py-2 pr-3 font-medium">Reason</th>}
                    {isAdmin && <th className="py-2 text-right font-medium">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {requests.map((req) => {
                    const busy = inFlightRequestId === req.id
                    return (
                      <tr key={req.id}>
                        <td className="py-2.5 pr-3">
                          <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                            <span>{req.user_name}</span>
                            {req.user_role === 'admin' && <Badge variant="neutral">admin</Badge>}
                          </div>
                          <div className="text-[11px] text-[var(--text-secondary)]">
                            {req.user_email}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 text-[var(--text-primary)]">{req.leave_name}</td>
                        <td className="py-2.5 pr-3 text-[var(--text-secondary)]">
                          {req.start_date === req.end_date
                            ? req.start_date
                            : `${req.start_date} to ${req.end_date}`}
                        </td>
                        <td className="py-2.5 pr-3 text-[var(--text-primary)]">{req.total_days}</td>
                        <td className="py-2.5 pr-3">
                          <Badge variant={getStatusVariant(req.status)}>{req.status}</Badge>
                        </td>
                        {isAdmin && (
                          <td className="py-2.5 pr-3 text-[var(--text-secondary)] max-w-xs">
                            {req.reason ?? '—'}
                          </td>
                        )}
                        {isAdmin && (
                          <td className="py-2.5 text-right">
                            {req.status === 'pending' && req.canReview === true && (
                              <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                <input
                                  type="text"
                                  aria-label={`Review note for ${req.user_name}`}
                                  placeholder="Optional note"
                                  maxLength={500}
                                  value={reviewNotes[req.id] ?? ''}
                                  onChange={(e) =>
                                    setReviewNotes((prev) => ({
                                      ...prev,
                                      [req.id]: e.target.value
                                    }))
                                  }
                                  className="h-7 w-32 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)]"
                                />
                                <Button
                                  type="button"
                                  variant="primary"
                                  size="sm"
                                  disabled={busy || !isOnline}
                                  onClick={() => void handleReviewAction(req.id, 'approve')}
                                >
                                  Approve
                                </Button>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  disabled={busy || !isOnline}
                                  onClick={() => void handleReviewAction(req.id, 'reject')}
                                >
                                  Reject
                                </Button>
                              </div>
                            )}
                            {req.status === 'approved' && (
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                disabled={busy || !isOnline}
                                onClick={() => void handleReviewAction(req.id, 'cancel')}
                              >
                                Cancel Leave
                              </Button>
                            )}
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}

          <Pagination
            total={requestsTotal}
            limit={PAGE_LIMIT}
            offset={requestsOffset}
            onPageChange={setRequestsOffset}
          />
        </Card>
      )}

      {/* 2. Team Calendar */}
      {subTab === 'calendar' && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <Calendar className="w-4 h-4 text-[var(--accent-text)]" />
              Team Leave Calendar
            </h2>
            <input
              type="month"
              aria-label="Calendar month"
              value={calendarMonth}
              onChange={(e) => setCalendarMonth(e.target.value)}
              className="h-8 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)]"
            />
          </div>

          {calendarHolidays.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {calendarHolidays.map((h) => (
                <Badge key={h.id} variant="info">
                  {h.holiday_date}: {h.name}
                </Badge>
              ))}
            </div>
          )}

          {calendarLeaves.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">
              No team leave entries for {calendarMonth}.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                    <th className="py-2 pr-3 font-medium">Date</th>
                    <th className="py-2 pr-3 font-medium">Employee</th>
                    <th className="py-2 pr-3 font-medium">Type</th>
                    <th className="py-2 pr-3 font-medium">Slot</th>
                    <th className="py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {calendarLeaves.map((entry, idx) => (
                    <tr key={`${entry.user_id}-${entry.leave_date}-${idx}`}>
                      <td className="py-2 pr-3 text-[var(--text-primary)]">{entry.leave_date}</td>
                      <td className="py-2 pr-3 font-medium text-[var(--text-primary)]">
                        {entry.user_name}
                      </td>
                      <td className="py-2 pr-3 text-[var(--text-secondary)]">{entry.leave_code}</td>
                      <td className="py-2 pr-3 text-[var(--text-secondary)]">
                        {entry.half_slot} ({entry.day_fraction}d)
                      </td>
                      <td className="py-2">
                        <Badge variant={entry.status === 'approved' ? 'success' : 'warning'}>
                          {entry.status}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* 3. Team Balances (Paginated + User Detail) */}
      {subTab === 'balances' && (
        <div className="space-y-4">
          {selectedUser ? (
            <Card className="p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setSelectedUserId(null)}
                  >
                    Back
                  </Button>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                        {selectedUser.name}
                      </h2>
                      <Badge variant="neutral">{selectedUser.role}</Badge>
                    </div>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Leave Balances ({selectedYear})
                    </p>
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                      <th className="py-2 pr-3 font-medium">Type</th>
                      <th className="py-2 pr-3 font-medium">Allocated</th>
                      <th className="py-2 pr-3 font-medium">Used</th>
                      <th className="py-2 pr-3 font-medium">Pending</th>
                      <th className="py-2 font-medium">Remaining</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {selectedUser.balances.map((b) => (
                      <tr key={b.leave_type_id}>
                        <td className="py-2 pr-3 font-medium text-[var(--text-primary)]">
                          {b.name}
                        </td>
                        <td className="py-2 pr-3 text-[var(--text-secondary)]">
                          {b.allocated === null
                            ? '—'
                            : b.allocated + b.carried_forward + b.adjustment}
                        </td>
                        <td className="py-2 pr-3 text-[var(--text-secondary)]">{b.used}</td>
                        <td className="py-2 pr-3 text-[var(--text-secondary)]">{b.pending}</td>
                        <td className="py-2 font-medium text-[var(--text-primary)]">
                          {b.remaining === null ? '—' : b.remaining}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {isAdmin && (
                <div className="border-t border-[var(--border-subtle)] pt-4 space-y-3">
                  <h3 className="text-xs font-semibold text-[var(--text-primary)] uppercase tracking-wide">
                    Adjust Balance
                  </h3>
                  <form
                    onSubmit={(e) => void handleAdjustBalance(e)}
                    className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs items-end"
                  >
                    <div>
                      <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                        Leave Type
                      </label>
                      <select
                        aria-label="Adjustment leave type"
                        value={adjustTypeId}
                        onChange={(e) => setAdjustTypeId(e.target.value)}
                        className="w-full h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2"
                      >
                        <option value="">Select Leave Type</option>
                        {types
                          .filter((t) => t.is_paid)
                          .map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                        Delta
                      </label>
                      <input
                        type="number"
                        step="0.5"
                        aria-label="Adjustment delta"
                        value={adjustDelta}
                        onChange={(e) => setAdjustDelta(e.target.value)}
                        placeholder="Delta (e.g. 2 or -1)"
                        className="w-full h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                        Audit Note
                      </label>
                      <input
                        type="text"
                        aria-label="Adjustment audit note"
                        maxLength={200}
                        value={adjustNote}
                        onChange={(e) => setAdjustNote(e.target.value)}
                        placeholder="Required audit note"
                        className="w-full h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {isSuperAdmin && (
                        <label className="inline-flex items-center gap-1.5 text-amber-300">
                          <input
                            type="checkbox"
                            aria-label="Force negative balance"
                            checked={adjustForce}
                            onChange={(e) => setAdjustForce(e.target.checked)}
                          />
                          Force
                        </label>
                      )}
                      <Button
                        type="submit"
                        size="sm"
                        variant="primary"
                        disabled={adjusting || !isOnline}
                      >
                        {adjusting ? 'Saving...' : 'Apply Adjustment'}
                      </Button>
                    </div>
                  </form>
                </div>
              )}
            </Card>
          ) : (
            <Card className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  Team Balances ({selectedYear})
                </h2>
                <div className="relative w-full sm:w-64">
                  <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    aria-label="Search team balances"
                    value={balancesSearchInput}
                    onChange={(e) => setBalancesSearchInput(e.target.value)}
                    placeholder="Search by name or email..."
                    className="w-full pl-9 pr-3 py-2 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                  />
                </div>
              </div>

              {balancesError && (
                <div
                  role="alert"
                  className="rounded-[var(--radius-sm)] border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300"
                >
                  {balancesError}
                </div>
              )}

              {balancesLoading && !balancesInitialLoaded ? (
                <div className="space-y-2" aria-label="Loading team balances">
                  {[0, 1, 2, 3].map((idx) => (
                    <div
                      key={idx}
                      className="h-10 rounded-[var(--radius-sm)] bg-[var(--bg-surface)] animate-pulse"
                    />
                  ))}
                </div>
              ) : teamUsers.length === 0 ? (
                <p className="py-6 text-center text-xs text-[var(--text-secondary)]">
                  No employees found.
                </p>
              ) : (
                <div
                  className={`overflow-x-auto transition-opacity ${
                    balancesLoading ? 'opacity-60' : ''
                  }`}
                >
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                        <th className="py-2 pr-3 font-medium">Employee</th>
                        <th className="py-2 pr-3 font-medium">Role</th>
                        <th className="py-2 font-medium">Balances</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {teamUsers.map((u) => (
                        <tr
                          key={u.id}
                          className="hover:bg-[var(--bg-hover)] cursor-pointer"
                          onClick={() => setSelectedUserId(u.id)}
                        >
                          <td className="py-2.5 pr-3 font-medium text-[var(--text-primary)]">
                            <button
                              type="button"
                              className="text-left hover:underline cursor-pointer"
                              onClick={(e) => {
                                e.stopPropagation()
                                setSelectedUserId(u.id)
                              }}
                            >
                              {u.name}
                            </button>
                          </td>
                          <td className="py-2.5 pr-3">
                            <Badge variant="neutral">{u.role}</Badge>
                          </td>
                          <td className="py-2.5">
                            <div className="flex flex-wrap gap-1.5">
                              {u.balances.map((b) => (
                                <span
                                  key={b.leave_type_id}
                                  className="inline-flex items-center rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]"
                                >
                                  {b.type === 'unpaid'
                                    ? `${b.name} used ${b.used}`
                                    : `${b.name}: ${b.remaining === null ? '—' : b.remaining}`}
                                </span>
                              ))}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <Pagination
                total={teamTotal}
                limit={PAGE_LIMIT}
                offset={(balancesPage - 1) * PAGE_LIMIT}
                onPageChange={(nextOffset) =>
                  setBalancesPage(Math.floor(nextOffset / PAGE_LIMIT) + 1)
                }
              />
            </Card>
          )}
        </div>
      )}

      {/* 4. Policies & Balances */}
      {subTab === 'policies' && (
        <div className="space-y-5">
          <Card className="p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">Leave Policies</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                    <th className="py-2 pr-3 font-medium">Type</th>
                    <th className="py-2 pr-3 font-medium">Quota</th>
                    <th className="py-2 pr-3 font-medium">Notice (d)</th>
                    <th className="py-2 pr-3 font-medium">Carry Max</th>
                    <th className="py-2 pr-3 font-medium">Half-day</th>
                    <th className="py-2 pr-3 font-medium">Reason Req</th>
                    {isAdmin && <th className="py-2 text-right font-medium">Save</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {types.map((t) => {
                    const draft = policyDrafts[t.id] ?? t
                    return (
                      <tr key={t.id}>
                        <td className="py-2 pr-3 font-medium text-[var(--text-primary)]">{t.name}</td>
                        <td className="py-2 pr-3">
                          {isAdmin ? (
                            <input
                              type="number"
                              step="0.5"
                              min={0}
                              max={365}
                              aria-label={`${t.name} yearly quota`}
                              value={draft.yearly_quota}
                              onChange={(e) =>
                                setPolicyDrafts((p) => ({
                                  ...p,
                                  [t.id]: { ...draft, yearly_quota: Number(e.target.value) }
                                }))
                              }
                              className="h-7 w-16 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 text-xs"
                            />
                          ) : (
                            t.yearly_quota
                          )}
                        </td>
                        <td className="py-2 pr-3">
                          {isAdmin ? (
                            <input
                              type="number"
                              min={0}
                              max={365}
                              aria-label={`${t.name} min notice`}
                              value={draft.min_notice_days}
                              onChange={(e) =>
                                setPolicyDrafts((p) => ({
                                  ...p,
                                  [t.id]: { ...draft, min_notice_days: Number(e.target.value) }
                                }))
                              }
                              className="h-7 w-16 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 text-xs"
                            />
                          ) : (
                            t.min_notice_days
                          )}
                        </td>
                        <td className="py-2 pr-3">
                          {isAdmin ? (
                            <input
                              type="number"
                              step="0.5"
                              min={0}
                              max={365}
                              aria-label={`${t.name} carry forward max`}
                              value={draft.carry_forward_max}
                              onChange={(e) =>
                                setPolicyDrafts((p) => ({
                                  ...p,
                                  [t.id]: { ...draft, carry_forward_max: Number(e.target.value) }
                                }))
                              }
                              className="h-7 w-16 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 text-xs"
                            />
                          ) : (
                            t.carry_forward_max
                          )}
                        </td>
                        <td className="py-2 pr-3">
                          {isAdmin ? (
                            <input
                              type="checkbox"
                              aria-label={`${t.name} allow half day`}
                              checked={draft.allow_half_day}
                              onChange={(e) =>
                                setPolicyDrafts((p) => ({
                                  ...p,
                                  [t.id]: { ...draft, allow_half_day: e.target.checked }
                                }))
                              }
                            />
                          ) : draft.allow_half_day ? (
                            'Yes'
                          ) : (
                            'No'
                          )}
                        </td>
                        <td className="py-2 pr-3">
                          {isAdmin ? (
                            <input
                              type="checkbox"
                              aria-label={`${t.name} reason required`}
                              checked={draft.reason_required}
                              onChange={(e) =>
                                setPolicyDrafts((p) => ({
                                  ...p,
                                  [t.id]: { ...draft, reason_required: e.target.checked }
                                }))
                              }
                            />
                          ) : draft.reason_required ? (
                            'Yes'
                          ) : (
                            'No'
                          )}
                        </td>
                        {isAdmin && (
                          <td className="py-2 text-right">
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={savingPolicyId === t.id || !isOnline}
                              onClick={() => void handleSavePolicy(t.id)}
                            >
                              {savingPolicyId === t.id ? 'Saving...' : 'Save'}
                            </Button>
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          {isAdmin && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Yearly Allocation */}
              <Card className="p-4 space-y-3">
                <h3 className="text-xs font-semibold text-[var(--text-primary)] uppercase tracking-wide">
                  Yearly Allocation
                </h3>
                <div className="space-y-2 text-xs">
                  <input
                    type="number"
                    aria-label="Allocation year"
                    value={allocYear}
                    onChange={(e) => {
                      setAllocYear(Number(e.target.value))
                      setAllocPreview(null)
                    }}
                    className="w-full h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2"
                  />
                  <select
                    aria-label="Allocation leave type"
                    value={allocTypeId}
                    onChange={(e) => {
                      setAllocTypeId(e.target.value)
                      setAllocPreview(null)
                    }}
                    className="w-full h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2"
                  >
                    <option value="">All Paid Leave Types</option>
                    {types
                      .filter((t) => t.is_paid)
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                  </select>

                  <label className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      aria-label="Overwrite existing allocations"
                      checked={allocOverwriteExisting}
                      onChange={(e) => setAllocOverwriteExisting(e.target.checked)}
                    />
                    Overwrite existing allocations
                  </label>

                  {!allocPreview ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={allocating || !isOnline}
                      onClick={() => void handlePreviewAllocation()}
                    >
                      Preview Allocation
                    </Button>
                  ) : (
                    <div className="space-y-2 rounded border border-amber-500/30 bg-amber-500/10 p-2.5 text-amber-200">
                      <p>
                        Preview: <strong>{allocPreview.user_count}</strong> in-scope user(s),{' '}
                        <strong>{allocPreview.estimated_rows}</strong> balance row(s) for{' '}
                        <strong>{allocYear}</strong>.
                      </p>
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="primary"
                          disabled={allocating || !isOnline}
                          onClick={() => void handleCommitAllocation()}
                        >
                          {allocating ? 'Allocating...' : 'Confirm Allocation'}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => setAllocPreview(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              </Card>

              {/* Roll over Year */}
              <Card className="p-4 space-y-3">
                <h3 className="text-xs font-semibold text-[var(--text-primary)] uppercase tracking-wide">
                  Roll Over Year
                </h3>
                <div className="space-y-2 text-xs">
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      aria-label="Rollover from year"
                      value={rolloverFromYear}
                      onChange={(e) => setRolloverFromYear(Number(e.target.value))}
                      className="w-24 h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2"
                    />
                    <span className="text-[var(--text-secondary)]">→ {rolloverFromYear + 1}</span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={rollingOver || !isOnline}
                    onClick={() => void handleRollover()}
                  >
                    {rollingOver ? 'Rolling over...' : 'Roll Over Year'}
                  </Button>
                </div>
              </Card>
            </div>
          )}
        </div>
      )}

      {/* 4. Holidays Manager */}
      {subTab === 'holidays' && (
        <Card className="p-5 space-y-4">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            Company Holidays ({selectedYear})
          </h2>

          {isAdmin && (
            <form
              onSubmit={(e) => void handleCreateHoliday(e)}
              className="space-y-3 text-xs"
            >
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    aria-label="Date range mode"
                    checked={holidayRangeMode}
                    onChange={(e) => {
                      setHolidayRangeMode(e.target.checked)
                      if (!e.target.checked) setSkipExistingHolidays(false)
                    }}
                  />
                  Multi-day range (max 31 days)
                </label>
                {holidayRangeMode && (
                  <label className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      aria-label="Skip dates that already have a holiday"
                      checked={skipExistingHolidays}
                      onChange={(e) => setSkipExistingHolidays(e.target.checked)}
                    />
                    Skip dates that already have a holiday
                  </label>
                )}
              </div>
              <div className="flex flex-wrap items-end gap-3">
                {holidayRangeMode ? (
                  <>
                    <div>
                      <label className="block text-[var(--text-secondary)] mb-1">Start Date</label>
                      <input
                        type="date"
                        aria-label="New holiday start date"
                        value={newHolidayStartDate}
                        onChange={(e) => setNewHolidayStartDate(e.target.value)}
                        className="h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2"
                      />
                    </div>
                    <div>
                      <label className="block text-[var(--text-secondary)] mb-1">End Date</label>
                      <input
                        type="date"
                        aria-label="New holiday end date"
                        value={newHolidayEndDate}
                        onChange={(e) => setNewHolidayEndDate(e.target.value)}
                        className="h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2"
                      />
                    </div>
                  </>
                ) : (
                  <div>
                    <label className="block text-[var(--text-secondary)] mb-1">Date</label>
                    <input
                      type="date"
                      aria-label="New holiday date"
                      value={newHolidayDate}
                      onChange={(e) => setNewHolidayDate(e.target.value)}
                      className="h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2"
                    />
                  </div>
                )}
                <div className="flex-1 min-w-44">
                  <label className="block text-[var(--text-secondary)] mb-1">Holiday Name</label>
                  <input
                    type="text"
                    aria-label="New holiday name"
                    maxLength={120}
                    value={newHolidayName}
                    onChange={(e) => setNewHolidayName(e.target.value)}
                    placeholder="e.g. Republic Day"
                    className="w-full h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2"
                  />
                </div>
                <Button type="submit" size="sm" variant="primary" disabled={holidayBusy || !isOnline}>
                  Add Holiday
                </Button>
              </div>
            </form>
          )}

          {holidays.length === 0 ? (
            <p className="text-xs text-[var(--text-secondary)]">No holidays for {selectedYear}.</p>
          ) : (
            <div className="space-y-2">
              {isAdmin && (
                <div className="flex flex-wrap items-center justify-between gap-2 pb-1 text-xs">
                  <label className="inline-flex items-center gap-2 text-[var(--text-secondary)] cursor-pointer">
                    <input
                      type="checkbox"
                      aria-label="Select all holidays"
                      checked={holidays.length > 0 && selectedHolidayIds.length === holidays.length}
                      onChange={handleToggleAllHolidays}
                    />
                    Select all ({holidays.length})
                  </label>
                  {selectedHolidayIds.length > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={holidayBusy || !isOnline}
                      onClick={() => void handleBulkDeleteHolidays()}
                    >
                      Delete Selected ({selectedHolidayIds.length})
                    </Button>
                  )}
                </div>
              )}
              <ul className="divide-y divide-[var(--border-subtle)]">
                {holidays.map((h) => (
                  <li key={h.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                    {editingHolidayId === h.id ? (
                      <div className="flex flex-wrap items-center gap-2 flex-1">
                        <input
                          type="date"
                          aria-label="Edit holiday date"
                          value={editHolidayDate}
                          onChange={(e) => setEditHolidayDate(e.target.value)}
                          className="h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2"
                        />
                        <input
                          type="text"
                          aria-label="Edit holiday name"
                          maxLength={120}
                          value={editHolidayName}
                          onChange={(e) => setEditHolidayName(e.target.value)}
                          className="flex-1 min-w-40 h-8 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2"
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="primary"
                          disabled={holidayBusy || !isOnline}
                          onClick={() => void handleSaveEditHoliday(h)}
                        >
                          Save
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={holidayBusy}
                          onClick={() => setEditingHolidayId(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center gap-2">
                          {isAdmin && (
                            <input
                              type="checkbox"
                              aria-label={`Select holiday ${h.name} ${h.holiday_date}`}
                              checked={selectedHolidayIds.includes(h.id)}
                              onChange={() => toggleHolidaySelected(h.id)}
                            />
                          )}
                          <span className="font-medium text-[var(--text-primary)]">{h.name}</span>
                          <span className="text-[var(--text-secondary)]">{h.holiday_date}</span>
                        </div>
                        {isAdmin && (
                          <div className="flex items-center gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={holidayBusy || !isOnline}
                              onClick={() => handleStartEditHoliday(h)}
                            >
                              Edit
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={holidayBusy || !isOnline}
                              onClick={() => void handleDeleteHoliday(h)}
                            >
                              Delete
                            </Button>
                          </div>
                        )}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {holidayConfirm && (
            <div
              role="dialog"
              aria-modal="true"
              aria-label={
                holidayConfirm.kind === 'edit'
                  ? 'Confirm Holiday Update'
                  : 'Confirm Holiday Deletion'
              }
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
            >
              <Card className="w-full max-w-md p-5 space-y-4">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                  {holidayConfirm.kind === 'delete'
                    ? `Delete holiday "${holidayConfirm.holiday.name}" (${holidayConfirm.holiday.holiday_date})?`
                    : holidayConfirm.kind === 'bulk-delete'
                      ? `Delete ${holidayConfirm.count} selected holiday(s)?`
                      : `Update holiday "${holidayConfirm.name}" (${holidayConfirm.holiday_date})?`}
                </h3>
                <div className="space-y-2 text-xs text-[var(--text-secondary)]">
                  {holidayConfirm.kind === 'delete' ? (
                    <>
                      {holidayConfirm.affected_leave_requests > 0 ? (
                        <p className="text-amber-300">
                          Warning: {holidayConfirm.affected_leave_requests} leave request(s) across{' '}
                          {holidayConfirm.affected_users} user(s) span this date. Those days will
                          become normal working days.
                        </p>
                      ) : (
                        <p>No active or pending leave requests span this date.</p>
                      )}
                      <p>Attendance for this date will be recalculated for all users.</p>
                    </>
                  ) : holidayConfirm.kind === 'bulk-delete' ? (
                    <>
                      {holidayConfirm.affected_leave_requests > 0 ? (
                        <p className="text-amber-300">
                          Warning: {holidayConfirm.affected_leave_requests} leave request(s) across{' '}
                          {holidayConfirm.affected_users} user(s) span these dates. Those days will
                          become normal working days.
                        </p>
                      ) : (
                        <p>No active or pending leave requests span these dates.</p>
                      )}
                      <p>Attendance for these dates will be recalculated for all users.</p>
                    </>
                  ) : (
                    <>
                      {holidayConfirm.old_date_affected_leave_requests > 0 && (
                        <p className="text-amber-300">
                          Warning ({holidayConfirm.old_date}):{' '}
                          {holidayConfirm.old_date_affected_leave_requests} leave request(s) across{' '}
                          {holidayConfirm.old_date_affected_users} user(s) span the old date. Those days
                          will become normal working days.
                        </p>
                      )}
                      {holidayConfirm.new_date_affected_leave_requests > 0 && (
                        <p className="text-amber-300">
                          Warning ({holidayConfirm.holiday_date}):{' '}
                          {holidayConfirm.new_date_affected_leave_requests} existing leave request(s)
                          across {holidayConfirm.new_date_affected_users} user(s) fall on the new date.
                        </p>
                      )}
                      {holidayConfirm.affected_leave_requests === 0 && (
                        <p>No active or pending leave requests are affected by this change.</p>
                      )}
                      {holidayConfirm.old_date !== holidayConfirm.holiday_date && (
                        <p>Attendance for this date will be recalculated for all users.</p>
                      )}
                    </>
                  )}
                </div>
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={holidayBusy}
                    onClick={() => setHolidayConfirm(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    disabled={holidayBusy || !isOnline}
                    onClick={() => void handleConfirmHolidayAction()}
                  >
                    {holidayBusy ? 'Saving...' : 'Confirm'}
                  </Button>
                </div>
              </Card>
            </div>
          )}
        </Card>
      )}
    </div>
  )
}
