import React, { useState, useEffect, useCallback } from 'react'
import { AlertCircle, Download } from 'lucide-react'
import { PaginatedReportResponse, ReportByProjectItem } from '../../../../preload'
import { formatDurationHhMm } from '../../../../shared/timeUtils'
import { Card, CardContent } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { DashboardTopBar } from './DashboardTopBar'
import { DatePreset, getUtcDateRangeForPreset } from './datePresets'
import { buildCsv, downloadCsv } from './csvUtils'

const PAGE_LIMIT = 20

export function ProjectsView(): React.JSX.Element {
  const initialRange = getUtcDateRangeForPreset('7d')

  const [preset, setPreset] = useState<DatePreset>('7d')
  const [fromDate, setFromDate] = useState(initialRange.from)
  const [toDate, setToDate] = useState(initialRange.to)
  const [offset, setOffset] = useState(0)
  const [autoRefresh, setAutoRefresh] = useState(false)

  const [data, setData] = useState<PaginatedReportResponse<ReportByProjectItem> | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null)

  const loadProjects = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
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
      setData(res.data)
      setLastUpdatedAt(new Date())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load project report.')
    } finally {
      setLoading(false)
    }
  }, [fromDate, toDate, offset])

  useEffect(() => {
    let cancelled = false
    Promise.resolve().then(() => {
      if (!cancelled) {
        void loadProjects()
      }
    })
    return () => {
      cancelled = true
    }
  }, [loadProjects])

  const handleExportCsv = (): void => {
    if (!data || data.items.length === 0) return
    const headers = [
      'Project',
      'Scope',
      'Duration (hh:mm)',
      'Entries',
      'Flagged',
      'Open',
      'Key Presses',
      'Mouse Clicks',
      'Mouse Active Seconds'
    ]
    const rows = data.items.map((item) => [
      item.project_name || 'No Project',
      item.is_personal ? 'Personal' : 'Team',
      formatDurationHhMm(item.total_duration_ms),
      item.entry_count,
      item.flagged_entries_count,
      item.open_entries_count,
      item.input_totals.key_count,
      item.input_totals.click_count,
      item.input_totals.mouse_active_seconds
    ])
    const csv = buildCsv(headers, rows)
    downloadCsv(`projects-${fromDate}-to-${toDate}.csv`, csv)
  }

  return (
    <div className="space-y-6">
      <DashboardTopBar
        title="Projects"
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
        onRefresh={() => void loadProjects()}
        autoRefresh={autoRefresh}
        onToggleAutoRefresh={setAutoRefresh}
      />

      {error && (
        <div className="px-4 py-3 rounded-xl border border-rose-500/30 bg-rose-950/35 text-rose-200 flex items-center gap-2.5 text-sm">
          <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!error && (
        <Card>
          <CardContent className="pt-4 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#cbd5e1]">
                Time by Project (Closed Entries)
              </h2>
              <Button
                variant="outline"
                size="sm"
                onClick={handleExportCsv}
                disabled={!data || data.items.length === 0}
                className="gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export CSV</span>
              </Button>
            </div>

            {loading && !data ? (
              <div className="text-sm text-[#94a3b8] py-10 text-center">
                Loading project report…
              </div>
            ) : !data || data.items.length === 0 ? (
              <div className="text-sm text-[#94a3b8] py-10 text-center">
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
                      {data.items.map((item, idx) => (
                        <tr
                          key={item.project_id ?? `project-${idx}`}
                          className="hover:bg-[#131622] transition-colors"
                        >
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

                <div className="flex items-center justify-between pt-4 border-t border-[#1e2333] text-xs text-[#94a3b8]">
                  <span>
                    Showing {data.total === 0 ? 0 : data.offset + 1}–
                    {Math.min(data.offset + data.limit, data.total)} of {data.total}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_LIMIT))}
                      disabled={loading || data.offset <= 0}
                    >
                      Previous
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setOffset((prev) => prev + PAGE_LIMIT)}
                      disabled={loading || data.offset + data.limit >= data.total}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
