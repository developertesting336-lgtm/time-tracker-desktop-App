import { app, shell, ipcMain, session } from 'electron'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { logError, logWarn } from './logger'
import { createIpcHandler } from './ipcHelper'

// Global process error handlers
process.on('unhandledRejection', (reason) => {
  logError('process', 'Unhandled promise rejection in main process', reason)
})

process.on('uncaughtException', (err) => {
  logError('process', 'Uncaught exception in main process', err)
})

const handleIpc = createIpcHandler(ipcMain)
import {
  startActivityPoller,
  stopActivityPoller,
  getActivityState,
  resumePollingImmediate
} from './activityPoller'
import {
  initTimerService,
  startTimer,
  pauseTimer,
  resumeTimer,
  stopTimer,
  getTimerState,
  getRecoveryNotice,
  flushTimerService
} from './timerService'
import { startPresenceService, stopPresenceService } from './services/presence'
import {
  getSelectableProjects,
  getProjectName,
  getTodayEntries,
  getTodayActivity,
  getTodaySegments,
  getTodayInputTotals,
  closeDb
} from './db'
import {
  initProjectsService,
  refreshProjects,
  refreshProjectsOnFocus,
  stopProjectsService
} from './projectsService'
import {
  initInputTracker,
  shutdownInputTracker,
  getInputStatus,
  setInputTrackingEnabled
} from './services/inputTracker'
import {
  captureScreenshotForUser,
  clearScreenshotState,
  deleteAllScreenshotsForUser,
  deleteScreenshot,
  downloadScreenshot,
  getScreenshotSettingsState,
  getScreenshots,
  getScreenshotUrl,
  initScreenshotMonitor,
  purgeOfflineScreenshotQueue,
  refreshScreenshotSettings,
  stopScreenshotMonitor
} from './services/screenshotService'
import {
  createMainWindow,
  showMainWindow,
  setIsAppQuitting,
  syncMainWindowSizeForRole
} from './windowManager'
import { initTray, destroyTray } from './tray'
import { initAutoStart, shouldStartHidden } from './autoStart'
import {
  getAuthStatus,
  login,
  logout,
  changePassword,
  registerAccountBlockedHook,
  registerLoginSuccessHook,
  setServerUrl,
  restoreSessionOnLaunch,
  waitForInitialSessionRestore
} from './auth'
import {
  initSyncWorker,
  stopSyncWorker,
  getSyncState,
  runSync,
  flushSyncOnQuit,
  resetBackoffAndTrigger
} from './syncWorker'
import {
  fetchReportSummary,
  fetchReportByUser,
  fetchReportByProject,
  fetchReportByDay,
  fetchUserDetails,
  ReportsQueryParams
} from './reportsService'
import {
  listUsers,
  listAdminUsers,
  createUser,
  updateUser,
  resetUserPassword,
  getDefaultPasswordStatus,
  setDefaultPassword,
  AdminUsersListQuery,
  CreateUserInput,
  UpdateUserInput
} from './usersService'
import {
  assignUsersToAdmin,
  blockSuperAdminUser,
  changeMyPassword,
  createAdmin,
  deactivateAdmin,
  fetchAdmins,
  fetchSuperAdminAuditLogs,
  fetchSuperAdminDashboard,
  fetchSuperAdminScreenshots,
  fetchSuperAdminScreenshotUrl,
  fetchSuperAdminUsers,
  unblockSuperAdminUser,
  updateAdmin,
  updateAdminPermissions,
  updateMyProfile,
  updateSuperAdminUser
} from './superAdminService'

// Requirement 1: Single instance lock. Second instance focuses existing window.
const gotSingleInstanceLock = app.requestSingleInstanceLock()

if (!gotSingleInstanceLock) {
  console.log('[App] Another instance is already running. Quitting this instance.')
  app.quit()
} else {
  app.on('second-instance', () => {
    console.log('[App] second-instance event: showing existing window.')
    showMainWindow()
  })

  app.whenReady().then(async () => {
    electronApp.setAppUserModelId('com.electron.app')

    app.on('browser-window-created', (_, window) => {
      optimizer.watchWindowShortcuts(window)
      window.on('focus', () => resumePollingImmediate())
      window.on('blur', () => resumePollingImmediate())
    })

    // Content Security Policy header enforcement
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      const csp = is.dev
        ? "default-src 'self' 'unsafe-inline' http: ws:; script-src 'self' 'unsafe-inline' 'unsafe-eval' http:; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://whopmnpdkaajmxnwtfot.supabase.co; connect-src 'self' ws: http: https:;"
        : "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://whopmnpdkaajmxnwtfot.supabase.co; connect-src 'self';"

      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [csp]
        }
      })
    })

    // Initialize SQLite database and evaluate quit/crash recovery
    initTimerService()

    // Initialize projects refresh service & restore user auth session
    initProjectsService()
    restoreSessionOnLaunch()
      .then(() => refreshProjects())
      .then(() => runSync())
      .catch((err) => {
        console.error('[App] Error restoring auth session:', err instanceof Error ? err.message : String(err))
      })

    // -----------------------------------------------------------
    // Register IPC handlers with strict main-process validation
    // -----------------------------------------------------------

    // Projects
    handleIpc('projects:getAll', async () => {
      return getSelectableProjects()
    })

    handleIpc('projects:refresh', async () => {
      return refreshProjects()
    })

    // Timer Actions
    handleIpc('timer:start', async (_event, projectId?: unknown) => {
      if (projectId !== undefined && projectId !== null && typeof projectId !== 'string') {
        throw new Error('Invalid projectId: expected string or null/undefined')
      }
      const result = startTimer((projectId as string | null) ?? null)
      startActivityPoller()
      return result
    })

    handleIpc('timer:pause', async (_event, reason?: unknown) => {
      const validReason =
        typeof reason === 'string' && ['manual', 'idle', 'locked', 'sleep'].includes(reason)
          ? (reason as 'manual' | 'idle' | 'locked' | 'sleep')
          : 'manual'
      stopActivityPoller()
      return pauseTimer(validReason)
    })

    handleIpc('timer:resume', async () => {
      return resumeTimer()
    })

    handleIpc('timer:stop', async () => {
      stopActivityPoller()
      return stopTimer()
    })

    handleIpc('timer:getState', async () => {
      return getTimerState()
    })

    handleIpc('timer:getRecoveryNotice', async () => {
      return getRecoveryNotice()
    })

    // Entries & Activities
    handleIpc('entries:getToday', async () => {
      return getTodayEntries().map((entry) => ({
        ...entry,
        project_name: entry.project_id ? getProjectName(entry.project_id) : null
      }))
    })

    handleIpc('activity:getToday', async () => {
      return getTodayActivity()
    })

    handleIpc('activity:getTodaySegments', async () => {
      return getTodaySegments()
    })

    handleIpc('activity:getState', async () => {
      return getActivityState()
    })

    handleIpc('system:openSettings', async () => {
      if (process.platform === 'darwin') {
        shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture')
      }
    })

    // -----------------------------------------------------------
    // User Auth & Sync IPC Handlers
    // -----------------------------------------------------------
    handleIpc('auth:getStatus', async () => {
      await waitForInitialSessionRestore()
      return getAuthStatus()
    })

    handleIpc(
      'auth:login',
      async (_event, serverUrl: unknown, email: unknown, password: unknown) => {
        const sUrl = typeof serverUrl === 'string' ? serverUrl : undefined
        if (typeof email !== 'string' || typeof password !== 'string') {
          return { success: false, error: 'Email and password are required' }
        }
        const result = await login(sUrl, email, password)
        if (result.success) {
          syncMainWindowSizeForRole()
        }
        return result
      }
    )

    handleIpc('auth:logout', async () => {
      const result = await logout()
      if (result.success) {
        clearScreenshotState()
      }
      syncMainWindowSizeForRole()
      return result
    })

    handleIpc(
      'auth:changePassword',
      async (_event, currentPassword: unknown, newPassword: unknown) => {
        if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
          return { success: false, error: 'Current and new passwords are required' }
        }
        return changePassword(currentPassword, newPassword)
      }
    )

    handleIpc('auth:setServerUrl', async (_event, url: unknown) => {
      if (typeof url !== 'string') {
        return { success: false, error: 'Server URL must be a string' }
      }
      return setServerUrl(url)
    })

    handleIpc('sync:getState', async () => {
      return getSyncState()
    })

    handleIpc('sync:trigger', async () => {
      await runSync()
    })

    ipcMain.on('network:online', () => {
      console.log('[App] Network online detected. Resetting sync backoff and triggering sync.')
      resetBackoffAndTrigger()
    })

    ipcMain.on(
      'renderer:logError',
      (_event, payload: { source?: string; message?: string; stack?: string } | undefined) => {
        const source = payload?.source || 'renderer'
        const message = payload?.message || 'Unknown renderer error'
        logError('renderer', `[${source}] ${message}`, payload?.stack ? { stack: payload.stack } : undefined)
      }
    )

    // Admin / Manager Reports IPC Handlers
    handleIpc('reports:summary', async (_event, params: ReportsQueryParams) => {
      return fetchReportSummary(params)
    })
    handleIpc('reports:byUser', async (_event, params: ReportsQueryParams) => {
      return fetchReportByUser(params)
    })
    handleIpc('reports:byProject', async (_event, params: ReportsQueryParams) => {
      return fetchReportByProject(params)
    })
    handleIpc('reports:byDay', async (_event, params: ReportsQueryParams) => {
      return fetchReportByDay(params)
    })
    handleIpc('reports:userDetails', async (_event, userId: string) => {
      return fetchUserDetails(userId)
    })

    // Admin User Management IPC Handlers
    handleIpc('admins:listUsers', async (_event, query?: AdminUsersListQuery) => {
      return listAdminUsers(query)
    })
    handleIpc('users:list', async () => {
      return listUsers()
    })
    handleIpc('users:create', async (_event, input: CreateUserInput) => {
      return createUser(input)
    })
    handleIpc('users:update', async (_event, userId: string, updates: UpdateUserInput) => {
      return updateUser(userId, updates)
    })
    handleIpc(
      'users:resetPassword',
      async (
        _event,
        userId: string,
        temporaryPassword?: string,
        useDefaultPassword?: boolean
      ) => {
        return resetUserPassword(userId, temporaryPassword, useDefaultPassword)
      }
    )
    handleIpc('users:getDefaultPasswordStatus', async () => {
      return getDefaultPasswordStatus()
    })
    handleIpc(
      'users:setDefaultPassword',
      async (
        _event,
        input: { currentPassword: string; newPassword: string; signOutUsers?: boolean }
      ) => {
        return setDefaultPassword(input)
      }
    )

    // Input Tracking (opt-in, privacy-safe counts only)
    handleIpc('input:getTodayTotals', async () => {
      return getTodayInputTotals()
    })

    handleIpc('input:getStatus', async () => {
      return getInputStatus()
    })

    handleIpc('input:setEnabled', async (_event, enabled: unknown) => {
      if (typeof enabled !== 'boolean') {
        throw new Error('Invalid enabled: expected boolean')
      }
      return setInputTrackingEnabled(enabled)
    })

    // Screenshot Monitoring
    handleIpc('screenshots:getSettings', async () => {
      return getScreenshotSettingsState()
    })

    handleIpc('screenshots:refreshSettings', async () => {
      return refreshScreenshotSettings()
    })

    handleIpc('screenshots:capture', async (_, userId: string) => {
      return captureScreenshotForUser(userId)
    })

    handleIpc('screenshots:getScreenshots', async (_, params: any) => {
      return getScreenshots(params)
    })

    handleIpc('screenshots:getScreenshotUrl', async (_, screenshotId: string) => {
      return getScreenshotUrl(screenshotId)
    })

    handleIpc('screenshots:deleteAll', async (_, userId: string) => {
      return deleteAllScreenshotsForUser(userId)
    })

    handleIpc('screenshots:deleteOne', async (_, screenshotId: string) => {
      return deleteScreenshot(screenshotId)
    })

    handleIpc('screenshots:download', async (_, screenshotId: string) => {
      return downloadScreenshot(screenshotId)
    })

    // Super Admin
    handleIpc('superAdmin:dashboard', async () => {
      return fetchSuperAdminDashboard()
    })

    handleIpc('superAdmin:listUsers', async (_event, query: any) => {
      return fetchSuperAdminUsers(query ?? {})
    })

    handleIpc('superAdmin:updateUser', async (_event, userId: string, updates: any) => {
      return updateSuperAdminUser(userId, updates ?? {})
    })

    handleIpc('superAdmin:blockUser', async (_event, userId: string, reason?: string) => {
      return blockSuperAdminUser(userId, reason)
    })

    handleIpc('superAdmin:unblockUser', async (_event, userId: string) => {
      return unblockSuperAdminUser(userId)
    })

    handleIpc('superAdmin:listAdmins', async () => {
      return fetchAdmins()
    })

    handleIpc(
      'superAdmin:createAdmin',
      async (_event, input: { email: string; name: string; password?: string }) => {
        return createAdmin(input)
      }
    )

    handleIpc('superAdmin:updateAdmin', async (_event, adminId: string, updates: any) => {
      return updateAdmin(adminId, updates ?? {})
    })

    handleIpc('superAdmin:deactivateAdmin', async (_event, adminId: string) => {
      return deactivateAdmin(adminId)
    })

    handleIpc('superAdmin:updateAdminPermissions', async (_event, adminId: string, perms: any) => {
      return updateAdminPermissions(adminId, perms ?? {})
    })

    handleIpc('superAdmin:assignUsers', async (_event, adminId: string, userIds: string[]) => {
      return assignUsersToAdmin(adminId, userIds)
    })

    handleIpc('superAdmin:listScreenshots', async (_event, query: any) => {
      return fetchSuperAdminScreenshots(query ?? {})
    })

    handleIpc('superAdmin:getScreenshotUrl', async (_event, screenshotId: string) => {
      return fetchSuperAdminScreenshotUrl(screenshotId)
    })

    handleIpc('superAdmin:listAuditLogs', async (_event, query: any) => {
      return fetchSuperAdminAuditLogs(query ?? {})
    })

    handleIpc(
      'superAdmin:updateMyProfile',
      async (_event, input: { name?: string; email?: string; currentPassword?: string }) => {
        return updateMyProfile(input ?? {})
      }
    )

    handleIpc(
      'superAdmin:changeMyPassword',
      async (_event, input: { currentPassword: string; newPassword: string }) => {
        return changeMyPassword(input)
      }
    )

    // Hook blocked & re-login lifecycle across timer, sync, and screenshot services
    registerAccountBlockedHook(() => {
      try {
        stopTimer()
      } catch (err) {
        logWarn('auth', 'Failed to stop timer on account blocked', err)
      }
      stopSyncWorker()
      stopScreenshotMonitor()
      void purgeOfflineScreenshotQueue()
    })

    registerLoginSuccessHook(() => {
      initSyncWorker()
      initScreenshotMonitor()
      resetBackoffAndTrigger()
    })

    // Initialize boot auto-start and system tray
    initAutoStart()
    initTray()

    // Initialize background sync worker
    initSyncWorker()
    initScreenshotMonitor()

    // Check if launched with --hidden or wasOpenedAtLogin
    const startHidden = shouldStartHidden()
    createMainWindow(!startHidden)

    // Start background services (independent of window visibility)
    startActivityPoller()
    startPresenceService()
    try {
      initInputTracker()
    } catch (err) {
      console.error('[App] Error initializing input tracker:', err)
    }

    app.on('browser-window-focus', () => {
      void refreshProjectsOnFocus()
    })

    app.on('activate', function () {
      showMainWindow()
    })
  }).catch((err) => {
    logError('app', 'Fatal error during app startup', err)
    app.exit(1)
  })

  let isQuittingFlushDone = false

  app.on('before-quit', (e) => {
    if (isQuittingFlushDone) return
    e.preventDefault()
    isQuittingFlushDone = true

    console.log('[App] before-quit event: flushing state to SQLite and running bounded sync.')
    setIsAppQuitting(true)
    flushTimerService()
    stopActivityPoller()
    stopPresenceService()
    try {
      shutdownInputTracker()
    } catch (err) {
      console.error('[App] Error shutting down input tracker:', err)
    }

    flushSyncOnQuit(2000)
      .catch((err) => {
        logWarn('app', 'Final sync flush on quit failed', err)
      })
      .finally(() => {
        stopSyncWorker()
        stopScreenshotMonitor()
        stopProjectsService()
        destroyTray()
        try {
          closeDb()
        } catch (err) {
          console.error('[App] Error closing SQLite database on quit:', err)
        }
        app.quit()
      })
  })

  app.on('window-all-closed', () => {
    // Requirement 2: 'window-all-closed' must NOT quit the app on any platform.
    // Timer, presence service, activity poller, and DB keep running in the background.
  })
}
