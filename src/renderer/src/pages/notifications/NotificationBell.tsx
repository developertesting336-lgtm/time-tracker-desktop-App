// src/renderer/src/pages/notifications/NotificationBell.tsx
// TopBar bell with unread badge (99+ cap), latest-10 dropdown, and socket/polling sync.

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Bell, CheckCheck } from 'lucide-react'
import type { AuthStatus, NotificationItem } from '../../../../preload/index'
import { getIpcErrorMessage } from '../../../../shared/ipcErrorUtils'
import type { NavTab } from '../../components/layout/TopBar'
import {
  formatRelativeNotificationTime,
  formatUnreadBadge,
  getNotificationTypeBadge,
  mergeNotificationsById
} from './notificationUtils'

interface NotificationBellProps {
  authStatus?: AuthStatus
  onSelectTab: (tab: NavTab) => void
}

const DISCONNECTED_POLL_MS = 60_000
const CONNECTED_POLL_MS = 5 * 60_000

export function NotificationBell({
  authStatus,
  onSelectTab
}: NotificationBellProps): React.ReactElement | null {
  const isAuthenticated = Boolean(authStatus?.authenticated && authStatus?.user?.id)
  const userId = authStatus?.user?.id ?? null

  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  )
  const [socketConnected, setSocketConnected] = useState<boolean>(false)
  const [open, setOpen] = useState<boolean>(false)
  const [unreadCount, setUnreadCount] = useState<number>(0)
  const [items, setItems] = useState<NotificationItem[]>([])
  const [loading, setLoading] = useState<boolean>(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const listSeqRef = useRef<number>(0)
  const countSeqRef = useRef<number>(0)
  const containerRef = useRef<HTMLDivElement | null>(null)

  const fetchUnreadCount = useCallback(async (): Promise<void> => {
    if (!isAuthenticated || !isOnline || !window.api?.notifications?.unreadCount) return
    const seq = ++countSeqRef.current
    try {
      const res = await window.api.notifications.unreadCount()
      if (seq !== countSeqRef.current) return
      setUnreadCount(res.unread_count)
    } catch {
      // keep silent on background poll failure
    }
  }, [isAuthenticated, isOnline])

  const fetchLatestTen = useCallback(async (): Promise<void> => {
    if (!isAuthenticated || !isOnline || !window.api?.notifications?.list) return
    const seq = ++listSeqRef.current
    setLoading(true)
    setErrorMsg(null)
    try {
      const res = await window.api.notifications.list({ limit: 10 })
      if (seq !== listSeqRef.current) return
      setItems((prev) => mergeNotificationsById(prev, res.items).slice(0, 10))
    } catch (err) {
      if (seq !== listSeqRef.current) return
      setErrorMsg(getIpcErrorMessage(err, 'Failed to load notifications'))
    } finally {
      if (seq === listSeqRef.current) {
        setLoading(false)
      }
    }
  }, [isAuthenticated, isOnline])

  // Online / offline listeners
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

  // Reset state on logout or user change
  useEffect(() => {
    if (!isAuthenticated) {
      listSeqRef.current += 1
      countSeqRef.current += 1
      const t = setTimeout(() => {
        setOpen(false)
        setUnreadCount(0)
        setItems([])
        setSocketConnected(false)
        setErrorMsg(null)
      }, 0)
      return () => clearTimeout(t)
    }
    const t = setTimeout(() => {
      void fetchUnreadCount()
    }, 0)
    return () => clearTimeout(t)
  }, [isAuthenticated, userId, fetchUnreadCount])

  // Poll fallback: 60s when socket disconnected, 5m when connected
  useEffect(() => {
    if (!isAuthenticated || !isOnline) return
    const intervalMs = socketConnected ? CONNECTED_POLL_MS : DISCONNECTED_POLL_MS
    const id = setInterval(() => {
      void fetchUnreadCount()
    }, intervalMs)
    return () => clearInterval(id)
  }, [isAuthenticated, isOnline, socketConnected, fetchUnreadCount])

  // Subscribe to Main socket events
  useEffect(() => {
    if (!isAuthenticated || !window.api?.notifications?.onEvent) return
    return window.api.notifications.onEvent((ev) => {
      if (ev.type === 'socket_status') {
        setSocketConnected(ev.payload.connected)
        return
      }
      if (ev.type === 'unread_count') {
        setUnreadCount(ev.payload.unread_count)
        return
      }
      if (ev.type === 'notification:read_all') {
        setUnreadCount(0)
        setItems((prev) =>
          prev.map((item) => ({
            ...item,
            read_at: item.read_at ?? new Date().toISOString()
          }))
        )
        return
      }
      if (ev.type === 'notification:new') {
        setUnreadCount(ev.payload.unread_count)
        const nextItem: NotificationItem = {
          id: ev.payload.id,
          user_id: ev.payload.user_id,
          type: ev.payload.type,
          title: ev.payload.title,
          message: ev.payload.message,
          link: ev.payload.link,
          sender_id: ev.payload.sender_id,
          sender_name: ev.payload.sender_name,
          created_at: ev.payload.created_at,
          read_at: ev.payload.read_at ?? null
        }
        setItems((prev) => mergeNotificationsById(prev, [nextItem]).slice(0, 10))
      }
    })
  }, [isAuthenticated])

  // Close dropdown on outside click or Escape
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    const onMouseDown = (e: MouseEvent): void => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('mousedown', onMouseDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('mousedown', onMouseDown)
    }
  }, [open])

  if (!isAuthenticated) return null

  const badgeText = formatUnreadBadge(unreadCount)

  const handleToggle = (): void => {
    const next = !open
    setOpen(next)
    if (next) {
      void fetchLatestTen()
    }
  }

  const handleItemClick = async (item: NotificationItem): Promise<void> => {
    setOpen(false)
    if (!item.read_at && window.api?.notifications?.markRead) {
      try {
        const res = await window.api.notifications.markRead(item.id)
        setUnreadCount(res.unread_count)
        setItems((prev) => prev.map((it) => (it.id === item.id ? res.notification : it)))
      } catch {
        // ignore
      }
    }
    const knownTabs: readonly string[] = [
      'leave',
      'holidays',
      'notifications',
      'announcements',
      'meetings'
    ]
    if (item.link && knownTabs.includes(item.link)) {
      onSelectTab(item.link as NavTab)
    }
  }

  const handleMarkAllRead = async (): Promise<void> => {
    if (!isOnline || !window.api?.notifications?.markAllRead) return
    try {
      await window.api.notifications.markAllRead()
      setUnreadCount(0)
      setItems((prev) =>
        prev.map((it) => ({ ...it, read_at: it.read_at ?? new Date().toISOString() }))
      )
    } catch (err) {
      setErrorMsg(getIpcErrorMessage(err, 'Failed to mark all as read'))
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-label="Notifications"
        aria-expanded={open}
        onClick={handleToggle}
        className="relative p-2 rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
      >
        <Bell className="w-4 h-4" />
        {badgeText && (
          <span
            aria-label={`${badgeText} unread notifications`}
            className="absolute -top-0.5 -right-0.5 min-w-[1.1rem] h-[1.1rem] px-1 rounded-full bg-[var(--accent-primary)] text-white text-[10px] font-bold flex items-center justify-center leading-none"
          >
            {badgeText}
          </span>
        )}
      </button>

      {open && (
        <div
          role="region"
          aria-label="Notifications dropdown"
          className="absolute right-0 mt-2 w-80 sm:w-96 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-xl z-50 overflow-hidden"
        >
          <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[var(--border-subtle)]">
            <span className="text-xs font-semibold text-[var(--text-primary)]">Notifications</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!isOnline || unreadCount === 0}
                onClick={() => void handleMarkAllRead()}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-text)] hover:underline disabled:opacity-40 cursor-pointer"
              >
                <CheckCheck className="w-3 h-3" />
                Mark all read
              </button>
            </div>
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-[var(--border-subtle)]">
            {errorMsg && (
              <div className="px-3.5 py-2 text-xs text-red-300">{errorMsg}</div>
            )}
            {loading && items.length === 0 ? (
              <div className="px-3.5 py-4 text-xs text-[var(--text-secondary)]">Loading...</div>
            ) : items.length === 0 ? (
              <div className="px-3.5 py-6 text-center text-xs text-[var(--text-secondary)]">
                No notifications yet.
              </div>
            ) : (
              items.map((item) => {
                const typeBadge = getNotificationTypeBadge(item.type)
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void handleItemClick(item)}
                    className="w-full text-left px-3.5 py-2.5 hover:bg-[var(--bg-hover)] transition-colors flex items-start gap-2.5 cursor-pointer"
                  >
                    <span
                      className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${item.read_at ? 'bg-transparent' : 'bg-[var(--accent-primary)]'
                        }`}
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                            {item.title}
                          </span>
                          {typeBadge && (
                            <span
                              className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium border ${typeBadge.variant === 'info'
                                  ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                                  : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                                }`}
                            >
                              {typeBadge.label}
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] text-[var(--text-muted)] shrink-0">
                          {formatRelativeNotificationTime(item.created_at)}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--text-secondary)] line-clamp-2">
                        {item.message}
                      </p>
                      {item.sender_id !== null && item.sender_id === userId ? (
                        <div className="text-[10px] text-[var(--text-muted)]">Sent by you</div>
                      ) : (
                        item.sender_name && (
                          <div className="text-[10px] text-[var(--text-muted)]">
                            Sent by {item.sender_name}
                          </div>
                        )
                      )}
                    </div>
                  </button>
                )
              })
            )}
          </div>

          <div className="border-t border-[var(--border-subtle)] px-3.5 py-2 text-center">
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                onSelectTab('notifications')
              }}
              className="text-xs font-semibold text-[var(--accent-text)] hover:underline cursor-pointer"
            >
              View all
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
