// App.tsx
// Main application component connecting the timer, project selector, live activity, and timeline.

import { useState, useEffect } from 'react'
import { ActivityData } from '../../preload'
import { TimerDisplay } from './components/TimerDisplay'
import { ProjectSelector } from './components/ProjectSelector'
import { CurrentActivityCard } from './components/CurrentActivityCard'
import { Timeline } from './components/Timeline'

function App(): React.JSX.Element {
  // Timer state
  const [isRunning, setIsRunning] = useState<boolean>(false)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0)

  // Project state
  const [selectedProject, setSelectedProject] = useState<string>('No project')

  // Activity tracking state
  const [currentActivity, setCurrentActivity] = useState<ActivityData | null>(null)
  const [timeline, setTimeline] = useState<ActivityData[]>([])

  // 1. Timer effect: Calculates elapsed time by difference (Date.now() - startedAt)
  // Rule: Do NOT increment a counter by 1. Always derive elapsed time from the start timestamp.
  useEffect(() => {
    if (!isRunning || !startedAt) {
      return
    }

    // Immediately calculate initial elapsed time
    setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000))

    // Recompute difference every second
    const intervalId = setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000))
    }, 1000)

    // Cleanup interval timer on stop or unmount
    return () => {
      clearInterval(intervalId)
    }
  }, [isRunning, startedAt])

  // Toggle Start / Stop timer
  const handleToggleTimer = (): void => {
    if (isRunning) {
      // Stop the timer
      setIsRunning(false)
      setStartedAt(null)
    } else {
      // Start the timer: record current timestamp
      setStartedAt(Date.now())
      setElapsedSeconds(0)
      setIsRunning(true)
    }
  }

  // 2. Activity subscription effect: Listens for IPC events from the main process
  // Rule: Subscribe in useEffect and clean up by calling unsubscribe on unmount
  useEffect(() => {
    // Check if the secure API is exposed on window
    if (!window.api?.onActivityChanged) {
      console.warn('window.api.onActivityChanged is not available.')
      return
    }

    const unsubscribe = window.api.onActivityChanged((newActivity: ActivityData) => {
      // Update the live activity card
      setCurrentActivity(newActivity)

      // Prepend the new activity to the timeline (newest first)
      setTimeline((prevTimeline) => [newActivity, ...prevTimeline])
    })

    // Return the unsubscribe function to prevent memory leaks or duplicate listeners
    return () => {
      unsubscribe()
    }
  }, [])

  return (
    <div className="app-container">
      {/* Top Header */}
      <header className="app-header">
        <div className="header-brand">
          <span className="brand-icon">⏱️</span>
          <h1 className="brand-title">Time Tracker</h1>
        </div>
        <ProjectSelector
          selectedProject={selectedProject}
          onSelectProject={setSelectedProject}
        />
      </header>

      {/* Main Grid Content */}
      <main className="app-main">
        {/* Left Column: Timer & Live Current Activity */}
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

        {/* Right Column: Scrollable Timeline */}
        <section className="right-panel">
          <Timeline activities={timeline} />
        </section>
      </main>
    </div>
  )
}

export default App
