import { describe, expect, it } from 'vitest'
import {
  buildManagementReportHtml,
  escapeHtml,
  type ManagementReportDto
} from '../src/main/services/managementReportHtml'

describe('managementReportHtml escaping', () => {
  it('escapeHtml escapes <, >, &, double quotes, and single quotes', () => {
    expect(escapeHtml(`<script>alert("x" & 'y')</script>`)).toBe(
      '&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;'
    )
  })

  it('buildManagementReportHtml escapes all dynamic user, email, project, and label strings', () => {
    const report: ManagementReportDto = {
      from: '2026-12-01',
      to: '2026-12-10',
      timezone: 'Asia/Kolkata',
      generated_at: '2026-12-15T00:00:00.000Z',
      labels: {
        app_categories: 'Suggested categories, not proof of productivity',
        anomalies: 'Anomalies are statistical signals, not proof of misconduct.'
      },
      totals: {
        active_users: 1,
        total_duration_ms: 3_600_000,
        overtime_ms: 0,
        entries_count: 2
      },
      attendance: {
        days_present: 1,
        late_days: 0,
        absences: 0
      },
      workload: {
        overloaded_count: 0,
        normal_count: 1,
        avg_utilization_pct: 50,
        top_by_hours: [
          {
            user_id: 'u1',
            user_name: `<img src=x onerror="alert('xss')"> & "Bob"`,
            user_email: `bob+1<tag>@example.com`,
            total_duration_ms: 3_600_000,
            expected_ms: 7_200_000,
            utilization_pct: 50,
            status: 'normal'
          }
        ]
      },
      app_categories: {
        label: 'Suggested categories, not proof of productivity',
        productive_ms: 1_800_000,
        neutral_ms: 900_000,
        unproductive_ms: 0,
        unclassified_ms: 900_000,
        total_segment_ms: 3_600_000
      },
      top_projects: [
        {
          project_id: 'p1',
          project_name: `Project <A> & 'B' "C"`,
          total_duration_ms: 3_600_000,
          entry_count: 2
        }
      ],
      anomalies: {
        disclaimer: 'Anomalies are statistical signals, not proof of misconduct.',
        total_flagged: 0,
        by_type: {
          hours_spike: 0
        }
      }
    }

    const html = buildManagementReportHtml(report)
    expect(html).not.toContain('<img src=x')
    expect(html).not.toContain('<tag>')
    expect(html).not.toContain('Project <A>')
    expect(html).toContain('&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt; &amp; &quot;Bob&quot;')
    expect(html).toContain('bob+1&lt;tag&gt;@example.com')
    expect(html).toContain('Project &lt;A&gt; &amp; &#39;B&#39; &quot;C&quot;')
  })
})
