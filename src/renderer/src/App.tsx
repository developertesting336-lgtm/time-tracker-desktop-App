// src/renderer/src/App.tsx
// Main application component with unified timestamp duration, idle resume/discard, settings, and recovery banners.

import { useState, useEffect } from 'react'
import {
  Project,
  TimeEntry,
  ActivityData,
  ActivityLog,
  IdlePausedData
} from '../../preload'
import { TimerDisplay } from './components/TimerDisplay'
import { ProjectSelector } from './components/ProjectSelector'
import { CurrentActivityCard } from './components/CurrentActivityCard'
import { Timeline } from './components/Timeline'
import { TimelineActivityItem } from '../../shared/activityUtils'
import { calculateElapsedSeconds, formatEpochTime } from '../../shared/timeUtils'

function App(): React.JSX.Element {
  // 1. Projects & Settings State
  const [projects, setProjects] = useState<Project[]>([])
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null)
  const [idleThreshold, setIdleThresholdState] = useState<number>(300)
  const [showSettingsModal, setShowSettingsModal] = useState<boolean>(false)
  const [thresholdInputMinutes, setThresholdInputMinutes] = useState<number>(5)

  // 2. Persistent Timer State (derived strictly from started_at timestamp)
  const [isRunning, setIsRunning] = useState<boolean>(false)
  const [isPaused, setIsPaused] = useState<boolean>(false)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0)

  // 3. Notices & Modals
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null)
  const [idlePauseData, setIdlePauseData] = useState<IdlePausedData | null>(null)

  // 4. Activity & Entries State
  const [currentActivity, setCurrentActivity] = useState<ActivityData | null>(null)
  const [timelineActivities, setTimelineActivities] = useState<TimelineActivityItem[]>([])
  const [todayEntries, setTodayEntries] = useState<TimeEntry[]>([])

  // Helper to refresh today's saved sessions from the database
  const refreshTodayEntries = async (): Promise<void> => {
    try {
      const entries = await window.api.getTodayEntries()
      setTodayEntries(entries)
    } catch (err) {
      console.error('Failed to load today entries:', err)
    }
  }

  // Initial load on mount
  useEffect(() => {
    async function loadInitialData(): Promise<void> {
      try {
        // Load projects from SQLite
        const dbProjects = await window.api.getProjects()
        setProjects(dbProjects)

        // Load settings from SQLite
        const settings = await window.api.getSettings()
        setIdleThresholdState(settings.idleThresholdSeconds)
        setThresholdInputMinutes(Math.round(settings.idleThresholdSeconds / 60))

        // Check for any recovery notice (e.g. app was closed / computer shut down)
        const notice = await window.api.getRecoveryNotice()
        if (notice) {
          setRecoveryNotice(notice)
        }

        // Load today's completed entries
        const entries = await window.api.getTodayEntries()
        setTodayEntries(entries)

        // Load today's activity logs from SQLite
        const savedActivities = await window.api.getTodayActivity()
        const mappedActivities: TimelineActivityItem[] = savedActivities.map(
          (log: ActivityLog) => ({
            id: log.id,
            appName: log.app_name,
            title: log.title,
            timestamp: formatEpochTime(log.started_at),
            startedAt: log.started_at,
            durationMs: log.duration_ms,
            category: log.category
          })
        )
        setTimelineActivities(mappedActivities)

        // Check if a timer was already running (resumed by timerService)
        const runningEntry = await window.api.getTimerState()
        if (runningEntry) {
          setStartedAt(runningEntry.started_at)
          setSelectedProjectId(runningEntry.project_id)
          setIsRunning(true)
          setIsPaused(false)
          setElapsedSeconds(calculateElapsedSeconds(runningEntry.started_at, null, 0))
        }
      } catch (error) {
        console.error('Error loading initial data from SQLite:', error)
      }
    }

    loadInitialData()
  }, [])

  // Timer Tick Effect:
  // Rule: Compute elapsed time in ONE shared function from timestamps only: elapsed = endedAt - startedAt - idleMs
  useEffect(() => {
    if (!isRunning || !startedAt) {
      if (isPaused) {
        setElapsedSeconds(0)
      }
      return
    }

    // Immediately calculate initial elapsed seconds
    setElapsedSeconds(calculateElapsedSeconds(startedAt, null, 0))

    const intervalId = setInterval(() => {
      setElapsedSeconds(calculateElapsedSeconds(startedAt, null, 0))
    }, 1000)

    return () => {
      clearInterval(intervalId)
    }
  }, [isRunning, startedAt, isPaused])

  // Subscribe to live active window changes from main
  useEffect(() => {
    if (!window.api?.onActivityChanged) return

    const unsubscribe = window.api.onActivityChanged((activity: ActivityData) => {
      setCurrentActivity(activity)

      // Problem 4: When locked or suspended, do not add activity to timeline
      if (activity.title === 'Locked' || activity.appName === 'LockApp') {
        return
      }

      // Add or update timeline activities (live updates duration for currently focused app)
      setTimelineActivities((prev) => {
        const existingIndex = prev.findIndex((item) => item.startedAt === activity.startedAt)
        if (existingIndex !== -1) {
          const updated = [...prev]
          updated[existingIndex] = {
            ...updated[existingIndex],
            durationMs: activity.durationMs,
            title: activity.title || updated[existingIndex].title
          }
          return updated
        }

        return [
          {
            appName: activity.appName,
            title: activity.title,
            timestamp: activity.timestamp,
            startedAt: activity.startedAt,
            durationMs: activity.durationMs,
            category: activity.category
          },
          ...prev
        ]
      })
    })

    return () => {
      unsubscribe()
    }
  }, [])

  // Subscribe to idle auto-pause events
  useEffect(() => {
    if (!window.api?.onIdlePaused) return

    const unsubscribe = window.api.onIdlePaused((data: IdlePausedData) => {
      console.log('Received idle-paused notification from main:', data)
      setIsRunning(false)
      setIsPaused(true)
      setStartedAt(null)
      setElapsedSeconds(0)
      setIdlePauseData(data)
      refreshTodayEntries()
    })

    return () => {
      unsubscribe()
    }
  }, [])

  // Start or Stop the persistent timer in SQLite
  const handleToggleTimer = async (): Promise<void> => {
    if (isRunning) {
      try {
        await window.api.stopTimer()
        setIsRunning(false)
        setIsPaused(false)
        setStartedAt(null)
        setElapsedSeconds(0)
        await refreshTodayEntries()
      } catch (err) {
        console.error('Failed to stop timer:', err)
      }
    } else {
      try {
        setIdlePauseData(null) // Clear any idle banner when manually starting
        setIsPaused(false)
        const newEntry = await window.api.startTimer(selectedProjectId)
        setStartedAt(newEntry.started_at)
        setElapsedSeconds(0)
        setIsRunning(true)
        await refreshTodayEntries()
      } catch (err) {
        console.error('Failed to start timer:', err)
      }
    }
  }

  // Handle user choosing to Resume from Idle Pause
  const handleResumeTimer = async (keepIdle: boolean): Promise<void> => {
    if (!idlePauseData?.entryId) {
      // Fallback: standard start
      await handleToggleTimer()
      return
    }

    try {
      const entry = await window.api.resumeTimer(
        idlePauseData.entryId,
        keepIdle,
        idlePauseData.idleSeconds
      )
      setIdlePauseData(null)
      setIsPaused(false)
      setIsRunning(true)
      setStartedAt(entry.started_at)
      setSelectedProjectId(entry.project_id)
      setElapsedSeconds(calculateElapsedSeconds(entry.started_at, null, 0))
      await refreshTodayEntries()
    } catch (err) {
      console.error('Failed to resume timer:', err)
    }
  }

  // Save updated idle threshold settings
  const handleSaveSettings = async (): Promise<void> => {
    const seconds = Math.min(3600, Math.max(30, Math.round(thresholdInputMinutes * 60)))
    try {
      const updated = await window.api.setIdleThreshold(seconds)
      setIdleThresholdState(updated)
      setShowSettingsModal(false)
    } catch (err) {
      console.error('Failed to save settings:', err)
    }
  }

  return (
    <div className="app-container">
      {/* Top Header */}
      <header className="app-header">
        <div className="header-brand">
          <span className="brand-icon">⏱️</span>
          <h1 className="brand-title">Time Tracker</h1>
        </div>

        <div className="header-actions">
          <ProjectSelector
            projects={projects}
            selectedProjectId={selectedProjectId}
            onSelectProject={setSelectedProjectId}
            disabled={isRunning}
          />

          <button
            type="button"
            className="settings-button"
            title="Configure Idle Threshold"
            onClick={() => setShowSettingsModal(true)}
          >
            ⚙️ Settings
          </button>
        </div>
      </header>

      {/* Recovery Banner (e.g. app was closed while timer ran) */}
      {recoveryNotice && (
        <div className="alert-banner info-banner">
          <span className="banner-icon">ℹ️</span>
          <span className="banner-text">{recoveryNotice}</span>
          <button
            type="button"
            className="banner-dismiss"
            onClick={() => setRecoveryNotice(null)}
          >
            ✕
          </button>
        </div>
      )}

      {/* Idle Paused Banner with Keep vs Discard Options */}
      {idlePauseData && (
        <div className="alert-banner warning-banner">
          <div className="banner-main-text">
            <span className="banner-icon">⚠️</span>
            <span className="banner-text">
              {idlePauseData.reason === 'suspend'
                ? 'Timer was paused because the PC slept.'
                : idlePauseData.reason === 'lock-screen'
                  ? 'Timer was paused because the screen was locked.'
                  : `Paused due to inactivity (${idlePauseData.idleSeconds}s idle, back-dated to ${new Date(idlePauseData.pausedAt).toLocaleTimeString()}).`}
            </span>
          </div>

          <div className="banner-actions">
            <button
              type="button"
              className="banner-action-btn primary"
              onClick={() => handleResumeTimer(false)}
              title="Start a new session from now (idle time excluded)"
            >
              Resume (discard idle)
            </button>
            <button
              type="button"
              className="banner-action-btn secondary"
              onClick={() => handleResumeTimer(true)}
              title="Continue session including the idle period"
            >
              Resume (keep idle)
            </button>
            <button
              type="button"
              className="banner-dismiss"
              onClick={() => setIdlePauseData(null)}
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Settings Modal */}
      {showSettingsModal && (
        <div className="modal-overlay">
          <div className="modal-content">
            <div className="modal-header">
              <h3>Preferences</h3>
              <button
                type="button"
                className="modal-close"
                onClick={() => setShowSettingsModal(false)}
              >
                ✕
              </button>
            </div>
            <div className="modal-body">
              <label className="settings-field-label">
                Idle Inactivity Threshold:
                <div className="settings-input-row">
                  <input
                    type="number"
                    min="0.5"
                    max="60"
                    step="0.5"
                    value={thresholdInputMinutes}
                    onChange={(e) => setThresholdInputMinutes(parseFloat(e.target.value) || 0.5)}
                    className="settings-number-input"
                  />
                  <span>minutes ({Math.round(thresholdInputMinutes * 60)} seconds)</span>
                </div>
              </label>
              <small className="settings-hint">
                Current setting: {Math.round(idleThreshold / 60)} min ({idleThreshold}s). Range: 30 seconds to 60 minutes.
              </small>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="button-secondary"
                onClick={() => setShowSettingsModal(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="button-primary"
                onClick={handleSaveSettings}
              >
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Grid Content */}
      <main className="app-main">
        {/* Left Column: Timer Display & Live Current Activity */}
        <section className="left-panel">
          <div className="card timer-card">
            <h3 className="card-title">Session Timer</h3>
            <TimerDisplay
              isRunning={isRunning}
              isPaused={isPaused}
              elapsedSeconds={elapsedSeconds}
              onToggleTimer={handleToggleTimer}
            />
          </div>

          <CurrentActivityCard activity={currentActivity} />
        </section>

        {/* Right Column: Scrollable Timeline with System Filter */}
        <section className="right-panel">
          <Timeline
            activities={timelineActivities}
            entries={todayEntries}
            projects={projects}
          />
        </section>
      </main>
    </div>
  )
}

export default App
