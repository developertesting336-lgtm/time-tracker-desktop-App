// src/renderer/src/App.tsx
// Main application component connected to the SQLite persistent database and idle detection.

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
import { Timeline, TimelineActivity } from './components/Timeline'

/**
 * Converts a millisecond timestamp to HH:mm:ss.
 */
function formatTimeFromEpoch(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function App(): React.JSX.Element {
  // 1. Projects State
  const [projects, setProjects] = useState<Project[]>([])
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null)

  // 2. Persistent Timer State (derived from started_at timestamp in SQLite)
  const [isRunning, setIsRunning] = useState<boolean>(false)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0)
  const [idleMessage, setIdleMessage] = useState<string | null>(null)

  // 3. Activity & Entries State
  const [currentActivity, setCurrentActivity] = useState<ActivityData | null>(null)
  const [timelineActivities, setTimelineActivities] = useState<TimelineActivity[]>([])
  const [todayEntries, setTodayEntries] = useState<TimeEntry[]>([])

  // Helper to refresh today's saved entries from the database
  const refreshTodayEntries = async (): Promise<void> => {
    try {
      const entries = await window.api.getTodayEntries()
      setTodayEntries(entries)
    } catch (err) {
      console.error('Failed to load today entries:', err)
    }
  }

  // Initial load: fetch projects, current timer state, today's entries & activities from DB
  useEffect(() => {
    async function loadInitialData(): Promise<void> {
      try {
        // Load projects from SQLite
        const dbProjects = await window.api.getProjects()
        setProjects(dbProjects)

        // Load today's completed entries
        const entries = await window.api.getTodayEntries()
        setTodayEntries(entries)

        // Load today's activity logs from SQLite
        const savedActivities = await window.api.getTodayActivity()
        const mappedActivities: TimelineActivity[] = savedActivities.map((log: ActivityLog) => ({
          id: log.id,
          appName: log.app_name,
          title: log.title,
          timestamp: formatTimeFromEpoch(log.started_at)
        }))
        setTimelineActivities(mappedActivities)

        // Check if a timer was already running (e.g. app restart or resume)
        const runningEntry = await window.api.getTimerState()
        if (runningEntry) {
          setStartedAt(runningEntry.started_at)
          setSelectedProjectId(runningEntry.project_id)
          setIsRunning(true)
          setElapsedSeconds(Math.floor((Date.now() - runningEntry.started_at) / 1000))
        }
      } catch (error) {
        console.error('Error loading initial data from SQLite:', error)
      }
    }

    loadInitialData()
  }, [])

  // Timer Tick Effect:
  // Rule: Calculate elapsed as Date.now() - startedAt every second. Never use a +1 counter.
  useEffect(() => {
    if (!isRunning || !startedAt) {
      return
    }

    // Immediately calculate initial elapsed seconds
    setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000))

    const intervalId = setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000))
    }, 1000)

    return () => {
      clearInterval(intervalId)
    }
  }, [isRunning, startedAt])

  // Subscribe to live active window changes from the main process
  useEffect(() => {
    if (!window.api?.onActivityChanged) return

    const unsubscribe = window.api.onActivityChanged((activity: ActivityData) => {
      setCurrentActivity(activity)
      // Prepend to timeline state (newest first)
      setTimelineActivities((prev) => [
        {
          appName: activity.appName,
          title: activity.title,
          timestamp: activity.timestamp
        },
        ...prev
      ])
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
      setStartedAt(null)
      setIdleMessage(
        `Paused due to inactivity (${data.idleSeconds}s idle, back-dated to ${new Date(data.pausedAt).toLocaleTimeString()})`
      )
      refreshTodayEntries()
    })

    return () => {
      unsubscribe()
    }
  }, [])

  // Start or Stop the persistent timer in SQLite
  const handleToggleTimer = async (): Promise<void> => {
    setIdleMessage(null) // Clear any previous idle message

    if (isRunning) {
      try {
        await window.api.stopTimer()
        setIsRunning(false)
        setStartedAt(null)
        await refreshTodayEntries()
      } catch (err) {
        console.error('Failed to stop timer:', err)
      }
    } else {
      try {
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

  return (
    <div className="app-container">
      {/* Top Header */}
      <header className="app-header">
        <div className="header-brand">
          <span className="brand-icon">⏱️</span>
          <h1 className="brand-title">Time Tracker</h1>
        </div>
        <ProjectSelector
          projects={projects}
          selectedProjectId={selectedProjectId}
          onSelectProject={setSelectedProjectId}
          disabled={isRunning}
        />
      </header>

      {/* Idle Notice Banner */}
      {idleMessage && (
        <div className="idle-banner">
          <span className="idle-banner-icon">⚠️</span>
          <span className="idle-banner-text">{idleMessage}</span>
          <button
            type="button"
            className="idle-banner-dismiss"
            onClick={() => setIdleMessage(null)}
          >
            ✕
          </button>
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
              elapsedSeconds={elapsedSeconds}
              onToggleTimer={handleToggleTimer}
            />
          </div>

          <CurrentActivityCard activity={currentActivity} />
        </section>

        {/* Right Column: Scrollable Timeline & Sessions */}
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
