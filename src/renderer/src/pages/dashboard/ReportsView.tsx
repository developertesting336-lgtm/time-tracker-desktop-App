import React, { useState, useEffect, useCallback } from 'react'
import { AlertCircle, Download } from 'lucide-react'
import {
  PaginatedReportResponse,
  ReportByDayItem,
  ReportByUserItem
} from '../../../../preload'
import { formatDurationHhMm } from '../../../../shared/timeUtils'
import { Card, CardContent } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { DashboardTopBar } from './DashboardTopBar'
import { DatePreset, getUtcDateRangeForPreset } from './datePresets'
import { buildCsv, downloadCsv } from './csvUtils'

type ReportsSubTab = 'by-user' | 'by-day'
const PAGE_LIMIT = 20

export function ReportsView(): React.JSX.Element {
  const initialRange = getUtcDateRangeForPreset('7d')

  const [subTab, setSubTab] = useState<ReportsSubTab>('by-user')
  const [preset, setPreset] = useState<DatePreset>('7d')
  const [fromDate, setFromDate] = useState(initialRange.from)
  const [toDate, setToDate] = useState(initialRange.to)
  const [offset, setOffset] = useState(0)
  const [autoRefresh, setAutoRefresh] = useState(false)

  const [byUser, setByUser] = useState<PaginatedReportResponse<ReportByUserItem> | null>(null)
  const [byDay, setByDay] = useState<PaginatedReportResponse<ReportByDayItem> | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null)

  const loadReports = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      if (subTab === 'by-user') {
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
      setLastUpdatedAt(new Date())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load report.')
    } finally {
      setLoading(false)
    }
  }, [subTab, fromDate, toDate, offset])

  useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) {
        void loadReports()
      }
    })
    return () => {
      cancelled = true
    }
  }, [loadReports])

  const hasUserDevicesColumn = (byUser?.items ?? []).some((u) => Array.isArray(u.devices_used))

  const handleExportCsv = (): void => {
    if (subTab === 'by-user') {
      if (!byUser || byUser.items.length === 0) return
      const headers = [
        'User',
        'Email',
        'Duration (hh:mm)',
        'Entries',
        'Flagged',
        'Open',
        'Key Presses',
        'Mouse Clicks',
        'Mouse Active Seconds',
        ...(hasUserDevicesColumn ? ['Devices'] : [])
      ]
      const rows = byUser.items.map((item) => [
        item.user_name || 'Unknown',
        item.user_email ?? '',
        formatDurationHhMm(item.total_duration_ms),
        item.entry_count,
        item.flagged_entries_count,
        item.open_entries_count,
        item.input_totals.key_count,
        item.input_totals.click_count,
        item.input_totals.mouse_active_seconds,
        ...(hasUserDevicesColumn
          ? [item.devices_used && item.devices_used.length > 0 ? item.devices_used.join('; ') : '']
          : [])
      ])
      downloadCsv(`reports-by-user-${fromDate}-to-${toDate}.csv`, buildCsv(headers, rows))
      return
    }

    if (!byDay || byDay.items.length === 0) return
    const headers = [
      'Date (UTC)',
      'Duration (hh:mm)',
      'Entries',
      'Flagged',
      'Open',
      'Key Presses',
      'Mouse Clicks',
      'Mouse Active Seconds'
    ]
    const rows = byDay.items.map((item) => [
      item.date,
      formatDurationHhMm(item.total_duration_ms),
      item.entry_count,
      item.flagged_entries_count,
      item.open_entries_count,
      item.input_totals.key_count,
      item.input_totals.click_count,
      item.input_totals.mouse_active_seconds
    ])
    downloadCsv(`reports-by-day-${fromDate}-to-${toDate}.csv`, buildCsv(headers, rows))
  }

  const activeData = subTab === 'by-user' ? byUser : byDay
  const canExport = Boolean(activeData && activeData.items.length > 0)

  return (
    <div className="space-y-6">
      <DashboardTopBar
        title="Reports"
        preset={preset}
        fromDate={fromDate}
        toDate={toDate}
        onPresetChange={(nextPreset, range) => {
          setPreset(nextPreset)
          setOffset(0)
          if (range) {
            setFromDate(range.from)
            setToDate(range.to)
          }
        }}
        onFromChange={(from) => {
          setPreset('custom')
          setFromDate(from)
          setOffset(0)
        }}
        onToChange={(to) => {
          setPreset('custom')
          setToDate(to)
          setOffset(0)
        }}
        loading={loading}
        lastUpdatedAt={lastUpdatedAt}
        onRefresh={() => void loadReports()}
        autoRefresh={autoRefresh}
        onToggleAutoRefresh={setAutoRefresh}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSubTab('by-user')
              setOffset(0)
            }}
            className={`px-4 py-2 rounded-xl text-sm font-semibold cursor-pointer transition-colors ${
              subTab === 'by-user'
                ? 'bg-indigo-600 text-white'
                : 'text-[#94a3b8] hover:text-[#f8fafc] hover:bg-[#131620]'
            }`}
          >
            By User
          </button>
          <button
            type="button"
            onClick={() => {
              setSubTab('by-day')
              setOffset(0)
            }}
            className={`px-4 py-2 rounded-xl text-sm font-semibold cursor-pointer transition-colors ${
              subTab === 'by-day'
                ? 'bg-indigo-600 text-white'
                : 'text-[#94a3b8] hover:text-[#f8fafc] hover:bg-[#131620]'
            }`}
          >
            By Day
          </button>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={handleExportCsv}
          disabled={!canExport}
          className="gap-1.5"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export CSV</span>
        </Button>
      </div>

      {error && (
        <div className="px-4 py-3 rounded-xl border border-rose-500/30 bg-rose-950/35 text-rose-200 flex items-center gap-2.5 text-sm">
          <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!error && subTab === 'by-user' && (
        <Card>
          <CardContent className="pt-4">
            {loading && !byUser ? (
              <div className="text-sm text-[#94a3b8] py-10 text-center">Loading users report…</div>
            ) : !byUser || byUser.items.length === 0 ? (
              <div className="text-sm text-[#94a3b8] py-10 text-center">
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
                        <tr
                          key={item.user_id ?? `user-${idx}`}
                          className="hover:bg-[#131622] transition-colors"
                        >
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

                <PaginationFooter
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

      {!error && subTab === 'by-day' && (
        <Card>
          <CardContent className="pt-4">
            {loading && !byDay ? (
              <div className="text-sm text-[#94a3b8] py-10 text-center">Loading daily report…</div>
            ) : !byDay || byDay.items.length === 0 ? (
              <div className="text-sm text-[#94a3b8] py-10 text-center">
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
                        <tr key={item.date} className="hover:bg-[#131622] transition-colors">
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

                <PaginationFooter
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
  )
}

function PaginationFooter(props: {
  total: number
  limit: number
  offset: number
  loading: boolean
  onPrev: () => void
  onNext: () => void
}): React.JSX.Element {
  const { total, limit, offset, loading, onPrev, onNext } = props
  return (
    <div className="flex items-center justify-between pt-4 mt-4 border-t border-[#1e2333] text-xs text-[#94a3b8]">
      <span>
        Showing {total === 0 ? 0 : offset + 1}–{Math.min(offset + limit, total)} of {total}
      </span>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" onClick={onPrev} disabled={loading || offset <= 0}>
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
