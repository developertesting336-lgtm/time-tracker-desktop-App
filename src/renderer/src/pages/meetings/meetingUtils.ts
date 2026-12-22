// src/renderer/src/pages/meetings/meetingUtils.ts
// Pure helpers for Meet URL validation, server-clock offset & countdown, Asia/Kolkata formatting, and form validation.

import type { MeetingAudienceType, MeetingStatus } from '../../../../preload/index'

const MEET_PATH_RE = /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/
const MAX_DURATION_MS = 12 * 60 * 60 * 1000
const MAX_FUTURE_MS = 366 * 24 * 60 * 60 * 1000
const IST_TIMEZONE = 'Asia/Kolkata'

export function isValidMeetUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed.startsWith('https://meet.google.com/')) return false
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return false
  }
  if (parsed.protocol !== 'https:') return false
  if (parsed.hostname !== 'meet.google.com') return false
  if (parsed.port !== '' || parsed.username !== '' || parsed.password !== '') return false
  if (parsed.hash !== '') return false
  if (!MEET_PATH_RE.test(parsed.pathname)) return false
  if (parsed.search) {
    const lowerSearch = parsed.search.toLowerCase()
    if (
      lowerSearch.includes('@') ||
      lowerSearch.includes('%40') ||
      lowerSearch.includes('://') ||
      lowerSearch.includes('redirect') ||
      lowerSearch.includes('url=') ||
      lowerSearch.includes('next=')
    ) {
      return false
    }
  }
  return true
}

export function computeServerClockOffset(
  serverNowIso: string,
  clientNowMs: number = Date.now()
): number {
  const serverMs = Date.parse(serverNowIso)
  if (Number.isNaN(serverMs)) return 0
  return serverMs - clientNowMs
}

export function formatCountdown(msRemaining: number): string {
  if (msRemaining <= 0) return 'Opening now'
  const totalSeconds = Math.ceil(msRemaining / 1000)
  const days = Math.floor(totalSeconds / 86400)
  const hours = Math.floor((totalSeconds % 86400) / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60

  if (days >= 1) return `Opens in ${days}d ${hours}h`
  if (hours >= 1) return `Opens in ${hours}h ${minutes}m`
  if (minutes >= 1) return `Opens in ${minutes}m ${seconds}s`
  return `Opens in ${seconds}s`
}

export type MeetingDisplayStatus = 'Scheduled' | 'Live' | 'Ended' | 'Cancelled'

export function getMeetingDisplayStatus(
  meeting: { status: MeetingStatus; start_at: string; end_at: string },
  adjustedNowMs: number
): MeetingDisplayStatus {
  if (meeting.status === 'cancelled') return 'Cancelled'
  const startMs = Date.parse(meeting.start_at)
  const endMs = Date.parse(meeting.end_at)
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return 'Scheduled'
  if (adjustedNowMs < startMs) return 'Scheduled'
  if (adjustedNowMs <= endMs) return 'Live'
  return 'Ended'
}

export function getMeetingStatusBadgeVariant(
  status: MeetingDisplayStatus
): 'info' | 'success' | 'neutral' | 'danger' {
  switch (status) {
    case 'Live':
      return 'success'
    case 'Scheduled':
      return 'info'
    case 'Cancelled':
      return 'danger'
    case 'Ended':
    default:
      return 'neutral'
  }
}

export function formatMeetingDateTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const formatted = new Intl.DateTimeFormat(undefined, {
    timeZone: IST_TIMEZONE,
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(d)
  return `${formatted} (${IST_TIMEZONE})`
}

export function istDateTimeInputToIso(localValue: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(localValue)) return null
  const parsed = new Date(`${localValue}:00+05:30`)
  if (Number.isNaN(parsed.getTime())) return null
  return parsed.toISOString()
}

export function isoToIstDateTimeInput(iso?: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  // Shift UTC ms by +05:30 and read UTC components
  const ist = new Date(d.getTime() + 330 * 60 * 1000)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())}T${pad(ist.getUTCHours())}:${pad(ist.getUTCMinutes())}`
}

export interface MeetingFormValidationInput {
  title: string
  description: string
  meetLinkMode?: 'auto' | 'manual' | 'keep'
  meetUrl?: string
  startLocal: string
  endLocal: string
  isEditing: boolean
  originalStartIso?: string | null
  audience_type: MeetingAudienceType
  selectedUserCount: number
  nowMs?: number
}

export function validateMeetingForm(input: MeetingFormValidationInput): string | null {
  const cleanTitle = input.title.trim()
  if (cleanTitle.length === 0) return 'Title is required.'
  if (cleanTitle.length > 150) return 'Title must be 150 characters or fewer.'

  if (input.description.trim().length > 2000) {
    return 'Description must be 2000 characters or fewer.'
  }

  if (input.meetLinkMode === 'manual') {
    const cleanUrl = (input.meetUrl ?? '').trim()
    if (!cleanUrl) return 'Google Meet link is required.'
    if (!isValidMeetUrl(cleanUrl)) {
      return 'Meet URL must be https://meet.google.com/xxx-xxxx-xxx.'
    }
  }

  const startIso = istDateTimeInputToIso(input.startLocal)
  const endIso = istDateTimeInputToIso(input.endLocal)
  if (!startIso || !endIso) {
    return 'Start and end date/time are required.'
  }

  const startMs = Date.parse(startIso)
  const endMs = Date.parse(endIso)
  const nowMs = input.nowMs ?? Date.now()
  const startChanged =
    !input.isEditing ||
    !input.originalStartIso ||
    Date.parse(input.originalStartIso) !== startMs

  if (startChanged) {
    if (startMs <= nowMs) {
      return 'Start time must be in the future.'
    }
    if (startMs > nowMs + MAX_FUTURE_MS) {
      return 'Start time must be within 1 year.'
    }
  }

  if (endMs <= startMs) {
    return 'End time must be after start time.'
  }
  if (endMs - startMs > MAX_DURATION_MS) {
    return 'Meeting duration cannot exceed 12 hours.'
  }

  if (!input.isEditing && input.audience_type === 'users' && input.selectedUserCount === 0) {
    return 'Select at least one recipient.'
  }

  return null
}
