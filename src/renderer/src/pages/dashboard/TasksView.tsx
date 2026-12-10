import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, AlertTriangle, CheckCircle2, Clock, Edit3, Plus, Trash2, X } from 'lucide-react'
import {
  AuthStatus,
  Project,
  Task,
  TaskReportRow,
  TaskReportTotals,
  TaskSession,
  TaskStatus,
  TeamUser
} from '../../../../preload'
import { clampOffsetAfterRemoval, PAGE_SIZE, paginateArray } from '../../../../shared/paginationUtils'
import { formatTaskDuration } from '../../../../shared/taskUtils'
import { TaskStatusBadge } from '../../components/TaskStatusBadge'
import { Button } from '../../components/ui/Button'
import { Card, CardContent } from '../../components/ui/Card'
import { Modal } from '../../components/ui/Modal'
import { Pagination } from '../../components/ui/Pagination'
import { Skeleton } from '../../components/ui/Skeleton'
import { useToast } from '../../components/ui/Toast'
import { CreateTaskModal } from './CreateTaskModal'
import { EditTaskModal } from './EditTaskModal'

interface TasksViewProps {
  authStatus: AuthStatus
}

type TasksSubTab = 'list' | 'report'
type StatusFilter = 'all' | TaskStatus
type ReportSort = 'variance_desc' | 'variance_asc' | 'variance_pct_desc' | 'actual_desc' | 'updated_desc'

function formatVarianceSigned(seconds: number): string {
  const sign = seconds > 0 ? '+' : seconds < 0 ? '-' : ''
  return `${sign}${formatTaskDuration(Math.abs(seconds))}`
}

export function TasksView({ authStatus }: TasksViewProps): React.JSX.Element {
  const { showToast } = useToast()
  const isReadOnly = authStatus.user?.role === 'manager'

  const [subTab, setSubTab] = useState<TasksSubTab>('list')
  const [projects, setProjects] = useState<Project[]>([])
  const [users, setUsers] = useState<TeamUser[]>([])

  // Task list state
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [projectFilter, setProjectFilter] = useState('')
  const [assigneeFilter, setAssigneeFilter] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [offset, setOffset] = useState(0)
  const [tasks, setTasks] = useState<Task[]>([])
  const [totalTasks, setTotalTasks] = useState(0)
  const [hasLoadedList, setHasLoadedList] = useState(false)
  const [loadingList, setLoadingList] = useState(true)
  const [listError, setListError] = useState<string | null>(null)
  const listReqRef = useRef(0)

  // Modals
  const [createOpen, setCreateOpen] = useState(false)
  const [editingTask, setEditingTask] = useState<Task | null>(null)
  const [deletingTask, setDeletingTask] = useState<Task | null>(null)
  const [deletingBusy, setDeletingBusy] = useState(false)
  const [sessionsTask, setSessionsTask] = useState<Task | null>(null)
  const [taskSessions, setTaskSessions] = useState<TaskSession[]>([])
  const [sessionsOffset, setSessionsOffset] = useState(0)
  const [loadingSessions, setLoadingSessions] = useState(false)
  const [sessionsError, setSessionsError] = useState<string | null>(null)
  const sessionsReqRef = useRef(0)

  // Report state
  const [reportSort, setReportSort] = useState<ReportSort>('variance_desc')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [reportRows, setReportRows] = useState<TaskReportRow[]>([])
  const [reportOffset, setReportOffset] = useState(0)
  const [reportTotals, setReportTotals] = useState<TaskReportTotals>({
    total_tasks: 0,
    total_estimated_seconds: 0,
    total_actual_seconds: 0,
    over_estimate_count: 0,
    unassigned_seconds: 0
  })
  const [hasLoadedReport, setHasLoadedReport] = useState(false)
  const [loadingReport, setLoadingReport] = useState(false)
  const [reportError, setReportError] = useState<string | null>(null)
  const reportReqRef = useRef(0)

  useEffect(() => {
    void window.api.projects.getAll().then((p) => setProjects(p)).catch(() => {})
    if (!isReadOnly) {
      void window.api.users
        .list()
        .then((res) => {
          if (res.ok) {
            setUsers(res.data.filter((u) => u.role === 'user'))
          }
        })
        .catch(() => {})
    }
  }, [isReadOnly])

  const loadTasksList = useCallback(async (): Promise<void> => {
    const reqId = ++listReqRef.current
    setLoadingList(true)
    setListError(null)
    try {
      const res = await window.api.tasks.adminList({
        status: statusFilter === 'all' ? undefined : statusFilter,
        project_id: projectFilter || undefined,
        assignee_id: assigneeFilter || undefined,
        q: searchQuery.trim() || undefined,
        limit: PAGE_SIZE,
        offset
      })
      if (reqId !== listReqRef.current) return
      const nextOffset = clampOffsetAfterRemoval(res.total, PAGE_SIZE, offset)
      if (nextOffset !== offset) {
        setOffset(nextOffset)
        return
      }
      setTasks(res.items)
      setTotalTasks(res.total)
      setHasLoadedList(true)
    } catch (err) {
      if (reqId !== listReqRef.current) return
      const msg = err instanceof Error ? err.message : 'Failed to load tasks'
      setListError(msg)
      showToast(msg, 'error')
    } finally {
      if (reqId === listReqRef.current) {
        setLoadingList(false)
      }
    }
  }, [statusFilter, projectFilter, assigneeFilter, searchQuery, offset, showToast])

  const loadReport = useCallback(async (): Promise<void> => {
    const reqId = ++reportReqRef.current
    setLoadingReport(true)
    setReportError(null)
    try {
      const res = await window.api.tasks.adminReport({
        status: statusFilter === 'all' ? undefined : statusFilter,
        project_id: projectFilter || undefined,
        assignee_id: assigneeFilter || undefined,
        from: fromDate || undefined,
        to: toDate || undefined,
        sort: reportSort
      })
      if (reqId !== reportReqRef.current) return
      setReportRows(res.items)
      setReportTotals(res.totals)
      setHasLoadedReport(true)
    } catch (err) {
      if (reqId !== reportReqRef.current) return
      const msg = err instanceof Error ? err.message : 'Failed to load task report'
      setReportError(msg)
      showToast(msg, 'error')
    } finally {
      if (reqId === reportReqRef.current) {
        setLoadingReport(false)
      }
    }
  }, [statusFilter, projectFilter, assigneeFilter, fromDate, toDate, reportSort, showToast])

  useEffect(() => {
    if (subTab === 'list') {
      void loadTasksList()
    } else {
      void loadReport()
    }
  }, [subTab, loadTasksList, loadReport])

  const handleAdminStatusChange = async (task: Task, nextStatus: TaskStatus): Promise<void> => {
    try {
      await window.api.tasks.setStatus(task.id, nextStatus)
      showToast(`Updated "${task.title}" to ${nextStatus.replace('_', ' ')}`, 'success')
      void loadTasksList()
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update status', 'error')
    }
  }

  const handleConfirmDelete = async (): Promise<void> => {
    if (!deletingTask || deletingBusy) return
    setDeletingBusy(true)
    try {
      await window.api.tasks.adminDelete(deletingTask.id)
      showToast(`Deleted task "${deletingTask.title}"`, 'success')
      setDeletingTask(null)
      void loadTasksList()
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete task', 'error')
    } finally {
      setDeletingBusy(false)
    }
  }

  const openSessionsModal = useCallback(
    async (task: Task): Promise<void> => {
      const reqId = ++sessionsReqRef.current
      setSessionsTask(task)
      setTaskSessions([])
      setSessionsOffset(0)
      setSessionsError(null)
      setLoadingSessions(true)
      try {
        const res = await window.api.tasks.adminSessions(task.id)
        if (reqId !== sessionsReqRef.current) return
        setTaskSessions(res.items)
      } catch (err) {
        if (reqId !== sessionsReqRef.current) return
        const msg = err instanceof Error ? err.message : 'Failed to load task sessions'
        setSessionsError(msg)
        showToast(msg, 'error')
      } finally {
        if (reqId === sessionsReqRef.current) {
          setLoadingSessions(false)
        }
      }
    },
    [showToast]
  )

  const pagedReportRows = useMemo(
    () => paginateArray(reportRows, PAGE_SIZE, reportOffset),
    [reportRows, reportOffset]
  )
  const pagedSessions = useMemo(
    () => paginateArray(taskSessions, PAGE_SIZE, sessionsOffset),
    [taskSessions, sessionsOffset]
  )

  const controlClass =
    'rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]'

  const hasActiveFilters =
    statusFilter !== 'all' ||
    projectFilter !== '' ||
    assigneeFilter !== '' ||
    searchQuery.trim() !== ''

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-app)] p-0.5">
          <button
            type="button"
            onClick={() => setSubTab('list')}
            className={`px-3 py-1.5 rounded-[6px] text-xs font-medium cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
              subTab === 'list'
                ? 'bg-[var(--accent-primary)] text-white'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Task Management
          </button>
          <button
            type="button"
            onClick={() => setSubTab('report')}
            className={`px-3 py-1.5 rounded-[6px] text-xs font-medium cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
              subTab === 'report'
                ? 'bg-[var(--accent-primary)] text-white'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Estimate vs Actual Report
          </button>
        </div>

        <div className="flex items-center gap-2">
          {!isReadOnly && (
            <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="w-3.5 h-3.5 mr-1.5" />
              Create Task
            </Button>
          )}
        </div>
      </div>

      {/* Shared Filters */}
      <Card>
        <CardContent className="pt-4 p-3.5 flex flex-wrap items-center gap-2.5">
          <div className="flex items-center rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-app)] p-0.5">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'pending', label: 'Pending' },
                { id: 'in_progress', label: 'In Progress' },
                { id: 'completed', label: 'Completed' }
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setStatusFilter(s.id)
                  setOffset(0)
                  setReportOffset(0)
                }}
                className={`px-2.5 py-1 rounded-[6px] text-xs font-medium cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                  statusFilter === s.id
                    ? 'bg-[var(--accent-primary)] text-white'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          <select
            value={projectFilter}
            onChange={(e) => {
              setProjectFilter(e.target.value)
              setOffset(0)
              setReportOffset(0)
            }}
            aria-label="Filter by project"
            className={controlClass}
          >
            <option value="">All Projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          {users.length > 0 && (
            <select
              value={assigneeFilter}
              onChange={(e) => {
                setAssigneeFilter(e.target.value)
                setOffset(0)
                setReportOffset(0)
              }}
              aria-label="Filter by employee"
              className={controlClass}
            >
              <option value="">All Employees</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          )}

          {subTab === 'list' ? (
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value)
                setOffset(0)
              }}
              placeholder="Search title or description..."
              aria-label="Search tasks"
              className={`flex-1 min-w-[180px] ${controlClass}`}
            />
          ) : (
            <>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => {
                  setFromDate(e.target.value)
                  setReportOffset(0)
                }}
                aria-label="Report start date"
                className={controlClass}
              />
              <input
                type="date"
                value={toDate}
                onChange={(e) => {
                  setToDate(e.target.value)
                  setReportOffset(0)
                }}
                aria-label="Report end date"
                className={controlClass}
              />
              <select
                value={reportSort}
                onChange={(e) => {
                  setReportSort(e.target.value as ReportSort)
                  setReportOffset(0)
                }}
                aria-label="Sort report"
                className={controlClass}
              >
                <option value="variance_desc">Highest Overrun First</option>
                <option value="variance_asc">Lowest Variance First</option>
                <option value="variance_pct_desc">Highest % Variance</option>
                <option value="actual_desc">Most Time Spent</option>
                <option value="updated_desc">Recently Updated</option>
              </select>
            </>
          )}
        </CardContent>
      </Card>

      {subTab === 'list' ? (
        <>
          {listError && (
            <div className="px-4 py-3 rounded-[var(--radius-md)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-[var(--text-primary)] flex flex-wrap items-center justify-between gap-3 text-sm">
              <div className="flex items-center gap-2.5">
                <AlertCircle className="w-4 h-4 text-[var(--color-danger)] shrink-0" />
                <span>{listError}</span>
              </div>
              <Button variant="secondary" size="sm" onClick={() => void loadTasksList()}>
                Retry
              </Button>
            </div>
          )}

          <Card>
            <CardContent className="p-0">
              {loadingList && hasLoadedList && (
                <div
                  aria-label="Refreshing tasks"
                  className="h-0.5 w-full bg-[var(--accent-primary)]/20 overflow-hidden"
                >
                  <div className="h-full w-1/3 bg-[var(--accent-primary)] animate-pulse" />
                </div>
              )}
              {loadingList && !hasLoadedList ? (
                <div className="p-4 space-y-2">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ) : tasks.length === 0 ? (
                <div className="py-10 text-center text-sm text-[var(--text-secondary)]">
                  {hasActiveFilters ? 'No tasks in this tab.' : 'No tasks created yet.'}
                </div>
              ) : (
                <div className={`overflow-x-auto transition-opacity ${loadingList ? 'opacity-65' : ''}`}>
                  <table className="w-full text-left text-sm">
                    <thead className="text-[11px] uppercase tracking-wider border-b border-[var(--border-subtle)] bg-[var(--bg-app)]/40 text-[var(--text-muted)]">
                      <tr>
                        <th className="px-4 py-3 font-medium">Task</th>
                        <th className="px-4 py-3 font-medium">Project</th>
                        <th className="px-4 py-3 font-medium">Assignee</th>
                        <th className="px-4 py-3 font-medium whitespace-nowrap">Status</th>
                        <th className="px-4 py-3 font-medium text-right whitespace-nowrap">Estimate</th>
                        <th className="px-4 py-3 font-medium text-right whitespace-nowrap">Actual</th>
                        <th className="px-4 py-3 font-medium text-right whitespace-nowrap">
                          {isReadOnly ? 'Sessions' : 'Actions'}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {tasks.map((task) => {
                        const over =
                          task.estimated_seconds > 0 && task.actual_seconds > task.estimated_seconds
                        return (
                          <tr key={task.id} className="hover:bg-[var(--bg-row-hover)]">
                            <td className="px-4 py-3 max-w-[260px]">
                              <button
                                type="button"
                                onClick={() => void openSessionsModal(task)}
                                title={task.title}
                                className="font-medium text-[var(--text-primary)] hover:text-[var(--accent-text)] truncate block max-w-full text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] rounded"
                              >
                                {task.title}
                              </button>
                              {task.description && (
                                <div
                                  className="text-xs text-[var(--text-secondary)] truncate"
                                  title={task.description}
                                >
                                  {task.description}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 text-[var(--text-secondary)] whitespace-nowrap">
                              {task.project_name}
                            </td>
                            <td className="px-4 py-3 text-[var(--text-secondary)] whitespace-nowrap">
                              {task.assignee_name || task.assignee_email}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <TaskStatusBadge status={task.status} />
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums text-[var(--text-secondary)] whitespace-nowrap">
                              {formatTaskDuration(task.estimated_seconds, { emptyAsDash: true })}
                            </td>
                            <td
                              className={`px-4 py-3 text-right tabular-nums font-medium whitespace-nowrap ${
                                over ? 'text-[var(--color-danger)]' : 'text-[var(--text-primary)]'
                              }`}
                            >
                              {formatTaskDuration(task.actual_seconds)}
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  title="View Sessions"
                                  aria-label={`View sessions for ${task.title}`}
                                  onClick={() => void openSessionsModal(task)}
                                >
                                  <Clock className="w-3.5 h-3.5" />
                                </Button>
                                {!isReadOnly && (
                                  <>
                                    {task.status !== 'completed' && (
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        title="Mark Completed"
                                        aria-label={`Mark ${task.title} completed`}
                                        onClick={() => void handleAdminStatusChange(task, 'completed')}
                                      >
                                        <CheckCircle2 className="w-3.5 h-3.5 text-[var(--color-success)]" />
                                      </Button>
                                    )}
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      title="Edit Task"
                                      aria-label={`Edit ${task.title}`}
                                      onClick={() => setEditingTask(task)}
                                    >
                                      <Edit3 className="w-3.5 h-3.5" />
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      title="Delete Task"
                                      aria-label={`Delete ${task.title}`}
                                      onClick={() => setDeletingTask(task)}
                                    >
                                      <Trash2 className="w-3.5 h-3.5 text-[var(--color-danger)]" />
                                    </Button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <Pagination
                total={totalTasks}
                limit={PAGE_SIZE}
                offset={offset}
                disabled={loadingList}
                onPageChange={(nextOffset) => setOffset(nextOffset)}
              />
            </CardContent>
          </Card>
        </>
      ) : (
        <div className="space-y-4">
          {reportError && (
            <div className="px-4 py-3 rounded-[var(--radius-md)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-[var(--text-primary)] flex flex-wrap items-center justify-between gap-3 text-sm">
              <div className="flex items-center gap-2.5">
                <AlertCircle className="w-4 h-4 text-[var(--color-danger)] shrink-0" />
                <span>{reportError}</span>
              </div>
              <Button variant="secondary" size="sm" onClick={() => void loadReport()}>
                Retry
              </Button>
            </div>
          )}

          {/* Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
            <Card>
              <CardContent className="pt-4 p-3.5">
                <div className="text-[11px] text-[var(--text-secondary)]">Total Tasks</div>
                <div className="text-lg font-semibold text-[var(--text-primary)] tabular-nums">
                  {reportTotals.total_tasks}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-4 p-3.5">
                <div className="text-[11px] text-[var(--text-secondary)]">Total Estimated</div>
                <div className="text-lg font-semibold text-[var(--text-primary)] tabular-nums">
                  {formatTaskDuration(reportTotals.total_estimated_seconds)}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-4 p-3.5">
                <div className="text-[11px] text-[var(--text-secondary)]">Total Active</div>
                <div className="text-lg font-semibold text-[var(--text-primary)] tabular-nums">
                  {formatTaskDuration(reportTotals.total_actual_seconds)}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-4 p-3.5">
                <div className="text-[11px] text-[var(--text-secondary)]">Unassigned Time</div>
                <div className="text-lg font-semibold text-[var(--text-primary)] tabular-nums">
                  {formatTaskDuration(reportTotals.unassigned_seconds)}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-4 p-3.5">
                <div className="text-[11px] text-[var(--text-secondary)]">Over Estimate</div>
                <div className="text-lg font-semibold text-[var(--color-danger)] tabular-nums">
                  {reportTotals.over_estimate_count}
                </div>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardContent className="p-0">
              {loadingReport && hasLoadedReport && (
                <div
                  aria-label="Refreshing report"
                  className="h-0.5 w-full bg-[var(--accent-primary)]/20 overflow-hidden"
                >
                  <div className="h-full w-1/3 bg-[var(--accent-primary)] animate-pulse" />
                </div>
              )}
              {loadingReport && !hasLoadedReport ? (
                <div className="p-4 space-y-2">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ) : reportRows.length === 0 ? (
                <div className="py-10 text-center text-sm text-[var(--text-secondary)]">
                  No report rows match these filters.
                </div>
              ) : (
                <div className={`overflow-x-auto transition-opacity ${loadingReport ? 'opacity-65' : ''}`}>
                  <table className="w-full text-left text-sm">
                    <thead className="text-[11px] uppercase tracking-wider border-b border-[var(--border-subtle)] bg-[var(--bg-app)]/40 text-[var(--text-muted)]">
                      <tr>
                        <th className="px-4 py-3 font-medium">Task</th>
                        <th className="px-4 py-3 font-medium">Project</th>
                        <th className="px-4 py-3 font-medium">Assignee</th>
                        <th className="px-4 py-3 font-medium whitespace-nowrap">Status</th>
                        <th className="px-4 py-3 font-medium text-right whitespace-nowrap">Estimate</th>
                        <th className="px-4 py-3 font-medium text-right whitespace-nowrap">Active</th>
                        <th className="px-4 py-3 font-medium text-right whitespace-nowrap">Elapsed</th>
                        <th className="px-4 py-3 font-medium text-right whitespace-nowrap">Sessions</th>
                        <th className="px-4 py-3 font-medium text-right whitespace-nowrap">Variance</th>
                        <th className="px-4 py-3 font-medium w-32 whitespace-nowrap">Usage</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {pagedReportRows.map((row) => {
                        const hasEst = row.estimated_seconds > 0
                        const activeSec = row.active_seconds ?? row.actual_seconds
                        const barPct = hasEst
                          ? Math.min(100, Math.round((activeSec / row.estimated_seconds) * 100))
                          : 0
                        return (
                          <tr
                            key={row.id}
                            className={
                              row.over_estimate
                                ? 'bg-[var(--color-danger-bg)]/40 hover:bg-[var(--color-danger-bg)]/60'
                                : 'hover:bg-[var(--bg-row-hover)]'
                            }
                          >
                            <td className="px-4 py-3 font-medium text-[var(--text-primary)]">
                              <button
                                type="button"
                                onClick={() => void openSessionsModal(row)}
                                title={row.title}
                                className="flex items-center gap-1.5 hover:text-[var(--accent-text)] cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] rounded"
                              >
                                {row.over_estimate && (
                                  <AlertTriangle className="w-3.5 h-3.5 text-[var(--color-danger)] shrink-0" />
                                )}
                                <span className="truncate max-w-[200px]">{row.title}</span>
                              </button>
                            </td>
                            <td className="px-4 py-3 text-[var(--text-secondary)] whitespace-nowrap">
                              {row.project_name}
                            </td>
                            <td className="px-4 py-3 text-[var(--text-secondary)] whitespace-nowrap">
                              {row.assignee_name}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <TaskStatusBadge status={row.status} />
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums text-[var(--text-secondary)] whitespace-nowrap">
                              {formatTaskDuration(row.estimated_seconds, { emptyAsDash: true })}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums text-[var(--text-primary)] whitespace-nowrap">
                              {formatTaskDuration(activeSec)}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums text-[var(--text-secondary)] whitespace-nowrap">
                              {row.elapsed_seconds > 0 ? formatTaskDuration(row.elapsed_seconds) : '—'}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums text-[var(--text-secondary)] whitespace-nowrap">
                              {row.sessions_count}
                            </td>
                            <td
                              className={`px-4 py-3 text-right tabular-nums font-semibold whitespace-nowrap ${
                                row.over_estimate
                                  ? 'text-[var(--color-danger)]'
                                  : hasEst
                                    ? 'text-[var(--color-success)]'
                                    : 'text-[var(--text-secondary)]'
                              }`}
                            >
                              {hasEst
                                ? `${formatVarianceSigned(row.variance_seconds)} (${row.variance_pct! >= 0 ? '+' : ''}${row.variance_pct}%)`
                                : '—'}
                            </td>
                            <td className="px-4 py-3">
                              {hasEst ? (
                                <div className="h-1.5 w-full rounded-full bg-[var(--bg-hover)] overflow-hidden">
                                  <div
                                    className={`h-full rounded-full ${
                                      row.over_estimate
                                        ? 'bg-[var(--color-danger)]'
                                        : 'bg-[var(--color-success)]'
                                    }`}
                                    style={{ width: `${barPct}%` }}
                                  />
                                </div>
                              ) : (
                                <span className="text-[var(--text-secondary)]">—</span>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              <Pagination
                total={reportRows.length}
                limit={PAGE_SIZE}
                offset={reportOffset}
                disabled={loadingReport}
                onPageChange={(nextOffset) => setReportOffset(nextOffset)}
              />
            </CardContent>
          </Card>
        </div>
      )}

      <CreateTaskModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={() => {
          showToast('Task created', 'success')
          void loadTasksList()
        }}
      />

      <EditTaskModal
        task={editingTask}
        onClose={() => setEditingTask(null)}
        onUpdated={() => {
          showToast('Task updated', 'success')
          void loadTasksList()
        }}
      />

      <Modal
        open={Boolean(deletingTask)}
        onClose={() => {
          if (!deletingBusy) setDeletingTask(null)
        }}
        ariaLabel="Delete Task"
        maxWidthClass="max-w-md"
      >
        <div className="p-5 space-y-4 max-h-[85vh] overflow-y-auto">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Delete Task</h2>
            <button
              type="button"
              onClick={() => setDeletingTask(null)}
              disabled={deletingBusy}
              aria-label="Close modal"
              className="p-1 rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-sm text-[var(--text-secondary)]">
            Delete <strong className="text-[var(--text-primary)]">{deletingTask?.title}</strong>? Existing tracked time entries will be preserved.
          </p>
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setDeletingTask(null)}
              disabled={deletingBusy}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => void handleConfirmDelete()}
              disabled={deletingBusy}
            >
              {deletingBusy ? 'Deleting…' : 'Delete'}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(sessionsTask)}
        onClose={() => setSessionsTask(null)}
        ariaLabel="Task Sessions"
        maxWidthClass="max-w-lg"
      >
        <div className="p-5 space-y-4 max-h-[85vh] overflow-y-auto">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-[var(--text-primary)]">Task Sessions</h2>
              <p
                className="text-xs text-[var(--text-secondary)] truncate"
                title={sessionsTask?.title}
              >
                {sessionsTask?.title}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSessionsTask(null)}
              aria-label="Close modal"
              className="p-1 rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {sessionsError && (
            <div className="px-3 py-2 rounded-[var(--radius-sm)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-[var(--text-primary)] flex items-center justify-between gap-2 text-xs">
              <span>{sessionsError}</span>
              {sessionsTask && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void openSessionsModal(sessionsTask)}
                >
                  Retry
                </Button>
              )}
            </div>
          )}

          {loadingSessions ? (
            <div className="space-y-2">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          ) : taskSessions.length === 0 ? (
            <p className="text-sm text-[var(--text-secondary)] py-4 text-center">
              No synced sessions recorded for this task yet.
            </p>
          ) : (
            <>
              <div className="max-h-72 overflow-y-auto divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-[var(--radius-sm)]">
                {pagedSessions.map((s) => {
                  const start = new Date(s.started_at)
                  const end = new Date(s.ended_at)
                  const dateStr = start.toLocaleDateString()
                  const timeRange = `${start.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} – ${end.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                  return (
                    <div
                      key={s.id}
                      className="px-3 py-2 flex items-center justify-between text-xs gap-3"
                    >
                      <div>
                        <div className="text-[var(--text-primary)] font-medium tabular-nums">
                          {timeRange}
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)]">{dateStr}</div>
                      </div>
                      <span className="font-semibold text-[var(--text-primary)] tabular-nums whitespace-nowrap">
                        {formatTaskDuration(s.active_seconds)}
                      </span>
                    </div>
                  )
                })}
              </div>
              <Pagination
                total={taskSessions.length}
                limit={PAGE_SIZE}
                offset={sessionsOffset}
                onPageChange={(nextOffset) => setSessionsOffset(nextOffset)}
              />
            </>
          )}
          <div className="flex justify-end">
            <Button variant="secondary" size="sm" onClick={() => setSessionsTask(null)}>
              Close
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
