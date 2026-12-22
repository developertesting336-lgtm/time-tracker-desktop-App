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
  AuthStatus,
  InputStats,
  InputStatus,
  InputTotals
} from '../../preload'
import { TimelineActivityItem } from '../../shared/activityUtils'
import { computeLiveElapsedSeconds, formatEpochTime } from '../../shared/timeUtils'

import { AppShell } from './components/layout/AppShell'
import { NavTab } from './components/layout/TopBar'
import { DashboardPage } from './pages/DashboardPage'
import { TimelinePage } from './pages/TimelinePage'
import { MyTasksPage } from './pages/MyTasksPage'
import { HolidayYearView } from './pages/holidays/HolidayYearView'
import { AnnouncementsPage } from './pages/announcements/AnnouncementsPage'
import { AnnouncementsAdminView } from './pages/announcements/AnnouncementsAdminView'
import { MeetingsPage } from './pages/meetings/MeetingsPage'
import { MeetingsAdminView } from './pages/meetings/MeetingsAdminView'
import { NotificationsPage } from './pages/notifications/NotificationsPage'
import { LeavePage } from './pages/leave/LeavePage'
import { LeaveAdminView } from './pages/leave/LeaveAdminView'
import { AccountPage } from './pages/AccountPage'
import { LoginPage } from './pages/LoginPage'
import { AccountBlockedPage } from './pages/AccountBlockedPage'
import { OverviewView } from './pages/dashboard/OverviewView'
import { TasksView } from './pages/dashboard/TasksView'
import { ProjectsManageView } from './pages/dashboard/ProjectsManageView'
import { AttendanceView } from './pages/dashboard/AttendanceView'
import { AnalyticsView } from './pages/dashboard/AnalyticsView'
import { AskAiView } from './pages/dashboard/AskAiView'
import { ReportsView } from './pages/dashboard/ReportsView'
import { SuperAdminDashboard } from './pages/superadmin/SuperAdminDashboard'

type AdminSubSection =
  | 'overview'
  | 'projects'
  | 'tasks'
  | 'leave'
  | 'announcements'
  | 'meetings'
  | 'attendance'
  | 'analytics'
  | 'ask_ai'
  | 'reports'

type SuperAdminSubSection = 'console' | Exclude<AdminSubSection, 'overview'>

const SHARED_ADMIN_TABS: Array<{ id: Exclude<AdminSubSection, 'overview'>; label: string; attendanceOnly?: boolean }> = [
  { id: 'projects', label: 'Projects' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'leave', label: 'Leave & Holidays' },
  { id: 'announcements', label: 'Announcements' },
  { id: 'meetings', label: 'Meetings' },
  { id: 'attendance', label: 'Attendance', attendanceOnly: true },
  { id: 'analytics', label: 'Analytics', attendanceOnly: true },
  { id: 'ask_ai', label: 'Ask AI', attendanceOnly: true },
  { id: 'reports', label: 'Reports', attendanceOnly: true }
]

function App(): React.JSX.Element {
  // 1. Navigation state
  const [currentTab, setCurrentTab] = useState<NavTab>('dashboard')
  const [adminSection, setAdminSection] = useState<AdminSubSection>('overview')
  const [superAdminSection, setSuperAdminSection] = useState<SuperAdminSubSection>('console')
  const [announcementUnreadCount, setAnnouncementUnreadCount] = useState<number>(0)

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
  const [showReauthLogin, setShowReauthLogin] = useState<boolean>(false)

  // 8. Input Tracking States (Phase 6.5)
  const [inputTotals, setInputTotals] = useState<InputTotals>({
    keys: 0,
    clicks: 0,
    mouseActiveSeconds: 0
  })
  const [inputLiveStats, setInputLiveStats] = useState<InputStats | null>(null)
  const [inputStatus, setInputStatus] = useState<InputStatus>({
    available: true,
    enabled: false,
    reason: 'disabled'
  })
  const lastInputBucketStartRef = useRef<number>(0)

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
    return computeLiveElapsedSeconds({
      status: state.status,
      startedAt: state.startedAt,
      accumulatedMs: state.accumulatedMs
    })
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

        // Load initial input tracking totals & status
        try {
          if (window.api?.input?.getTodayTotals && window.api?.input?.getStatus) {
            const [totals, initialStatus] = await Promise.all([
              window.api.input.getTodayTotals(),
              window.api.input.getStatus()
            ])
            let finalStatus = initialStatus
            if (
              initialStatus.available &&
              !initialStatus.enabled &&
              initialStatus.reason === 'disabled' &&
              window.api?.input?.setEnabled
            ) {
              finalStatus = await window.api.input.setEnabled(true)
            }
            if (isMountedRef.current) {
              setInputTotals(totals)
              setInputStatus(finalStatus)
            }
          }
        } catch (err) {
          console.error('[App] Failed to load input tracking state:', err)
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

  // Listen for project list refreshes from main process
  useEffect(() => {
    if (!window.api?.projects?.onChanged) return

    const unsubscribe = window.api.projects.onChanged(() => {
      window.api.projects
        .getAll()
        .then((dbProjects) => {
          if (isMountedRef.current) {
            setProjects(dbProjects)
          }
        })
        .catch((err) => {
          console.error('[App] Failed to reload projects:', err)
        })
    })

    return () => unsubscribe()
  }, [])

  // Default to Personal project when timer is stopped and selection is empty or disappeared
  const effectiveSelectedProjectId = useMemo(() => {
    if (timerState.status !== 'stopped') return selectedProjectId
    if (selectedProjectId !== null && projects.some((p) => p.id === selectedProjectId)) {
      return selectedProjectId
    }
    const personal = projects.find((p) => Boolean(p.is_personal))
    return personal ? personal.id : (projects[0]?.id ?? null)
  }, [projects, selectedProjectId, timerState.status])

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

  // Subscribe to Auth changes, blocked & unauthorized events
  useEffect(() => {
    const unsubUnauthorized = window.api?.auth?.onUnauthorized?.(() => {
      if (isMountedRef.current) {
        refreshAuthStatus()
      }
    })
    const unsubBlocked = window.api?.auth?.onBlocked?.(() => {
      if (isMountedRef.current) {
        refreshAuthStatus()
      }
    })
    const unsubChanged = window.api?.auth?.onChanged?.((status: AuthStatus) => {
      if (isMountedRef.current) {
        setAuthStatus(status)
        if (status.authenticated) {
          setShowReauthLogin(false)
        }
      }
    })

    return () => {
      unsubUnauthorized?.()
      unsubBlocked?.()
      unsubChanged?.()
    }
  }, [refreshAuthStatus])

  // Notify main process when browser/OS network comes back online
  useEffect(() => {
    const handleOnline = (): void => {
      window.api?.sync?.notifyOnline?.()
    }
    window.addEventListener('online', handleOnline)
    return () => window.removeEventListener('online', handleOnline)
  }, [])

  // Subscribe to Input Tracking stats updates from main process
  useEffect(() => {
    if (!window.api?.input?.onStatsChanged) return

    const unsubscribe = window.api.input.onStatsChanged((stats: InputStats) => {
      if (!isMountedRef.current) return
      setInputLiveStats(stats)
      if (stats.bucketStart !== lastInputBucketStartRef.current) {
        lastInputBucketStartRef.current = stats.bucketStart
        window.api.input
          .getTodayTotals()
          .then((totals) => {
            if (isMountedRef.current) {
              setInputTotals(totals)
            }
          })
          .catch((err) => {
            console.error('[App] Failed to refresh input totals:', err)
          })
      }
    })

    return () => unsubscribe()
  }, [])

  // Refresh DB input totals and clear live bucket when timer pauses or stops
  useEffect(() => {
    if (timerState.status === 'running') return
    lastInputBucketStartRef.current = 0
    if (window.api?.input?.getTodayTotals) {
      window.api.input
        .getTodayTotals()
        .then((totals) => {
          if (isMountedRef.current) {
            setInputLiveStats(null)
            setInputTotals(totals)
          }
        })
        .catch((err) => {
          console.error('[App] Failed to refresh input totals on timer pause/stop:', err)
        })
    }
  }, [timerState.status])

  // Timer Actions
  const handleStartTimer = async (): Promise<void> => {
    try {
      const newState = await window.api.timer.start(effectiveSelectedProjectId)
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

  const handleRefreshProjects = useCallback(async (): Promise<void> => {
    if (window.api?.projects?.refresh) {
      const refreshed = await window.api.projects.refresh()
      if (isMountedRef.current) {
        setProjects(refreshed)
      }
    }
  }, [])

  const handleOpenAccount = async (): Promise<void> => {
    setCurrentTab('account')
  }

  const handleSignOut = async (): Promise<void> => {
    try {
      const res = await window.api.auth.logout()
      if (res.success) {
        if (isMountedRef.current) {
          setTodayEntries([])
          setSavedActivities([])
          setInputTotals({ keys: 0, clicks: 0, mouseActiveSeconds: 0 })
          setInputLiveStats(null)
          lastInputBucketStartRef.current = 0
          setSelectedProjectId(null)
          setSyncState(undefined)
          setRecoveryNotice(null)
          setProjects([])
          setCurrentTab('dashboard')
          setAdminSection('overview')
          setSuperAdminSection('console')
        }
        await refreshAuthStatus()
      }
    } catch (err) {
      console.error('Failed to sign out:', err)
    }
  }

  const handleLoginSuccess = async (): Promise<void> => {
    setShowReauthLogin(false)
    if (isMountedRef.current) {
      setSelectedProjectId(null)
      setInputLiveStats(null)
      lastInputBucketStartRef.current = 0
      setRecoveryNotice(null)
    }
    await refreshAuthStatus()
    await refreshTimelineData()

    if (window.api?.projects?.refresh) {
      const refreshed = await window.api.projects.refresh()
      if (isMountedRef.current) {
        setProjects(refreshed)
      }
    }
    if (window.api?.input?.getTodayTotals && window.api?.input?.getStatus) {
      try {
        const [totals, initialStatus] = await Promise.all([
          window.api.input.getTodayTotals(),
          window.api.input.getStatus()
        ])
        let finalStatus = initialStatus
        if (
          initialStatus.available &&
          !initialStatus.enabled &&
          initialStatus.reason === 'disabled' &&
          window.api?.input?.setEnabled
        ) {
          finalStatus = await window.api.input.setEnabled(true)
        }
        if (isMountedRef.current) {
          setInputTotals(totals)
          setInputStatus(finalStatus)
        }
      } catch (err) {
        console.error('[App] Failed to reload input tracking state on login:', err)
      }
    }
    if (window.api?.sync?.getState) {
      try {
        const snap = await window.api.sync.getState()
        if (isMountedRef.current) {
          setSyncState(snap)
        }
      } catch {
        // ignore
      }
    }
    if (window.api?.timer?.getRecoveryNotice) {
      try {
        const notice = await window.api.timer.getRecoveryNotice()
        if (isMountedRef.current) {
          setRecoveryNotice(notice)
        }
      } catch {
        // ignore
      }
    }
    if (window.api?.sync?.trigger) {
      void window.api.sync.trigger()
    }
  }

  const refreshAnnouncementUnreadCount = useCallback(async (): Promise<void> => {
    if (!authStatus?.authenticated || !window.api?.announcements?.unreadCount) {
      setAnnouncementUnreadCount(0)
      return
    }
    try {
      const res = await window.api.announcements.unreadCount()
      if (isMountedRef.current) {
        setAnnouncementUnreadCount(res.unread_count ?? 0)
      }
    } catch {
      // ignore transient poll errors
    }
  }, [authStatus?.authenticated])

  useEffect(() => {
    if (!authStatus?.authenticated) {
      const t = setTimeout(() => setAnnouncementUnreadCount(0), 0)
      return () => clearTimeout(t)
    }
    const t = setTimeout(() => {
      void refreshAnnouncementUnreadCount()
    }, 0)
    const onFocus = (): void => {
      void refreshAnnouncementUnreadCount()
    }
    window.addEventListener('focus', onFocus)
    const unsubChanged = window.api?.announcements?.onChanged?.(() => {
      void refreshAnnouncementUnreadCount()
    })
    const timer = setInterval(() => {
      void refreshAnnouncementUnreadCount()
    }, 60_000)
    return () => {
      clearTimeout(t)
      window.removeEventListener('focus', onFocus)
      unsubChanged?.()
      clearInterval(timer)
    }
  }, [authStatus?.authenticated, authStatus?.user?.id, refreshAnnouncementUnreadCount])

  if (authStatus === undefined) {
    return <div className="h-screen w-screen bg-[#090a0f]" />
  }

  if (authStatus.blocked && !showReauthLogin) {
    return (
      <AccountBlockedPage
        authStatus={authStatus}
        onSwitchAccount={() => setShowReauthLogin(true)}
      />
    )
  }

  const timerActive = timerState.status === 'running' || timerState.status === 'paused'
  const mustShowLogin =
    showReauthLogin ||
    (!authStatus.authenticated && !authStatus.sessionExpired) ||
    (authStatus.sessionExpired && !timerActive)

  if (mustShowLogin) {
    return (
      <LoginPage
        authStatus={authStatus}
        sessionExpiredNotice={authStatus.sessionExpired}
        onLoginSuccess={handleLoginSuccess}
        onCancelReauth={showReauthLogin && timerActive ? () => setShowReauthLogin(false) : undefined}
      />
    )
  }

  const isAdminOrManager =
    Boolean(authStatus.authenticated) &&
    (authStatus.user?.role === 'admin' || authStatus.user?.role === 'manager')
  const isSuperAdmin =
    Boolean(authStatus.authenticated) && authStatus.user?.role === 'super_admin'
  const canViewAttendance =
    Boolean(authStatus.authenticated) &&
    (authStatus.user?.role === 'admin' || authStatus.user?.role === 'super_admin')
  const effectiveTab: NavTab =
    (currentTab === 'admin' && !isAdminOrManager) ||
    (currentTab === 'superadmin' && !isSuperAdmin) ||
    ((currentTab === 'leave' ||
      currentTab === 'holidays' ||
      currentTab === 'announcements' ||
      currentTab === 'meetings' ||
      currentTab === 'notifications') &&
      !authStatus.authenticated)
      ? 'dashboard'
      : currentTab

  const effectiveSuperAdminSection: SuperAdminSubSection =
    (superAdminSection as string) === 'overview' ? 'console' : superAdminSection

  const renderSharedAdminSection = (section: Exclude<AdminSubSection, 'overview'>): React.ReactNode => {
    switch (section) {
      case 'projects':
        return <ProjectsManageView authStatus={authStatus} />
      case 'tasks':
        return <TasksView authStatus={authStatus} />
      case 'leave':
        return <LeaveAdminView authStatus={authStatus} />
      case 'announcements':
        return <AnnouncementsAdminView authStatus={authStatus} />
      case 'meetings':
        return <MeetingsAdminView authStatus={authStatus} />
      case 'attendance':
        return canViewAttendance ? <AttendanceView /> : null
      case 'analytics':
        return canViewAttendance ? <AnalyticsView /> : null
      case 'ask_ai':
        return canViewAttendance ? <AskAiView /> : null
      case 'reports':
        return canViewAttendance ? <ReportsView /> : null
    }
  }

  return (
    <AppShell
      currentTab={effectiveTab}
      onSelectTab={setCurrentTab}
      syncState={syncState}
      authStatus={authStatus}
      timerStatus={timerState.status}
      announcementUnreadCount={announcementUnreadCount}
      recoveryNotice={recoveryNotice}
      onDismissRecoveryNotice={() => setRecoveryNotice(null)}
      onManualSync={handleTriggerSync}
      onSignOut={handleSignOut}
      onSignInFromBanner={() => setShowReauthLogin(true)}
    >
      {effectiveTab === 'dashboard' && (
        <DashboardPage
          timerState={timerState}
          activityState={activityState}
          elapsedSeconds={displayElapsedSeconds}
          projects={projects}
          selectedProjectId={effectiveSelectedProjectId}
          onSelectProject={setSelectedProjectId}
          onRefreshProjects={handleRefreshProjects}
          onStartTimer={handleStartTimer}
          onPauseTimer={handlePauseTimer}
          onResumeTimer={handleResumeTimer}
          onStopTimer={handleStopTimer}
          todayEntries={todayEntries}
          onOpenSettings={handleOpenAccount}
          onOpenAnnouncements={() => setCurrentTab('announcements')}
          inputTotals={inputTotals}
          inputLiveStats={inputLiveStats}
          inputStatus={inputStatus}
        />
      )}

      {effectiveTab === 'timeline' && <TimelinePage activities={timelineActivities} />}

      {effectiveTab === 'tasks' && (
        <MyTasksPage timerState={timerState} todayEntries={todayEntries} />
      )}

      {effectiveTab === 'leave' && (
        <LeavePage
          key={authStatus.user?.id ?? 'anon'}
          currentUserId={authStatus.user?.id ?? ''}
          userRole={authStatus.user?.role}
        />
      )}

      {effectiveTab === 'holidays' && (
        <HolidayYearView
          key={authStatus.user?.id ?? 'anon'}
          currentUserId={authStatus.user?.id ?? ''}
        />
      )}

      {effectiveTab === 'announcements' && (
        <AnnouncementsPage
          key={authStatus.user?.id ?? 'anon'}
          currentUserId={authStatus.user?.id ?? ''}
          onUnreadCountChanged={() => void refreshAnnouncementUnreadCount()}
        />
      )}

      {effectiveTab === 'meetings' && (
        <MeetingsPage
          key={authStatus.user?.id ?? 'anon'}
          currentUserId={authStatus.user?.id ?? ''}
          userRole={authStatus.user?.role as 'user' | 'admin' | 'super_admin' | undefined}
        />
      )}

      {effectiveTab === 'notifications' && (
        <NotificationsPage
          key={authStatus.user?.id ?? 'anon'}
          authStatus={authStatus}
          currentUserId={authStatus.user?.id ?? ''}
          onSelectTab={setCurrentTab}
        />
      )}

      {effectiveTab === 'account' && (
        <AccountPage
          authStatus={authStatus}
          syncState={syncState}
          timerStatus={timerState.status}
          onRefreshAuth={refreshAuthStatus}
          onManualSync={handleTriggerSync}
        />
      )}

      {effectiveTab === 'admin' && isAdminOrManager && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border-subtle)] pb-3">
            {(
              [
                { id: 'overview', label: 'Overview & Activity' },
                ...SHARED_ADMIN_TABS.filter((t) => !t.attendanceOnly || canViewAttendance)
              ] as Array<{ id: AdminSubSection; label: string }>
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setAdminSection(s.id)}
                className={`px-3 py-1.5 rounded-[var(--radius-sm)] text-xs font-semibold cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${adminSection === s.id
                  ? 'bg-[var(--accent-muted)] text-[var(--accent-text)] border border-[var(--accent-primary)]/40'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                  }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          {adminSection === 'overview' ? (
            <OverviewView authStatus={authStatus} />
          ) : (
            renderSharedAdminSection(adminSection)
          )}
        </div>
      )}

      {effectiveTab === 'superadmin' && isSuperAdmin && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border-subtle)] pb-3">
            {(
              [
                { id: 'console', label: 'Console' },
                ...SHARED_ADMIN_TABS.filter((t) => !t.attendanceOnly || canViewAttendance)
              ] as Array<{ id: SuperAdminSubSection; label: string }>
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSuperAdminSection(s.id)}
                className={`px-3 py-1.5 rounded-[var(--radius-sm)] text-xs font-semibold cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)] ${effectiveSuperAdminSection === s.id
                  ? 'bg-[var(--accent-muted)] text-[var(--accent-text)] border border-[var(--accent-primary)]/40'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                  }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          {effectiveSuperAdminSection === 'console' ? (
            <SuperAdminDashboard />
          ) : (
            renderSharedAdminSection(effectiveSuperAdminSection)
          )}
        </div>
      )}
    </AppShell>
  )
}

export default App
