// src/renderer/src/pages/announcements/announcementUtils.ts
// Shared date formatting, attachment formatting/validation, and form validation for slimmed Announcements.

import type { AnnouncementAudienceType } from '../../../../preload/index'

export const MAX_ANNOUNCEMENT_ATTACHMENTS = 3
export const MAX_ANNOUNCEMENT_ATTACHMENT_BYTES = 5 * 1024 * 1024
export const ALLOWED_ANNOUNCEMENT_EXTENSIONS = [
  '.pdf',
  '.docx',
  '.xlsx',
  '.png',
  '.jpg',
  '.jpeg'
] as const

export function formatAnnouncementDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(d)
}

export function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function isImageAttachment(att: {
  content_type?: string | null
  file_name?: string | null
}): boolean {
  const mime = (att.content_type ?? '').toLowerCase()
  if (mime === 'image/png' || mime === 'image/jpeg') return true
  const lower = (att.file_name ?? '').toLowerCase()
  return lower.endsWith('.png') || lower.endsWith('.jpg') || lower.endsWith('.jpeg')
}

export function validateAnnouncementAttachmentFile(file: {
  name: string
  size: number
}): string | null {
  const lower = file.name.trim().toLowerCase()
  const okExt = ALLOWED_ANNOUNCEMENT_EXTENSIONS.some((ext) => lower.endsWith(ext))
  if (!okExt) {
    return `${file.name}: unsupported file type. Allowed: PDF, DOCX, XLSX, PNG, JPG.`
  }
  if (file.size <= 0) {
    return `${file.name}: file cannot be empty.`
  }
  if (file.size > MAX_ANNOUNCEMENT_ATTACHMENT_BYTES) {
    return `${file.name}: exceeds 5 MB limit.`
  }
  return null
}

export interface AnnouncementFormValidationInput {
  title: string
  body: string
  attachmentCount: number
  isEditing?: boolean
  audience_type?: AnnouncementAudienceType
  selectedUserCount?: number
}

export function validateAnnouncementForm(input: AnnouncementFormValidationInput): string | null {
  const cleanTitle = input.title.trim()
  if (cleanTitle.length === 0) return 'Title is required.'
  if (cleanTitle.length > 150) return 'Title must be 150 characters or fewer.'

  const cleanBody = input.body.trim()
  if (cleanBody.length === 0) return 'Body is required.'
  if (cleanBody.length > 5000) return 'Body must be 5000 characters or fewer.'

  if (!input.isEditing && input.audience_type === 'users' && (input.selectedUserCount ?? 0) === 0) {
    return 'Select at least one recipient.'
  }

  if (input.attachmentCount > MAX_ANNOUNCEMENT_ATTACHMENTS) {
    return `Maximum ${MAX_ANNOUNCEMENT_ATTACHMENTS} attachments allowed.`
  }

  return null
}
