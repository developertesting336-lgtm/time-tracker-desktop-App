// src/main/services/leaveIpc.ts
// IPC handler registration and role/input validation for Leave & Holiday Management.

import type { IpcMainInvokeEvent } from 'electron'
import { getAuthStatus } from '../auth'
import {
  AdjustLeaveBalanceInput,
  AllocateYearlyLeaveInput,
  ApplyLeaveInput,
  CreateHolidayInput,
  LeaveRequestStatus,
  LeaveTeamRequestsFilter,
  LeaveUserRole,
  RolloverLeaveYearInput,
  UpdateLeavePolicyInput,
  adjustLeaveBalance,
  allocateYearlyLeave,
  allocateYearlyLeavePreview,
  applyLeave,
  approveLeaveRequest,
  assertLeaveRole,
  cancelLeaveRequest,
  createHoliday,
  deleteHoliday,
  getLeaveCalendar,
  getLeaveTypes,
  getMyLeaveBalances,
  getPaginatedTeamBalances,
  listHolidays,
  listMyLeaveRequests,
  listTeamLeaveBalances,
  listTeamLeaveRequests,
  previewLeave,
  rejectLeaveRequest,
  rolloverLeaveYear,
  updateLeavePolicy
} from './leaveService'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function assertUuid(value: unknown, label: string): string {
  if (typeof value !== 'string' || !UUID_RE.test(value.trim())) {
    throw new Error(`Invalid ${label}: expected UUID`)
  }
  return value.trim()
}

function assertYear(value: unknown, label = 'year'): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 2000 || value > 2100) {
    throw new Error(`Invalid ${label}: expected integer between 2000 and 2100`)
  }
  return value
}

function assertDate(value: unknown, label: string): string {
  if (typeof value !== 'string' || !DATE_RE.test(value.trim())) {
    throw new Error(`Invalid ${label}: expected YYYY-MM-DD`)
  }
  return value.trim()
}

const ALL_AUTHENTICATED_ROLES: readonly LeaveUserRole[] = [
  'super_admin',
  'admin',
  'manager',
  'user'
]
const MANAGEMENT_READ_ROLES: readonly LeaveUserRole[] = ['super_admin', 'admin', 'manager']
const ADMIN_MUTATE_ROLES: readonly LeaveUserRole[] = ['super_admin', 'admin']

export const LEAVE_CHANNEL_ROLES = {
  'leave:getTypes': ALL_AUTHENTICATED_ROLES,
  'leave:updatePolicy': ADMIN_MUTATE_ROLES,
  'leave:getMyBalances': ALL_AUTHENTICATED_ROLES,
  'leave:listTeamBalances': MANAGEMENT_READ_ROLES,
  'leave:teamBalances': MANAGEMENT_READ_ROLES,
  'leave:allocatePreview': ADMIN_MUTATE_ROLES,
  'leave:allocate': ADMIN_MUTATE_ROLES,
  'leave:adjustBalance': ADMIN_MUTATE_ROLES,
  'leave:rollover': ADMIN_MUTATE_ROLES,
  'leave:listMine': ALL_AUTHENTICATED_ROLES,
  'leave:preview': ALL_AUTHENTICATED_ROLES,
  'leave:apply': ALL_AUTHENTICATED_ROLES,
  'leave:listTeamRequests': MANAGEMENT_READ_ROLES,
  'leave:approve': ADMIN_MUTATE_ROLES,
  'leave:reject': ADMIN_MUTATE_ROLES,
  'leave:cancel': ALL_AUTHENTICATED_ROLES,
  'leave:getCalendar': MANAGEMENT_READ_ROLES,
  'holidays:list': ALL_AUTHENTICATED_ROLES,
  'holidays:create': ADMIN_MUTATE_ROLES,
  'holidays:delete': ADMIN_MUTATE_ROLES
} as const satisfies Record<string, readonly LeaveUserRole[]>

export type LeaveIpcChannel = keyof typeof LEAVE_CHANNEL_ROLES

type HandleIpcFn = <TArgs extends unknown[], TResult>(
  channel: string,
  handler: (event: IpcMainInvokeEvent, ...args: TArgs) => Promise<TResult> | TResult
) => void

export function registerLeaveIpcHandlers(handleIpc: HandleIpcFn): void {
  handleIpc('leave:getTypes', async () => {
    assertLeaveRole(LEAVE_CHANNEL_ROLES['leave:getTypes'])
    return getLeaveTypes()
  })

  handleIpc('leave:updatePolicy', async (_event, typeId: unknown, input: unknown) => {
    assertLeaveRole(LEAVE_CHANNEL_ROLES['leave:updatePolicy'])
    const cleanTypeId = assertUuid(typeId, 'leave type ID')
    if (!input || typeof input !== 'object') {
      throw new Error('Policy payload is required')
    }
    return updateLeavePolicy(cleanTypeId, input as UpdateLeavePolicyInput)
  })

  handleIpc('leave:getMyBalances', async (_event, year?: unknown) => {
    assertLeaveRole(LEAVE_CHANNEL_ROLES['leave:getMyBalances'])
    const parsedYear = year !== undefined ? assertYear(year) : undefined
    return getMyLeaveBalances(parsedYear)
  })

  handleIpc('leave:listTeamBalances', async (_event, filter?: unknown) => {
    assertLeaveRole(LEAVE_CHANNEL_ROLES['leave:listTeamBalances'])
    const f = (filter && typeof filter === 'object' ? filter : {}) as Record<string, unknown>
    return listTeamLeaveBalances({
      year: f.year !== undefined ? assertYear(f.year) : undefined,
      user_id: f.user_id !== undefined ? assertUuid(f.user_id, 'user_id') : undefined
    })
  })

  handleIpc('leave:teamBalances', async (_event, filter?: unknown) => {
    assertLeaveRole(LEAVE_CHANNEL_ROLES['leave:teamBalances'])
    if (filter !== undefined && (typeof filter !== 'object' || filter === null || Array.isArray(filter))) {
      throw new Error('Invalid team balances filter')
    }
    const f = (filter ?? {}) as Record<string, unknown>
    const year = f.year !== undefined ? assertYear(f.year) : undefined
    let search: string | undefined
    if (f.search !== undefined) {
      if (typeof f.search !== 'string') {
        throw new Error('Invalid search: expected string')
      }
      const trimmed = f.search.trim()
      if (trimmed.length > 100) {
        throw new Error('Invalid search: max 100 characters')
      }
      search = trimmed
    }
    let page: number | undefined
    if (f.page !== undefined) {
      if (typeof f.page !== 'number' || !Number.isInteger(f.page) || f.page < 1) {
        throw new Error('Invalid page: expected integer >= 1')
      }
      page = f.page
    }
    let pageSize: number | undefined
    if (f.page_size !== undefined) {
      if (typeof f.page_size !== 'number' || !Number.isInteger(f.page_size) || f.page_size < 1 || f.page_size > 50) {
        throw new Error('Invalid page_size: expected integer between 1 and 50')
      }
      pageSize = f.page_size
    }
    return getPaginatedTeamBalances({
      year,
      search,
      page,
      page_size: pageSize
    })
  })

  handleIpc('leave:allocatePreview', async (_event, input: unknown) => {
    assertLeaveRole(LEAVE_CHANNEL_ROLES['leave:allocatePreview'])
    if (!input || typeof input !== 'object') {
      throw new Error('Allocation payload is required')
    }
    const body = input as AllocateYearlyLeaveInput
    assertYear(body.year)
    if (body.leave_type_id !== undefined) assertUuid(body.leave_type_id, 'leave_type_id')
    if (Array.isArray(body.user_ids)) {
      body.user_ids.forEach((uid) => assertUuid(uid, 'user_id'))
    }
    if (body.dry_run !== undefined && typeof body.dry_run !== 'boolean') {
      throw new Error('Invalid dry_run: expected boolean')
    }
    return allocateYearlyLeavePreview({ ...body, dry_run: true })
  })

  handleIpc('leave:allocate', async (_event, input: unknown) => {
    assertLeaveRole(LEAVE_CHANNEL_ROLES['leave:allocate'])
    if (!input || typeof input !== 'object') {
      throw new Error('Allocation payload is required')
    }
    const body = input as AllocateYearlyLeaveInput
    assertYear(body.year)
    if (body.leave_type_id !== undefined) assertUuid(body.leave_type_id, 'leave_type_id')
    if (Array.isArray(body.user_ids)) {
      body.user_ids.forEach((uid) => assertUuid(uid, 'user_id'))
    }
    if (body.dry_run !== undefined && typeof body.dry_run !== 'boolean') {
      throw new Error('Invalid dry_run: expected boolean')
    }
    if (body.overwrite_existing !== undefined && typeof body.overwrite_existing !== 'boolean') {
      throw new Error('Invalid overwrite_existing: expected boolean')
    }
    return allocateYearlyLeave({ ...body, dry_run: false })
  })

  handleIpc('leave:adjustBalance', async (_event, input: unknown) => {
    assertLeaveRole(LEAVE_CHANNEL_ROLES['leave:adjustBalance'])
    if (!input || typeof input !== 'object') {
      throw new Error('Balance adjustment payload is required')
    }
    const body = input as AdjustLeaveBalanceInput
    assertUuid(body.user_id, 'user_id')
    assertUuid(body.leave_type_id, 'leave_type_id')
    assertYear(body.year)
    if (
      body.adjustment_note !== undefined &&
      (typeof body.adjustment_note !== 'string' || body.adjustment_note.trim().length > 200)
    ) {
      throw new Error('Invalid adjustment_note: max 200 characters')
    }
    if (body.force !== undefined && typeof body.force !== 'boolean') {
      throw new Error('Invalid force: expected boolean')
    }
    if (body.force === true && getAuthStatus().user?.role !== 'super_admin') {
      throw new Error('Forbidden: only super_admin can force negative balance adjustments')
    }
    return adjustLeaveBalance(body)
  })

  handleIpc('leave:rollover', async (_event, input: unknown) => {
    assertLeaveRole(LEAVE_CHANNEL_ROLES['leave:rollover'])
    if (!input || typeof input !== 'object') {
      throw new Error('Rollover payload is required')
    }
    const body = input as RolloverLeaveYearInput
    assertYear(body.from_year, 'from_year')
    assertYear(body.to_year, 'to_year')
    if (Array.isArray(body.user_ids)) {
      body.user_ids.forEach((uid) => assertUuid(uid, 'user_id'))
    }
    return rolloverLeaveYear(body)
  })

  handleIpc('leave:listMine', async (_event, filter?: unknown) => {
    assertLeaveRole(LEAVE_CHANNEL_ROLES['leave:listMine'])
    const f = (filter && typeof filter === 'object' ? filter : {}) as Record<string, unknown>
    return listMyLeaveRequests({
      status: f.status as LeaveRequestStatus | undefined,
      year: f.year !== undefined ? assertYear(f.year) : undefined,
      limit: typeof f.limit === 'number' ? f.limit : undefined,
      offset: typeof f.offset === 'number' ? f.offset : undefined
    })
  })

  handleIpc('leave:preview', async (_event, input: unknown) => {
    assertLeaveRole(LEAVE_CHANNEL_ROLES['leave:preview'])
    if (!input || typeof input !== 'object') {
      throw new Error('Leave preview payload is required')
    }
    const body = input as ApplyLeaveInput
    assertUuid(body.leave_type_id, 'leave_type_id')
    assertDate(body.start_date, 'start_date')
    assertDate(body.end_date, 'end_date')
    return previewLeave(body)
  })

  handleIpc('leave:apply', async (_event, input: unknown) => {
    assertLeaveRole(LEAVE_CHANNEL_ROLES['leave:apply'])
    if (!input || typeof input !== 'object') {
      throw new Error('Leave request payload is required')
    }
    const body = input as ApplyLeaveInput
    assertUuid(body.leave_type_id, 'leave_type_id')
    assertDate(body.start_date, 'start_date')
    assertDate(body.end_date, 'end_date')
    return applyLeave(body)
  })

  handleIpc('leave:listTeamRequests', async (_event, filter?: unknown) => {
    assertLeaveRole(LEAVE_CHANNEL_ROLES['leave:listTeamRequests'])
    const f = (filter && typeof filter === 'object' ? filter : {}) as LeaveTeamRequestsFilter
    if (f.year !== undefined) assertYear(f.year)
    if (f.user_id !== undefined) assertUuid(f.user_id, 'user_id')
    return listTeamLeaveRequests(f)
  })

  handleIpc('leave:approve', async (_event, requestId: unknown, note?: unknown) => {
    assertLeaveRole(LEAVE_CHANNEL_ROLES['leave:approve'])
    const cleanId = assertUuid(requestId, 'leave request ID')
    const cleanNote = typeof note === 'string' ? note : undefined
    return approveLeaveRequest(cleanId, cleanNote)
  })

  handleIpc('leave:reject', async (_event, requestId: unknown, note?: unknown) => {
    assertLeaveRole(LEAVE_CHANNEL_ROLES['leave:reject'])
    const cleanId = assertUuid(requestId, 'leave request ID')
    const cleanNote = typeof note === 'string' ? note : undefined
    return rejectLeaveRequest(cleanId, cleanNote)
  })

  handleIpc('leave:cancel', async (_event, requestId: unknown) => {
    assertLeaveRole(LEAVE_CHANNEL_ROLES['leave:cancel'])
    const cleanId = assertUuid(requestId, 'leave request ID')
    return cancelLeaveRequest(cleanId)
  })

  handleIpc('leave:getCalendar', async (_event, filter: unknown) => {
    assertLeaveRole(LEAVE_CHANNEL_ROLES['leave:getCalendar'])
    const f = (filter && typeof filter === 'object' ? filter : {}) as Record<string, unknown>
    return getLeaveCalendar({
      from: assertDate(f.from, 'from'),
      to: assertDate(f.to, 'to')
    })
  })

  handleIpc('holidays:list', async (_event, year?: unknown) => {
    assertLeaveRole(LEAVE_CHANNEL_ROLES['holidays:list'])
    const parsedYear = year !== undefined ? assertYear(year) : undefined
    return listHolidays(parsedYear)
  })

  handleIpc('holidays:create', async (_event, input: unknown) => {
    assertLeaveRole(LEAVE_CHANNEL_ROLES['holidays:create'])
    if (!input || typeof input !== 'object') {
      throw new Error('Holiday payload is required')
    }
    const body = input as CreateHolidayInput
    assertDate(body.holiday_date, 'holiday_date')
    return createHoliday(body)
  })

  handleIpc('holidays:delete', async (_event, holidayId: unknown) => {
    assertLeaveRole(LEAVE_CHANNEL_ROLES['holidays:delete'])
    const cleanId = assertUuid(holidayId, 'holiday ID')
    return deleteHoliday(cleanId)
  })
}
