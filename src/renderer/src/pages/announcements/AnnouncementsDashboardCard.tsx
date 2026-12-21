// src/renderer/src/pages/announcements/AnnouncementsDashboardCard.tsx
// Compact dashboard card showing pinned and latest unread announcements; hides cleanly when empty.

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Megaphone, Pin } from 'lucide-react'
import type { DashboardAnnouncementItem } from '../../../../preload/index'
import { Badge } from '../../components/ui/Badge'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card'
import {
  ANNOUNCEMENT_CATEGORY_LABELS,
  formatAnnouncementDate,
  getCategoryBadgeVariant
} from './announcementUtils'

interface AnnouncementsDashboardCardProps {
  onOpenAnnouncements: () => void
}

const POLL_MS = 60_000

export function AnnouncementsDashboardCard({
  onOpenAnnouncements
}: AnnouncementsDashboardCardProps): React.ReactElement | null {
  const [pinned, setPinned] = useState<DashboardAnnouncementItem[]>([])
  const [unread, setUnread] = useState<DashboardAnnouncementItem[]>([])
  const seqRef = useRef(0)

  const loadDashboard = useCallback(async () => {
    if (!window.api?.announcements?.dashboard) return
    const seq = ++seqRef.current
    try {
      const res = await window.api.announcements.dashboard()
      if (seq !== seqRef.current) return
      setPinned(res.pinned ?? [])
      setUnread(res.unread ?? [])
    } catch {
      // Hide silently on error to avoid cluttering the employee timer dashboard
    }
  }, [])

  useEffect(() => {
    const t = setTimeout(() => {
      void loadDashboard()
    }, 0)
    const onFocus = (): void => {
      void loadDashboard()
    }
    window.addEventListener('focus', onFocus)
    const unsubChanged = window.api?.announcements?.onChanged?.(() => {
      void loadDashboard()
    })
    const interval = setInterval(() => {
      void loadDashboard()
    }, POLL_MS)
    return () => {
      clearTimeout(t)
      window.removeEventListener('focus', onFocus)
      unsubChanged?.()
      clearInterval(interval)
    }
  }, [loadDashboard])

  // Merge pinned + unread cleanly without duplicates for compact display
  const seen = new Set<string>()
  const combined: DashboardAnnouncementItem[] = []
  for (const item of [...pinned, ...unread]) {
    if (!seen.has(item.id)) {
      seen.add(item.id)
      combined.push(item)
    }
  }

  if (combined.length === 0) {
    return null
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <div className="flex items-center gap-2">
          <Megaphone className="w-4 h-4 text-[var(--accent-primary)]" />
          <CardTitle className="text-sm font-semibold">Announcements</CardTitle>
        </div>
        <button
          type="button"
          onClick={onOpenAnnouncements}
          className="text-xs font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
        >
          View all
        </button>
      </CardHeader>
      <CardContent className="space-y-2 pt-0">
        <ul className="divide-y divide-[var(--border-subtle)]">
          {combined.slice(0, 5).map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={onOpenAnnouncements}
                className="w-full text-left py-2 px-1.5 rounded hover:bg-[var(--bg-hover)] flex items-center justify-between gap-3 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2 min-w-0">
                  {!item.is_read && (
                    <span
                      className="w-2 h-2 rounded-full bg-[var(--accent-primary)] shrink-0"
                      aria-label="Unread"
                    />
                  )}
                  {item.is_pinned && (
                    <Pin className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-label="Pinned" />
                  )}
                  <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                    {item.title}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {item.is_important && <Badge variant="danger">Important</Badge>}
                  <Badge variant={getCategoryBadgeVariant(item.category)}>
                    {ANNOUNCEMENT_CATEGORY_LABELS[item.category]}
                  </Badge>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {formatAnnouncementDate(item.publish_at)}
                  </span>
                </div>
              </button>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}
