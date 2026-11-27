import React, { useState, useEffect, useCallback } from 'react'
import {
  AuthStatus,
  ReportSummaryResponse
} from '../../../preload'
import { formatDurationHhMm } from '../../../shared/timeUtils'
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { RefreshCw, AlertCircle, Clock, Activity, Flag } from 'lucide-react'

type DashboardTab = 'summary' | 'by-user' | 'by-project' | 'by-day'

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

  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null)
  const [summary, setSummary] = useState<ReportSummaryResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const loadSummary = useCallback(async (): Promise<void> => {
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

      const res = await window.api.reports.summary({ from: fromDate, to: toDate })
      if (!res.ok) {
        setError(res.error.message)
        return
      }
      setSummary(res.data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load summary.')
    } finally {
      setLoading(false)
    }
  }, [fromDate, toDate])

  useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) {
        void loadSummary()
      }
    })
    return () => {
      cancelled = true
    }
  }, [loadSummary])

  const openEntries = summary?.open_entries.entries ?? []
  const hasDeviceColumn = openEntries.some((e) => e.device_name !== undefined)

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
                onChange={(e) => setFromDate(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-[#2e354a] bg-[#0f1118] text-sm text-[#f8fafc]"
              />
            </label>
            <label className="text-xs text-[#94a3b8] flex items-center gap-1.5">
              <span>To (UTC)</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-[#2e354a] bg-[#0f1118] text-sm text-[#f8fafc]"
              />
            </label>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadSummary()}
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
              onClick={() => setActiveTab(tab.id)}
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
      </div>
    </div>
  )
}
