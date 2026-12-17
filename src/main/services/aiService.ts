// Main-process client for POST /api/ai/daily-summary.
import { net } from 'electron'
import { forceRefreshAccessToken, getAccessToken, getAuthStatus, getServerUrl } from '../auth'

export interface AiDailySummaryRequest {
  user_id: string
  date: string
}

export interface AiDailySummaryDataBasis {
  date: string
  timezone: string
  is_working_day: boolean
  status: string
  first_check_in: string | null
  last_check_out: string | null
  late_minutes: number
  early_arrival_minutes: number
  total_tracked_minutes: number
  overtime_minutes: number
  running_timer_excluded: boolean
  activity_score_informational: number | null
  has_input_data: boolean
  projects: Array<{ name: string; tracked_minutes: number }>
}

export interface AiDailySummaryResponse {
  summary: string
  label: string
  model: string
  generated_at: string
  cached: boolean
  data_basis: AiDailySummaryDataBasis
}

export interface AiSavedClassificationItem {
  app_name: string
  category: 'productive' | 'neutral' | 'unproductive'
  source: 'browser_rule' | 'ai_auto'
  confidence: number | null
}

export interface AiUnclassifiedAppItem {
  app_name: string
  reason: 'unclassified' | 'low_confidence' | 'missing_prediction'
  confidence: number | null
}

export interface AiSuggestAppCategoriesResponse {
  saved: AiSavedClassificationItem[]
  unclassified: AiUnclassifiedAppItem[]
  skipped_existing_count: number
  counts: {
    discovered: number
    skipped_existing: number
    saved_browsers: number
    saved_ai: number
    unclassified: number
  }
  cached: boolean
  model: string | null
}

export type AiAnomalyType =
  | 'hours_spike'
  | 'hours_drop'
  | 'after_hours_burst'
  | 'low_input_long_session'
  | 'unproductive_spike'
  | 'work_on_leave'

export interface AiExplainAnomalyRequest {
  user_id: string
  date: string
  anomaly_type: AiAnomalyType
}

export interface AiExplainAnomalyResponse {
  explanation: string
  label: string
  disclaimer: string
  model: string
  generated_at: string
  cached: boolean
}

export type NlIntentType =
  | 'top_overtime'
  | 'productivity_ranking'
  | 'workload_overloaded'
  | 'attendance_summary'
  | 'app_categories'
  | 'unsupported'

export type NlPeriod =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'last_week'
  | 'this_month'
  | 'last_month'
  | 'last_7_days'
  | 'last_30_days'

export interface NlAnalyticsQueryRequest {
  question: string
}

export interface NlAnalyticsQueryResponse {
  answer: string
  label: string
  intent: NlIntentType
  period: NlPeriod
  from: string
  to: string
  model: string | null
  cached: boolean
  rows: Array<Record<string, unknown>>
}

export class AiApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
    this.name = 'AiApiError'
  }
}

export function assertAiRole(
  auth: { authenticated: boolean; user?: { role?: string | null } | null },
  allowed: Array<'super_admin' | 'admin'> = ['super_admin', 'admin']
): void {
  if (!auth.authenticated || !auth.user || !allowed.includes(auth.user.role as 'super_admin' | 'admin')) {
    throw new Error('Forbidden: insufficient permissions for AI summaries')
  }
}

async function postAiApi<T>(path: string, body: unknown): Promise<T> {
  const auth = getAuthStatus()
  if (!auth.authenticated || !auth.user) {
    throw new Error('Authentication required')
  }
  const payload = JSON.stringify(body)
  const doRequest = (token: string): Promise<Response> =>
    net.fetch(`${getServerUrl()}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: payload,
      signal: AbortSignal.timeout(30_000)
    })

  let token = await getAccessToken()
  let res = await doRequest(token)
  if (res.status === 401) {
    const refreshed = await forceRefreshAccessToken()
    if (!refreshed) throw new Error('Session expired. Please sign in again.')
    token = await getAccessToken()
    res = await doRequest(token)
  }

  const text = await res.text()
  let parsed: Record<string, unknown>
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {}
  } catch {
    parsed = {}
  }
  if (!res.ok) {
    const serverMsg = typeof parsed.error === 'string' ? parsed.error.trim() : ''
    throw new AiApiError(res.status, serverMsg || `Request failed (${res.status})`)
  }
  return parsed as T
}

export function getAiDailySummary(req: AiDailySummaryRequest): Promise<AiDailySummaryResponse> {
  return postAiApi<AiDailySummaryResponse>('/api/ai/daily-summary', req)
}

export function suggestAppCategories(): Promise<AiSuggestAppCategoriesResponse> {
  return postAiApi<AiSuggestAppCategoriesResponse>('/api/ai/app-category-suggestions', {})
}

export function explainAnomaly(req: AiExplainAnomalyRequest): Promise<AiExplainAnomalyResponse> {
  return postAiApi<AiExplainAnomalyResponse>('/api/ai/anomalies/explain', req)
}

export function queryNlAnalytics(
  req: NlAnalyticsQueryRequest
): Promise<NlAnalyticsQueryResponse> {
  return postAiApi<NlAnalyticsQueryResponse>('/api/ai/analytics/query', req)
}
