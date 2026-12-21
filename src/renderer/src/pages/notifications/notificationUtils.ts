// src/renderer/src/pages/notifications/notificationUtils.ts
// Pure helpers for notification badge formatting, deduplication, and relative timestamps.

import type { NotificationItem } from '../../../../preload/index'

export function formatUnreadBadge(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null
  if (count > 99) return '99+'
  return String(Math.floor(count))
}

export function mergeNotificationsById(
  existing: NotificationItem[],
  incoming: NotificationItem[]
): NotificationItem[] {
  const seen = new Set<string>()
  const merged: NotificationItem[] = []
  for (const item of [...incoming, ...existing]) {
    if (!seen.has(item.id)) {
      seen.add(item.id)
      merged.push(item)
    }
  }
  return merged
}

export function appendNotificationsById(
  existing: NotificationItem[],
  older: NotificationItem[]
): NotificationItem[] {
  const seen = new Set<string>(existing.map((i) => i.id))
  const out = [...existing]
  for (const item of older) {
    if (!seen.has(item.id)) {
      seen.add(item.id)
      out.push(item)
    }
  }
  return out
}

export function formatRelativeNotificationTime(
  createdAtText: string,
  nowMs: number = Date.now()
): string {
  // Normalize Postgres `YYYY-MM-DD HH:MM:SS.ffffff+00` into ISO for relative display
  const normalized = createdAtText.includes('T')
    ? createdAtText
    : createdAtText.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00')
  const ts = Date.parse(normalized)
  if (!Number.isFinite(ts)) return ''
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000))
  if (diffSec < 60) return 'just now'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  const diffDays = Math.floor(diffHr / 24)
  return `${diffDays}d ago`
}

export function getNotificationTypeBadge(
  type: string
): { label: 'Meeting' | 'Announcement'; variant: 'info' | 'warning' } | null {
  if (type === 'meeting') return { label: 'Meeting', variant: 'info' }
  if (type === 'announcement') return { label: 'Announcement', variant: 'warning' }
  return null
}
