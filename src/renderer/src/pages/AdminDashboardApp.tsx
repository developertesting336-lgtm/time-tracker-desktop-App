import React, { useState, useEffect, useCallback } from 'react'
import {
  AuthStatus,
  PaginatedReportResponse,
  ReportByDayItem,
  ReportByProjectItem,
  ReportByUserItem,
  ReportSummaryResponse
} from '../../../preload'
import { formatDurationHhMm } from '../../../shared/timeUtils'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { RefreshCw, AlertCircle, Clock, Activity, Flag } from 'lucide-react'

type DashboardTab = 'summary' | 'by-user' | 'by-project' | 'by-day'
const PAGE_LIMIT = 20

function getDefaultUtcDates(): { from: string; to: string } {
  const now = new Date()
  const to = now.toISOString().slice(0, 10)
  const fromDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  fromDate.setUTCDate(fromDate.getUTCDate() - 6)
  const from = fromDate.toISOString().slice(0, 10)
  return { from, to }
}

export function AdminDashboardApp(): React.JSX.Element {
  const defaults = getDefaultUtcDates()
  const [activeTab, setActiveTab] = useState<DashboardTab>('summary')
  const [fromDate, setFromDate] = useState(defaults.from)
  const [toDate, setToDate] = useState(defaults.to)
  const [offset, setOffset] = useState(0)

  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null)
  const [summary, setSummary] = useState<ReportSummaryResponse | null>(null)
  const [byUser, setByUser] = useState<PaginatedReportResponse<ReportByUserItem> | null>(null)
  const [byProject, setByProject] = useState<PaginatedReportResponse<ReportByProjectItem> | null>(null)
  const [byDay, setByDay] = useState<PaginatedReportResponse<ReportByDayItem> | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const loadCurrentView = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const status = await window.api.auth.getStatus()
      setAuthStatus(status)
      if (!status.authenticated || !status.user) {
        setError('Please sign in on the main window to view reports.')
        return
      }
      if (status.user.role !== 'admin' && status.user.role !== 'manager') {
        setError('Forbidden: dashboard access requires admin or manager role.')
        return
      }

      if (activeTab === 'summary') {
        const res = await window.api.reports.summary({ from: fromDate, to: toDate })
        if (!res.ok) {
          setError(res.error.message)
          return
        }
        setSummary(res.data)
      } else if (activeTab === 'by-user') {
        const res = await window.api.reports.byUser({
          from: fromDate,
          to: toDate,
          limit: PAGE_LIMIT,
          offset
        })
        if (!res.ok) {
          setError(res.error.message)
          return
        }
        setByUser(res.data)
      } else if (activeTab === 'by-project') {
        const res = await window.api.reports.byProject({
          from: fromDate,
          to: toDate,
          limit: PAGE_LIMIT,
          offset
        })
        if (!res.ok) {
          setError(res.error.message)
          return
        }
        setByProject(res.data)
      } else {
        const res = await window.api.reports.byDay({
          from: fromDate,
          to: toDate,
          limit: PAGE_LIMIT,
          offset
        })
        if (!res.ok) {
          setError(res.error.message)
          return
        }
        setByDay(res.data)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load report.')
    } finally {
      setLoading(false)
    }
  }, [activeTab, fromDate, toDate, offset])

  useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) {
        void loadCurrentView()
      }
    })
    return () => {
      cancelled = true
    }
  }, [loadCurrentView])

  const openEntries = summary?.open_entries.entries ?? []
  const hasDeviceColumn = openEntries.some((e) => e.device_name !== undefined)
  const hasUserDevicesColumn = (byUser?.items ?? []).some((u) => Array.isArray(u.devices_used))

  return (
    <div className="min-h-screen w-screen bg-[#090a0f] text-[#f8fafc] p-6">
      <div className="max-w-[1200px] mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1e2333] pb-4">
          <div>
            <h1 className="text-xl font-bold text-[#f8fafc]">Admin &amp; Manager Dashboard</h1>
            <p className="text-xs text-[#94a3b8] mt-1">
              {authStatus?.user
                ? `${authStatus.user.name} (${authStatus.user.role}) • `
                : ''}
              All dates and grouping are in UTC (max 366 days).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="text-xs text-[#94a3b8] flex items-center gap-1.5">
              <span>From (UTC)</span>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => {
                  setFromDate(e.target.value)
                  setOffset(0)
                }}
                className="px-2.5 py-1.5 rounded-lg border border-[#2e354a] bg-[#0f1118] text-sm text-[#f8fafc]"
              />
            </label>
            <label className="text-xs text-[#94a3b8] flex items-center gap-1.5">
              <span>To (UTC)</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => {
                  setToDate(e.target.value)
                  setOffset(0)
                }}
                className="px-2.5 py-1.5 rounded-lg border border-[#2e354a] bg-[#0f1118] text-sm text-[#f8fafc]"
              />
            </label>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadCurrentView()}
              disabled={loading}
              className="gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </Button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-2">
          {(
            [
              { id: 'summary', label: 'Summary' },
              { id: 'by-user', label: 'By User' },
              { id: 'by-project', label: 'By Project' },
              { id: 'by-day', label: 'By Day' }
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id)
                setOffset(0)
              }}
              className={`px-4 py-2 rounded-xl text-sm font-semibold cursor-pointer transition-colors ${
                activeTab === tab.id
                  ? 'bg-indigo-600 text-white'
                  : 'text-[#94a3b8] hover:text-[#f8fafc] hover:bg-[#131620]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {error && (
          <div className="p-4 rounded-xl border border-rose-500/30 bg-rose-950/40 text-rose-200 text-sm flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {activeTab === 'summary' && !error && (
          <div className="space-y-6">
            {loading && !summary ? (
              <div className="p-8 text-center text-sm text-[#94a3b8]">Loading summary...</div>
            ) : summary ? (
              <>
                {/* Closed Totals Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <Card className="p-5 bg-[#131620] border-[#1e2333]">
                    <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-[#94a3b8]">
                      <Clock className="w-4 h-4 text-indigo-400" />
                      <span>Closed Hours (hh:mm)</span>
                    </div>
                    <div className="text-2xl font-bold font-mono mt-2">
                      {formatDurationHhMm(summary.totals.total_duration_ms)}
                    </div>
                    <div className="text-xs text-[#64748b] mt-1">
                      {summary.totals.entry_count} closed entries
                    </div>
                  </Card>

                  <Card className="p-5 bg-[#131620] border-[#1e2333]">
                    <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-[#94a3b8]">
                      <Activity className="w-4 h-4 text-emerald-400" />
                      <span>Input Totals</span>
                    </div>
                    <div className="text-lg font-bold font-mono mt-2">
                      {summary.totals.input_totals.key_count} keys
                    </div>
                    <div className="text-xs text-[#94a3b8] mt-1">
                      {summary.totals.input_totals.click_count} clicks &bull;{' '}
                      {summary.totals.input_totals.mouse_active_seconds}s active
                    </div>
                  </Card>

                  <Card className="p-5 bg-[#131620] border-[#1e2333]">
                    <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-[#94a3b8]">
                      <Flag className="w-4 h-4 text-amber-400" />
                      <span>Flagged Entries</span>
                    </div>
                    <div className="text-2xl font-bold font-mono mt-2">
                      {summary.totals.flagged_entries_count}
                    </div>
                    <div className="text-xs text-[#64748b] mt-1">
                      Unknown or unassigned project
                    </div>
                  </Card>

                  <Card className="p-5 bg-[#131620] border-[#1e2333]">
                    <div className="text-xs uppercase tracking-wider text-[#94a3b8]">
                      Currently Open
                    </div>
                    <div className="text-2xl font-bold font-mono mt-2">
                      {summary.open_entries.count}
                    </div>
                    <div className="text-xs text-[#64748b] mt-1">
                      Excluded from closed totals
                    </div>
                  </Card>
                </div>

                {/* Separate Currently Open Section */}
                <Card className="bg-[#131620] border-[#1e2333]">
                  <CardHeader className="border-b border-[#1e2333] p-5">
                    <CardTitle className="text-base font-semibold">
                      Currently Open ({summary.open_entries.count})
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="p-0">
                    {openEntries.length === 0 ? (
                      <div className="p-6 text-sm text-[#94a3b8] text-center">
                        No open (running or paused) entries in this range.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm text-left">
                          <thead className="text-xs uppercase text-[#94a3b8] border-b border-[#1e2333] bg-[#0f1118]">
                            <tr>
                              <th className="px-4 py-3">User</th>
                              <th className="px-4 py-3">Project</th>
                              <th className="px-4 py-3">Status</th>
                              <th className="px-4 py-3">Started At (UTC)</th>
                              {hasDeviceColumn && <th className="px-4 py-3">Device</th>}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#1e2333]">
                            {openEntries.map((entry) => (
                              <tr key={entry.id}>
                                <td className="px-4 py-3 font-medium">
                                  {entry.user_name || entry.user_email || 'Unknown'}
                                </td>
                                <td className="px-4 py-3 text-[#cbd5e1]">
                                  {entry.project_name || 'No Project'}
                                </td>
                                <td className="px-4 py-3">
                                  <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                                    {entry.status}
                                  </span>
                                </td>
                                <td className="px-4 py-3 font-mono text-xs text-[#94a3b8]">
                                  {new Date(entry.started_at).toISOString()}
                                </td>
                                {hasDeviceColumn && (
                                  <td className="px-4 py-3 text-[#94a3b8]">
                                    {entry.device_name || '—'}
                                  </td>
                                )}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </>
            ) : null}
          </div>
        )}

        {activeTab === 'by-user' && !error && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Time by User (Closed Entries)</CardTitle>
            </CardHeader>
            <CardContent>
              {loading && !byUser ? (
                <div className="text-sm text-[#94a3b8] py-8 text-center">Loading users report…</div>
              ) : !byUser || byUser.items.length === 0 ? (
                <div className="text-sm text-[#94a3b8] py-8 text-center">
                  No user time entries in this UTC date range.
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="text-xs uppercase text-[#94a3b8] border-b border-[#1e2333]">
                        <tr>
                          <th className="px-4 py-3">User</th>
                          <th className="px-4 py-3">Duration (hh:mm)</th>
                          <th className="px-4 py-3">Entries</th>
                          <th className="px-4 py-3">Flagged</th>
                          <th className="px-4 py-3">Open</th>
                          <th className="px-4 py-3">Inputs (keys / clicks / active s)</th>
                          {hasUserDevicesColumn && <th className="px-4 py-3">Devices</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1e2333]">
                        {byUser.items.map((item, idx) => (
                          <tr key={item.user_id ?? `user-${idx}`}>
                            <td className="px-4 py-3 font-medium">
                              <div>{item.user_name || 'Unknown'}</div>
                              {item.user_email && (
                                <div className="text-xs text-[#94a3b8]">{item.user_email}</div>
                              )}
                            </td>
                            <td className="px-4 py-3 font-mono font-semibold">
                              {formatDurationHhMm(item.total_duration_ms)}
                            </td>
                            <td className="px-4 py-3 text-[#cbd5e1]">{item.entry_count}</td>
                            <td className="px-4 py-3 text-[#cbd5e1]">{item.flagged_entries_count}</td>
                            <td className="px-4 py-3 text-[#cbd5e1]">{item.open_entries_count}</td>
                            <td className="px-4 py-3 font-mono text-xs text-[#94a3b8]">
                              {item.input_totals.key_count.toLocaleString()} /{' '}
                              {item.input_totals.click_count.toLocaleString()} /{' '}
                              {item.input_totals.mouse_active_seconds.toLocaleString()}s
                            </td>
                            {hasUserDevicesColumn && (
                              <td className="px-4 py-3 text-[#94a3b8]">
                                {item.devices_used && item.devices_used.length > 0
                                  ? item.devices_used.join(', ')
                                  : '—'}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <PaginationBar
                    total={byUser.total}
                    limit={byUser.limit}
                    offset={byUser.offset}
                    loading={loading}
                    onPrev={() => setOffset((prev) => Math.max(0, prev - PAGE_LIMIT))}
                    onNext={() => setOffset((prev) => prev + PAGE_LIMIT)}
                  />
                </>
              )}
            </CardContent>
          </Card>
        )}

        {activeTab === 'by-project' && !error && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Time by Project (Closed Entries)</CardTitle>
            </CardHeader>
            <CardContent>
              {loading && !byProject ? (
                <div className="text-sm text-[#94a3b8] py-8 text-center">Loading projects report…</div>
              ) : !byProject || byProject.items.length === 0 ? (
                <div className="text-sm text-[#94a3b8] py-8 text-center">
                  No project time entries in this UTC date range.
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="text-xs uppercase text-[#94a3b8] border-b border-[#1e2333]">
                        <tr>
                          <th className="px-4 py-3">Project</th>
                          <th className="px-4 py-3">Scope</th>
                          <th className="px-4 py-3">Duration (hh:mm)</th>
                          <th className="px-4 py-3">Entries</th>
                          <th className="px-4 py-3">Flagged</th>
                          <th className="px-4 py-3">Open</th>
                          <th className="px-4 py-3">Inputs (keys / clicks / active s)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1e2333]">
                        {byProject.items.map((item, idx) => (
                          <tr key={item.project_id ?? `project-${idx}`}>
                            <td className="px-4 py-3 font-medium">
                              {item.project_name || 'No Project'}
                            </td>
                            <td className="px-4 py-3 text-xs text-[#94a3b8]">
                              {item.is_personal ? 'Personal' : 'Team'}
                            </td>
                            <td className="px-4 py-3 font-mono font-semibold">
                              {formatDurationHhMm(item.total_duration_ms)}
                            </td>
                            <td className="px-4 py-3 text-[#cbd5e1]">{item.entry_count}</td>
                            <td className="px-4 py-3 text-[#cbd5e1]">{item.flagged_entries_count}</td>
                            <td className="px-4 py-3 text-[#cbd5e1]">{item.open_entries_count}</td>
                            <td className="px-4 py-3 font-mono text-xs text-[#94a3b8]">
                              {item.input_totals.key_count.toLocaleString()} /{' '}
                              {item.input_totals.click_count.toLocaleString()} /{' '}
                              {item.input_totals.mouse_active_seconds.toLocaleString()}s
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <PaginationBar
                    total={byProject.total}
                    limit={byProject.limit}
                    offset={byProject.offset}
                    loading={loading}
                    onPrev={() => setOffset((prev) => Math.max(0, prev - PAGE_LIMIT))}
                    onNext={() => setOffset((prev) => prev + PAGE_LIMIT)}
                  />
                </>
              )}
            </CardContent>
          </Card>
        )}

        {activeTab === 'by-day' && !error && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Time by Day (UTC, Closed Entries)</CardTitle>
            </CardHeader>
            <CardContent>
              {loading && !byDay ? (
                <div className="text-sm text-[#94a3b8] py-8 text-center">Loading daily report…</div>
              ) : !byDay || byDay.items.length === 0 ? (
                <div className="text-sm text-[#94a3b8] py-8 text-center">
                  No daily time entries in this UTC date range.
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="text-xs uppercase text-[#94a3b8] border-b border-[#1e2333]">
                        <tr>
                          <th className="px-4 py-3">Date (UTC)</th>
                          <th className="px-4 py-3">Duration (hh:mm)</th>
                          <th className="px-4 py-3">Entries</th>
                          <th className="px-4 py-3">Flagged</th>
                          <th className="px-4 py-3">Open</th>
                          <th className="px-4 py-3">Inputs (keys / clicks / active s)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1e2333]">
                        {byDay.items.map((item) => (
                          <tr key={item.date}>
                            <td className="px-4 py-3 font-mono font-medium">{item.date}</td>
                            <td className="px-4 py-3 font-mono font-semibold">
                              {formatDurationHhMm(item.total_duration_ms)}
                            </td>
                            <td className="px-4 py-3 text-[#cbd5e1]">{item.entry_count}</td>
                            <td className="px-4 py-3 text-[#cbd5e1]">{item.flagged_entries_count}</td>
                            <td className="px-4 py-3 text-[#cbd5e1]">{item.open_entries_count}</td>
                            <td className="px-4 py-3 font-mono text-xs text-[#94a3b8]">
                              {item.input_totals.key_count.toLocaleString()} /{' '}
                              {item.input_totals.click_count.toLocaleString()} /{' '}
                              {item.input_totals.mouse_active_seconds.toLocaleString()}s
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <PaginationBar
                    total={byDay.total}
                    limit={byDay.limit}
                    offset={byDay.offset}
                    loading={loading}
                    onPrev={() => setOffset((prev) => Math.max(0, prev - PAGE_LIMIT))}
                    onNext={() => setOffset((prev) => prev + PAGE_LIMIT)}
                  />
                </>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  )
}

function PaginationBar(props: {
  total: number
  limit: number
  offset: number
  loading: boolean
  onPrev: () => void
  onNext: () => void
}): React.JSX.Element {
  const { total, limit, offset, loading, onPrev, onNext } = props
  const start = total === 0 ? 0 : offset + 1
  const end = Math.min(offset + limit, total)
  return (
    <div className="flex items-center justify-between pt-4 mt-4 border-t border-[#1e2333] text-xs text-[#94a3b8]">
      <span>
        Showing {start}–{end} of {total}
      </span>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={onPrev}
          disabled={loading || offset <= 0}
        >
          Previous
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={onNext}
          disabled={loading || offset + limit >= total}
        >
          Next
        </Button>
      </div>
    </div>
  )
}
