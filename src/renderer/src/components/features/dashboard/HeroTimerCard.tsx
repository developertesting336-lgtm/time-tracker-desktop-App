import React, { useEffect } from 'react'
import { Play, Pause, Square, AlertTriangle, Moon, Lock, Clock } from 'lucide-react'
import { Project, PauseReason } from '../../../../../preload'
import { Card } from '../../ui/Card'
import { Button } from '../../ui/Button'
import { Badge } from '../../ui/Badge'
import { ProjectCombobox } from './ProjectCombobox'
import { formatTimerClock } from '../../../lib/utils'

interface HeroTimerCardProps {
  isRunning: boolean
  isPaused: boolean
  pauseReason: PauseReason
  elapsedSeconds: number
  projects: Project[]
  selectedProjectId: string | null
  onSelectProject: (id: string | null) => void
  onRefreshProjects?: () => Promise<void> | void
  onStart: () => void
  onPause: () => void
  onResume: () => void
  onStop: () => void
}

export function HeroTimerCard({
  isRunning,
  isPaused,
  pauseReason,
  elapsedSeconds,
  projects,
  selectedProjectId,
  onSelectProject,
  onRefreshProjects,
  onStart,
  onPause,
  onResume,
  onStop
}: HeroTimerCardProps): React.JSX.Element {
  const timerStatus = isRunning ? 'running' : isPaused ? 'paused' : 'stopped'
  const projectLocked = timerStatus !== 'stopped'

  // Clean up stale localStorage keys on mount
  useEffect(() => {
    try {
      localStorage.removeItem('theme')
      localStorage.removeItem('time-tracker-current-task')
      localStorage.removeItem('setting-autostart')
      localStorage.removeItem('setting-close-to-tray')
    } catch {
      // ignore
    }
  }, [])

  // Keyboard shortcut listener: Space to Start / Pause / Resume
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent): void => {
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea') return

      if (e.code === 'Space') {
        e.preventDefault()
        if (isRunning) {
          onPause()
        } else if (isPaused) {
          onResume()
        } else {
          onStart()
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isRunning, isPaused, onStart, onPause, onResume])

  const renderPauseBadge = (): React.JSX.Element | null => {
    if (!isPaused) return null

    if (pauseReason === 'idle') {
      return (
        <Badge variant="warning" dot className="animate-pulse text-[13px]">
          <AlertTriangle className="w-3.5 h-3.5 mr-1" />
          Paused (Idle 30s)
        </Badge>
      )
    }
    if (pauseReason === 'locked') {
      return (
        <Badge variant="warning" dot className="text-[13px]">
          <Lock className="w-3.5 h-3.5 mr-1" />
          Paused (Screen Locked)
        </Badge>
      )
    }
    if (pauseReason === 'sleep') {
      return (
        <Badge variant="warning" dot className="text-[13px]">
          <Moon className="w-3.5 h-3.5 mr-1" />
          Paused (System Sleep)
        </Badge>
      )
    }
    return (
      <Badge variant="neutral" className="text-[13px]">
        <Clock className="w-3.5 h-3.5 mr-1" />
        Paused
      </Badge>
    )
  }

  return (
    <Card className="relative overflow-hidden border-[#1e2333] bg-[#131620] shadow-xl h-full flex flex-col justify-between">
      {/* Top indicator stripe */}
      <div
        className={`absolute top-0 left-0 right-0 h-1.5 transition-all duration-300 ${
          isRunning ? 'bg-emerald-500' : isPaused ? 'bg-amber-500' : 'bg-transparent'
        }`}
      />

      <div className="p-6 space-y-6">
        {/* Top: Status Badge & Project Selector */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            {isRunning ? (
              <Badge variant="success" dot className="text-[13px]">
                Tracking Active
              </Badge>
            ) : isPaused ? (
              renderPauseBadge()
            ) : (
              <Badge variant="neutral" className="text-[13px]">Timer Stopped</Badge>
            )}

            <span className="text-[13px] text-[#64748b] hidden sm:inline">
              Press <kbd className="px-2 py-0.5 rounded bg-[#1e2330] text-[12px] font-mono border border-[#2e354a] text-[#94a3b8]">Space</kbd> to {isRunning ? 'pause' : 'start'}
            </span>
          </div>
        </div>

        {/* Project Selector Combobox */}
        <div>
          <div className="flex items-center justify-between gap-2 mb-2">
            <label className="text-[13px] font-semibold text-[#94a3b8] uppercase tracking-wider block">
              Assigned Project
            </label>
            {projectLocked && (
              <span className="text-xs text-[var(--text-muted)]">
                Stop the timer to change project
              </span>
            )}
          </div>
          <ProjectCombobox
            projects={projects}
            selectedProjectId={selectedProjectId}
            onSelectProject={onSelectProject}
            onRefreshProjects={onRefreshProjects}
            disabled={projectLocked}
          />
        </div>

        {/* Timer Display: clamp(3rem, 6vw, 5rem), tabular-nums, bold */}
        <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
          <div
            className="font-bold font-mono tracking-tight tabular-nums text-[#f8fafc] select-text"
            style={{ fontSize: 'clamp(3rem, 6vw, 5rem)', lineHeight: 1 }}
          >
            {formatTimerClock(elapsedSeconds)}
          </div>

          {/* Action Buttons: min-h-[44px], text-base (16px) */}
          <div className="flex items-center gap-3 shrink-0">
            {!isRunning && !isPaused && (
              <Button
                variant="primary"
                size="lg"
                onClick={onStart}
                className="min-h-[44px] h-12 px-6 text-base"
              >
                <Play className="w-5 h-5 fill-current mr-2" />
                Start Session
              </Button>
            )}

            {isRunning && (
              <>
                <Button
                  variant="secondary"
                  size="lg"
                  onClick={onPause}
                  className="min-h-[44px] h-12 px-5 text-base"
                >
                  <Pause className="w-5 h-5 fill-current mr-2" />
                  Pause
                </Button>
                <Button
                  variant="danger"
                  size="lg"
                  onClick={onStop}
                  className="min-h-[44px] h-12 px-5 text-base"
                >
                  <Square className="w-5 h-5 fill-current mr-2" />
                  Stop
                </Button>
              </>
            )}

            {isPaused && (
              <>
                <Button
                  variant="primary"
                  size="lg"
                  onClick={onResume}
                  className="min-h-[44px] h-12 px-6 text-base"
                >
                  <Play className="w-5 h-5 fill-current mr-2" />
                  Resume
                </Button>
                <Button
                  variant="danger"
                  size="lg"
                  onClick={onStop}
                  className="min-h-[44px] h-12 px-5 text-base"
                >
                  <Square className="w-5 h-5 fill-current mr-2" />
                  Stop
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    </Card>
  )
}
