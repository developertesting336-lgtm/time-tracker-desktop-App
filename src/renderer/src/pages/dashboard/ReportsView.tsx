import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, Calendar, Download, FileText, RefreshCw } from 'lucide-react'
import type { ManagementReportResponse } from '../../../../preload'
import {
  formatAnalyticsDuration,
  getAnalyticsDateRangeForPreset,
  validateAnalyticsCustomRange,
  type AnalyticsDatePreset
} from '../../../../shared/analyticsUtils'
import { getIpcErrorMessage } from '../../../../shared/ipcErrorUtils'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Card, CardContent } from '../../components/ui/Card'
import { Modal } from '../../components/ui/Modal'
import { Skeleton } from '../../components/ui/Skeleton'
import { UserAppUsage } from './UserAppUsage'

const PRESET_OPTIONS: Array<{ id: AnalyticsDatePreset; label: string }> = [
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: 'this_month', label: 'This month' },
  { id: 'custom', label: 'Custom' }
]

function buildMarkdownReport(report: ManagementReportResponse): string {
  const lines: string[] = [
    `# Management Report (${report.from} to ${report.to})`,
    `Timezone: ${report.timezone} | Generated: ${report.generated_at}`,
    '',
    '## Overview Totals',
    `- Active Employees: ${report.totals.active_users}`,
    `- Total Tracked: ${formatAnalyticsDuration(report.totals.total_duration_ms)}`,
    `- Overtime: ${formatAnalyticsDuration(report.totals.overtime_ms)}`,
    `- Stopped Entries: ${report.totals.entries_count}`,
    '',
    '## Attendance Summary',
    `- Days Present: ${report.attendance.days_present}`,
    `- Late Days: ${report.attendance.late_days}`,
    `- Absences: ${report.attendance.absences}`,
    '',
    `## Workload (Overloaded: ${report.workload.overloaded_count}, Normal: ${report.workload.normal_count}, Avg Utilization: ${report.workload.avg_utilization_pct}%)`,
    '| Employee | Tracked | Expected | Utilization | Status |',
    '| --- | ---: | ---: | ---: | --- |',
    ...report.workload.top_by_hours.map(
      (u) =>
        `| ${u.user_name} | ${formatAnalyticsDuration(u.total_duration_ms)} | ${formatAnalyticsDuration(u.expected_ms)} | ${u.utilization_pct}% | ${u.status} |`
    ),
    '',
    '## App Categories',
    `> ${report.app_categories.label}`,
    `- Productive: ${formatAnalyticsDuration(report.app_categories.productive_ms)}`,
    `- Neutral: ${formatAnalyticsDuration(report.app_categories.neutral_ms)}`,
    `- Unproductive: ${formatAnalyticsDuration(report.app_categories.unproductive_ms)}`,
    `- Unclassified: ${formatAnalyticsDuration(report.app_categories.unclassified_ms)}`,
    '',
    '## Top 10 Projects',
    '| Project | Entries | Tracked Time |',
    '| --- | ---: | ---: |',
    ...report.top_projects.map(
      (p) =>
        `| ${p.project_name} | ${p.entry_count} | ${formatAnalyticsDuration(p.total_duration_ms)} |`
    ),
    '',
    `## Statistical Anomalies (Total Flagged: ${report.anomalies.total_flagged})`,
    `> ${report.anomalies.disclaimer}`,
    ...Object.entries(report.anomalies.by_type).map(
      ([type, count]) => `- ${type.replace(/_/g, ' ')}: ${count}`
    )
  ]
  return lines.join('\n')
}

export function ReportsView(): React.JSX.Element {
  const [preset, setPreset] = useState<AnalyticsDatePreset>('30d')
  const defaultRange = useMemo(() => getAnalyticsDateRangeForPreset('30d'), [])
  const [customFrom, setCustomFrom] = useState(defaultRange.from)
  const [customTo, setCustomTo] = useState(defaultRange.to)

  const [report, setReport] = useState<ManagementReportResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [exportingPdf, setExportingPdf] = useState(false)
  const [exportNote, setExportNote] = useState<string | null>(null)
  const [selectedWorkloadUser, setSelectedWorkloadUser] = useState<{
    user_id: string
    user_name: string
    user_email: string
  } | null>(null)
  const reqIdRef = useRef(0)

  const resolvedRange = useMemo(() => {
    if (preset === 'custom') {
      const check = validateAnalyticsCustomRange(customFrom, customTo)
      if (!check.ok) {
        return { valid: false as const, error: check.error }
      }
      return { valid: true as const, from: customFrom, to: customTo }
    }
    const r = getAnalyticsDateRangeForPreset(preset)
    return { valid: true as const, from: r.from, to: r.to }
  }, [preset, customFrom, customTo])

  const loadReport = useCallback(async () => {
    const myReq = ++reqIdRef.current
    if (!resolvedRange.valid) {
      setError(resolvedRange.error)
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const res = await window.api.reports.managementReport({
        from: resolvedRange.from,
        to: resolvedRange.to
      })
      if (reqIdRef.current !== myReq) return
      setReport(res)
    } catch (err) {
      if (reqIdRef.current !== myReq) return
      setError(getIpcErrorMessage(err, 'Failed to load management report'))
    } finally {
      if (reqIdRef.current === myReq) {
        setLoading(false)
      }
    }
  }, [resolvedRange])

  useEffect(() => {
    let cancelled = false
    void Promise.resolve().then(() => {
      if (!cancelled) void loadReport()
    })
    return () => {
      cancelled = true
    }
  }, [loadReport])

  const handleDownloadMarkdown = (): void => {
    if (!report) return
    const md = buildMarkdownReport(report)
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `management-report-${report.from}-to-${report.to}.md`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  }

  const handleExportPdf = async (): Promise<void> => {
    if (!report) return
    setExportingPdf(true)
    setExportNote(null)
    setError(null)
    try {
      const res = await window.api.reports.exportPdf(report)
      if (res.saved) {
        setExportNote(`Saved PDF${res.filePath ? ` to ${res.filePath}` : '.'}`)
      }
    } catch (err) {
      setError(getIpcErrorMessage(err, 'Failed to export PDF'))
    } finally {
      setExportingPdf(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            Management Reports
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            Deterministic report compiled from scoped time-tracking, attendance, workload, app,
            project, and anomaly aggregates.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadReport()}
            disabled={loading}
          >
            <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={handleDownloadMarkdown}
            disabled={!report || loading}
          >
            <Download className="w-3.5 h-3.5 mr-1.5" />
            Download Markdown
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => void handleExportPdf()}
            disabled={!report || loading || exportingPdf}
          >
            <FileText className="w-3.5 h-3.5 mr-1.5" />
            {exportingPdf ? 'Exporting…' : 'Export PDF'}
          </Button>
        </div>
      </div>

      {/* Period Picker */}
      <Card>
        <CardContent className="p-3 flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5 text-[var(--text-muted)]" />
            {PRESET_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setPreset(opt.id)
                  if (opt.id !== 'custom') {
                    const r = getAnalyticsDateRangeForPreset(opt.id)
                    setCustomFrom(r.from)
                    setCustomTo(r.to)
                  }
                }}
                className={`px-2.5 py-1 rounded-[var(--radius-sm)] text-xs font-medium cursor-pointer transition-colors ${
                  preset === opt.id
                    ? 'bg-[var(--accent-muted)] text-[var(--accent-text)] border border-[var(--accent-primary)]/40'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {preset === 'custom' && (
            <div className="flex items-center gap-2 text-xs">
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                aria-label="Report start date"
                className="bg-[var(--bg-app)] border border-[var(--border-subtle)] rounded-[var(--radius-sm)] px-2 py-1 text-xs text-[var(--text-primary)]"
              />
              <span className="text-[var(--text-muted)]">to</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                aria-label="Report end date"
                className="bg-[var(--bg-app)] border border-[var(--border-subtle)] rounded-[var(--radius-sm)] px-2 py-1 text-xs text-[var(--text-primary)]"
              />
            </div>
          )}
        </CardContent>
      </Card>

      {exportNote && (
        <div className="text-xs px-3 py-2 rounded-[var(--radius-sm)] bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
          {exportNote}
        </div>
      )}

      {error && (
        <div className="text-xs px-3 py-2.5 rounded-[var(--radius-sm)] bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading && (
        <div className="space-y-3">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      )}

      {!loading && !error && report && (
        <div className="space-y-4">
          {/* Totals & Attendance */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)]">Active Employees</div>
                <div className="text-lg font-semibold text-[var(--text-primary)] tabular-nums">
                  {report.totals.active_users}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)]">Total Tracked</div>
                <div className="text-lg font-semibold text-[var(--text-primary)] tabular-nums">
                  {formatAnalyticsDuration(report.totals.total_duration_ms)}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)]">Overtime</div>
                <div className="text-lg font-semibold text-[var(--text-primary)] tabular-nums">
                  {formatAnalyticsDuration(report.totals.overtime_ms)}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)]">
                  Attendance (Present / Late / Absent)
                </div>
                <div className="text-lg font-semibold text-[var(--text-primary)] tabular-nums">
                  {report.attendance.days_present} / {report.attendance.late_days} /{' '}
                  {report.attendance.absences}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Workload */}
          <Card>
            <CardContent className="p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                  Workload (Top 10 by Hours)
                </h3>
                <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                  <Badge variant={report.workload.overloaded_count > 0 ? 'danger' : 'default'}>
                    Overloaded: {report.workload.overloaded_count}
                  </Badge>
                  <span>Avg Utilization: {report.workload.avg_utilization_pct}%</span>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                      <th className="py-2 pr-3 font-medium">Employee</th>
                      <th className="py-2 px-3 font-medium text-right">Tracked</th>
                      <th className="py-2 px-3 font-medium text-right">Expected</th>
                      <th className="py-2 px-3 font-medium text-right">Utilization</th>
                      <th className="py-2 pl-3 font-medium text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.workload.top_by_hours.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-[var(--text-muted)]">
                          No workload records in this range.
                        </td>
                      </tr>
                    ) : (
                      report.workload.top_by_hours.map((u) => (
                        <tr
                          key={u.user_id}
                          role="button"
                          tabIndex={0}
                          onClick={() =>
                            setSelectedWorkloadUser({
                              user_id: u.user_id,
                              user_name: u.user_name,
                              user_email: u.user_email
                            })
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              setSelectedWorkloadUser({
                                user_id: u.user_id,
                                user_name: u.user_name,
                                user_email: u.user_email
                              })
                            }
                          }}
                          className="border-b border-[var(--border-subtle)] last:border-b-0 cursor-pointer hover:bg-[var(--bg-hover)]/40 focus-visible:outline-none focus-visible:bg-[var(--bg-hover)]/40"
                        >
                          <td className="py-2 pr-3">
                            <div className="font-medium text-[var(--text-primary)]">
                              {u.user_name}
                            </div>
                            <div className="text-[11px] text-[var(--text-muted)]">
                              {u.user_email}
                            </div>
                          </td>
                          <td className="py-2 px-3 text-right tabular-nums">
                            {formatAnalyticsDuration(u.total_duration_ms)}
                          </td>
                          <td className="py-2 px-3 text-right tabular-nums">
                            {formatAnalyticsDuration(u.expected_ms)}
                          </td>
                          <td className="py-2 px-3 text-right tabular-nums">{u.utilization_pct}%</td>
                          <td className="py-2 pl-3 text-right">
                            <Badge variant={u.status === 'overloaded' ? 'danger' : 'default'}>
                              {u.status}
                            </Badge>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          {/* App Categories & Anomalies */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardContent className="p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    App Categories
                  </h3>
                  <Badge variant="warning">{report.app_categories.label}</Badge>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="p-2.5 rounded-[var(--radius-sm)] bg-[var(--bg-app)] border border-[var(--border-subtle)]">
                    <div className="text-[var(--text-muted)]">Productive</div>
                    <div className="font-semibold tabular-nums">
                      {formatAnalyticsDuration(report.app_categories.productive_ms)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-[var(--radius-sm)] bg-[var(--bg-app)] border border-[var(--border-subtle)]">
                    <div className="text-[var(--text-muted)]">Neutral</div>
                    <div className="font-semibold tabular-nums">
                      {formatAnalyticsDuration(report.app_categories.neutral_ms)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-[var(--radius-sm)] bg-[var(--bg-app)] border border-[var(--border-subtle)]">
                    <div className="text-[var(--text-muted)]">Unproductive</div>
                    <div className="font-semibold tabular-nums">
                      {formatAnalyticsDuration(report.app_categories.unproductive_ms)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-[var(--radius-sm)] bg-[var(--bg-app)] border border-[var(--border-subtle)]">
                    <div className="text-[var(--text-muted)]">Unclassified</div>
                    <div className="font-semibold tabular-nums">
                      {formatAnalyticsDuration(report.app_categories.unclassified_ms)}
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    Statistical Anomalies ({report.anomalies.total_flagged})
                  </h3>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {report.anomalies.disclaimer}
                  </span>
                </div>
                <div className="space-y-1.5 text-xs">
                  {Object.entries(report.anomalies.by_type).map(([type, count]) => (
                    <div
                      key={type}
                      className="flex items-center justify-between py-1 border-b border-[var(--border-subtle)] last:border-b-0"
                    >
                      <span className="text-[var(--text-secondary)]">
                        {type.replace(/_/g, ' ')}
                      </span>
                      <span className="font-semibold tabular-nums">{count}</span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Top 10 Projects */}
          <Card>
            <CardContent className="p-4 space-y-2.5">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">Top 10 Projects</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                      <th className="py-2 pr-3 font-medium">Project</th>
                      <th className="py-2 px-3 font-medium text-right">Entries</th>
                      <th className="py-2 pl-3 font-medium text-right">Tracked Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.top_projects.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="py-6 text-center text-[var(--text-muted)]">
                          No project entries in this range.
                        </td>
                      </tr>
                    ) : (
                      report.top_projects.map((p) => (
                        <tr
                          key={p.project_id}
                          className="border-b border-[var(--border-subtle)] last:border-b-0"
                        >
                          <td className="py-2 pr-3 font-medium text-[var(--text-primary)]">
                            {p.project_name}
                          </td>
                          <td className="py-2 px-3 text-right tabular-nums">{p.entry_count}</td>
                          <td className="py-2 pl-3 text-right tabular-nums">
                            {formatAnalyticsDuration(p.total_duration_ms)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      <Modal
        open={Boolean(selectedWorkloadUser && report)}
        onClose={() => setSelectedWorkloadUser(null)}
        ariaLabel={
          selectedWorkloadUser
            ? `App usage for ${selectedWorkloadUser.user_name}`
            : 'User app usage'
        }
        maxWidthClass="max-w-3xl"
      >
        {selectedWorkloadUser && report && (
          <div className="p-5 space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-[var(--text-primary)]">
                  {selectedWorkloadUser.user_name}
                </h3>
                <p className="text-xs text-[var(--text-muted)]">
                  {selectedWorkloadUser.user_email}
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setSelectedWorkloadUser(null)}
              >
                Close
              </Button>
            </div>
            <UserAppUsage
              userId={selectedWorkloadUser.user_id}
              from={report.from}
              to={report.to}
            />
          </div>
        )}
      </Modal>
    </div>
  )
}
