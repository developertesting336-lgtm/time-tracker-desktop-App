import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, Clock, Play, RefreshCw, Square, X } from 'lucide-react'
import { ActiveTaskSession, Task, TaskStatus, TimeEntry, TimerState } from '../../../preload'
import { clampOffsetAfterRemoval, PAGE_SIZE, paginateArray } from '../../../shared/paginationUtils'
import { formatTaskDuration } from '../../../shared/taskUtils'
import { TaskStatusBadge } from '../components/TaskStatusBadge'
import { Button } from '../components/ui/Button'
import { Card, CardContent } from '../components/ui/Card'
import { Modal } from '../components/ui/Modal'
import { Pagination } from '../components/ui/Pagination'
import { Skeleton } from '../components/ui/Skeleton'
import { useToast } from '../components/ui/Toast'

interface MyTasksPageProps {
  timerState: TimerState
  todayEntries?: TimeEntry[]
}

type TaskFilterTab = 'all' | TaskStatus

function formatSecondsCompact(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(safe / 3600)
  const m = Math.floor((safe % 3600) / 60)
  const s = safe % 60
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`
  if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`
  return `${s}s`
}

export function MyTasksPage({ timerState }: MyTasksPageProps): React.JSX.Element {
  const { showToast } = useToast()
  const [tasks, setTasks] = useState<Task[]>([])
  const [activeSession, setActiveSession] = useState<ActiveTaskSession | null>(null)
  const [hasLoaded, setHasLoaded] = useState(false)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<TaskFilterTab>('all')
  const [offset, setOffset] = useState(0)
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null)
  const [confirmCompleteTask, setConfirmCompleteTask] = useState<Task | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [tasksSnapshotAt, setTasksSnapshotAt] = useState(() => Date.now())
  const loadReqRef = useRef(0)

  // Live 1s ticker while project timer is running & a task session is open
  useEffect(() => {
    if (timerState.status !== 'running' || !activeSession) return
    setNowMs(Date.now())
    const id = setInterval(() => setNowMs(Date.now()), 1000)
    return () => clearInterval(id)
  }, [timerState.status, activeSession])

  const loadTasks = useCallback(
    async (forceRefresh: boolean): Promise<void> => {
      const reqId = ++loadReqRef.current
      if (forceRefresh) setRefreshing(true)
      setError(null)
      try {
        const [items, session] = await Promise.all([
          forceRefresh ? window.api.tasks.refresh() : window.api.tasks.getMine(),
          window.api.tasks.getActiveSession()
        ])
        if (reqId !== loadReqRef.current) return
        setTasks(items)
        setTasksSnapshotAt(Date.now())
        setActiveSession(session)
        setHasLoaded(true)
      } catch (err) {
        if (reqId !== loadReqRef.current) return
        const msg = err instanceof Error ? err.message : 'Failed to load tasks'
        setError(msg)
        showToast(msg, 'error')
      } finally {
        if (reqId === loadReqRef.current) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [showToast]
  )

  useEffect(() => {
    void loadTasks(true)
    const unsubTasks = window.api.tasks.onChanged((updated) => {
      setTasks(updated)
      setTasksSnapshotAt(Date.now())
    })
    const unsubSession = window.api.tasks.onSessionChanged((evt) => {
      setActiveSession(evt.session)
      if (evt.autoClosedReason === 'idle_paused') {
        showToast('Task session closed because the timer paused for inactivity.', 'info')
      } else if (evt.autoClosedReason === 'paused') {
        showToast('Task session closed because the project timer was paused.', 'info')
      } else if (evt.autoClosedReason === 'stopped') {
        showToast('Task session closed because the project timer was stopped.', 'info')
      } else if (evt.autoClosedReason === 'unavailable') {
        showToast('Task session closed because the task was completed or reassigned.', 'info')
      }
    })
    return () => {
      unsubTasks()
      unsubSession()
    }
  }, [loadTasks, showToast])

  const liveSessionSeconds = useMemo(() => {
    if (!activeSession) return 0
    return Math.max(0, Math.floor((nowMs - activeSession.started_at) / 1000))
  }, [activeSession, nowMs])

  const filteredTasks = useMemo(() => {
    if (filter === 'all') return tasks
    return tasks.filter((t) => t.status === filter)
  }, [tasks, filter])

  const effectiveOffset = useMemo(
    () => clampOffsetAfterRemoval(filteredTasks.length, PAGE_SIZE, offset),
    [filteredTasks.length, offset]
  )

  const pagedTasks = useMemo(
    () => paginateArray(filteredTasks, PAGE_SIZE, effectiveOffset),
    [filteredTasks, effectiveOffset]
  )

  const handleStart = async (task: Task): Promise<void> => {
    setBusyTaskId(task.id)
    try {
      const session = await window.api.tasks.start(task.id)
      setActiveSession(session)
      setNowMs(Date.now())
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to start task session', 'error')
    } finally {
      setBusyTaskId(null)
    }
  }

  const handleStopWorking = async (taskId: string): Promise<void> => {
    setBusyTaskId(taskId)
    try {
      await window.api.tasks.stop()
      setActiveSession(null)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to stop task session', 'error')
    } finally {
      setBusyTaskId(null)
    }
  }

  const handleConfirmComplete = async (): Promise<void> => {
    if (!confirmCompleteTask || busyTaskId !== null) return
    const target = confirmCompleteTask
    setBusyTaskId(target.id)
    try {
      await window.api.tasks.setStatus(target.id, 'completed')
      showToast(`Marked "${target.title}" as completed`, 'success')
      setConfirmCompleteTask(null)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to complete task', 'error')
    } finally {
      setBusyTaskId(null)
    }
  }

  const filterTabs: Array<{ id: TaskFilterTab; label: string }> = [
    { id: 'pending', label: 'Pending' },
    { id: 'in_progress', label: 'In Progress' },
    { id: 'completed', label: 'Completed' },
    { id: 'all', label: 'All' }
  ]

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-[var(--text-primary)]">My Tasks</h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Track task sessions while your project timer is running.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void loadTasks(true)}
          disabled={refreshing}
        >
          <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>

      {/* Active Working-On Banner */}
      {activeSession && (
        <div className="rounded-[var(--radius-md)] border border-[var(--accent-primary)]/40 bg-[var(--accent-muted)] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="inline-block w-2 h-2 rounded-full bg-[var(--color-success)] animate-pulse shrink-0" />
            <div className="min-w-0">
              <div className="text-xs text-[var(--text-secondary)]">Working on</div>
              <div
                className="text-sm font-semibold text-[var(--text-primary)] truncate"
                title={activeSession.task_title}
              >
                {activeSession.task_title}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <span className="text-sm font-semibold text-[var(--accent-text)] tabular-nums">
              {formatSecondsCompact(liveSessionSeconds)}
            </span>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleStopWorking(activeSession.task_id)}
              disabled={busyTaskId === activeSession.task_id}
            >
              <Square className="w-3.5 h-3.5 mr-1.5" />
              Stop Working
            </Button>
          </div>
        </div>
      )}

      {/* Project Timer Status Hints */}
      {timerState.status === 'paused' && (
        <div className="rounded-[var(--radius-md)] border border-[var(--color-warning)]/30 bg-[var(--color-warning-bg)] px-3.5 py-2.5 text-xs text-[var(--color-warning)]">
          Project timer is paused — Resume your timer first to start a task session.
        </div>
      )}
      {timerState.status === 'stopped' && (
        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
          Timer stopped — Starting a task will also start the project timer for that task&apos;s project.
        </div>
      )}

      {/* Filter Tabs (segmented OverviewView style) */}
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
        <div className="flex items-center rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-app)] p-0.5">
          {filterTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setFilter(tab.id)
                setOffset(0)
              }}
              className={`px-3 py-1 rounded-[6px] text-xs font-medium cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${
                filter === tab.id
                  ? 'bg-[var(--accent-primary)] text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {refreshing && hasLoaded && (
        <div
          aria-label="Refreshing tasks"
          className="h-0.5 w-full bg-[var(--accent-primary)]/20 overflow-hidden rounded-full"
        >
          <div className="h-full w-1/3 bg-[var(--accent-primary)] animate-pulse" />
        </div>
      )}

      {error && (
        <div className="px-4 py-3 rounded-[var(--radius-md)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-[var(--text-primary)] flex flex-wrap items-center justify-between gap-3 text-sm">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-[var(--color-danger)] shrink-0" />
            <span>{error}</span>
          </div>
          <Button variant="outline" size="sm" onClick={() => void loadTasks(true)}>
            Retry
          </Button>
        </div>
      )}

      {loading && !hasLoaded ? (
        <div className="space-y-3">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : filteredTasks.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-[var(--text-secondary)]">
            {tasks.length === 0 ? 'No tasks assigned to you yet.' : 'No tasks in this tab.'}
          </CardContent>
        </Card>
      ) : (
        <>
          <div className={`grid grid-cols-1 gap-3 transition-opacity ${refreshing ? 'opacity-65' : ''}`}>
            {pagedTasks.map((task) => {
            const isThisTaskActive = activeSession?.task_id === task.id
            const hasEstimate = task.estimated_seconds > 0
            // `task.actual_seconds` already includes pending session seconds as of the last
            // snapshot (including the open session). Add only the time elapsed since that
            // snapshot so the live counter never double-counts.
            const liveDeltaSeconds = isThisTaskActive
              ? Math.max(
                  0,
                  Math.floor(
                    (nowMs - Math.max(tasksSnapshotAt, activeSession.started_at)) / 1000
                  )
                )
              : 0
            const displayActual = isThisTaskActive
              ? task.actual_seconds + liveDeltaSeconds
              : task.actual_seconds
            const overEstimate = hasEstimate && displayActual > task.estimated_seconds
            const progressPct = hasEstimate
              ? Math.min(100, Math.round((displayActual / task.estimated_seconds) * 100))
              : 0

            const isPausedBlocked = task.status !== 'completed' && timerState.status === 'paused'
            const startDisabled =
              busyTaskId === task.id || task.status === 'completed' || isPausedBlocked

            return (
              <Card
                key={task.id}
                className={
                  isThisTaskActive
                    ? 'border-[var(--accent-primary)]/60 bg-[var(--bg-surface)]'
                    : undefined
                }
              >
                <CardContent className="p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3
                          className="text-sm font-semibold text-[var(--text-primary)] truncate"
                          title={task.title}
                        >
                          {task.title}
                        </h3>
                        <TaskStatusBadge status={task.status} />
                        <span className="text-[11px] px-2 py-0.5 rounded bg-[var(--bg-hover)] text-[var(--text-secondary)]">
                          {task.project_name || 'Project'}
                        </span>
                      </div>
                      {task.description && (
                        <p
                          className="text-xs text-[var(--text-secondary)] line-clamp-2"
                          title={task.description}
                        >
                          {task.description}
                        </p>
                      )}
                      {isPausedBlocked && !isThisTaskActive && (
                        <p className="text-[11px] text-[var(--color-warning)]">
                          Resume your timer first
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {isThisTaskActive ? (
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => void handleStopWorking(task.id)}
                          disabled={busyTaskId === task.id}
                        >
                          <Square className="w-3.5 h-3.5 mr-1.5" />
                          Stop Working
                        </Button>
                      ) : (
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => void handleStart(task)}
                          disabled={startDisabled}
                          title={
                            task.status === 'completed'
                              ? 'Task is already completed'
                              : isPausedBlocked
                                ? 'Resume your timer first'
                                : 'Start working on this task'
                          }
                        >
                          <Play className="w-3.5 h-3.5 mr-1.5" />
                          {busyTaskId === task.id ? 'Starting…' : 'Start'}
                        </Button>
                      )}

                      {task.status !== 'completed' && (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setConfirmCompleteTask(task)}
                          disabled={busyTaskId === task.id}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 mr-1.5" />
                          Mark Complete
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Estimate vs Actual + Progress Bar */}
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between text-xs gap-2">
                      <div className="flex items-center gap-3 text-[var(--text-secondary)] tabular-nums">
                        <span className="flex items-center gap-1 whitespace-nowrap">
                          <Clock className="w-3.5 h-3.5" />
                          Actual:{' '}
                          <strong className="text-[var(--text-primary)]">
                            {formatTaskDuration(displayActual)}
                          </strong>
                        </span>
                        <span className="whitespace-nowrap">
                          Est:{' '}
                          <strong className="text-[var(--text-primary)]">
                            {formatTaskDuration(task.estimated_seconds, { emptyAsDash: true })}
                          </strong>
                        </span>
                        {isThisTaskActive && (
                          <span className="text-[var(--accent-text)] font-semibold whitespace-nowrap">
                            Session: {formatSecondsCompact(liveSessionSeconds)}
                          </span>
                        )}
                      </div>
                      {hasEstimate && (
                        <span
                          className={`text-xs font-medium tabular-nums whitespace-nowrap ${
                            overEstimate
                              ? 'text-[var(--color-danger)]'
                              : 'text-[var(--text-secondary)]'
                          }`}
                        >
                          {overEstimate ? 'Over estimate' : `${progressPct}%`}
                        </span>
                      )}
                    </div>

                    {hasEstimate && (
                      <div className="h-1.5 w-full rounded-full bg-[var(--bg-hover)] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            overEstimate
                              ? 'bg-[var(--color-danger)]'
                              : 'bg-[var(--accent-primary)]'
                          }`}
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            )
          })}
          </div>
          <Pagination
            total={filteredTasks.length}
            limit={PAGE_SIZE}
            offset={effectiveOffset}
            disabled={refreshing}
            onPageChange={(nextOffset) => setOffset(nextOffset)}
          />
        </>
      )}

      <Modal
        open={Boolean(confirmCompleteTask)}
        onClose={() => {
          if (busyTaskId === null) setConfirmCompleteTask(null)
        }}
        ariaLabel="Complete Task"
        maxWidthClass="max-w-md"
      >
        <div className="p-5 space-y-4 max-h-[85vh] overflow-y-auto">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[var(--text-primary)]">Complete Task</h2>
            <button
              type="button"
              onClick={() => setConfirmCompleteTask(null)}
              disabled={busyTaskId !== null}
              aria-label="Close modal"
              className="p-1 rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-sm text-[var(--text-secondary)]">
            Mark <strong className="text-[var(--text-primary)]">{confirmCompleteTask?.title}</strong>{' '}
            as completed?
            {activeSession?.task_id === confirmCompleteTask?.id &&
              ' Your active session on this task will close (the project timer will keep running).'}
          </p>
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setConfirmCompleteTask(null)}
              disabled={busyTaskId !== null}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => void handleConfirmComplete()}
              disabled={busyTaskId !== null}
            >
              {busyTaskId !== null ? 'Completing…' : 'Confirm Complete'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
