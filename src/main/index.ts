import { app, shell, ipcMain, session } from 'electron'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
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
  acceptScreenshotConsent,
  clearScreenshotState,
  declineScreenshotConsent,
  getScreenshotSettingsState,
  getUserScreenshotSettings,
  initScreenshotMonitor,
  refreshScreenshotSettings,
  stopScreenshotMonitor,
  updateUserScreenshotSettings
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
  setServerUrl,
  restoreSessionOnLaunch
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
  createUser,
  updateUser,
  resetUserPassword,
  CreateUserInput,
  UpdateUserInput
} from './usersService'

process.on('uncaughtException', (error) => {
  console.error('[Process] Uncaught exception:', error)
})

process.on('unhandledRejection', (reason) => {
  console.error('[Process] Unhandled promise rejection:', reason)
})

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
  electronApp.setAppUserModelId('com.electron')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
    window.on('focus', () => resumePollingImmediate())
    window.on('blur', () => resumePollingImmediate())
  })

  // Content Security Policy header enforcement
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const csp = is.dev
      ? "default-src 'self' 'unsafe-inline' http: ws:; script-src 'self' 'unsafe-inline' 'unsafe-eval' http:; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self' ws: http: https:;"
      : "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self';"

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
  ipcMain.handle('projects:getAll', async () => {
    return getSelectableProjects()
  })

  ipcMain.handle('projects:refresh', async () => {
    return refreshProjects()
  })

  // Timer Actions
  ipcMain.handle('timer:start', async (_event, projectId?: unknown) => {
    if (projectId !== undefined && projectId !== null && typeof projectId !== 'string') {
      throw new Error('Invalid projectId: expected string or null/undefined')
    }
    const result = startTimer((projectId as string | null) ?? null)
    startActivityPoller()
    return result
  })

  ipcMain.handle('timer:pause', async (_event, reason?: unknown) => {
    const validReason =
      typeof reason === 'string' && ['manual', 'idle', 'locked', 'sleep'].includes(reason)
        ? (reason as 'manual' | 'idle' | 'locked' | 'sleep')
        : 'manual'
    stopActivityPoller()
    return pauseTimer(validReason)
  })

  ipcMain.handle('timer:resume', async () => {
    return resumeTimer()
  })

  ipcMain.handle('timer:stop', async () => {
    stopActivityPoller()
    return stopTimer()
  })

  ipcMain.handle('timer:getState', async () => {
    return getTimerState()
  })

  ipcMain.handle('timer:getRecoveryNotice', async () => {
    return getRecoveryNotice()
  })

  // Entries & Activities
  ipcMain.handle('entries:getToday', async () => {
    return getTodayEntries().map((entry) => ({
      ...entry,
      project_name: entry.project_id ? getProjectName(entry.project_id) : null
    }))
  })

  ipcMain.handle('activity:getToday', async () => {
    return getTodayActivity()
  })

  ipcMain.handle('activity:getTodaySegments', async () => {
    return getTodaySegments()
  })

  ipcMain.handle('activity:getState', async () => {
    return getActivityState()
  })

  ipcMain.handle('system:openSettings', async () => {
    if (process.platform === 'darwin') {
      shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture')
    }
  })

  // -----------------------------------------------------------
  // User Auth & Sync IPC Handlers
  // -----------------------------------------------------------
  ipcMain.handle('auth:getStatus', async () => {
    return getAuthStatus()
  })

  ipcMain.handle(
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

  ipcMain.handle('auth:logout', async () => {
    const result = await logout()
    if (result.success) {
      clearScreenshotState()
    }
    syncMainWindowSizeForRole()
    return result
  })

  ipcMain.handle(
    'auth:changePassword',
    async (_event, currentPassword: unknown, newPassword: unknown) => {
      if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
        return { success: false, error: 'Current and new passwords are required' }
      }
      return changePassword(currentPassword, newPassword)
    }
  )

  ipcMain.handle('auth:setServerUrl', async (_event, url: unknown) => {
    if (typeof url !== 'string') {
      return { success: false, error: 'Server URL must be a string' }
    }
    return setServerUrl(url)
  })

  ipcMain.handle('sync:getState', async () => {
    return getSyncState()
  })

  ipcMain.handle('sync:trigger', async () => {
    await runSync()
  })

  ipcMain.on('network:online', () => {
    console.log('[App] Network online detected. Resetting sync backoff and triggering sync.')
    resetBackoffAndTrigger()
  })

  // Admin / Manager Reports IPC Handlers
  ipcMain.handle('reports:summary', async (_event, params: ReportsQueryParams) => {
    return fetchReportSummary(params)
  })
  ipcMain.handle('reports:byUser', async (_event, params: ReportsQueryParams) => {
    return fetchReportByUser(params)
  })
  ipcMain.handle('reports:byProject', async (_event, params: ReportsQueryParams) => {
    return fetchReportByProject(params)
  })
  ipcMain.handle('reports:byDay', async (_event, params: ReportsQueryParams) => {
    return fetchReportByDay(params)
  })
  ipcMain.handle('reports:userDetails', async (_event, userId: string) => {
    return fetchUserDetails(userId)
  })

  // Admin User Management IPC Handlers
  ipcMain.handle('users:list', async () => {
    return listUsers()
  })
  ipcMain.handle('users:create', async (_event, input: CreateUserInput) => {
    return createUser(input)
  })
  ipcMain.handle('users:update', async (_event, userId: string, updates: UpdateUserInput) => {
    return updateUser(userId, updates)
  })
  ipcMain.handle('users:resetPassword', async (_event, userId: string, temporaryPassword: string) => {
    return resetUserPassword(userId, temporaryPassword)
  })

  // Input Tracking (opt-in, privacy-safe counts only)
  ipcMain.handle('input:getTodayTotals', async () => {
    return getTodayInputTotals()
  })

  ipcMain.handle('input:getStatus', async () => {
    return getInputStatus()
  })

  ipcMain.handle('input:setEnabled', async (_event, enabled: unknown) => {
    if (typeof enabled !== 'boolean') {
      throw new Error('Invalid enabled: expected boolean')
    }
    return setInputTrackingEnabled(enabled)
  })

  // Screenshot Monitoring & Consent
  ipcMain.handle('screenshots:getSettings', async () => {
    return getScreenshotSettingsState()
  })

  ipcMain.handle('screenshots:refreshSettings', async () => {
    return refreshScreenshotSettings()
  })

  ipcMain.handle('screenshots:acceptConsent', async () => {
    return acceptScreenshotConsent()
  })

  ipcMain.handle('screenshots:declineConsent', async () => {
    return declineScreenshotConsent()
  })

  ipcMain.handle('screenshots:updateUserSettings', async (_, userId, enabled) => {
    return updateUserScreenshotSettings(userId, enabled)
  })

  ipcMain.handle('screenshots:getUserScreenshotSettings', async (_, userId) => {
    const settings = await getUserScreenshotSettings(userId)
    return { settings }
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
    .catch(() => {})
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
