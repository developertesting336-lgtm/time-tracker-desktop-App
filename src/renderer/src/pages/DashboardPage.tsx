import React, { useState, useEffect } from 'react'
import {
  TimerState,
  ActivityState,
  Project,
  TimeEntry,
  InputStats,
  InputStatus,
  InputTotals,
  ScreenshotSettingsState
} from '../../../preload'
import { computeLiveElapsedSeconds } from '../../../shared/timeUtils'
import { HeroTimerCard } from '../components/features/dashboard/HeroTimerCard'
import { LiveActivityCard } from '../components/features/dashboard/LiveActivityCard'
import { InputActivityCard } from '../components/features/dashboard/InputActivityCard'
import { Card, CardHeader, CardTitle, CardContent } from '../components/ui/Card'
import { getProjectColor } from '../components/features/dashboard/ProjectCombobox'
import { formatDuration, formatTimerClock } from '../lib/utils'
import { Camera, CameraOff, Clock, History } from 'lucide-react'

interface DashboardPageProps {
  timerState: TimerState
  activityState: ActivityState
  elapsedSeconds: number
  projects: Project[]
  selectedProjectId: string | null
  onSelectProject: (id: string | null) => void
  onRefreshProjects?: () => Promise<void> | void
  onStartTimer: () => void
  onPauseTimer: () => void
  onResumeTimer: () => void
  onStopTimer: () => void
  todayEntries: TimeEntry[]
  onOpenSettings?: () => void
  inputTotals: InputTotals
  inputLiveStats: InputStats | null
  inputStatus: InputStatus
  screenshotSettings?: ScreenshotSettingsState | null
}

export function DashboardPage({
  timerState,
  activityState,
  elapsedSeconds,
  projects,
  selectedProjectId,
  onSelectProject,
  onRefreshProjects,
  onStartTimer,
  onPauseTimer,
  onResumeTimer,
  onStopTimer,
  todayEntries,
  onOpenSettings,
  inputTotals,
  inputLiveStats,
  inputStatus,
  screenshotSettings
}: DashboardPageProps): React.JSX.Element {
  const isRunning = timerState.status === 'running'
  const isPaused = timerState.status === 'paused'

  // Show the last 10 entries (most recent first)
  const last10Entries = [...todayEntries]
    .sort((a, b) => b.started_at - a.started_at)
    .slice(0, 10)

  const hasRunningEntry =
    isRunning || last10Entries.some((entry) => entry.status === 'running')

  const [nowMs, setNowMs] = useState<number>(() => Date.now())

  useEffect(() => {
    if (!hasRunningEntry) return
    const timer = window.setInterval(() => {
      setNowMs(Date.now())
    }, 1000)
    return () => {
      window.clearInterval(timer)
    }
  }, [hasRunningEntry])

  const getEntryElapsedSeconds = (entry: TimeEntry): number => {
    if (
      entry.id === timerState.entryId &&
      (timerState.status === 'running' || timerState.status === 'paused')
    ) {
      return computeLiveElapsedSeconds(
        {
          status: timerState.status,
          startedAt: timerState.startedAt,
          accumulatedMs: timerState.accumulatedMs,
          durationMs: entry.duration_ms
        },
        nowMs
      )
    }
    return computeLiveElapsedSeconds(
      {
        status: entry.status,
        startedAt: entry.started_at,
        accumulatedMs: entry.accumulated_ms,
        durationMs: entry.duration_ms
      },
      nowMs
    )
  }

  const hasOpenEntryInTotal = todayEntries.some(
    (entry) =>
      (entry.id === timerState.entryId && (isRunning || isPaused)) ||
      entry.status === 'running' ||
      entry.status === 'paused'
  )

  // Total seconds tracked across today's entries (includes live open entry once)
  const totalEntriesSeconds = todayEntries.reduce((acc, entry) => {
    return acc + getEntryElapsedSeconds(entry)
  }, 0)

  const monitoringOn = Boolean(screenshotSettings?.enabled && screenshotSettings?.consent_accepted)

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-end">
        <div
          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-[var(--radius-full)] border text-xs font-medium select-none ${
            monitoringOn
              ? 'border-[var(--color-success)]/30 bg-[var(--color-success-bg)] text-[var(--color-success)]'
              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
          }`}
          data-testid="screen-monitoring-indicator"
        >
          {monitoringOn ? (
            <Camera className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <CameraOff className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" />
          )}
          <span>{monitoringOn ? 'Screen monitoring: on' : 'Screen monitoring: off'}</span>
        </div>
      </div>

      {/* 1. Dashboard Grid: 3fr / 2fr ratio on wide screens (>=1024px), stacked on narrow */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 items-stretch">
        <div className="lg:col-span-3">
          <HeroTimerCard
            isRunning={isRunning}
            isPaused={isPaused}
            pauseReason={timerState.pauseReason}
            elapsedSeconds={elapsedSeconds}
            projects={projects}
            selectedProjectId={selectedProjectId}
            onSelectProject={onSelectProject}
            onRefreshProjects={onRefreshProjects}
            onStart={onStartTimer}
            onPause={onPauseTimer}
            onResume={onResumeTimer}
            onStop={onStopTimer}
          />
        </div>

        <div className="lg:col-span-2">
          <LiveActivityCard
            activityState={activityState}
            onOpenSettings={onOpenSettings}
          />
        </div>
      </div>

      <InputActivityCard
        totals={inputTotals}
        liveStats={inputLiveStats}
        status={inputStatus}
      />

      {/* 2. Today's Entries (Saved Sessions) Table: Full width */}
      <Card className="border-[#1e2333] bg-[#131620] shadow-xl">
        <CardHeader className="flex flex-row items-center justify-between pb-4 p-6 border-b border-[#1e2333]">
          <CardTitle className="text-lg font-semibold text-[#f8fafc] flex items-center gap-2.5">
            <History className="w-5 h-5 text-indigo-400" />
            Today&apos;s Entries ({todayEntries.length})
          </CardTitle>
          <div className="flex items-center gap-3 text-sm text-[#94a3b8]">
            <span>Showing last {Math.min(10, todayEntries.length)}</span>
            <span className="font-mono font-semibold text-base text-[#f8fafc] bg-[#1e2330] px-3 py-1 rounded-lg border border-[#2e354a]">
              Total: {formatDuration(totalEntriesSeconds)}
              {hasOpenEntryInTotal ? ' (live)' : ''}
            </span>
          </div>
        </CardHeader>

        <CardContent className="pt-0 p-6">
          {todayEntries.length === 0 ? (
            <div className="py-14 text-center text-[#94a3b8]">
              <Clock className="w-10 h-10 mx-auto mb-3 opacity-30 text-[#94a3b8]" />
              <p className="text-base font-medium text-[#f8fafc]">No entries yet. Start the timer.</p>
              <p className="text-sm text-[#64748b] mt-1">Completed focus sessions will appear here.</p>
            </div>
          ) : (
            <div className="divide-y divide-[#1e2333]">
              {last10Entries.map((entry) => {
                const project = projects.find((p) => p.id === entry.project_id)
                const durationSecs = getEntryElapsedSeconds(entry)
                const startTime = new Date(entry.started_at).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit'
                })
                const endTime = entry.ended_at
                  ? new Date(entry.ended_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                  : 'Active'

                return (
                  <div
                    key={entry.id}
                    className="min-h-[52px] py-3.5 flex items-center justify-between gap-4 text-sm"
                  >
                    {/* Left: Project color dot, name, time range */}
                    <div className="flex items-center gap-3 min-w-0">
                      <span className={`w-3 h-3 rounded-full shrink-0 ${getProjectColor(entry.project_id)}`} />
                      <div className="min-w-0 flex items-center gap-3 flex-wrap">
                        <span className="font-semibold text-base text-[#f8fafc] truncate">
                          {project ? project.name : entry.project_name || 'No Project'}
                        </span>
                        <span className="text-sm text-[#94a3b8]">
                          {startTime} – {endTime}
                        </span>
                        {entry.idle_seconds && entry.idle_seconds > 0 ? (
                          <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                            {entry.idle_seconds}s idle deduction
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {/* Right: Duration */}
                    <div className="font-mono font-semibold text-base text-[#f8fafc] shrink-0 bg-[#0f1118] px-3 py-1 rounded-lg border border-[#2e354a]">
                      {formatTimerClock(durationSecs)}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
