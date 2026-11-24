// src/renderer/src/App.tsx
// Main application component with unified main-process timer state,
// activity state machine rendering, top navigation shell, and page routing.

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import {
  Project,
  TimeEntry,
  ActivityLog,
  TimerState,
  ActivityState,
  SyncStateSnapshot,
  AuthStatus
} from '../../preload'
import { TimelineActivityItem } from '../../shared/activityUtils'
import { formatEpochTime } from '../../shared/timeUtils'

import { AppShell } from './components/layout/AppShell'
import { NavTab } from './components/layout/TopBar'
import { DashboardPage } from './pages/DashboardPage'
import { TimelinePage } from './pages/TimelinePage'
import { AccountPage } from './pages/AccountPage'

function App(): React.JSX.Element {
  // 1. Navigation state
  const [currentTab, setCurrentTab] = useState<NavTab>('dashboard')

  // 2. Projects State
  const [projects, setProjects] = useState<Project[]>([])
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null)

  // 3. Timer State driven by Main Process
  const [timerState, setTimerState] = useState<TimerState>({
    entryId: null,
    projectId: null,
    startedAt: null,
    accumulatedMs: 0,
    status: 'stopped',
    pauseReason: null,
    pausedAt: null,
    lastHeartbeatAt: null,
    elapsedSeconds: 0
  })
  const [displayElapsedSeconds, setDisplayElapsedSeconds] = useState<number>(0)
  const timerStateRef = useRef<TimerState>(timerState)
  timerStateRef.current = timerState

  // 4. Activity State Machine (single source of truth from Main)
  const [activityState, setActivityState] = useState<ActivityState>({
    status: 'paused',
    appName: null,
    windowTitle: null,
    updatedAt: Date.now()
  })

  // 5. Recovery Notice
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null)

  // 6. Timeline Activities & Saved Entries State
  const [savedActivities, setSavedActivities] = useState<TimelineActivityItem[]>([])
  const [todayEntries, setTodayEntries] = useState<TimeEntry[]>([])

  // 7. Sync & Auth States
  const [syncState, setSyncState] = useState<SyncStateSnapshot | undefined>(undefined)
  const [authStatus, setAuthStatus] = useState<AuthStatus | undefined>(undefined)

  // Clean up any stale theme or task keys from localStorage on mount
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

  // Guard against state updates after unmount
  const isMountedRef = useRef<boolean>(true)
  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  // Calculate elapsed seconds strictly from timer state
  const computeElapsedFromState = (state: TimerState): number => {
    if (state.status === 'running' && state.startedAt) {
      const totalMs = state.accumulatedMs + Math.max(0, Date.now() - state.startedAt)
      return Math.round(totalMs / 1000)
    }
    return Math.round(state.accumulatedMs / 1000)
  }

  // Unified helper to refresh today's saved sessions and activity segments from SQLite
  const refreshTimelineData = useCallback(async (): Promise<void> => {
    try {
      const [entries, rawLogs] = await Promise.all([
        window.api.entries.getToday(),
        window.api.activity.getToday()
      ])
      if (!isMountedRef.current) return

      setTodayEntries(entries)
      const mapped: TimelineActivityItem[] = rawLogs.map((log: ActivityLog) => ({
        id: log.id,
        appName: log.app_name,
        title: log.title,
        timestamp: formatEpochTime(log.started_at),
        startedAt: log.started_at,
        durationMs: log.duration_ms,
        category: log.category
      }))
      setSavedActivities(mapped)
    } catch (err) {
      console.error('[App] Failed to refresh timeline data:', err)
    }
  }, [])

  // Helper to refresh auth status
  const refreshAuthStatus = useCallback(async (): Promise<void> => {
    try {
      if (window.api?.auth?.getStatus) {
        const status = await window.api.auth.getStatus()
        if (isMountedRef.current) {
          setAuthStatus(status)
        }
      }
    } catch (err) {
      console.error('[App] Failed to load auth status:', err)
    }
  }, [])

  // Helper to trigger manual sync
  const handleTriggerSync = useCallback(async (): Promise<void> => {
    try {
      if (window.api?.sync?.trigger) {
        await window.api.sync.trigger()
      }
    } catch (err) {
      console.error('[App] Manual sync trigger failed:', err)
    }
  }, [])

  // Synthesize running segment from live activityState so newest item appears at end of timeline
  const timelineActivities = useMemo(() => {
    if (
      timerState.status === 'running' &&
      activityState.status === 'tracking' &&
      activityState.appName
    ) {
      const alreadySaved = savedActivities.some((item) => item.startedAt === activityState.updatedAt)
      if (!alreadySaved) {
        const liveItem: TimelineActivityItem = {
          appName: activityState.appName,
          title: activityState.windowTitle || '(No title)',
          timestamp: formatEpochTime(activityState.updatedAt),
          startedAt: activityState.updatedAt,
          endedAt: null,
          durationMs: Math.max(0, Date.now() - activityState.updatedAt),
          category: 'app'
        }
        return [liveItem, ...savedActivities]
      }
    }
    return savedActivities
  }, [
    savedActivities,
    timerState.status,
    activityState.status,
    activityState.appName,
    activityState.windowTitle,
    activityState.updatedAt,
    displayElapsedSeconds
  ])

  // Initial load on mount
  useEffect(() => {
    async function loadInitialData(): Promise<void> {
      try {
        const dbProjects = await window.api.projects.getAll()
        if (isMountedRef.current) {
          setProjects(dbProjects)
        }

        const notice = await window.api.timer.getRecoveryNotice()
        if (notice && isMountedRef.current) {
          setRecoveryNotice(notice)
        }

        await refreshTimelineData()
        await refreshAuthStatus()

        // Load active sync state from main process
        if (window.api?.sync?.getState) {
          const sync = await window.api.sync.getState()
          if (isMountedRef.current) {
            setSyncState(sync)
          }
        }

        // Load active timer state from main process
        const state = await window.api.timer.getState()
        if (isMountedRef.current) {
          setTimerState(state)
          setSelectedProjectId(state.projectId)
          setDisplayElapsedSeconds(computeElapsedFromState(state))
        }

        // Load active activity state from main process
        const actState = await window.api.activity.getState()
        if (isMountedRef.current) {
          setActivityState(actState)
        }
      } catch (error) {
        console.error('Error loading initial data from SQLite:', error)
      }
    }

    loadInitialData()
  }, [refreshTimelineData, refreshAuthStatus])

  // Listen to background segmentsChanged event pushed from main process
  useEffect(() => {
    if (!window.api?.activity?.onSegmentsChanged) return

    const unsubscribe = window.api.activity.onSegmentsChanged(() => {
      if (isMountedRef.current) {
        refreshTimelineData()
      }
    })

    return () => unsubscribe()
  }, [refreshTimelineData])

  // Refresh state when window is shown again from background tray
  useEffect(() => {
    const handleWindowShown = async () => {
      if (document.visibilityState === 'visible') {
        try {
          if (window.api?.timer?.getState) {
            const state = await window.api.timer.getState()
            if (isMountedRef.current) {
              setTimerState(state)
              if (state.projectId !== undefined) {
                setSelectedProjectId(state.projectId)
              }
              setDisplayElapsedSeconds(computeElapsedFromState(state))
            }
          }
          if (window.api?.activity?.getState) {
            const actState = await window.api.activity.getState()
            if (isMountedRef.current) {
              setActivityState(actState)
            }
          }
          refreshTimelineData()
        } catch (err) {
          console.error('[App] Error refreshing state on window shown:', err)
        }
      }
    }

    window.addEventListener('focus', handleWindowShown)
    document.addEventListener('visibilitychange', handleWindowShown)
    return () => {
      window.removeEventListener('focus', handleWindowShown)
      document.removeEventListener('visibilitychange', handleWindowShown)
    }
  }, [refreshTimelineData])

  // Timer Tick Effect: Display-only ticker computed from main process timestamps
  useEffect(() => {
    setDisplayElapsedSeconds(computeElapsedFromState(timerState))

    if (timerState.status !== 'running') {
      return
    }

    const intervalId = setInterval(() => {
      setDisplayElapsedSeconds(computeElapsedFromState(timerStateRef.current))
    }, 1000)

    return () => clearInterval(intervalId)
  }, [timerState.status, timerState.startedAt, timerState.accumulatedMs])

  // Subscribe to timer state updates from main process
  useEffect(() => {
    if (!window.api?.timer?.onTimerUpdate) return

    const unsubscribe = window.api.timer.onTimerUpdate((newState: TimerState) => {
      if (!isMountedRef.current) return
      setTimerState(newState)
      setDisplayElapsedSeconds(computeElapsedFromState(newState))
      if (newState.projectId !== undefined) {
        setSelectedProjectId(newState.projectId)
      }
      refreshTimelineData()
    })

    return () => unsubscribe()
  }, [refreshTimelineData])

  // Subscribe to Activity State Machine changes from main process
  useEffect(() => {
    if (!window.api?.activity?.onStateChange) return

    const unsubscribe = window.api.activity.onStateChange((newState: ActivityState) => {
      if (isMountedRef.current) {
        setActivityState(newState)
      }
    })

    return () => unsubscribe()
  }, [])

  // Subscribe to Sync state changes from main process
  useEffect(() => {
    if (!window.api?.sync?.onStateChange) return

    const unsubscribe = window.api.sync.onStateChange((newSyncState: SyncStateSnapshot) => {
      if (isMountedRef.current) {
        setSyncState(newSyncState)
      }
    })

    return () => unsubscribe()
  }, [])

  // Subscribe to Auth unauthorized events
  useEffect(() => {
    if (!window.api?.auth?.onUnauthorized) return

    const unsubscribe = window.api.auth.onUnauthorized(() => {
      if (isMountedRef.current) {
        refreshAuthStatus()
      }
    })

    return () => unsubscribe()
  }, [refreshAuthStatus])

  // Timer Actions
  const handleStartTimer = async (): Promise<void> => {
    try {
      const newState = await window.api.timer.start(selectedProjectId)
      setTimerState(newState)
      await refreshTimelineData()
    } catch (err) {
      console.error('Failed to start timer:', err)
    }
  }

  const handlePauseTimer = async (): Promise<void> => {
    try {
      const newState = await window.api.timer.pause('manual')
      setTimerState(newState)
      await refreshTimelineData()
    } catch (err) {
      console.error('Failed to pause timer:', err)
    }
  }

  const handleResumeTimer = async (): Promise<void> => {
    try {
      const newState = await window.api.timer.resume()
      setTimerState(newState)
      await refreshTimelineData()
    } catch (err) {
      console.error('Failed to resume timer:', err)
    }
  }

  const handleStopTimer = async (): Promise<void> => {
    try {
      const newState = await window.api.timer.stop()
      setTimerState(newState)
      await refreshTimelineData()
    } catch (err) {
      console.error('Failed to stop timer:', err)
    }
  }

  const handleOpenAccount = async (): Promise<void> => {
    setCurrentTab('account')
  }

  return (
    <AppShell
      currentTab={currentTab}
      onSelectTab={setCurrentTab}
      syncState={syncState}
      authStatus={authStatus}
      recoveryNotice={recoveryNotice}
      onDismissRecoveryNotice={() => setRecoveryNotice(null)}
      onManualSync={handleTriggerSync}
    >
      {currentTab === 'dashboard' && (
        <DashboardPage
          timerState={timerState}
          activityState={activityState}
          elapsedSeconds={displayElapsedSeconds}
          projects={projects}
          selectedProjectId={selectedProjectId}
          onSelectProject={setSelectedProjectId}
          onStartTimer={handleStartTimer}
          onPauseTimer={handlePauseTimer}
          onResumeTimer={handleResumeTimer}
          onStopTimer={handleStopTimer}
          todayEntries={todayEntries}
          onOpenSettings={handleOpenAccount}
        />
      )}

      {currentTab === 'timeline' && (
        <TimelinePage activities={timelineActivities} />
      )}

      {currentTab === 'account' && (
        <AccountPage
          authStatus={authStatus}
          syncState={syncState}
          onRefreshAuth={refreshAuthStatus}
          onManualSync={handleTriggerSync}
        />
      )}
    </AppShell>
  )
}

export default App
