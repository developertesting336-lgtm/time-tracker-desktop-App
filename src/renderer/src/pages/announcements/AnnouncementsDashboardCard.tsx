// src/renderer/src/pages/announcements/AnnouncementsDashboardCard.tsx
// Compact dashboard card showing latest announcements with unread dot; hides cleanly when empty.

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Megaphone } from 'lucide-react'
import type { DashboardAnnouncementItem } from '../../../../preload/index'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card'
import { formatAnnouncementDate } from './announcementUtils'

interface AnnouncementsDashboardCardProps {
  onOpenAnnouncements: () => void
}

const POLL_MS = 60_000

export function AnnouncementsDashboardCard({
  onOpenAnnouncements
}: AnnouncementsDashboardCardProps): React.ReactElement | null {
  const [items, setItems] = useState<DashboardAnnouncementItem[]>([])
  const seqRef = useRef(0)

  const loadDashboard = useCallback(async () => {
    if (!window.api?.announcements?.dashboard) return
    const seq = ++seqRef.current
    try {
      const res = await window.api.announcements.dashboard()
      if (seq !== seqRef.current) return
      setItems(res.items ?? [])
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

  if (items.length === 0) {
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
          {items.slice(0, 5).map((item) => (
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
                  <span className="text-xs font-medium text-[var(--text-primary)] truncate">
                    {item.title}
                  </span>
                </div>
                <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                  {formatAnnouncementDate(item.created_at)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}
