import { describe, expect, it } from 'vitest'
import type { LeavePreviewResult, LeaveTypeWithPolicy } from '../src/preload/index'
import {
  canEmployeeCancelRequest,
  canRequestLeavePreview,
  canSubmitLeaveForm,
  formatFriendlyLeaveError,
  getEffectiveHalfSlots,
  isNetworkOrOfflineErrorMessage,
  validateLeaveForm
} from '../src/renderer/src/pages/leave/leaveFormUtils'

const POLICY_WITH_HALF: LeaveTypeWithPolicy = {
  id: '11111111-1111-4111-8111-111111111111',
  code: 'casual',
  name: 'Casual Leave',
  is_paid: true,
  yearly_quota: 12,
  allow_half_day: true,
  max_consecutive_days: null,
  min_notice_days: 0,
  carry_forward_max: 0,
  reason_required: true,
  updated_at: null
}

const POLICY_NO_HALF: LeaveTypeWithPolicy = {
  ...POLICY_WITH_HALF,
  id: '22222222-2222-4222-8222-222222222222',
  allow_half_day: false,
  reason_required: false
}

const VALID_PREVIEW: LeavePreviewResult = {
  days: [{ date: '2026-12-18', fraction: 1.0 }],
  total_days: 1,
  per_year_balance_impact: [
    { year: 2026, requested_days: 1, remaining_before: 10, remaining_after: 9 }
  ],
  errors: []
}

describe('leaveFormUtils', () => {
  it('resets half-day slots to full when policy disallows half-day', () => {
    expect(getEffectiveHalfSlots(POLICY_NO_HALF, 'first_half', 'second_half')).toEqual({
      startHalf: 'full',
      endHalf: 'full'
    })
    expect(getEffectiveHalfSlots(POLICY_WITH_HALF, 'first_half', 'full')).toEqual({
      startHalf: 'first_half',
      endHalf: 'full'
    })
  })

  it('validates dates, reason_required, and single-day conflicting halves', () => {
    expect(
      validateLeaveForm(
        {
          leaveTypeId: POLICY_WITH_HALF.id,
          startDate: '2026-12-20',
          endDate: '2026-12-18',
          startHalf: 'full',
          endHalf: 'full',
          reason: ''
        },
        POLICY_WITH_HALF
      )
    ).toEqual(['Start date cannot be after end date', 'Reason is required for this leave type'])

    expect(
      validateLeaveForm(
        {
          leaveTypeId: POLICY_WITH_HALF.id,
          startDate: '2026-12-18',
          endDate: '2026-12-18',
          startHalf: 'first_half',
          endHalf: 'second_half',
          reason: 'Errand'
        },
        POLICY_WITH_HALF
      )
    ).toContain('Single-day half-day leave cannot specify two different halves')
  })

  it('disables submit when offline, preview loading, preview has errors, or total_days is 0', () => {
    const validForm = {
      leaveTypeId: POLICY_WITH_HALF.id,
      startDate: '2026-12-18',
      endDate: '2026-12-18',
      startHalf: 'full' as const,
      endHalf: 'full' as const,
      reason: 'Personal'
    }

    expect(
      canSubmitLeaveForm({
        isOnline: false,
        submitting: false,
        previewLoading: false,
        form: validForm,
        policy: POLICY_WITH_HALF,
        preview: VALID_PREVIEW
      })
    ).toBe(false)

    expect(
      canSubmitLeaveForm({
        isOnline: true,
        submitting: false,
        previewLoading: true,
        form: validForm,
        policy: POLICY_WITH_HALF,
        preview: VALID_PREVIEW
      })
    ).toBe(false)

    expect(
      canSubmitLeaveForm({
        isOnline: true,
        submitting: false,
        previewLoading: false,
        form: validForm,
        policy: POLICY_WITH_HALF,
        preview: { ...VALID_PREVIEW, errors: ['Insufficient leave balance'] }
      })
    ).toBe(false)

    expect(
      canSubmitLeaveForm({
        isOnline: true,
        submitting: false,
        previewLoading: false,
        form: validForm,
        policy: POLICY_WITH_HALF,
        preview: { ...VALID_PREVIEW, total_days: 0 }
      })
    ).toBe(false)

    expect(
      canSubmitLeaveForm({
        isOnline: true,
        submitting: false,
        previewLoading: false,
        form: validForm,
        policy: POLICY_WITH_HALF,
        preview: VALID_PREVIEW
      })
    ).toBe(true)
  })

  it('allows employee cancel only for own pending or future approved requests', () => {
    expect(
      canEmployeeCancelRequest(
        { user_id: 'u-1', status: 'pending', start_date: '2026-12-16' },
        'u-1',
        '2026-12-16'
      )
    ).toBe(true)
    expect(
      canEmployeeCancelRequest(
        { user_id: 'u-1', status: 'approved', start_date: '2026-12-17' },
        'u-1',
        '2026-12-16'
      )
    ).toBe(true)
    expect(
      canEmployeeCancelRequest(
        { user_id: 'u-1', status: 'approved', start_date: '2026-12-16' },
        'u-1',
        '2026-12-16'
      )
    ).toBe(false)
    // Boundary date check: yesterday (false), today in schedule tz (false), tomorrow (true)
    expect(
      canEmployeeCancelRequest(
        { user_id: 'u-1', status: 'approved', start_date: '2026-12-15' },
        'u-1',
        '2026-12-16'
      )
    ).toBe(false)
    expect(
      canEmployeeCancelRequest(
        { user_id: 'u-1', status: 'approved', start_date: '2026-12-17' },
        'u-1',
        '2026-12-16'
      )
    ).toBe(true)
    expect(
      canEmployeeCancelRequest(
        { user_id: 'u-2', status: 'pending', start_date: '2026-12-18' },
        'u-1',
        '2026-12-16'
      )
    ).toBe(false)
  })

  it('detects network/offline errors for post-mutation history check', () => {
    expect(
      isNetworkOrOfflineErrorMessage(
        'Unable to reach server. Leave & holiday actions require an internet connection.'
      )
    ).toBe(true)
    expect(isNetworkOrOfflineErrorMessage('Insufficient leave balance')).toBe(false)
  })

  it('canRequestLeavePreview requires valid UUID, YYYY-MM-DD dates, start <= end, and online', () => {
    expect(
      canRequestLeavePreview({
        isOnline: true,
        leaveTypeId: '',
        startDate: '2026-12-18',
        endDate: '2026-12-18'
      })
    ).toBe(false)
    expect(
      canRequestLeavePreview({
        isOnline: true,
        leaveTypeId: 'Casual Leave',
        startDate: '2026-12-18',
        endDate: '2026-12-18'
      })
    ).toBe(false)
    expect(
      canRequestLeavePreview({
        isOnline: true,
        leaveTypeId: POLICY_WITH_HALF.id,
        startDate: '2026-12-20',
        endDate: '2026-12-18'
      })
    ).toBe(false)
    expect(
      canRequestLeavePreview({
        isOnline: true,
        leaveTypeId: POLICY_WITH_HALF.id,
        startDate: '2026-12-18',
        endDate: '2026-12-18'
      })
    ).toBe(true)
  })

  it('formatFriendlyLeaveError strips raw Electron handler prefixes', () => {
    expect(
      formatFriendlyLeaveError(
        new Error("Error occurred in handler for 'leave:preview': Invalid leave_type_id: expected UUID"),
        'Unable to preview leave request'
      )
    ).toBe('Unable to preview leave request')
    expect(
      formatFriendlyLeaveError(
        new Error("Error invoking remote method 'leave:apply': Insufficient leave balance"),
        'Fallback'
      )
    ).toBe('Insufficient leave balance')
  })
})
