// Pure, dependency-free HTML builder for Management Report PDF export.

export interface ManagementReportWorkloadUserDto {
  user_id: string
  user_name: string
  user_email: string
  total_duration_ms: number
  expected_ms: number
  utilization_pct: number
  status: 'overloaded' | 'normal'
}

export interface ManagementReportProjectItemDto {
  project_id: string
  project_name: string
  total_duration_ms: number
  entry_count: number
}

export interface ManagementReportDto {
  from: string
  to: string
  timezone: string
  generated_at: string
  labels: {
    app_categories: string
    anomalies: string
  }
  totals: {
    active_users: number
    total_duration_ms: number
    overtime_ms: number
    entries_count: number
  }
  attendance: {
    days_present: number
    late_days: number
    absences: number
  }
  workload: {
    overloaded_count: number
    normal_count: number
    avg_utilization_pct: number
    top_by_hours: ManagementReportWorkloadUserDto[]
  }
  app_categories: {
    label: string
    productive_ms: number
    neutral_ms: number
    unproductive_ms: number
    unclassified_ms: number
    total_segment_ms: number
  }
  top_projects: ManagementReportProjectItemDto[]
  anomalies: {
    disclaimer: string
    total_flagged: number
    by_type: Record<string, number>
  }
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function formatMs(ms: number): string {
  const totalMin = Math.max(0, Math.round(Number(ms || 0) / 60_000))
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  if (h === 0) return `${m}m`
  if (m === 0) return `${h}h`
  return `${h}h ${m}m`
}

export function buildManagementReportHtml(report: ManagementReportDto): string {
  const workloadRows = report.workload.top_by_hours
    .map(
      (u) => `
      <tr>
        <td>${escapeHtml(u.user_name)}<div class="muted">${escapeHtml(u.user_email)}</div></td>
        <td class="num">${escapeHtml(formatMs(u.total_duration_ms))}</td>
        <td class="num">${escapeHtml(formatMs(u.expected_ms))}</td>
        <td class="num">${escapeHtml(u.utilization_pct)}%</td>
        <td class="num">${escapeHtml(u.status)}</td>
      </tr>`
    )
    .join('')

  const projectRows = report.top_projects
    .map(
      (p) => `
      <tr>
        <td>${escapeHtml(p.project_name)}</td>
        <td class="num">${escapeHtml(p.entry_count)}</td>
        <td class="num">${escapeHtml(formatMs(p.total_duration_ms))}</td>
      </tr>`
    )
    .join('')

  const anomalyRows = Object.entries(report.anomalies.by_type)
    .map(
      ([type, count]) => `
      <tr>
        <td>${escapeHtml(type.replace(/_/g, ' '))}</td>
        <td class="num">${escapeHtml(count)}</td>
      </tr>`
    )
    .join('')

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Management Report ${escapeHtml(report.from)} to ${escapeHtml(report.to)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #111827; margin: 28px; font-size: 12px; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  h2 { font-size: 14px; margin: 20px 0 8px; border-bottom: 1px solid #e5e7eb; padding-bottom: 4px; }
  .meta { color: #6b7280; font-size: 11px; margin-bottom: 16px; }
  .note { color: #6b7280; font-size: 11px; font-style: italic; margin: 4px 0 8px; }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 12px; }
  .card { border: 1px solid #e5e7eb; border-radius: 6px; padding: 10px; }
  .card-label { font-size: 10px; color: #6b7280; text-transform: uppercase; }
  .card-value { font-size: 16px; font-weight: 600; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; margin-top: 6px; }
  th, td { border-bottom: 1px solid #e5e7eb; padding: 6px 8px; text-align: left; }
  th { color: #6b7280; font-weight: 600; font-size: 11px; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .muted { color: #6b7280; font-size: 10px; }
</style>
</head>
<body>
  <h1>Management Report</h1>
  <div class="meta">Period: ${escapeHtml(report.from)} to ${escapeHtml(report.to)} (${escapeHtml(report.timezone)}) · Generated: ${escapeHtml(report.generated_at)}</div>

  <h2>Overview Totals</h2>
  <div class="grid">
    <div class="card"><div class="card-label">Active Employees</div><div class="card-value">${escapeHtml(report.totals.active_users)}</div></div>
    <div class="card"><div class="card-label">Total Tracked</div><div class="card-value">${escapeHtml(formatMs(report.totals.total_duration_ms))}</div></div>
    <div class="card"><div class="card-label">Overtime</div><div class="card-value">${escapeHtml(formatMs(report.totals.overtime_ms))}</div></div>
    <div class="card"><div class="card-label">Stopped Entries</div><div class="card-value">${escapeHtml(report.totals.entries_count)}</div></div>
  </div>

  <h2>Attendance Summary</h2>
  <div class="grid">
    <div class="card"><div class="card-label">Days Present</div><div class="card-value">${escapeHtml(report.attendance.days_present)}</div></div>
    <div class="card"><div class="card-label">Late Days</div><div class="card-value">${escapeHtml(report.attendance.late_days)}</div></div>
    <div class="card"><div class="card-label">Absences</div><div class="card-value">${escapeHtml(report.attendance.absences)}</div></div>
    <div class="card"><div class="card-label">Avg Utilization</div><div class="card-value">${escapeHtml(report.workload.avg_utilization_pct)}%</div></div>
  </div>

  <h2>Workload (Overloaded: ${escapeHtml(report.workload.overloaded_count)} · Normal: ${escapeHtml(report.workload.normal_count)})</h2>
  <table>
    <thead><tr><th>Employee</th><th class="num">Tracked</th><th class="num">Expected</th><th class="num">Utilization</th><th class="num">Status</th></tr></thead>
    <tbody>${workloadRows || '<tr><td colspan="5" class="muted">No workload records</td></tr>'}</tbody>
  </table>

  <h2>App Categories</h2>
  <div class="note">${escapeHtml(report.app_categories.label)}</div>
  <div class="grid">
    <div class="card"><div class="card-label">Productive</div><div class="card-value">${escapeHtml(formatMs(report.app_categories.productive_ms))}</div></div>
    <div class="card"><div class="card-label">Neutral</div><div class="card-value">${escapeHtml(formatMs(report.app_categories.neutral_ms))}</div></div>
    <div class="card"><div class="card-label">Unproductive</div><div class="card-value">${escapeHtml(formatMs(report.app_categories.unproductive_ms))}</div></div>
    <div class="card"><div class="card-label">Unclassified</div><div class="card-value">${escapeHtml(formatMs(report.app_categories.unclassified_ms))}</div></div>
  </div>

  <h2>Top 10 Projects</h2>
  <table>
    <thead><tr><th>Project</th><th class="num">Entries</th><th class="num">Tracked Time</th></tr></thead>
    <tbody>${projectRows || '<tr><td colspan="3" class="muted">No project records</td></tr>'}</tbody>
  </table>

  <h2>Statistical Anomalies (Total Flagged: ${escapeHtml(report.anomalies.total_flagged)})</h2>
  <div class="note">${escapeHtml(report.anomalies.disclaimer)}</div>
  <table>
    <thead><tr><th>Anomaly Type</th><th class="num">Count</th></tr></thead>
    <tbody>${anomalyRows}</tbody>
  </table>
</body>
</html>`
}
