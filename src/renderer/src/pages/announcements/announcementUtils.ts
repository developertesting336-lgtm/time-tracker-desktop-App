// src/renderer/src/pages/announcements/announcementUtils.ts
// Shared category labels, local date formatting, and pure form validation helpers for Announcements.

import type { AnnouncementAudienceType, AnnouncementCategory } from '../../../../preload/index'

export const ANNOUNCEMENT_CATEGORIES: readonly AnnouncementCategory[] = [
  'general',
  'policy',
  'event',
  'hr',
  'achievement',
  'maintenance'
]

export const ANNOUNCEMENT_CATEGORY_LABELS: Record<AnnouncementCategory, string> = {
  general: 'General',
  policy: 'Policy',
  event: 'Event',
  hr: 'HR',
  achievement: 'Achievement',
  maintenance: 'Maintenance'
}

export function getCategoryBadgeVariant(
  category: AnnouncementCategory
): 'info' | 'warning' | 'success' | 'neutral' {
  switch (category) {
    case 'policy':
    case 'hr':
      return 'warning'
    case 'achievement':
      return 'success'
    case 'event':
    case 'maintenance':
      return 'info'
    case 'general':
    default:
      return 'neutral'
  }
}

export function formatAnnouncementDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(d)
}

export function getLocalTimeZoneName(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local time'
  } catch {
    return 'Local time'
  }
}

export function toLocalDateTimeInputValue(iso?: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export interface AnnouncementFormValidationInput {
  title: string
  body: string
  audience_type: AnnouncementAudienceType
  selectedUserCount: number
  publishMode: 'now' | 'schedule'
  publishAtLocal: string
  isPublishedEdit: boolean
}

export function validateAnnouncementForm(input: AnnouncementFormValidationInput): string | null {
  const cleanTitle = input.title.trim()
  if (cleanTitle.length === 0) return 'Title is required.'
  if (cleanTitle.length > 150) return 'Title must be 150 characters or fewer.'

  const cleanBody = input.body.trim()
  if (cleanBody.length === 0) return 'Body is required.'
  if (cleanBody.length > 5000) return 'Body must be 5000 characters or fewer.'

  if (input.audience_type === 'selected' && input.selectedUserCount === 0) {
    return 'Select at least one recipient user.'
  }

  if (!input.isPublishedEdit && input.publishMode === 'schedule') {
    if (!input.publishAtLocal) {
      return 'Choose a scheduled date and time.'
    }
    const parsed = new Date(input.publishAtLocal)
    if (Number.isNaN(parsed.getTime())) {
      return 'Invalid scheduled date and time.'
    }
    const nowMs = Date.now()
    if (parsed.getTime() < nowMs - 60_000) {
      return 'Scheduled publish time cannot be in the past.'
    }
    if (parsed.getTime() > nowMs + 366 * 86_400_000) {
      return 'Scheduled publish time cannot be more than 1 year in the future.'
    }
  }

  return null
}
