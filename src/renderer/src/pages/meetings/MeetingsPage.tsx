// src/renderer/src/pages/meetings/MeetingsPage.tsx
// Reader Meetings page (all roles): Upcoming/Past tabs, debounced search, shared Pagination,
// server_now clock-offset countdown, and Join via main-process shell.openExternal (URL never shown).

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Calendar, Clock, ExternalLink, Search, Users, WifiOff, X } from 'lucide-react'
import type { MeetingListItem } from '../../../../preload/index'
import { getIpcErrorMessage } from '../../../../shared/ipcErrorUtils'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Pagination } from '../../components/ui/Pagination'
import { useDebouncedValue } from '../dashboard/teamUtils'
import {
  computeServerClockOffset,
  formatCountdown,
  formatMeetingDateTime,
  getMeetingDisplayStatus,
  getMeetingStatusBadgeVariant
} from './meetingUtils'

interface MeetingsPageProps {
  currentUserId: string
  userRole?: 'user' | 'admin' | 'super_admin'
}

const PAGE_SIZE = 20
const POLL_MS = 60_000

export function MeetingsPage({
  currentUserId,
  userRole
}: MeetingsPageProps): React.ReactElement {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  )
  const [tab, setTab] = useState<'upcoming' | 'past'>('upcoming')
  const [searchInput, setSearchInput] = useState<string>('')
  const debouncedSearch = useDebouncedValue(searchInput, 250)
  const trimmedSearch = debouncedSearch.trim()
  const [page, setPage] = useState<number>(1)

  const [items, setItems] = useState<MeetingListItem[]>([])
  const [total, setTotal] = useState<number>(0)
  const [loading, setLoading] = useState<boolean>(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [joiningId, setJoiningId] = useState<string | null>(null)
  const [clockOffsetMs, setClockOffsetMs] = useState<number>(0)
  const [nowTickMs, setNowTickMs] = useState<number>(() => Date.now())

  const listSeqRef = useRef(0)
  const prevUserIdRef = useRef(currentUserId)

  const loadList = useCallback(async (opts?: { preserveError?: boolean }): Promise<void> => {
    if (!isOnline || !window.api?.meetings?.list) return
    const seq = ++listSeqRef.current
    setLoading(true)
    if (!opts?.preserveError) {
      setErrorMsg(null)
    }
    try {
      const res = await window.api.meetings.list({
        tab,
        page,
        pageSize: PAGE_SIZE,
        ...(trimmedSearch ? { search: trimmedSearch } : {})
      })
      if (seq !== listSeqRef.current) return
      if (res.server_now) {
        setClockOffsetMs(computeServerClockOffset(res.server_now))
      }
      setNowTickMs(Date.now())
      const maxPage = Math.max(1, Math.ceil(res.total / PAGE_SIZE))
      if (page > maxPage) {
        setPage(maxPage)
        return
      }
      setItems(res.items)
      setTotal(res.total)
    } catch (err) {
      if (seq !== listSeqRef.current) return
      setErrorMsg(getIpcErrorMessage(err, 'Failed to load meetings'))
    } finally {
      if (seq === listSeqRef.current) {
        setLoading(false)
      }
    }
  }, [isOnline, tab, page, trimmedSearch])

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

  // Reset on user switch / logout
  useEffect(() => {
    if (prevUserIdRef.current !== currentUserId) {
      prevUserIdRef.current = currentUserId
      listSeqRef.current += 1
      const t = setTimeout(() => {
        setItems([])
        setTotal(0)
        setTab('upcoming')
        setSearchInput('')
        setPage(1)
        setErrorMsg(null)
      }, 0)
      return () => clearTimeout(t)
    }
    return undefined
  }, [currentUserId])

  // Initial load, 60s poll, focus refetch, and socket meetings:changed
  useEffect(() => {
    const t = setTimeout(() => {
      void loadList()
    }, 0)
    const onFocus = (): void => {
      void loadList()
    }
    window.addEventListener('focus', onFocus)
    const unsubChanged = window.api?.meetings?.onChanged?.(() => {
      void loadList()
    })
    const poll = setInterval(() => {
      void loadList()
    }, POLL_MS)
    return () => {
      clearTimeout(t)
      window.removeEventListener('focus', onFocus)
      unsubChanged?.()
      clearInterval(poll)
    }
  }, [loadList])

  // 1-second countdown ticker + refetch right at next meeting start time
  useEffect(() => {
    if (tab !== 'upcoming' || items.length === 0) return undefined
    const adjustedNow = Date.now() + clockOffsetMs
    const pendingStarts = items
      .filter((m) => m.status === 'scheduled' && Date.parse(m.start_at) > adjustedNow)
      .map((m) => Date.parse(m.start_at) - adjustedNow)

    if (pendingStarts.length === 0) return undefined

    const tick = setInterval(() => {
      setNowTickMs(Date.now())
    }, 1000)

    const nextStartDelay = Math.min(...pendingStarts)
    let startTimer: ReturnType<typeof setTimeout> | null = null
    if (nextStartDelay > 0 && nextStartDelay < 24 * 60 * 60 * 1000) {
      startTimer = setTimeout(() => {
        setNowTickMs(Date.now())
        void loadList()
      }, nextStartDelay + 250)
    }

    return () => {
      clearInterval(tick)
      if (startTimer) clearTimeout(startTimer)
    }
  }, [tab, items, clockOffsetMs, loadList])

  const handleJoin = async (item: MeetingListItem): Promise<void> => {
    if (!isOnline || joiningId || !window.api?.meetings?.join) return
    setJoiningId(item.id)
    setErrorMsg(null)
    try {
      const res = await window.api.meetings.join(item.id)
      if (!res.opened) {
        if (res.error === 'not_open_yet') {
          if (res.server_now) {
            setClockOffsetMs(computeServerClockOffset(res.server_now))
          }
          setErrorMsg('Meeting has not opened yet. Please wait until the start time.')
          void loadList({ preserveError: true })
        } else if (res.error === 'meeting_ended') {
          setErrorMsg('This meeting has already ended.')
          void loadList({ preserveError: true })
        } else if (res.error === 'cancelled') {
          setErrorMsg('This meeting has been cancelled.')
          void loadList({ preserveError: true })
        }
      }
    } catch (err) {
      setErrorMsg(getIpcErrorMessage(err, 'Failed to join meeting'))
    } finally {
      setJoiningId(null)
    }
  }

  const adjustedNowMs = nowTickMs + clockOffsetMs

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Calendar className="w-5 h-5 text-[var(--accent-primary)]" />
          <h1 className="text-lg font-semibold text-[var(--text-primary)]">Meetings</h1>
          <div className="ml-2 inline-flex rounded-[var(--radius-sm)] border border-[var(--border-subtle)] overflow-hidden text-xs">
            <button
              type="button"
              onClick={() => {
                setTab('upcoming')
                setPage(1)
              }}
              className={`px-3 py-1 font-medium cursor-pointer ${
                tab === 'upcoming'
                  ? 'bg-[var(--accent-primary)] text-white'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              Upcoming
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('past')
                setPage(1)
              }}
              className={`px-3 py-1 font-medium cursor-pointer ${
                tab === 'past'
                  ? 'bg-[var(--accent-primary)] text-white'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              Past
            </button>
          </div>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            aria-label="Search meetings"
            value={searchInput}
            maxLength={100}
            onChange={(e) => {
              setSearchInput(e.target.value)
              setPage(1)
            }}
            placeholder="Search meetings..."
            className="h-8 w-48 sm:w-60 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] pl-8 pr-7 text-xs text-[var(--text-primary)]"
          />
          {searchInput && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setSearchInput('')
                setPage(1)
              }}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {!isOnline && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-[var(--radius-md)] border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-300"
        >
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>Offline: Meetings require an internet connection.</span>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="rounded-[var(--radius-sm)] border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300"
        >
          {errorMsg}
        </div>
      )}

      <Card className="p-4 space-y-4">
        {loading && items.length === 0 ? (
          <div className="space-y-2" aria-label="Loading meetings">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-16 rounded-[var(--radius-sm)] bg-[var(--bg-surface)] animate-pulse"
              />
            ))}
          </div>
        ) : items.length === 0 ? (
          <p className="py-8 text-center text-xs text-[var(--text-secondary)]">
            {trimmedSearch ? `No results for "${trimmedSearch}".` : 'No meetings found.'}
          </p>
        ) : (
          <ul className="divide-y divide-[var(--border-subtle)]">
            {items.map((item) => {
              const displayStatus = getMeetingDisplayStatus(item, adjustedNowMs)
              const startMs = Date.parse(item.start_at)
              const isBeforeStart = item.status === 'scheduled' && adjustedNowMs < startMs
              const canJoinNow = displayStatus === 'Live'
              const showAudience =
                item.created_by === currentUserId ||
                userRole === 'admin' ||
                userRole === 'super_admin'

              return (
                <li
                  key={item.id}
                  className="py-3.5 px-2 flex flex-wrap items-center justify-between gap-4"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[var(--text-primary)]">
                        {item.title}
                      </span>
                      <Badge variant={getMeetingStatusBadgeVariant(displayStatus)}>
                        {displayStatus}
                      </Badge>
                      {showAudience && (
                        <Badge variant="neutral">
                          <Users className="w-3 h-3 mr-1 inline" />
                          {item.audience_label}
                        </Badge>
                      )}
                    </div>
                    {item.description && (
                      <p className="text-xs text-[var(--text-secondary)] whitespace-pre-wrap">
                        {item.description}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-muted)]">
                      <span>Organizer: {item.organizer_name}</span>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {formatMeetingDateTime(item.start_at)} –{' '}
                        {formatMeetingDateTime(item.end_at)}
                      </span>
                    </div>
                  </div>

                  {tab === 'upcoming' && (
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <Button
                        type="button"
                        size="sm"
                        variant="primary"
                        disabled={!isOnline || !canJoinNow || joiningId === item.id}
                        onClick={() => void handleJoin(item)}
                      >
                        <ExternalLink className="w-3.5 h-3.5 mr-1" />
                        {joiningId === item.id ? 'Joining...' : 'Join'}
                      </Button>
                      {isBeforeStart && (
                        <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                          {formatCountdown(startMs - adjustedNowMs)}
                        </span>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}

        <Pagination
          total={total}
          limit={PAGE_SIZE}
          offset={(page - 1) * PAGE_SIZE}
          onPageChange={(nextOffset) => setPage(Math.floor(nextOffset / PAGE_SIZE) + 1)}
          disabled={loading}
        />
      </Card>
    </div>
  )
}
