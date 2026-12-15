import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  BarChart3,
  Calendar,
  Clock,
  GitCompare,
  RefreshCw,
  Search,
  Sparkles,
  Tags,
  TrendingUp,
  Users,
  X
} from 'lucide-react'
import type {
  ActivityCategory,
  AiExplainAnomalyResponse,
  AnalyticsAnomalyItem,
  AnalyticsAppsItem,
  AnalyticsCompareUser,
  AnalyticsMonthlyItem,
  AnalyticsMonthlyMonth,
  AnalyticsOvertimeItem,
  AnalyticsProductivityItem,
  AnalyticsWeeklyItem,
  AnalyticsWorkloadItem,
  AppCategoryListItem,
  NlAnalyticsQueryResponse
} from '../../../../preload'
import {
  MAX_COMPARE_USERS,
  addCompareSelection,
  filterCompareCandidates,
  formatActivityScore,
  formatAnalyticsDuration,
  getAnalyticsDateRangeForPreset,
  getNextHighlightIndex,
  getWorkloadStatusMeta,
  removeCompareSelection,
  validateAnalyticsCustomRange,
  type AnalyticsDatePreset,
  type CompareUserOption
} from '../../../../shared/analyticsUtils'
import { getIpcErrorMessage } from '../../../../shared/ipcErrorUtils'
import { PAGE_SIZE } from '../../../../shared/paginationUtils'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import { Card, CardContent } from '../../components/ui/Card'
import { Modal } from '../../components/ui/Modal'
import { Pagination } from '../../components/ui/Pagination'
import { Skeleton } from '../../components/ui/Skeleton'

type AnalyticsSubTab =
  | 'productivity'
  | 'workload'
  | 'overtime'
  | 'comparison'
  | 'weekly'
  | 'monthly'
  | 'apps'
  | 'anomalies'
type ProductivitySort = 'duration_desc' | 'duration_asc' | 'name_asc'

// Session-scoped privacy consent for anomaly AI explanation (reset on app restart)
let sessionAnomalyExplainConsent = false

const NL_EXAMPLE_QUESTIONS = [
  'Who worked the most overtime this month?',
  'Who is overloaded this week?',
  'Top productivity this week',
  'Attendance summary today'
]

function formatNlCellValue(key: string, value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'number' && key.endsWith('_ms')) {
    return formatAnalyticsDuration(value)
  }
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  return String(value)
}

const PRESET_OPTIONS: Array<{ id: AnalyticsDatePreset; label: string }> = [
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: 'this_month', label: 'This month' },
  { id: 'custom', label: 'Custom' }
]

const SUB_TABS: Array<{ id: AnalyticsSubTab; label: string }> = [
  { id: 'productivity', label: 'Productivity' },
  { id: 'workload', label: 'Workload' },
  { id: 'overtime', label: 'Overtime' },
  { id: 'comparison', label: 'Comparison' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' },
  { id: 'apps', label: 'Apps' },
  { id: 'anomalies', label: 'Anomalies' }
]

export function AnalyticsView(): React.JSX.Element {
  const [subTab, setSubTab] = useState<AnalyticsSubTab>('productivity')
  const [preset, setPreset] = useState<AnalyticsDatePreset>('30d')
  const defaultRange = useMemo(() => getAnalyticsDateRangeForPreset('30d'), [])
  const [customFrom, setCustomFrom] = useState(defaultRange.from)
  const [customTo, setCustomTo] = useState(defaultRange.to)

  const [searchInput, setSearchInput] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [sort, setSort] = useState<ProductivitySort>('duration_desc')
  const [offset, setOffset] = useState(0)

  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const reqIdRef = useRef(0)

  // User directory for Weekly filter (lazy-loaded only when Weekly tab opens)
  const [directoryUsers, setDirectoryUsers] = useState<CompareUserOption[]>([])
  const weeklyDirLoadedRef = useRef(false)

  // Searchable multi-select picker state for Comparison
  const [selectedCompareUsers, setSelectedCompareUsers] = useState<CompareUserOption[]>([])
  const compareIds = useMemo(
    () => selectedCompareUsers.map((u) => u.user_id),
    [selectedCompareUsers]
  )
  const [compareSearchInput, setCompareSearchInput] = useState('')
  const [debouncedCompareSearch, setDebouncedCompareSearch] = useState('')
  const [compareDropdownOpen, setCompareDropdownOpen] = useState(false)
  const [compareCandidatesRaw, setCompareCandidatesRaw] = useState<CompareUserOption[]>([])
  const [compareSearching, setCompareSearching] = useState(false)
  const [compareHighlightIndex, setCompareHighlightIndex] = useState(-1)
  const compareSearchReqRef = useRef(0)
  const comparePickerRef = useRef<HTMLDivElement | null>(null)

  const [weeklyUserId, setWeeklyUserId] = useState<string>('')

  // Productivity state
  const [prodItems, setProdItems] = useState<AnalyticsProductivityItem[]>([])
  const [prodTotal, setProdTotal] = useState(0)
  const [prodSummary, setProdSummary] = useState<{
    total_duration_ms: number
    overtime_ms: number
    avg_activity_score: number | null
  }>({ total_duration_ms: 0, overtime_ms: 0, avg_activity_score: null })

  // Workload state
  const [workloadItems, setWorkloadItems] = useState<AnalyticsWorkloadItem[]>([])
  const [workloadTotal, setWorkloadTotal] = useState(0)
  const [workloadSummary, setWorkloadSummary] = useState({
    total_users: 0,
    overloaded_count: 0,
    normal_count: 0,
    avg_utilization: 0
  })

  // Overtime state
  const [overtimeItems, setOvertimeItems] = useState<AnalyticsOvertimeItem[]>([])
  const [overtimeTotal, setOvertimeTotal] = useState(0)
  const [overtimeSummary, setOvertimeSummary] = useState({
    total_overtime_ms: 0,
    users_with_overtime: 0
  })

  // Comparison state
  const [compareUsers, setCompareUsers] = useState<AnalyticsCompareUser[]>([])

  // Weekly state
  const [weeklyItems, setWeeklyItems] = useState<AnalyticsWeeklyItem[]>([])
  const [weeklyTotal, setWeeklyTotal] = useState(0)

  // Monthly state
  const [monthlyMonths, setMonthlyMonths] = useState<AnalyticsMonthlyMonth[]>([])
  const [monthlyItems, setMonthlyItems] = useState<AnalyticsMonthlyItem[]>([])
  const [monthlyTotal, setMonthlyTotal] = useState(0)
  const [monthlySummary, setMonthlySummary] = useState({
    total_duration_ms: 0,
    overtime_ms: 0,
    days_present: 0,
    late_days: 0,
    absences: 0
  })

  // Apps & Categories state
  const [appsItems, setAppsItems] = useState<AnalyticsAppsItem[]>([])
  const [appsTotal, setAppsTotal] = useState(0)
  const [appsLabel, setAppsLabel] = useState('Suggested categories, not proof of productivity')
  const [isSuperAdmin, setIsSuperAdmin] = useState(false)
  const [categoriesModalOpen, setCategoriesModalOpen] = useState(false)
  const [categoriesItems, setCategoriesItems] = useState<AppCategoryListItem[]>([])
  const [categoriesLoading, setCategoriesLoading] = useState(false)
  const [categoriesError, setCategoriesError] = useState<string | null>(null)
  const [savingAppName, setSavingAppName] = useState<string | null>(null)
  const [autoClassifying, setAutoClassifying] = useState(false)
  const [confirmAutoClassifyOpen, setConfirmAutoClassifyOpen] = useState(false)
  const [autoClassifyNote, setAutoClassifyNote] = useState<string | null>(null)

  // Anomalies & Explain state
  const [anomaliesItems, setAnomaliesItems] = useState<AnalyticsAnomalyItem[]>([])
  const [anomaliesTotal, setAnomaliesTotal] = useState(0)
  const [anomaliesLabel, setAnomaliesLabel] = useState(
    'AI-generated suggestion, not proof of productivity'
  )
  const [anomaliesDisclaimer, setAnomaliesDisclaimer] = useState(
    'Anomalies are statistical signals, not proof of misconduct.'
  )
  const [anomalyConsentGranted, setAnomalyConsentGranted] = useState(sessionAnomalyExplainConsent)
  const [confirmExplainKey, setConfirmExplainKey] = useState<string | null>(null)
  const [explainingKey, setExplainingKey] = useState<string | null>(null)
  const [explainResults, setExplainResults] = useState<Record<string, AiExplainAnomalyResponse>>({})
  const [explainErrors, setExplainErrors] = useState<Record<string, string>>({})

  // Natural Language Analytics state
  const [nlQuestion, setNlQuestion] = useState('')
  const [nlLoading, setNlLoading] = useState(false)
  const [nlError, setNlError] = useState<string | null>(null)
  const [nlResult, setNlResult] = useState<NlAnalyticsQueryResponse | null>(null)
  const nlReqIdRef = useRef(0)

  useEffect(() => {
    let mounted = true
    void window.api.auth
      .getStatus()
      .then((status) => {
        if (mounted) {
          setIsSuperAdmin(status.user?.role === 'super_admin')
        }
      })
      .catch(() => {
        if (mounted) setIsSuperAdmin(false)
      })
    return () => {
      mounted = false
    }
  }, [])

  // Debounce search
  useEffect(() => {
    const t = setTimeout(() => {
      setSearchQuery(searchInput.trim())
      setOffset(0)
    }, 300)
    return () => clearTimeout(t)
  }, [searchInput])

  const resolvedRange = useMemo(() => {
    if (preset === 'custom') {
      const check = validateAnalyticsCustomRange(customFrom, customTo)
      if (!check.ok) {
        return { valid: false as const, error: check.error, from: customFrom, to: customTo }
      }
      return { valid: true as const, error: null, from: customFrom, to: customTo }
    }
    const r = getAnalyticsDateRangeForPreset(preset)
    return { valid: true as const, error: null, from: r.from, to: r.to }
  }, [preset, customFrom, customTo])

  // Debounce comparison picker search (~300ms)
  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedCompareSearch(compareSearchInput.trim())
    }, 300)
    return () => clearTimeout(t)
  }, [compareSearchInput])

  // Close comparison dropdown on outside click
  useEffect(() => {
    if (!compareDropdownOpen) return
    const handlePointerDown = (e: MouseEvent): void => {
      if (comparePickerRef.current && !comparePickerRef.current.contains(e.target as Node)) {
        setCompareDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    return () => document.removeEventListener('mousedown', handlePointerDown)
  }, [compareDropdownOpen])

  // Lazy-load Weekly employee filter only when Weekly tab is opened (never on mount)
  useEffect(() => {
    if (subTab !== 'weekly' || weeklyDirLoadedRef.current) return
    let active = true
    window.api.analytics
      .productivity({ sort: 'name_asc', limit: 100, offset: 0 })
      .then((res) => {
        if (!active) return
        weeklyDirLoadedRef.current = true
        setDirectoryUsers(
          res.items.map((u) => ({
            user_id: u.user_id,
            user_name: u.user_name,
            user_email: u.user_email
          }))
        )
      })
      .catch(() => {
        // Non-blocking directory load
      })
    return () => {
      active = false
    }
  }, [subTab])

  // Fetch comparison picker options ONLY when dropdown is open or debounced search changes while open
  useEffect(() => {
    if (subTab !== 'comparison' || !compareDropdownOpen) return
    const myReq = ++compareSearchReqRef.current
    let cancelled = false

    void Promise.resolve().then(async () => {
      if (cancelled || compareSearchReqRef.current !== myReq) return
      setCompareSearching(true)
      try {
        // Omit from/to so the server's default 30-day window is used; date preset changes do not clear selected users.
        const res = await window.api.analytics.productivity({
          q: debouncedCompareSearch || undefined,
          sort: 'name_asc',
          limit: 20,
          offset: 0
        })
        if (cancelled || compareSearchReqRef.current !== myReq) return
        setCompareCandidatesRaw(
          res.items.map((u) => ({
            user_id: u.user_id,
            user_name: u.user_name,
            user_email: u.user_email
          }))
        )
        setCompareHighlightIndex(0)
      } catch {
        if (cancelled || compareSearchReqRef.current !== myReq) return
        setCompareCandidatesRaw([])
      } finally {
        if (!cancelled && compareSearchReqRef.current === myReq) {
          setCompareSearching(false)
        }
      }
    })

    return () => {
      cancelled = true
    }
  }, [subTab, compareDropdownOpen, debouncedCompareSearch])

  const loadCurrentTab = useCallback(async () => {
    const myReq = ++reqIdRef.current
    if (!resolvedRange.valid) {
      setError(resolvedRange.error)
      setLoading(false)
      return
    }

    setLoading(true)
    setError(null)
    try {
      const { from, to } = resolvedRange
      if (subTab === 'productivity') {
        const res = await window.api.analytics.productivity({
          from,
          to,
          q: searchQuery || undefined,
          sort,
          limit: PAGE_SIZE,
          offset
        })
        if (reqIdRef.current !== myReq) return
        setProdItems(res.items)
        setProdTotal(res.total)
        setProdSummary(res.summary)
      } else if (subTab === 'workload') {
        const res = await window.api.analytics.workload({
          from,
          to,
          q: searchQuery || undefined,
          limit: PAGE_SIZE,
          offset
        })
        if (reqIdRef.current !== myReq) return
        setWorkloadItems(res.items)
        setWorkloadTotal(res.total)
        setWorkloadSummary(res.summary)
      } else if (subTab === 'overtime') {
        const res = await window.api.analytics.overtime({
          from,
          to,
          q: searchQuery || undefined,
          limit: PAGE_SIZE,
          offset
        })
        if (reqIdRef.current !== myReq) return
        setOvertimeItems(res.items)
        setOvertimeTotal(res.total)
        setOvertimeSummary(res.summary)
      } else if (subTab === 'comparison') {
        if (compareIds.length < 2) {
          if (reqIdRef.current !== myReq) return
          setCompareUsers([])
          return
        }
        const res = await window.api.analytics.compare({
          user_ids: compareIds,
          from,
          to
        })
        if (reqIdRef.current !== myReq) return
        setCompareUsers(res.users)
      } else if (subTab === 'weekly') {
        const res = await window.api.analytics.weekly({
          from,
          to,
          user_id: weeklyUserId || undefined,
          limit: PAGE_SIZE,
          offset
        })
        if (reqIdRef.current !== myReq) return
        setWeeklyItems(res.weeks)
        setWeeklyTotal(res.total)
      } else if (subTab === 'monthly') {
        const res = await window.api.analytics.monthly({
          from,
          to,
          q: searchQuery || undefined,
          limit: PAGE_SIZE,
          offset
        })
        if (reqIdRef.current !== myReq) return
        setMonthlyMonths(res.months)
        setMonthlyItems(res.items)
        setMonthlyTotal(res.total)
        setMonthlySummary(res.summary)
      } else if (subTab === 'apps') {
        const res = await window.api.analytics.apps({
          from,
          to,
          q: searchQuery || undefined,
          limit: PAGE_SIZE,
          offset
        })
        if (reqIdRef.current !== myReq) return
        setAppsItems(res.items)
        setAppsTotal(res.total)
        setAppsLabel(res.label || 'Suggested categories, not proof of productivity')
      } else if (subTab === 'anomalies') {
        const res = await window.api.analytics.anomalies({
          from,
          to,
          q: searchQuery || undefined,
          limit: PAGE_SIZE,
          offset
        })
        if (reqIdRef.current !== myReq) return
        setAnomaliesItems(res.items)
        setAnomaliesTotal(res.total)
        setAnomaliesLabel(res.label || 'AI-generated suggestion, not proof of productivity')
        setAnomaliesDisclaimer(
          res.disclaimer || 'Anomalies are statistical signals, not proof of misconduct.'
        )
      }
    } catch (err) {
      if (reqIdRef.current !== myReq) return
      setError(getIpcErrorMessage(err, 'Failed to load analytics'))
    } finally {
      if (reqIdRef.current === myReq) {
        setLoading(false)
      }
    }
  }, [subTab, resolvedRange, searchQuery, sort, offset, compareIds, weeklyUserId])

  useEffect(() => {
    let cancelled = false
    void Promise.resolve().then(() => {
      if (!cancelled) {
        void loadCurrentTab()
      }
    })
    return () => {
      cancelled = true
    }
  }, [loadCurrentTab])

  const handleSubTabChange = (next: AnalyticsSubTab): void => {
    setSubTab(next)
    setOffset(0)
    setError(null)
  }

  const handlePresetChange = (next: AnalyticsDatePreset): void => {
    setPreset(next)
    setOffset(0)
    if (next !== 'custom') {
      const r = getAnalyticsDateRangeForPreset(next)
      setCustomFrom(r.from)
      setCustomTo(r.to)
    }
  }

  const isAtMaxCompare = selectedCompareUsers.length >= MAX_COMPARE_USERS
  const compareDropdownOptions = useMemo(
    () =>
      filterCompareCandidates(
        compareCandidatesRaw,
        compareIds,
        debouncedCompareSearch ? 15 : 10
      ),
    [compareCandidatesRaw, compareIds, debouncedCompareSearch]
  )

  const handleAddCompareUser = (candidate: CompareUserOption): void => {
    setSelectedCompareUsers((prev) => addCompareSelection(prev, candidate, MAX_COMPARE_USERS))
    setCompareHighlightIndex(0)
  }

  const handleRemoveCompareUser = (userId: string): void => {
    setSelectedCompareUsers((prev) => removeCompareSelection(prev, userId))
  }

  const handleCompareKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Escape') {
      setCompareDropdownOpen(false)
      return
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!compareDropdownOpen) {
        setCompareDropdownOpen(true)
        return
      }
      setCompareHighlightIndex((prev) =>
        getNextHighlightIndex(prev, compareDropdownOptions.length, e.key as 'ArrowDown' | 'ArrowUp')
      )
      return
    }
    if (e.key === 'Enter' && compareDropdownOpen && !isAtMaxCompare) {
      const target =
        compareHighlightIndex >= 0 && compareHighlightIndex < compareDropdownOptions.length
          ? compareDropdownOptions[compareHighlightIndex]
          : compareDropdownOptions[0]
      if (target) {
        e.preventDefault()
        handleAddCompareUser(target)
      }
    }
  }

  const loadCategories = useCallback(async () => {
    setCategoriesLoading(true)
    setCategoriesError(null)
    try {
      const res = await window.api.activity.listCategories()
      const sorted = [...res.items].sort((a, b) => b.total_ms - a.total_ms)
      setCategoriesItems(sorted)
    } catch (err) {
      setCategoriesError(getIpcErrorMessage(err, 'Failed to load app categories'))
    } finally {
      setCategoriesLoading(false)
    }
  }, [])

  const handleOpenCategoriesModal = (): void => {
    setCategoriesModalOpen(true)
    setConfirmAutoClassifyOpen(false)
    setAutoClassifyNote(null)
    void loadCategories()
  }

  const handleCategoryChange = async (
    targetValue: string,
    category: ActivityCategory
  ): Promise<void> => {
    setSavingAppName(targetValue)
    setCategoriesError(null)
    try {
      await window.api.activity.upsertCategory({
        target_type: 'app',
        target_value: targetValue,
        category
      })
      await Promise.all([loadCategories(), loadCurrentTab()])
    } catch (err) {
      setCategoriesError(getIpcErrorMessage(err, 'Failed to update app category'))
    } finally {
      setSavingAppName(null)
    }
  }

  const handleAutoClassify = async (): Promise<void> => {
    setConfirmAutoClassifyOpen(false)
    setAutoClassifying(true)
    setCategoriesError(null)
    setAutoClassifyNote(null)
    try {
      const res = await window.api.ai.suggestAppCategories()
      const totalSaved = res.counts.saved_browsers + res.counts.saved_ai
      setAutoClassifyNote(
        `Classified ${totalSaved} app${totalSaved === 1 ? '' : 's'} (${res.counts.unclassified} left unclassified).`
      )
      await Promise.all([loadCategories(), loadCurrentTab()])
    } catch (err) {
      setCategoriesError(getIpcErrorMessage(err, 'Failed to auto-classify apps'))
    } finally {
      setAutoClassifying(false)
    }
  }

  const runExplainAnomaly = async (row: AnalyticsAnomalyItem): Promise<void> => {
    const key = `${row.user_id}|${row.date}|${row.anomaly_type}`
    setConfirmExplainKey(null)
    setExplainingKey(key)
    setExplainErrors((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
    try {
      const res = await window.api.ai.explainAnomaly({
        user_id: row.user_id,
        date: row.date,
        anomaly_type: row.anomaly_type
      })
      setExplainResults((prev) => ({ ...prev, [key]: res }))
    } catch (err) {
      setExplainErrors((prev) => ({
        ...prev,
        [key]: getIpcErrorMessage(err, 'Failed to explain anomaly')
      }))
    } finally {
      setExplainingKey((prev) => (prev === key ? null : prev))
    }
  }

  const handleExplainClick = (row: AnalyticsAnomalyItem): void => {
    const key = `${row.user_id}|${row.date}|${row.anomaly_type}`
    if (!anomalyConsentGranted) {
      setConfirmExplainKey(key)
      return
    }
    void runExplainAnomaly(row)
  }

  const handleAskQuestion = async (overrideQuestion?: string): Promise<void> => {
    const q = (overrideQuestion ?? nlQuestion).trim()
    if (!q) return
    if (overrideQuestion !== undefined) {
      setNlQuestion(overrideQuestion)
    }
    const myReq = ++nlReqIdRef.current
    setNlLoading(true)
    setNlError(null)
    try {
      const res = await window.api.ai.nlAnalyticsQuery({ question: q })
      if (nlReqIdRef.current !== myReq) return
      setNlResult(res)
    } catch (err) {
      if (nlReqIdRef.current !== myReq) return
      setNlError(getIpcErrorMessage(err, 'Failed to answer analytics question'))
    } finally {
      if (nlReqIdRef.current === myReq) {
        setNlLoading(false)
      }
    }
  }

  const activeTotal =
    subTab === 'productivity'
      ? prodTotal
      : subTab === 'workload'
        ? workloadTotal
        : subTab === 'overtime'
          ? overtimeTotal
          : subTab === 'weekly'
            ? weeklyTotal
            : subTab === 'monthly'
              ? monthlyTotal
              : subTab === 'apps'
                ? appsTotal
                : subTab === 'anomalies'
                  ? anomaliesTotal
                  : 0

  const maxCompareDuration = Math.max(
    1,
    ...compareUsers.map((u) => u.total_duration_ms)
  )
  const maxWeeklyDuration = Math.max(
    1,
    ...weeklyItems.map((w) => w.total_duration_ms)
  )

  return (
    <div className="space-y-4">
      {/* Header & Sub-tab switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[var(--text-primary)]">
            Advanced Analytics
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            Based on stopped time entries only; active running timers are excluded.
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => void loadCurrentTab()}
          disabled={loading}
          aria-label="Refresh analytics"
        >
          <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {/* Ask a question (NL Analytics) */}
      <Card>
        <CardContent className="p-3.5 space-y-2.5">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void handleAskQuestion()
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <div className="relative flex-1 min-w-[240px]">
              <Sparkles className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={nlQuestion}
                maxLength={300}
                onChange={(e) => setNlQuestion(e.target.value)}
                placeholder="Ask a question about overtime, productivity, workload, attendance, or apps…"
                aria-label="Ask an analytics question"
                className="w-full bg-[var(--bg-app)] border border-[var(--border-subtle)] rounded-[var(--radius-sm)] pl-8 pr-3 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </div>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={nlLoading || nlQuestion.trim().length === 0}
            >
              {nlLoading ? 'Asking…' : 'Ask'}
            </Button>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {NL_EXAMPLE_QUESTIONS.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  disabled={nlLoading}
                  onClick={() => void handleAskQuestion(ex)}
                  className="text-[11px] px-2 py-1 rounded-[var(--radius-sm)] bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent-primary)]/40 cursor-pointer transition-colors disabled:opacity-50"
                >
                  {ex}
                </button>
              ))}
            </div>
            <span className="text-[11px] text-[var(--text-muted)]">
              Your question is sent to an AI service. Avoid typing sensitive details.
            </span>
          </div>

          {nlError && (
            <div className="text-xs px-3 py-2 rounded-[var(--radius-sm)] bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20 flex items-center gap-2">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{nlError}</span>
            </div>
          )}

          {nlResult && !nlLoading && (
            <div className="p-3 rounded-[var(--radius-sm)] bg-[var(--bg-app)] border border-[var(--border-subtle)] space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                <span>
                  {nlResult.label} · Period: {nlResult.period.replace(/_/g, ' ')} ({nlResult.from} –{' '}
                  {nlResult.to})
                </span>
                <div className="flex items-center gap-2">
                  {nlResult.model && (
                    <span>
                      {nlResult.model}
                      {nlResult.cached ? ' (cached)' : ''}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setNlResult(null)}
                    className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    aria-label="Dismiss answer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <p className="text-[var(--text-primary)] font-medium leading-relaxed">
                {nlResult.answer}
              </p>

              {nlResult.rows.length > 0 && (
                <div className="overflow-x-auto border border-[var(--border-subtle)] rounded-[var(--radius-sm)]">
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead>
                      <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)] bg-[var(--bg-surface)]">
                        {Object.keys(nlResult.rows[0])
                          .filter((k) => k !== 'user_id')
                          .map((col) => (
                            <th key={col} className="py-1.5 px-2.5 font-medium whitespace-nowrap">
                              {col.replace(/_/g, ' ')}
                            </th>
                          ))}
                      </tr>
                    </thead>
                    <tbody>
                      {nlResult.rows.map((row, idx) => (
                        <tr
                          key={typeof row.user_id === 'string' ? row.user_id : idx}
                          className="border-b border-[var(--border-subtle)] last:border-b-0"
                        >
                          {Object.keys(nlResult.rows[0])
                            .filter((k) => k !== 'user_id')
                            .map((col) => (
                              <td key={col} className="py-1.5 px-2.5 tabular-nums whitespace-nowrap">
                                {formatNlCellValue(col, row[col])}
                              </td>
                            ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Sub-navigation pills */}
      <div className="flex flex-wrap items-center gap-1.5 bg-[var(--bg-surface)] p-1 rounded-[var(--radius-md)] border border-[var(--border-subtle)] w-fit">
        {SUB_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => handleSubTabChange(t.id)}
            className={`px-3 py-1.5 rounded-[var(--radius-sm)] text-xs font-semibold cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
              subTab === t.id
                ? 'bg-[var(--accent-muted)] text-[var(--accent-text)] border border-[var(--accent-primary)]/40'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Filter Bar */}
      <Card>
        <CardContent className="p-3 flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5 text-[var(--text-muted)] mr-1" />
            {PRESET_OPTIONS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handlePresetChange(p.id)}
                className={`px-2.5 py-1 rounded-[var(--radius-sm)] text-xs font-medium cursor-pointer transition-colors ${
                  preset === p.id
                    ? 'bg-[var(--accent-muted)] text-[var(--accent-text)] border border-[var(--accent-primary)]/40'
                    : 'bg-[var(--bg-app)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {preset === 'custom' && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                From
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => {
                    setCustomFrom(e.target.value)
                    setOffset(0)
                  }}
                  className="bg-[var(--bg-app)] border border-[var(--border-subtle)] rounded-[var(--radius-sm)] px-2 py-1 text-xs text-[var(--text-primary)]"
                />
              </label>
              <label className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                To
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => {
                    setCustomTo(e.target.value)
                    setOffset(0)
                  }}
                  className="bg-[var(--bg-app)] border border-[var(--border-subtle)] rounded-[var(--radius-sm)] px-2 py-1 text-xs text-[var(--text-primary)]"
                />
              </label>
            </div>
          )}

          {(subTab === 'productivity' ||
            subTab === 'workload' ||
            subTab === 'overtime' ||
            subTab === 'monthly') && (
            <div className="relative flex-1 min-w-[200px] max-w-xs ml-auto">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search employee..."
                aria-label="Search employee"
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-[var(--bg-app)] border border-[var(--border-subtle)] rounded-[var(--radius-sm)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
              />
            </div>
          )}

          {subTab === 'productivity' && (
            <select
              value={sort}
              onChange={(e) => {
                setSort(e.target.value as ProductivitySort)
                setOffset(0)
              }}
              aria-label="Sort productivity"
              className="bg-[var(--bg-app)] border border-[var(--border-subtle)] rounded-[var(--radius-sm)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              <option value="duration_desc">Hours (High to Low)</option>
              <option value="duration_asc">Hours (Low to High)</option>
              <option value="name_asc">Name (A to Z)</option>
            </select>
          )}

          {subTab === 'weekly' && (
            <select
              value={weeklyUserId}
              onChange={(e) => {
                setWeeklyUserId(e.target.value)
                setOffset(0)
              }}
              aria-label="Filter weekly by employee"
              className="bg-[var(--bg-app)] border border-[var(--border-subtle)] rounded-[var(--radius-sm)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] ml-auto"
            >
              <option value="">All scoped employees</option>
              {directoryUsers.map((u) => (
                <option key={u.user_id} value={u.user_id}>
                  {u.user_name} ({u.user_email})
                </option>
              ))}
            </select>
          )}
          {subTab === 'apps' && (
            <Button
              variant="secondary"
              size="sm"
              className="ml-auto"
              onClick={handleOpenCategoriesModal}
            >
              <Tags className="w-3.5 h-3.5 mr-1.5" />
              App Categories
            </Button>
          )}
        </CardContent>
      </Card>

      {/* Error banner */}
      {error && (
        <div className="flex items-center gap-2 p-3 rounded-[var(--radius-md)] bg-[var(--danger-muted)] border border-[var(--danger-border)] text-xs text-[var(--danger-text)]">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Loading skeleton */}
      {loading && (
        <Card>
          <CardContent className="p-4 space-y-2">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
          </CardContent>
        </Card>
      )}

      {/* PRODUCTIVITY VIEW */}
      {!loading && !error && subTab === 'productivity' && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" /> Total Tracked Hours
                </div>
                <div className="text-lg font-semibold text-[var(--text-primary)] mt-1 tabular-nums">
                  {formatAnalyticsDuration(prodSummary.total_duration_ms)}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5" /> Total Overtime
                </div>
                <div className="text-lg font-semibold text-[var(--text-primary)] mt-1 tabular-nums">
                  {formatAnalyticsDuration(prodSummary.overtime_ms)}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
                  <BarChart3 className="w-3.5 h-3.5" /> Avg Activity Score (Informational)
                </div>
                <div className="text-lg font-semibold text-[var(--text-primary)] mt-1 tabular-nums">
                  {formatActivityScore(prodSummary.avg_activity_score)}
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                    <th className="py-2.5 px-4 font-medium">Employee</th>
                    <th className="py-2.5 px-4 font-medium text-right">Total Hours</th>
                    <th className="py-2.5 px-4 font-medium text-right">Entries</th>
                    <th className="py-2.5 px-4 font-medium text-right">Active Days</th>
                    <th className="py-2.5 px-4 font-medium text-right">Overtime</th>
                    <th className="py-2.5 px-4 font-medium text-right">
                      Activity Score (Informational)
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {prodItems.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-[var(--text-muted)]">
                        No productivity records match these filters.
                      </td>
                    </tr>
                  ) : (
                    prodItems.map((row) => (
                      <tr
                        key={row.user_id}
                        className="border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-hover)]/40"
                      >
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-[var(--text-primary)]">{row.user_name}</div>
                          <div className="text-[11px] text-[var(--text-muted)]">{row.user_email}</div>
                        </td>
                        <td className="py-2.5 px-4 text-right font-medium tabular-nums">
                          {formatAnalyticsDuration(row.total_duration_ms)}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums">{row.entries_count}</td>
                        <td className="py-2.5 px-4 text-right tabular-nums">{row.active_days}</td>
                        <td className="py-2.5 px-4 text-right tabular-nums">
                          {formatAnalyticsDuration(row.overtime_ms)}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums text-[var(--text-secondary)]">
                          {formatActivityScore(row.activity_score)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </>
      )}

      {/* WORKLOAD VIEW */}
      {!loading && !error && subTab === 'workload' && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)]">Overloaded (&gt;110%)</div>
                <div className="text-lg font-semibold text-[var(--danger-text)] mt-1 tabular-nums">
                  {workloadSummary.overloaded_count}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)]">Normal Workload</div>
                <div className="text-lg font-semibold text-[var(--text-primary)] mt-1 tabular-nums">
                  {workloadSummary.normal_count}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)]">Avg Utilization</div>
                <div className="text-lg font-semibold text-[var(--text-primary)] mt-1 tabular-nums">
                  {workloadSummary.avg_utilization}%
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                    <th className="py-2.5 px-4 font-medium">Employee</th>
                    <th className="py-2.5 px-4 font-medium text-right">Actual</th>
                    <th className="py-2.5 px-4 font-medium text-right">Expected (to today)</th>
                    <th className="py-2.5 px-4 font-medium w-44">Utilization</th>
                    <th className="py-2.5 px-4 font-medium text-right">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {workloadItems.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-[var(--text-muted)]">
                        No workload records match these filters.
                      </td>
                    </tr>
                  ) : (
                    workloadItems.map((row) => {
                      const meta = getWorkloadStatusMeta(row.status)
                      const barPct = Math.min(100, Math.max(0, row.utilization_pct))
                      return (
                        <tr
                          key={row.user_id}
                          className="border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-hover)]/40"
                        >
                          <td className="py-2.5 px-4">
                            <div className="font-medium text-[var(--text-primary)]">{row.user_name}</div>
                            <div className="text-[11px] text-[var(--text-muted)]">{row.user_email}</div>
                          </td>
                          <td className="py-2.5 px-4 text-right font-medium tabular-nums">
                            {formatAnalyticsDuration(row.total_duration_ms)}
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums text-[var(--text-secondary)]">
                            {formatAnalyticsDuration(row.expected_ms)}
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="flex items-center gap-2">
                              <div className="flex-1 h-2 rounded-full bg-[var(--bg-app)] overflow-hidden border border-[var(--border-subtle)]">
                                <div
                                  className={`h-full rounded-full ${
                                    row.status === 'overloaded'
                                      ? 'bg-[var(--danger-text)]'
                                      : 'bg-[var(--accent-primary)]'
                                  }`}
                                  style={{ width: `${barPct}%` }}
                                />
                              </div>
                              <span className="tabular-nums w-12 text-right font-medium">
                                {row.utilization_pct}%
                              </span>
                            </div>
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <Badge variant={meta.variant}>{meta.label}</Badge>
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </>
      )}

      {/* OVERTIME VIEW */}
      {!loading && !error && subTab === 'overtime' && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)]">Total Overtime</div>
                <div className="text-lg font-semibold text-[var(--text-primary)] mt-1 tabular-nums">
                  {formatAnalyticsDuration(overtimeSummary.total_overtime_ms)}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)]">Employees With Overtime</div>
                <div className="text-lg font-semibold text-[var(--text-primary)] mt-1 tabular-nums">
                  {overtimeSummary.users_with_overtime}
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                    <th className="py-2.5 px-4 font-medium">Employee</th>
                    <th className="py-2.5 px-4 font-medium text-right">Total Hours</th>
                    <th className="py-2.5 px-4 font-medium text-right">Regular Hours</th>
                    <th className="py-2.5 px-4 font-medium text-right">Overtime</th>
                    <th className="py-2.5 px-4 font-medium text-right">Overtime Days</th>
                  </tr>
                </thead>
                <tbody>
                  {overtimeItems.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-[var(--text-muted)]">
                        No overtime records match these filters.
                      </td>
                    </tr>
                  ) : (
                    overtimeItems.map((row) => (
                      <tr
                        key={row.user_id}
                        className="border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-hover)]/40"
                      >
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-[var(--text-primary)]">{row.user_name}</div>
                          <div className="text-[11px] text-[var(--text-muted)]">{row.user_email}</div>
                        </td>
                        <td className="py-2.5 px-4 text-right font-medium tabular-nums">
                          {formatAnalyticsDuration(row.total_duration_ms)}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums text-[var(--text-secondary)]">
                          {formatAnalyticsDuration(row.regular_ms)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-semibold tabular-nums text-[var(--warning-text)]">
                          {formatAnalyticsDuration(row.overtime_ms)}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums">{row.overtime_days}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </>
      )}

      {/* COMPARISON VIEW */}
      {!loading && !error && subTab === 'comparison' && (
        <div className="space-y-4">
          <Card>
            <CardContent className="p-3 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[var(--text-primary)] flex items-center gap-1.5">
                  <GitCompare className="w-3.5 h-3.5" /> Select 2 to 10 Employees to Compare
                </span>
                <span className="text-[var(--text-muted)]">
                  {selectedCompareUsers.length} of {MAX_COMPARE_USERS} selected
                </span>
              </div>

              {/* Selected removable chips (names kept in state across searches) */}
              {selectedCompareUsers.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {selectedCompareUsers.map((u) => (
                    <span
                      key={u.user_id}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[var(--radius-sm)] text-xs bg-[var(--accent-muted)] text-[var(--accent-text)] border border-[var(--accent-primary)]/40 font-medium"
                    >
                      <span>{u.user_name}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveCompareUser(u.user_id)}
                        aria-label={`Remove ${u.user_name}`}
                        className="p-0.5 rounded hover:bg-[var(--accent-primary)]/20 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent-primary)]"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              {/* Searchable dropdown picker */}
              <div ref={comparePickerRef} className="relative max-w-md">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={compareSearchInput}
                    disabled={isAtMaxCompare}
                    onFocus={() => {
                      if (!isAtMaxCompare) setCompareDropdownOpen(true)
                    }}
                    onClick={() => {
                      if (!isAtMaxCompare) setCompareDropdownOpen(true)
                    }}
                    onChange={(e) => {
                      setCompareSearchInput(e.target.value)
                      if (!compareDropdownOpen) setCompareDropdownOpen(true)
                    }}
                    onKeyDown={handleCompareKeyDown}
                    placeholder={
                      isAtMaxCompare
                        ? 'Maximum 10 employees selected'
                        : 'Search employee by name or email...'
                    }
                    aria-label="Search employees to compare"
                    aria-expanded={compareDropdownOpen}
                    role="combobox"
                    aria-autocomplete="list"
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-[var(--bg-app)] border border-[var(--border-subtle)] rounded-[var(--radius-sm)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)] disabled:opacity-50 disabled:cursor-not-allowed"
                  />
                </div>

                {compareDropdownOpen && (
                  <div
                    role="listbox"
                    aria-label="Employee search results"
                    className="absolute z-20 mt-1 w-full max-h-60 overflow-y-auto rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-lg py-1"
                  >
                    {compareSearching ? (
                      <div className="px-3 py-2 text-xs text-[var(--text-muted)]">
                        Searching employees...
                      </div>
                    ) : compareDropdownOptions.length === 0 ? (
                      <div className="px-3 py-2 text-xs text-[var(--text-muted)]">
                        No matching unselected employees.
                      </div>
                    ) : (
                      compareDropdownOptions.map((u, idx) => {
                        const highlighted = idx === compareHighlightIndex
                        return (
                          <button
                            key={u.user_id}
                            type="button"
                            role="option"
                            aria-selected={highlighted}
                            disabled={isAtMaxCompare}
                            onMouseEnter={() => setCompareHighlightIndex(idx)}
                            onClick={() => handleAddCompareUser(u)}
                            className={`w-full text-left px-3 py-1.5 text-xs flex items-center justify-between gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                              highlighted
                                ? 'bg-[var(--bg-hover)] text-[var(--text-primary)]'
                                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <span className="font-medium text-[var(--text-primary)] truncate">
                              {u.user_name}
                            </span>
                            <span className="text-[11px] text-[var(--text-muted)] truncate">
                              {u.user_email}
                            </span>
                          </button>
                        )
                      })
                    )}
                  </div>
                )}
              </div>

              {selectedCompareUsers.length < 2 && (
                <p className="text-xs text-[var(--warning-text)]">
                  Select at least 2 employees to run a comparison.
                </p>
              )}
            </CardContent>
          </Card>

          {compareIds.length >= 2 && (
            <Card>
              <CardContent className="p-0 overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                      <th className="py-2.5 px-4 font-medium">Employee</th>
                      <th className="py-2.5 px-4 font-medium w-44">Hours Comparison</th>
                      <th className="py-2.5 px-4 font-medium text-right">Overtime</th>
                      <th className="py-2.5 px-4 font-medium text-right">Days Present</th>
                      <th className="py-2.5 px-4 font-medium text-right">Late Days</th>
                      <th className="py-2.5 px-4 font-medium text-right">Absences</th>
                      <th className="py-2.5 px-4 font-medium text-right">
                        Activity Score (Informational)
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {compareUsers.map((u) => {
                      const pct = Math.round((u.total_duration_ms / maxCompareDuration) * 100)
                      return (
                        <tr
                          key={u.user_id}
                          className="border-b border-[var(--border-subtle)] last:border-b-0"
                        >
                          <td className="py-2.5 px-4">
                            <div className="font-medium text-[var(--text-primary)]">{u.user_name}</div>
                            <div className="text-[11px] text-[var(--text-muted)]">{u.user_email}</div>
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="flex items-center gap-2">
                              <div className="flex-1 h-2 rounded-full bg-[var(--bg-app)] overflow-hidden border border-[var(--border-subtle)]">
                                <div
                                  className="h-full rounded-full bg-[var(--accent-primary)]"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <span className="tabular-nums font-medium w-14 text-right">
                                {formatAnalyticsDuration(u.total_duration_ms)}
                              </span>
                            </div>
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums">
                            {formatAnalyticsDuration(u.overtime_ms)}
                          </td>
                          <td className="py-2.5 px-4 text-right tabular-nums">{u.days_present}</td>
                          <td className="py-2.5 px-4 text-right tabular-nums">{u.late_days}</td>
                          <td className="py-2.5 px-4 text-right tabular-nums">{u.absences}</td>
                          <td className="py-2.5 px-4 text-right tabular-nums text-[var(--text-secondary)]">
                            {formatActivityScore(u.activity_score)}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* WEEKLY VIEW */}
      {!loading && !error && subTab === 'weekly' && (
        <Card>
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                  <th className="py-2.5 px-4 font-medium">Week</th>
                  <th className="py-2.5 px-4 font-medium w-48">Total Hours</th>
                  <th className="py-2.5 px-4 font-medium text-right">Entries</th>
                  <th className="py-2.5 px-4 font-medium text-right">Active Employees</th>
                  <th className="py-2.5 px-4 font-medium text-right">
                    Activity Score (Informational)
                  </th>
                </tr>
              </thead>
              <tbody>
                {weeklyItems.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[var(--text-muted)]">
                      No weekly records for this range.
                    </td>
                  </tr>
                ) : (
                  weeklyItems.map((w) => {
                    const pct = Math.round((w.total_duration_ms / maxWeeklyDuration) * 100)
                    return (
                      <tr
                        key={w.week_start}
                        className="border-b border-[var(--border-subtle)] last:border-b-0"
                      >
                        <td className="py-2.5 px-4 font-medium text-[var(--text-primary)]">
                          <div className="flex items-center gap-2">
                            <span className="tabular-nums">
                              {w.week_start} – {w.week_end}
                            </span>
                            {w.partial && <Badge variant="warning">Partial</Badge>}
                          </div>
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="flex items-center gap-2">
                            <div className="flex-1 h-2 rounded-full bg-[var(--bg-app)] overflow-hidden border border-[var(--border-subtle)]">
                              <div
                                className="h-full rounded-full bg-[var(--accent-primary)]"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span className="tabular-nums font-medium w-14 text-right">
                              {formatAnalyticsDuration(w.total_duration_ms)}
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums">{w.entries_count}</td>
                        <td className="py-2.5 px-4 text-right tabular-nums">{w.active_users}</td>
                        <td className="py-2.5 px-4 text-right tabular-nums text-[var(--text-secondary)]">
                          {formatActivityScore(w.activity_score)}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {/* MONTHLY VIEW */}
      {!loading && !error && subTab === 'monthly' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)]">Total Hours</div>
                <div className="text-lg font-semibold text-[var(--text-primary)] mt-1 tabular-nums">
                  {formatAnalyticsDuration(monthlySummary.total_duration_ms)}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)]">Overtime</div>
                <div className="text-lg font-semibold text-[var(--text-primary)] mt-1 tabular-nums">
                  {formatAnalyticsDuration(monthlySummary.overtime_ms)}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)]">Days Present / Late</div>
                <div className="text-lg font-semibold text-[var(--text-primary)] mt-1 tabular-nums">
                  {monthlySummary.days_present} / {monthlySummary.late_days}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-3">
                <div className="text-[11px] text-[var(--text-muted)]">Absences</div>
                <div className="text-lg font-semibold text-[var(--text-primary)] mt-1 tabular-nums">
                  {monthlySummary.absences}
                </div>
              </CardContent>
            </Card>
          </div>

          {monthlyMonths.length > 0 && (
            <Card>
              <CardContent className="p-3 space-y-2">
                <div className="text-xs font-medium text-[var(--text-primary)] flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5" /> Monthly Trend Breakdown
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {monthlyMonths.map((m) => (
                    <div
                      key={m.month}
                      className="p-2.5 rounded-[var(--radius-sm)] bg-[var(--bg-app)] border border-[var(--border-subtle)] text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[var(--text-primary)]">{m.month}</span>
                        {m.partial && <Badge variant="warning">Partial</Badge>}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {m.from} – {m.to}
                      </div>
                      <div className="flex justify-between pt-1">
                        <span>Hours: {formatAnalyticsDuration(m.total_duration_ms)}</span>
                        <span>OT: {formatAnalyticsDuration(m.overtime_ms)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                    <th className="py-2.5 px-4 font-medium">Employee</th>
                    <th className="py-2.5 px-4 font-medium text-right">Total Hours</th>
                    <th className="py-2.5 px-4 font-medium text-right">Overtime</th>
                    <th className="py-2.5 px-4 font-medium text-right">Days Present</th>
                    <th className="py-2.5 px-4 font-medium text-right">Late Days</th>
                    <th className="py-2.5 px-4 font-medium text-right">Absences</th>
                  </tr>
                </thead>
                <tbody>
                  {monthlyItems.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-[var(--text-muted)]">
                        No monthly records match these filters.
                      </td>
                    </tr>
                  ) : (
                    monthlyItems.map((row) => (
                      <tr
                        key={row.user_id}
                        className="border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-hover)]/40"
                      >
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-[var(--text-primary)]">{row.user_name}</div>
                          <div className="text-[11px] text-[var(--text-muted)]">{row.user_email}</div>
                        </td>
                        <td className="py-2.5 px-4 text-right font-medium tabular-nums">
                          {formatAnalyticsDuration(row.total_duration_ms)}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums">
                          {formatAnalyticsDuration(row.overtime_ms)}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums">{row.days_present}</td>
                        <td className="py-2.5 px-4 text-right tabular-nums">{row.late_days}</td>
                        <td className="py-2.5 px-4 text-right tabular-nums">{row.absences}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Apps */}
      {!loading && !error && subTab === 'apps' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
            <span>{appsLabel}</span>
            <span>
              Unclassified time has no category rule yet and is tracked separately from Neutral.
            </span>
          </div>

          <Card>
            <CardContent className="p-0 overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                    <th className="py-2.5 px-4 font-medium">Employee</th>
                    <th className="py-2.5 px-4 font-medium text-right">Productive</th>
                    <th className="py-2.5 px-4 font-medium text-right">Neutral</th>
                    <th className="py-2.5 px-4 font-medium text-right">Unproductive</th>
                    <th className="py-2.5 px-4 font-medium text-right">Unclassified</th>
                    <th className="py-2.5 px-4 font-medium text-right">Total App Time</th>
                  </tr>
                </thead>
                <tbody>
                  {appsItems.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-[var(--text-muted)]">
                        No app activity records match these filters.
                      </td>
                    </tr>
                  ) : (
                    appsItems.map((row) => (
                      <tr
                        key={row.user_id}
                        className="border-b border-[var(--border-subtle)] last:border-b-0 hover:bg-[var(--bg-hover)]/40"
                      >
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-[var(--text-primary)]">{row.user_name}</div>
                          <div className="text-[11px] text-[var(--text-muted)]">{row.user_email}</div>
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums text-emerald-600 dark:text-emerald-400 font-medium">
                          {formatAnalyticsDuration(row.productive_ms)}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums text-[var(--text-secondary)]">
                          {formatAnalyticsDuration(row.neutral_ms)}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums text-rose-600 dark:text-rose-400">
                          {formatAnalyticsDuration(row.unproductive_ms)}
                        </td>
                        <td className="py-2.5 px-4 text-right tabular-nums">
                          {row.unclassified_ms > 0 ? (
                            <span className="inline-block px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 font-medium">
                              {formatAnalyticsDuration(row.unclassified_ms)}
                            </span>
                          ) : (
                            <span className="text-[var(--text-muted)]">0m</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right font-medium tabular-nums">
                          {formatAnalyticsDuration(row.total_segment_ms)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Anomalies */}
      {!loading && !error && subTab === 'anomalies' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
            <span>{anomaliesLabel}</span>
            <span>{anomaliesDisclaimer}</span>
          </div>

          {anomaliesItems.length === 0 ? (
            <Card>
              <CardContent className="py-8 text-center text-xs text-[var(--text-muted)]">
                No anomalies found for the users on this page.
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-2.5">
              {anomaliesItems.map((row) => {
                const key = `${row.user_id}|${row.date}|${row.anomaly_type}`
                const explained = explainResults[key]
                const explainErr = explainErrors[key]
                const isExplaining = explainingKey === key
                const isConfirming = confirmExplainKey === key
                return (
                  <Card key={key}>
                    <CardContent className="p-4 space-y-2.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium text-[var(--text-primary)]">
                              {row.user_name}
                            </span>
                            <span className="text-xs text-[var(--text-muted)]">
                              {row.user_email}
                            </span>
                            <Badge variant="default">{row.date}</Badge>
                            <Badge variant="warning">{row.anomaly_type.replace(/_/g, ' ')}</Badge>
                            <Badge variant={Math.abs(row.z_score) >= 3 ? 'danger' : 'warning'}>
                              z = {row.z_score}
                            </Badge>
                          </div>
                          <p className="text-xs text-[var(--text-secondary)]">{row.description}</p>
                        </div>

                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => handleExplainClick(row)}
                          disabled={isExplaining}
                        >
                          <Sparkles className="w-3.5 h-3.5 mr-1.5" />
                          {isExplaining ? 'Explaining…' : explained ? 'Re-Explain' : 'Explain'}
                        </Button>
                      </div>

                      {isConfirming && (
                        <div className="text-xs px-3 py-2 rounded-[var(--radius-sm)] bg-amber-500/10 text-amber-800 dark:text-amber-200 border border-amber-500/30 flex flex-wrap items-center justify-between gap-2">
                          <span>
                            Send anonymized aggregate numbers only (no name, email, or user ID) to
                            AI for an explanation?
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => setConfirmExplainKey(null)}
                            >
                              Cancel
                            </Button>
                            <Button
                              variant="primary"
                              size="sm"
                              onClick={() => {
                                sessionAnomalyExplainConsent = true
                                setAnomalyConsentGranted(true)
                                void runExplainAnomaly(row)
                              }}
                            >
                              Continue
                            </Button>
                          </div>
                        </div>
                      )}

                      {explainErr && (
                        <div className="text-xs px-3 py-2 rounded-[var(--radius-sm)] bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20 flex items-center gap-2">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>{explainErr}</span>
                        </div>
                      )}

                      {explained && (
                        <div className="p-3 rounded-[var(--radius-sm)] bg-[var(--bg-app)] border border-[var(--border-subtle)] space-y-1.5 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                            <span>
                              {explained.label} · {explained.disclaimer}
                            </span>
                            <span>
                              {explained.model}
                              {explained.cached ? ' (cached)' : ''}
                            </span>
                          </div>
                          <p className="text-[var(--text-primary)] leading-relaxed">
                            {explained.explanation}
                          </p>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* App Categories Modal */}
      <Modal
        open={categoriesModalOpen}
        onClose={() => {
          setConfirmAutoClassifyOpen(false)
          setCategoriesModalOpen(false)
        }}
        ariaLabel="App Categories"
        maxWidthClass="max-w-2xl"
      >
        <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-[var(--text-primary)]">
                App Categories
              </h3>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Suggested categories, not proof of productivity.
                {!isSuperAdmin && ' Only super admins can edit category rules.'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="primary"
                size="sm"
                onClick={() => setConfirmAutoClassifyOpen(true)}
                disabled={autoClassifying || categoriesLoading || confirmAutoClassifyOpen}
              >
                <Sparkles className="w-3.5 h-3.5 mr-1.5" />
                {autoClassifying ? 'Classifying…' : 'Auto-Classify New Apps'}
              </Button>
              <button
                type="button"
                onClick={() => {
                  setConfirmAutoClassifyOpen(false)
                  setCategoriesModalOpen(false)
                }}
                className="p-1.5 rounded-[var(--radius-sm)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                aria-label="Close app categories"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {confirmAutoClassifyOpen && (
            <div className="text-xs px-3 py-2.5 rounded-[var(--radius-sm)] bg-amber-500/10 text-amber-800 dark:text-amber-200 border border-amber-500/30 flex flex-wrap items-center justify-between gap-2">
              <span>
                New classification rules apply organization-wide and are visible to all admins.
                Continue?
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setConfirmAutoClassifyOpen(false)}
                  disabled={autoClassifying}
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => void handleAutoClassify()}
                  disabled={autoClassifying}
                >
                  Confirm Auto-Classify
                </Button>
              </div>
            </div>
          )}

          {autoClassifyNote && (
            <div className="text-xs px-3 py-2 rounded-[var(--radius-sm)] bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
              {autoClassifyNote}
            </div>
          )}

          {categoriesError && (
            <div className="text-xs px-3 py-2 rounded-[var(--radius-sm)] bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20 flex items-center gap-2">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{categoriesError}</span>
            </div>
          )}

          <div className="max-h-96 overflow-y-auto border border-[var(--border-subtle)] rounded-[var(--radius-sm)]">
            {categoriesLoading ? (
              <div className="p-4 space-y-2">
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
              </div>
            ) : categoriesItems.length === 0 ? (
              <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                No applications recorded in the last 90 days.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)] bg-[var(--bg-app)]">
                    <th className="py-2 px-3 font-medium">Application</th>
                    <th className="py-2 px-3 font-medium text-right">Total Time</th>
                    <th className="py-2 px-3 font-medium text-right">Category</th>
                  </tr>
                </thead>
                <tbody>
                  {categoriesItems.map((item) => (
                    <tr
                      key={item.normalized_app}
                      className="border-b border-[var(--border-subtle)] last:border-b-0"
                    >
                      <td className="py-2 px-3">
                        <div className="font-medium text-[var(--text-primary)]">{item.app_name}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {item.normalized_app}
                        </div>
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums text-[var(--text-secondary)]">
                        {formatAnalyticsDuration(item.total_ms)}
                      </td>
                      <td className="py-2 px-3 text-right">
                        {isSuperAdmin ? (
                          <select
                            value={item.category ?? ''}
                            disabled={savingAppName === item.normalized_app}
                            aria-label={`Category for ${item.app_name}`}
                            onChange={(e) => {
                              const val = e.target.value as ActivityCategory | ''
                              if (val) {
                                void handleCategoryChange(item.normalized_app, val)
                              }
                            }}
                            className="bg-[var(--bg-app)] border border-[var(--border-subtle)] rounded-[var(--radius-sm)] px-2 py-1 text-xs text-[var(--text-primary)]"
                          >
                            {item.category === null && (
                              <option value="" disabled>
                                Unclassified
                              </option>
                            )}
                            <option value="productive">Productive</option>
                            <option value="neutral">Neutral</option>
                            <option value="unproductive">Unproductive</option>
                          </select>
                        ) : item.category === null ? (
                          <Badge variant="warning">Unclassified</Badge>
                        ) : (
                          <Badge
                            variant={
                              item.category === 'productive'
                                ? 'success'
                                : item.category === 'unproductive'
                                  ? 'danger'
                                  : 'default'
                            }
                          >
                            {item.category}
                          </Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </Modal>

      {/* Pagination for paged tabs */}
      {!loading && !error && subTab !== 'comparison' && activeTotal > 0 && (
        <Pagination
          total={activeTotal}
          offset={offset}
          onPageChange={setOffset}
        />
      )}
    </div>
  )
}
