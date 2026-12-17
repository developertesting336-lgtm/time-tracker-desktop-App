// src/renderer/src/pages/leave/leaveFormUtils.ts
// Pure helpers for employee leave form validation, preview gating, cancellation, and error handling.

import type {
  LeaveHalfSlot,
  LeavePreviewResult,
  LeaveRequestItem,
  LeaveTypeWithPolicy
} from '../../../../preload/index'
import { getIpcErrorMessage } from '../../../../shared/ipcErrorUtils'

export const LEAVE_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const LEAVE_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function canRequestLeavePreview(params: {
  isOnline: boolean
  leaveTypeId: string
  startDate: string
  endDate: string
}): boolean {
  return (
    params.isOnline &&
    LEAVE_UUID_RE.test(params.leaveTypeId.trim()) &&
    LEAVE_DATE_RE.test(params.startDate) &&
    LEAVE_DATE_RE.test(params.endDate) &&
    params.startDate <= params.endDate
  )
}

export function formatFriendlyLeaveError(err: unknown, fallback: string): string {
  const raw = getIpcErrorMessage(err, fallback)
  const cleaned = raw
    .replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '')
    .replace(/^Error occurred in handler for '[^']+':\s*(Error:\s*)?/i, '')
    .trim()
  if (!cleaned || /^Invalid leave_type_id/i.test(cleaned) || /Error occurred in handler/i.test(cleaned)) {
    return fallback
  }
  return cleaned
}

export interface LeaveFormState {
  leaveTypeId: string
  startDate: string
  endDate: string
  startHalf: LeaveHalfSlot
  endHalf: LeaveHalfSlot
  reason: string
}

export function getEffectiveHalfSlots(
  policy: LeaveTypeWithPolicy | undefined,
  startHalf: LeaveHalfSlot,
  endHalf: LeaveHalfSlot
): { startHalf: LeaveHalfSlot; endHalf: LeaveHalfSlot } {
  if (!policy || !policy.allow_half_day) {
    return { startHalf: 'full', endHalf: 'full' }
  }
  return { startHalf, endHalf }
}

export function validateLeaveForm(
  form: LeaveFormState,
  policy: LeaveTypeWithPolicy | undefined
): string[] {
  const errors: string[] = []
  if (!LEAVE_UUID_RE.test(form.leaveTypeId.trim())) {
    errors.push('Select a leave type')
  }
  if (!LEAVE_DATE_RE.test(form.startDate)) {
    errors.push('Select a valid start date')
  }
  if (!LEAVE_DATE_RE.test(form.endDate)) {
    errors.push('Select a valid end date')
  }
  if (form.startDate && form.endDate && form.startDate > form.endDate) {
    errors.push('Start date cannot be after end date')
  }
  if (
    policy?.allow_half_day &&
    form.startDate === form.endDate &&
    form.startHalf !== 'full' &&
    form.endHalf !== 'full' &&
    form.startHalf !== form.endHalf
  ) {
    errors.push('Single-day half-day leave cannot specify two different halves')
  }
  if (policy?.reason_required && !form.reason.trim()) {
    errors.push('Reason is required for this leave type')
  }
  if (form.reason.length > 500) {
    errors.push('Reason cannot exceed 500 characters')
  }
  return errors
}

export function canSubmitLeaveForm(params: {
  isOnline: boolean
  submitting: boolean
  previewLoading: boolean
  form: LeaveFormState
  policy: LeaveTypeWithPolicy | undefined
  preview: LeavePreviewResult | null
}): boolean {
  if (!params.isOnline || params.submitting || params.previewLoading) return false
  if (validateLeaveForm(params.form, params.policy).length > 0) return false
  if (!params.preview) return false
  if (params.preview.errors.length > 0) return false
  if (params.preview.total_days <= 0) return false
  return true
}

export function canEmployeeCancelRequest(
  req: Pick<LeaveRequestItem, 'user_id' | 'status' | 'start_date'>,
  currentUserId: string,
  todayLocalDate: string
): boolean {
  if (!currentUserId || req.user_id !== currentUserId) return false
  if (req.status === 'pending') return true
  if (req.status === 'approved') return req.start_date > todayLocalDate
  return false
}

export function isNetworkOrOfflineErrorMessage(msg: string): boolean {
  const lower = msg.toLowerCase()
  return (
    lower.includes('unable to reach server') ||
    lower.includes('internet connection') ||
    lower.includes('network') ||
    lower.includes('err_internet_disconnected') ||
    lower.includes('fetch failed') ||
    lower.includes('econnrefused') ||
    lower.includes('etimedout')
  )
}
