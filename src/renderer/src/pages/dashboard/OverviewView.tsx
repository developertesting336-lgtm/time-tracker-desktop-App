import React, { useState, useEffect, useCallback } from 'react'
import { AlertCircle, Clock, Activity, Flag, Users, UserCheck, Play, Pause } from 'lucide-react'
import { AuthStatus, ReportSummaryResponse, TeamUser } from '../../../../preload'
import { formatDurationHhMm } from '../../../../shared/timeUtils'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card'
import { DashboardTopBar } from './DashboardTopBar'
import { DatePreset, getUtcDateRangeForPreset } from './datePresets'

interface OverviewViewProps {
  authStatus: AuthStatus
  onAddNewUser?: () => void
}

export function OverviewView({ authStatus, onAddNewUser }: OverviewViewProps): React.JSX.Element {
  const isAdmin = authStatus.user?.role === 'admin'
  const initialRange = getUtcDateRangeForPreset('7d')

  const [preset, setPreset] = useState<DatePreset>('7d')
  const [fromDate, setFromDate] = useState(initialRange.from)
  const [toDate, setToDate] = useState(initialRange.to)
  const [autoRefresh, setAutoRefresh] = useState(false)

  const [summary, setSummary] = useState<ReportSummaryResponse | null>(null)
  const [teamUsers, setTeamUsers] = useState<TeamUser[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null)

  const loadOverview = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const summaryPromise = window.api.reports.summary({ from: fromDate, to: toDate })
      const usersPromise = isAdmin ? window.api.users.list() : Promise.resolve(null)

      const [summaryRes, usersRes] = await Promise.all([summaryPromise, usersPromise])

      if (!summaryRes.ok) {
        setError(summaryRes.error.message)
        return
      }
      setSummary(summaryRes.data)

      if (isAdmin && usersRes) {
        if (usersRes.ok) {
          setTeamUsers(usersRes.data)
        } else {
          setTeamUsers(null)
        }
      }

      setLastUpdatedAt(new Date())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load overview.')
    } finally {
      setLoading(false)
    }
  }, [fromDate, toDate, isAdmin])

  useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) {
        void loadOverview()
      }
    })
    return () => {
      cancelled = true
    }
  }, [loadOverview])

  const openEntries = summary?.open_entries.entries ?? []
  const workingNowCount = openEntries.filter((e) => e.status === 'running').length
  const pausedNowCount = openEntries.filter((e) => e.status === 'paused').length
  const hasDeviceColumn = openEntries.some((e) => e.device_name !== undefined)

  const totalMembers = teamUsers ? teamUsers.length : null
  const activeMembers = teamUsers ? teamUsers.filter((u) => u.is_active).length : null

  return (
    <div className="space-y-6">
      <DashboardTopBar
        title="Admin Dashboard & Employee Activity"
        subtitle="Monitor real-time tracking status, clicks, keystrokes, and work time (UTC)."
        preset={preset}
        fromDate={fromDate}
        toDate={toDate}
        onPresetChange={(nextPreset, range) => {
          setPreset(nextPreset)
          if (range) {
            setFromDate(range.from)
            setToDate(range.to)
          }
        }}
        onFromChange={(from) => {
          setPreset('custom')
          setFromDate(from)
        }}
        onToChange={(to) => {
          setPreset('custom')
          setToDate(to)
        }}
        loading={loading}
        lastUpdatedAt={lastUpdatedAt}
        onRefresh={() => void loadOverview()}
        autoRefresh={autoRefresh}
        onToggleAutoRefresh={setAutoRefresh}
        onAddNewUser={isAdmin ? onAddNewUser : undefined}
      />

      {error && (
        <div className="px-4 py-3 rounded-xl border border-rose-500/30 bg-rose-950/35 text-rose-200 flex items-center gap-2.5 text-sm">
          <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!error && loading && !summary ? (
        <div className="text-sm text-[#94a3b8] py-12 text-center">Loading overview…</div>
      ) : !error && summary ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {isAdmin && totalMembers !== null && (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-xs font-medium text-[#94a3b8] flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-indigo-400" />
                    <span>Total members</span>
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{totalMembers}</div>
                </CardContent>
              </Card>
            )}

            {isAdmin && activeMembers !== null && (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-xs font-medium text-[#94a3b8] flex items-center gap-1.5">
                    <UserCheck className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Active accounts</span>
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{activeMembers}</div>
                </CardContent>
              </Card>
            )}

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-medium text-[#94a3b8] flex items-center gap-1.5">
                  <Play className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Working now</span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{workingNowCount}</div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-medium text-[#94a3b8] flex items-center gap-1.5">
                  <Pause className="w-3.5 h-3.5 text-amber-400" />
                  <span>Paused now</span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{pausedNowCount}</div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-medium text-[#94a3b8] flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Hours tracked (closed)</span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold font-mono">
                  {formatDurationHhMm(summary.totals.total_duration_ms)}
                </div>
                <p className="text-xs text-[#64748b] mt-1">hh:mm</p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-medium text-[#94a3b8]">
                  Entries in range
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{summary.totals.entry_count}</div>
                <p className="text-xs text-[#64748b] mt-1">Closed entries</p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-medium text-[#94a3b8] flex items-center gap-1.5">
                  <Flag className="w-3.5 h-3.5 text-amber-400" />
                  <span>Flagged entries</span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{summary.totals.flagged_entries_count}</div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-xs font-medium text-[#94a3b8] flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5 text-sky-400" />
                  <span>Input totals</span>
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-sm font-medium space-y-0.5">
                  <div>{summary.totals.input_totals.key_count.toLocaleString()} keys</div>
                  <div>{summary.totals.input_totals.click_count.toLocaleString()} clicks</div>
                  <div>
                    {summary.totals.input_totals.mouse_active_seconds.toLocaleString()}s mouse-active
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                Currently open ({summary.open_entries.count})
              </CardTitle>
            </CardHeader>
            <CardContent>
              {openEntries.length === 0 ? (
                <p className="text-sm text-[#94a3b8] py-4">No open timers in this range.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="text-xs uppercase text-[#94a3b8] border-b border-[#1e2333]">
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
                        <tr key={entry.id} className="hover:bg-[#131622] transition-colors">
                          <td className="px-4 py-3 font-medium">
                            {entry.user_name || entry.user_email || 'Unknown'}
                          </td>
                          <td className="px-4 py-3 text-[#cbd5e1]">
                            {entry.project_name || 'No Project'}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`px-2 py-0.5 rounded-full text-xs font-medium border ${
                                entry.status === 'running'
                                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                  : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                              }`}
                            >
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
        </div>
      ) : null}
    </div>
  )
}
