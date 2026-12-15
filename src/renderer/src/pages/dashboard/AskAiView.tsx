import React, { useRef, useState } from 'react'
import { AlertCircle, Clock, Info, Sparkles } from 'lucide-react'
import type { NlAnalyticsQueryResponse } from '../../../../preload'
import { formatAnalyticsDuration } from '../../../../shared/analyticsUtils'
import { getIpcErrorMessage } from '../../../../shared/ipcErrorUtils'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Card, CardContent } from '../../components/ui/Card'
import { Skeleton } from '../../components/ui/Skeleton'

type NlPlanResponse = NlAnalyticsQueryResponse & {
  status?: 'ok' | 'cannot_compute' | 'off_topic'
  metric?: string
  group_by?: string
  suggestions?: string[]
}

const SUGGESTION_CHIPS = [
  'Who worked the most overtime this month?',
  'Who is overloaded this week?',
  'Top productivity this week',
  'Attendance summary today',
  'Who was absent last week?',
  'Which apps had the most time?'
]

const MAX_HISTORY_ITEMS = 5

interface HistoryEntry {
  question: string
  response: NlPlanResponse
}

interface ColumnDef {
  key: string
  label: string
  align?: 'left' | 'right'
  format?: (row: Record<string, unknown>) => React.ReactNode
}

function formatDurationCell(val: unknown): string {
  return formatAnalyticsDuration(Number(val ?? 0))
}

function formatUserCell(row: Record<string, unknown>): React.ReactNode {
  const name = String(row.user_name ?? '—')
  const email = row.user_email ? String(row.user_email) : ''
  return (
    <div>
      <div className="font-medium text-[var(--text-primary)]">{name}</div>
      {email && <div className="text-[11px] text-[var(--text-muted)]">{email}</div>}
    </div>
  )
}

function getColumnsForResult(
  metric: string,
  groupBy: string,
  rows: Array<Record<string, unknown>>
): ColumnDef[] {
  if (rows.length === 0) return []
  switch (`${metric}|${groupBy}`) {
    case 'overtime|user':
      return [
        { key: 'user_name', label: 'Employee', format: formatUserCell },
        {
          key: 'overtime_ms',
          label: 'Overtime',
          align: 'right',
          format: (r) => formatDurationCell(r.overtime_ms)
        },
        {
          key: 'regular_ms',
          label: 'Regular',
          align: 'right',
          format: (r) => formatDurationCell(r.regular_ms)
        },
        {
          key: 'total_duration_ms',
          label: 'Total',
          align: 'right',
          format: (r) => formatDurationCell(r.total_duration_ms)
        },
        {
          key: 'overtime_days',
          label: 'OT Days',
          align: 'right',
          format: (r) => String(r.overtime_days ?? 0)
        }
      ]
    case 'tracked_hours|user':
      return [
        { key: 'user_name', label: 'Employee', format: formatUserCell },
        {
          key: 'total_duration_ms',
          label: 'Tracked Hours',
          align: 'right',
          format: (r) => formatDurationCell(r.total_duration_ms)
        },
        {
          key: 'overtime_ms',
          label: 'Overtime',
          align: 'right',
          format: (r) => formatDurationCell(r.overtime_ms)
        },
        {
          key: 'entries_count',
          label: 'Entries',
          align: 'right',
          format: (r) => String(r.entries_count ?? 0)
        },
        {
          key: 'active_days',
          label: 'Active Days',
          align: 'right',
          format: (r) => String(r.active_days ?? 0)
        }
      ]
    case 'tracked_hours|project':
      return [
        {
          key: 'project_name',
          label: 'Project',
          format: (r) => (
            <span className="font-medium text-[var(--text-primary)]">
              {String(r.project_name ?? '—')}
            </span>
          )
        },
        {
          key: 'entry_count',
          label: 'Entries',
          align: 'right',
          format: (r) => String(r.entry_count ?? 0)
        },
        {
          key: 'total_duration_ms',
          label: 'Tracked Hours',
          align: 'right',
          format: (r) => formatDurationCell(r.total_duration_ms)
        }
      ]
    case 'utilization|user':
      return [
        { key: 'user_name', label: 'Employee', format: formatUserCell },
        {
          key: 'total_duration_ms',
          label: 'Tracked',
          align: 'right',
          format: (r) => formatDurationCell(r.total_duration_ms)
        },
        {
          key: 'expected_ms',
          label: 'Expected',
          align: 'right',
          format: (r) => formatDurationCell(r.expected_ms)
        },
        {
          key: 'utilization_pct',
          label: 'Utilization',
          align: 'right',
          format: (r) => `${Number(r.utilization_pct ?? 0)}%`
        },
        {
          key: 'status',
          label: 'Status',
          align: 'right',
          format: (r) => (
            <Badge variant={r.status === 'overloaded' ? 'danger' : 'default'}>
              {String(r.status ?? 'normal')}
            </Badge>
          )
        }
      ]
    case 'absences|user':
    case 'late_days|user':
    case 'days_present|user':
      if ('status' in rows[0]) {
        return [
          { key: 'user_name', label: 'Employee', format: formatUserCell },
          {
            key: 'status',
            label: 'Status',
            align: 'right',
            format: (r) => <Badge variant="default">{String(r.status ?? '—')}</Badge>
          },
          {
            key: 'late_minutes',
            label: 'Late',
            align: 'right',
            format: (r) => `${Number(r.late_minutes ?? 0)}m`
          },
          {
            key: 'total_duration_ms',
            label: 'Tracked',
            align: 'right',
            format: (r) => formatDurationCell(r.total_duration_ms)
          }
        ]
      }
      return [
        { key: 'user_name', label: 'Employee', format: formatUserCell },
        {
          key: 'days_present',
          label: 'Present',
          align: 'right',
          format: (r) => String(r.days_present ?? 0)
        },
        {
          key: 'late_days',
          label: 'Late Days',
          align: 'right',
          format: (r) => String(r.late_days ?? 0)
        },
        {
          key: 'absences',
          label: 'Absences',
          align: 'right',
          format: (r) => String(r.absences ?? 0)
        },
        {
          key: 'total_duration_ms',
          label: 'Tracked',
          align: 'right',
          format: (r) => formatDurationCell(r.total_duration_ms)
        },
        {
          key: 'overtime_ms',
          label: 'Overtime',
          align: 'right',
          format: (r) => formatDurationCell(r.overtime_ms)
        }
      ]
    case 'productive_time|user':
    case 'unproductive_time|user':
      return [
        { key: 'user_name', label: 'Employee', format: formatUserCell },
        {
          key: 'productive_ms',
          label: 'Productive',
          align: 'right',
          format: (r) => formatDurationCell(r.productive_ms)
        },
        {
          key: 'neutral_ms',
          label: 'Neutral',
          align: 'right',
          format: (r) => formatDurationCell(r.neutral_ms)
        },
        {
          key: 'unproductive_ms',
          label: 'Unproductive',
          align: 'right',
          format: (r) => formatDurationCell(r.unproductive_ms)
        },
        {
          key: 'unclassified_ms',
          label: 'Unclassified',
          align: 'right',
          format: (r) => formatDurationCell(r.unclassified_ms)
        }
      ]
    case 'app_duration|app':
      return [
        {
          key: 'app_name',
          label: 'Application',
          format: (r) => (
            <div>
              <div className="font-medium text-[var(--text-primary)]">
                {String(r.app_name ?? '—')}
              </div>
              {Boolean(r.normalized_app) && (
                <div className="text-[11px] text-[var(--text-muted)]">
                  {String(r.normalized_app)}
                </div>
              )}
            </div>
          )
        },
        {
          key: 'category',
          label: 'Category',
          align: 'right',
          format: (r) => (
            <Badge variant={r.category ? 'default' : 'warning'}>
              {r.category ? String(r.category) : 'unclassified'}
            </Badge>
          )
        },
        {
          key: 'total_ms',
          label: 'Total Time (90d)',
          align: 'right',
          format: (r) => formatDurationCell(r.total_ms)
        }
      ]
    case 'active_users|none':
      return [
        {
          key: 'active_users',
          label: 'Active Scoped Employees',
          align: 'right',
          format: (r) => String(r.active_users ?? 0)
        }
      ]
    default:
      return Object.keys(rows[0])
        .filter((k) => k !== 'user_id')
        .map((k) => ({
          key: k,
          label: k.replace(/_/g, ' '),
          format: (r) =>
            typeof r[k] === 'number' && k.endsWith('_ms')
              ? formatDurationCell(r[k])
              : String(r[k] ?? '—')
        }))
  }
}

export function AskAiView(): React.JSX.Element {
  const [question, setQuestion] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<NlPlanResponse | null>(null)
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const reqIdRef = useRef(0)

  const handleAsk = async (overrideQuestion?: string): Promise<void> => {
    const q = (overrideQuestion ?? question).trim()
    if (!q) return
    if (overrideQuestion !== undefined) {
      setQuestion(overrideQuestion)
    }

    const myReq = ++reqIdRef.current
    setLoading(true)
    setError(null)
    try {
      const res = (await window.api.ai.nlAnalyticsQuery({ question: q })) as NlPlanResponse
      if (reqIdRef.current !== myReq) return
      setResult(res)
      setHistory((prev) => {
        const filtered = prev.filter((item) => item.question.toLowerCase() !== q.toLowerCase())
        return [{ question: q, response: res }, ...filtered].slice(0, MAX_HISTORY_ITEMS)
      })
    } catch (err) {
      if (reqIdRef.current !== myReq) return
      setError(getIpcErrorMessage(err, 'Failed to answer analytics question'))
    } finally {
      if (reqIdRef.current === myReq) {
        setLoading(false)
      }
    }
  }

  const effectiveStatus = result?.status ?? 'ok'
  const effectiveMetric = result?.metric ?? result?.intent ?? 'unsupported'
  const effectiveGroupBy = result?.group_by ?? 'none'
  const columns =
    result && effectiveStatus === 'ok'
      ? getColumnsForResult(effectiveMetric, effectiveGroupBy, result.rows)
      : []

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-base font-semibold text-[var(--text-primary)]">Ask AI</h2>
        <p className="text-xs text-[var(--text-muted)]">
          You can ask about: tracked hours (by employee or project), overtime, absences, late days,
          days present, workload utilization, productive/unproductive time, app duration (90d), and
          active employees.
        </p>
      </div>

      <Card>
        <CardContent className="p-4 space-y-3">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void handleAsk()
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <div className="relative flex-1 min-w-[260px]">
              <Sparkles className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={question}
                maxLength={300}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ask a question (e.g. Who worked the most overtime this month?)"
                aria-label="Ask AI question"
                className="w-full bg-[var(--bg-app)] border border-[var(--border-subtle)] rounded-[var(--radius-sm)] pl-9 pr-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
            <Button
              type="submit"
              variant="primary"
              size="md"
              disabled={loading || question.trim().length === 0}
            >
              {loading ? 'Asking…' : 'Ask'}
            </Button>
          </form>

          <div className="flex flex-wrap items-center gap-1.5">
            {SUGGESTION_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={loading}
                onClick={() => void handleAsk(chip)}
                className="text-xs px-2.5 py-1 rounded-[var(--radius-sm)] bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent-primary)]/40 cursor-pointer transition-colors disabled:opacity-50"
              >
                {chip}
              </button>
            ))}
          </div>

          <p className="text-[11px] text-[var(--text-muted)]">
            Your question is sent to an AI service. Avoid typing sensitive details.
          </p>
        </CardContent>
      </Card>

      {error && (
        <div className="text-xs px-3 py-2.5 rounded-[var(--radius-sm)] bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading && (
        <Card>
          <CardContent className="p-4 space-y-2.5">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-24 w-full" />
          </CardContent>
        </Card>
      )}

      {!loading && !error && !result && (
        <Card>
          <CardContent className="py-10 text-center text-xs text-[var(--text-muted)] space-y-1">
            <p className="text-[var(--text-secondary)] font-medium">
              Ask a question or pick a suggestion above to get started.
            </p>
            <p>Answers are generated from scoped database aggregates using fixed templates.</p>
          </CardContent>
        </Card>
      )}

      {!loading && result && effectiveStatus === 'off_topic' && (
        <Card>
          <CardContent className="p-4 flex items-center gap-2.5 text-xs text-[var(--text-secondary)]">
            <Info className="w-4 h-4 shrink-0 text-[var(--text-muted)]" />
            <span>{result.answer}</span>
          </CardContent>
        </Card>
      )}

      {!loading && result && effectiveStatus === 'cannot_compute' && (
        <Card>
          <CardContent className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge variant="warning">{result.label}</Badge>
              {result.cached && <Badge variant="default">cached</Badge>}
            </div>
            <p className="text-sm text-[var(--text-primary)]">{result.answer}</p>
            {result.suggestions && result.suggestions.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-[var(--text-muted)]">
                  Try one of these supported questions:
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {result.suggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      disabled={loading}
                      onClick={() => void handleAsk(s)}
                      className="text-xs px-2.5 py-1 rounded-[var(--radius-sm)] bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent-primary)]/40 cursor-pointer transition-colors"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {!loading && result && effectiveStatus === 'ok' && (
        <Card>
          <CardContent className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge variant="warning">{result.label}</Badge>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                <span>
                  {effectiveMetric} by {effectiveGroupBy}
                </span>
                <span>·</span>
                <span>
                  Period: {result.period.replace(/_/g, ' ')} ({result.from} – {result.to})
                </span>
                {result.cached && <Badge variant="default">cached</Badge>}
              </div>
            </div>

            <p className="text-sm font-medium text-[var(--text-primary)] leading-relaxed">
              {result.answer}
            </p>

            {result.rows.length > 0 && (
              <div className="overflow-x-auto border border-[var(--border-subtle)] rounded-[var(--radius-sm)]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)] bg-[var(--bg-app)]">
                      {columns.map((col) => (
                        <th
                          key={col.key}
                          className={`py-2 px-3 font-medium whitespace-nowrap ${
                            col.align === 'right' ? 'text-right' : ''
                          }`}
                        >
                          {col.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.map((row, idx) => (
                      <tr
                        key={typeof row.user_id === 'string' ? row.user_id : idx}
                        className="border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-hover)]/40"
                      >
                        {columns.map((col) => (
                          <td
                            key={col.key}
                            className={`py-2 px-3 tabular-nums whitespace-nowrap ${
                              col.align === 'right' ? 'text-right' : ''
                            }`}
                          >
                            {col.format ? col.format(row) : String(row[col.key] ?? '—')}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {history.length > 0 && (
        <Card>
          <CardContent className="p-3.5 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]">
              <Clock className="w-3.5 h-3.5" />
              <span>Recent questions (this session)</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {history.map((item) => (
                <button
                  key={item.question}
                  type="button"
                  onClick={() => {
                    setQuestion(item.question)
                    setError(null)
                    setResult(item.response)
                  }}
                  className="text-xs px-2.5 py-1 rounded-[var(--radius-sm)] bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent-primary)]/40 cursor-pointer transition-colors"
                >
                  {item.question}
                </button>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
