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
  adminAddProjectMember,
  adminCreateProject,
  adminDeleteProject,
  adminGetEmployeeProjectBreakdown,
  adminListAssignableUsers,
  adminListManagedProjects,
  adminListProjectMembers,
  adminRemoveProjectMember,
  adminUpdateProject,
  getMyProjectSummary
} from './services/projectsAdminService'
import {
  assertAttendanceRole,
  getAttendanceAlerts,
  getAttendanceAlertsSummary,
  getAttendanceSchedule,
  getDailyAttendance,
  getMonthlyAttendance,
  updateAttendanceSchedule,
  type AttendanceStatus,
  type UpdateAttendanceScheduleInput
} from './services/attendanceService'
import {
  assertAnalyticsRole,
  getAnalyticsAnomalies,
  getAnalyticsApps,
  getAnalyticsCompare,
  getAnalyticsMonthly,
  getAnalyticsOvertime,
  getAnalyticsProductivity,
  getAnalyticsWeekly,
  getAnalyticsWorkload
} from './services/analyticsService'
import {
  assertActivityCategoryRole,
  getUserActivitySummary,
  listAppCategories,
  upsertAppCategory,
  type ActivityCategory
} from './services/activityCategoryService'
import {
  assertAiRole,
  explainAnomaly,
  getAiDailySummary,
  queryNlAnalytics,
  suggestAppCategories,
  type AiAnomalyType
} from './services/aiService'
import {
  assertManagementReportRole,
  exportManagementReportPdf,
  getManagementReport,
  type ManagementReportResponse
} from './services/managementReportService'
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
  adminCreateTask,
  adminDeleteTask,
  adminListTasks,
  adminTaskReport,
  adminTaskSessions,
  adminUpdateTask,
  clearTasksCache,
  getTasks,
  refreshTasks,
  setTaskStatus,
  startTaskTimer,
  stopTaskTimer
} from './services/tasksService'
import {
  closeOpenSessionsForOtherUsers,
  getActiveSession,
  initTaskSessionObserver
} from './services/taskSessionService'
import { registerLeaveIpcHandlers } from './services/leaveIpc'
import { startLeaveRefreshScheduler, stopLeaveRefreshScheduler } from './services/leaveService'
import { registerNotificationIpcHandlers } from './services/notificationIpc'
import { registerAnnouncementIpcHandlers } from './services/announcementIpc'
import { registerMeetingIpcHandlers } from './services/meetingIpc'
import {
  reconnectNotificationSocketWithNewToken,
  startNotificationSocket,
  stopNotificationSocket
} from './services/notificationSocket'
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
  onAccessTokenRefreshed,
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
  onSyncSuccess,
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
  app.on('second-instance', (_event, argv) => {
    if (argv.includes('--hidden')) {
      console.log('[App] second-instance event with --hidden: staying in background tray.')
      return
    }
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
        ? "default-src 'self' 'unsafe-inline' http: ws:; script-src 'self' 'unsafe-inline' 'unsafe-eval' http:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://whopmnpdkaajmxnwtfot.supabase.co; connect-src 'self' ws: http: https:;"
        : "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://whopmnpdkaajmxnwtfot.supabase.co; connect-src 'self';"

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
        clearTasksCache()
        stopLeaveRefreshScheduler()
        stopNotificationSocket()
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
    handleIpc('reports:managementReport', async (_event, filter: unknown) => {
      assertManagementReportRole(getAuthStatus(), ['super_admin', 'admin'])
      const f = (filter && typeof filter === 'object' ? filter : {}) as Record<string, unknown>
      validateAnalyticsDateRange(f)
      return getManagementReport({
        from: typeof f.from === 'string' && f.from !== '' ? f.from : undefined,
        to: typeof f.to === 'string' && f.to !== '' ? f.to : undefined
      })
    })
    handleIpc('reports:exportPdf', async (_event, report: unknown) => {
      assertManagementReportRole(getAuthStatus(), ['super_admin', 'admin'])
      if (!report || typeof report !== 'object') {
        throw new Error('Invalid management report payload')
      }
      return exportManagementReportPdf(report as ManagementReportResponse)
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

    // -----------------------------------------------------------
    // Task-Based Time Tracking IPC Handlers
    // -----------------------------------------------------------
    const assertTaskRole = (allowed: Array<'super_admin' | 'admin' | 'manager'>): void => {
      const auth = getAuthStatus()
      if (!auth.authenticated || !auth.user || !allowed.includes(auth.user.role as 'super_admin' | 'admin' | 'manager')) {
        throw new Error('Forbidden: insufficient permissions for task administration')
      }
    }

    handleIpc('tasks:getMine', async () => {
      return getTasks()
    })
    handleIpc('tasks:refresh', async () => {
      return refreshTasks()
    })
    handleIpc('tasks:start', async (_event, taskId: unknown) => {
      if (typeof taskId !== 'string' || !taskId) {
        throw new Error('taskId is required')
      }
      return startTaskTimer(taskId)
    })
    handleIpc('tasks:stop', async () => {
      return stopTaskTimer()
    })
    handleIpc('tasks:getActiveSession', async () => {
      return getActiveSession()
    })
    handleIpc('tasks:setStatus', async (_event, taskId: unknown, status: unknown) => {
      if (typeof taskId !== 'string' || !taskId) {
        throw new Error('taskId is required')
      }
      if (status !== 'pending' && status !== 'in_progress' && status !== 'completed') {
        throw new Error('Invalid task status')
      }
      return setTaskStatus(taskId, status)
    })

    handleIpc('tasks:adminList', async (_event, filter: unknown) => {
      assertTaskRole(['admin', 'super_admin', 'manager'])
      return adminListTasks((filter ?? {}) as Parameters<typeof adminListTasks>[0])
    })
    handleIpc('tasks:adminCreate', async (_event, input: unknown) => {
      assertTaskRole(['admin', 'super_admin'])
      return adminCreateTask(input as Parameters<typeof adminCreateTask>[0])
    })
    handleIpc('tasks:adminUpdate', async (_event, taskId: unknown, input: unknown) => {
      assertTaskRole(['admin', 'super_admin'])
      if (typeof taskId !== 'string' || !taskId) {
        throw new Error('taskId is required')
      }
      return adminUpdateTask(taskId, input as Parameters<typeof adminUpdateTask>[1])
    })
    handleIpc('tasks:adminDelete', async (_event, taskId: unknown) => {
      assertTaskRole(['admin', 'super_admin'])
      if (typeof taskId !== 'string' || !taskId) {
        throw new Error('taskId is required')
      }
      return adminDeleteTask(taskId)
    })
    handleIpc('tasks:adminReport', async (_event, filter: unknown) => {
      assertTaskRole(['admin', 'super_admin', 'manager'])
      return adminTaskReport((filter ?? {}) as Parameters<typeof adminTaskReport>[0])
    })
    handleIpc('tasks:adminSessions', async (_event, taskId: unknown) => {
      assertTaskRole(['admin', 'super_admin', 'manager'])
      if (typeof taskId !== 'string' || !taskId) {
        throw new Error('taskId is required')
      }
      return adminTaskSessions(taskId)
    })

    // -----------------------------------------------------------
    // Admin Project Management IPC Handlers
    // -----------------------------------------------------------
    const assertProjectAdminRole = (allowed: Array<'super_admin' | 'admin' | 'manager'>): void => {
      const auth = getAuthStatus()
      if (
        !auth.authenticated ||
        !auth.user ||
        !allowed.includes(auth.user.role as 'super_admin' | 'admin' | 'manager')
      ) {
        throw new Error('Forbidden: insufficient permissions for project administration')
      }
    }

    handleIpc('projects:adminList', async (_event, filter: unknown) => {
      assertProjectAdminRole(['admin', 'super_admin', 'manager'])
      const f = (filter && typeof filter === 'object' ? filter : {}) as Record<string, unknown>
      if (f.q !== undefined && typeof f.q !== 'string') {
        throw new Error('Invalid search query')
      }
      if (f.limit !== undefined && (typeof f.limit !== 'number' || !Number.isFinite(f.limit))) {
        throw new Error('Invalid limit')
      }
      if (f.offset !== undefined && (typeof f.offset !== 'number' || !Number.isFinite(f.offset))) {
        throw new Error('Invalid offset')
      }
      return adminListManagedProjects({
        q: typeof f.q === 'string' ? f.q : undefined,
        limit: typeof f.limit === 'number' ? f.limit : undefined,
        offset: typeof f.offset === 'number' ? f.offset : undefined
      })
    })

    handleIpc('projects:adminCreate', async (_event, input: unknown) => {
      assertProjectAdminRole(['admin', 'super_admin'])
      const payload = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
      if (typeof payload.name !== 'string' || payload.name.trim().length === 0) {
        throw new Error('Project name is required')
      }
      return adminCreateProject({ name: payload.name })
    })

    handleIpc('projects:adminUpdate', async (_event, projectId: unknown, input: unknown) => {
      assertProjectAdminRole(['admin', 'super_admin'])
      if (typeof projectId !== 'string' || !projectId) {
        throw new Error('projectId is required')
      }
      const payload = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
      if (typeof payload.name !== 'string' || payload.name.trim().length === 0) {
        throw new Error('Project name is required')
      }
      return adminUpdateProject(projectId, { name: payload.name })
    })

    handleIpc('projects:adminDelete', async (_event, projectId: unknown) => {
      assertProjectAdminRole(['admin', 'super_admin'])
      if (typeof projectId !== 'string' || !projectId) {
        throw new Error('projectId is required')
      }
      return adminDeleteProject(projectId)
    })

    handleIpc('projects:mySummary', async (_event, params: unknown) => {
      const auth = getAuthStatus()
      if (!auth.authenticated || !auth.user) {
        throw new Error('Authentication required')
      }
      const p = (params && typeof params === 'object' ? params : {}) as Record<string, unknown>
      if (p.from !== undefined && typeof p.from !== 'string') throw new Error('Invalid from')
      if (p.to !== undefined && typeof p.to !== 'string') throw new Error('Invalid to')
      if (p.tz !== undefined && typeof p.tz !== 'string') throw new Error('Invalid tz')
      return getMyProjectSummary({
        from: typeof p.from === 'string' ? p.from : undefined,
        to: typeof p.to === 'string' ? p.to : undefined,
        tz: typeof p.tz === 'string' ? p.tz : undefined
      })
    })

    handleIpc('projects:adminEmployeeBreakdown', async (_event, params: unknown) => {
      assertProjectAdminRole(['super_admin', 'admin', 'manager'])
      const p = (params && typeof params === 'object' ? params : {}) as Record<string, unknown>
      if (p.from !== undefined && typeof p.from !== 'string') throw new Error('Invalid from')
      if (p.to !== undefined && typeof p.to !== 'string') throw new Error('Invalid to')
      if (p.tz !== undefined && typeof p.tz !== 'string') throw new Error('Invalid tz')
      if (p.user_id !== undefined && typeof p.user_id !== 'string') throw new Error('Invalid user_id')
      if (p.project_id !== undefined && typeof p.project_id !== 'string') {
        throw new Error('Invalid project_id')
      }
      if (p.limit !== undefined && (typeof p.limit !== 'number' || !Number.isFinite(p.limit))) {
        throw new Error('Invalid limit')
      }
      if (p.offset !== undefined && (typeof p.offset !== 'number' || !Number.isFinite(p.offset))) {
        throw new Error('Invalid offset')
      }
      return adminGetEmployeeProjectBreakdown({
        from: typeof p.from === 'string' ? p.from : undefined,
        to: typeof p.to === 'string' ? p.to : undefined,
        tz: typeof p.tz === 'string' ? p.tz : undefined,
        user_id: typeof p.user_id === 'string' ? p.user_id : undefined,
        project_id: typeof p.project_id === 'string' ? p.project_id : undefined,
        limit: typeof p.limit === 'number' ? p.limit : undefined,
        offset: typeof p.offset === 'number' ? p.offset : undefined
      })
    })

    handleIpc('projects:adminListMembers', async (_event, projectId: unknown) => {
      assertProjectAdminRole(['super_admin', 'admin'])
      if (typeof projectId !== 'string' || !projectId) {
        throw new Error('projectId is required')
      }
      return adminListProjectMembers(projectId)
    })

    handleIpc('projects:adminListAssignableUsers', async (_event, projectId: unknown, filter: unknown) => {
      assertProjectAdminRole(['super_admin', 'admin'])
      if (typeof projectId !== 'string' || !projectId) {
        throw new Error('projectId is required')
      }
      const f = (filter && typeof filter === 'object' ? filter : {}) as Record<string, unknown>
      if (f.q !== undefined && typeof f.q !== 'string') throw new Error('Invalid search query')
      if (f.limit !== undefined && (typeof f.limit !== 'number' || !Number.isFinite(f.limit))) {
        throw new Error('Invalid limit')
      }
      if (f.offset !== undefined && (typeof f.offset !== 'number' || !Number.isFinite(f.offset))) {
        throw new Error('Invalid offset')
      }
      return adminListAssignableUsers(
        projectId,
        typeof f.q === 'string' ? f.q : undefined,
        typeof f.limit === 'number' ? f.limit : undefined,
        typeof f.offset === 'number' ? f.offset : undefined
      )
    })

    handleIpc(
      'projects:adminAddMember',
      async (_event, projectId: unknown, userId: unknown, roleInProject: unknown) => {
        assertProjectAdminRole(['super_admin', 'admin'])
        if (typeof projectId !== 'string' || !projectId) {
          throw new Error('projectId is required')
        }
        if (typeof userId !== 'string' || !userId) {
          throw new Error('userId is required')
        }
        if (
          roleInProject !== undefined &&
          roleInProject !== 'member' &&
          roleInProject !== 'manager'
        ) {
          throw new Error('Invalid roleInProject')
        }
        return adminAddProjectMember(
          projectId,
          userId,
          (roleInProject as 'member' | 'manager' | undefined) ?? 'member'
        )
      }
    )

    handleIpc('projects:adminRemoveMember', async (_event, projectId: unknown, userId: unknown) => {
      assertProjectAdminRole(['super_admin', 'admin'])
      if (typeof projectId !== 'string' || !projectId) {
        throw new Error('projectId is required')
      }
      if (typeof userId !== 'string' || !userId) {
        throw new Error('userId is required')
      }
      return adminRemoveProjectMember(projectId, userId)
    })

    // -----------------------------------------------------------
    // Attendance Management IPC Handlers
    // -----------------------------------------------------------
    const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/
    const MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/
    const ATTENDANCE_STATUSES = new Set<AttendanceStatus>([
      'off_day',
      'holiday',
      'on_leave',
      'half_day_leave',
      'future',
      'absent',
      'not_checked_in',
      'in_progress',
      'incomplete',
      'present',
      'late',
      'early_departure',
      'late_early'
    ])

    handleIpc('attendance:getSchedule', async () => {
      assertAttendanceRole(getAuthStatus(), ['super_admin', 'admin'])
      return getAttendanceSchedule()
    })

    handleIpc('attendance:updateSchedule', async (_event, input: unknown) => {
      assertAttendanceRole(getAuthStatus(), ['super_admin', 'admin'])
      if (!input || typeof input !== 'object') {
        throw new Error('Schedule payload is required')
      }
      const s = input as Record<string, unknown>
      if (typeof s.start_time !== 'string' || typeof s.end_time !== 'string') {
        throw new Error('start_time and end_time are required')
      }
      const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/
      if (!TIME_REGEX.test(s.start_time) || !TIME_REGEX.test(s.end_time)) {
        throw new Error('start_time and end_time must be in HH:MM format')
      }
      if (s.start_time >= s.end_time) {
        throw new Error('start_time must be earlier than end_time')
      }
      if (typeof s.grace_minutes !== 'number' || !Number.isFinite(s.grace_minutes)) {
        throw new Error('grace_minutes must be a finite number')
      }
      if (
        !Array.isArray(s.working_days) ||
        s.working_days.some((d) => typeof d !== 'number' || !Number.isInteger(d))
      ) {
        throw new Error('working_days must be an array of integers')
      }
      if (typeof s.timezone !== 'string' || s.timezone.trim().length === 0) {
        throw new Error('timezone is required')
      }
      if (typeof s.standard_daily_minutes !== 'number' || !Number.isFinite(s.standard_daily_minutes)) {
        throw new Error('standard_daily_minutes must be a finite number')
      }
      if (typeof s.min_entry_seconds !== 'number' || !Number.isFinite(s.min_entry_seconds)) {
        throw new Error('min_entry_seconds must be a finite number')
      }
      return updateAttendanceSchedule({
        start_time: s.start_time,
        end_time: s.end_time,
        grace_minutes: s.grace_minutes,
        working_days: s.working_days as number[],
        timezone: s.timezone,
        standard_daily_minutes: s.standard_daily_minutes,
        min_entry_seconds: s.min_entry_seconds
      } as UpdateAttendanceScheduleInput)
    })

    handleIpc('attendance:daily', async (_event, filter: unknown) => {
      assertAttendanceRole(getAuthStatus(), ['super_admin', 'admin'])
      const f = (filter && typeof filter === 'object' ? filter : {}) as Record<string, unknown>
      if (f.date !== undefined && f.date !== '' && (typeof f.date !== 'string' || !DATE_REGEX.test(f.date))) {
        throw new Error('Invalid date (expected YYYY-MM-DD)')
      }
      if (f.status !== undefined && (typeof f.status !== 'string' || !ATTENDANCE_STATUSES.has(f.status as AttendanceStatus))) {
        throw new Error('Invalid attendance status')
      }
      if (f.q !== undefined && typeof f.q !== 'string') {
        throw new Error('Invalid search query')
      }
      if (f.limit !== undefined && (typeof f.limit !== 'number' || !Number.isFinite(f.limit))) {
        throw new Error('Invalid limit')
      }
      if (f.offset !== undefined && (typeof f.offset !== 'number' || !Number.isFinite(f.offset))) {
        throw new Error('Invalid offset')
      }
      return getDailyAttendance({
        date: typeof f.date === 'string' && f.date !== '' ? f.date : undefined,
        status: typeof f.status === 'string' ? (f.status as AttendanceStatus) : undefined,
        q: typeof f.q === 'string' ? f.q : undefined,
        limit: typeof f.limit === 'number' ? f.limit : undefined,
        offset: typeof f.offset === 'number' ? f.offset : undefined
      })
    })

    handleIpc('attendance:monthly', async (_event, filter: unknown) => {
      assertAttendanceRole(getAuthStatus(), ['super_admin', 'admin'])
      const f = (filter && typeof filter === 'object' ? filter : {}) as Record<string, unknown>
      if (f.month !== undefined && f.month !== '' && (typeof f.month !== 'string' || !MONTH_REGEX.test(f.month))) {
        throw new Error('Invalid month (expected YYYY-MM)')
      }
      if (f.q !== undefined && typeof f.q !== 'string') {
        throw new Error('Invalid search query')
      }
      if (f.limit !== undefined && (typeof f.limit !== 'number' || !Number.isFinite(f.limit))) {
        throw new Error('Invalid limit')
      }
      if (f.offset !== undefined && (typeof f.offset !== 'number' || !Number.isFinite(f.offset))) {
        throw new Error('Invalid offset')
      }
      return getMonthlyAttendance({
        month: typeof f.month === 'string' && f.month !== '' ? f.month : undefined,
        q: typeof f.q === 'string' ? f.q : undefined,
        limit: typeof f.limit === 'number' ? f.limit : undefined,
        offset: typeof f.offset === 'number' ? f.offset : undefined
      })
    })

    handleIpc('attendance:alerts', async (_event, filter: unknown) => {
      assertAttendanceRole(getAuthStatus(), ['super_admin', 'admin'])
      const f = (filter && typeof filter === 'object' ? filter : {}) as Record<string, unknown>
      if (f.date !== undefined && f.date !== '' && (typeof f.date !== 'string' || !DATE_REGEX.test(f.date))) {
        throw new Error('Invalid date (expected YYYY-MM-DD)')
      }
      if (f.limit !== undefined && (typeof f.limit !== 'number' || !Number.isFinite(f.limit))) {
        throw new Error('Invalid limit')
      }
      if (f.offset !== undefined && (typeof f.offset !== 'number' || !Number.isFinite(f.offset))) {
        throw new Error('Invalid offset')
      }
      return getAttendanceAlerts({
        date: typeof f.date === 'string' && f.date !== '' ? f.date : undefined,
        limit: typeof f.limit === 'number' ? f.limit : undefined,
        offset: typeof f.offset === 'number' ? f.offset : undefined
      })
    })

    handleIpc('attendance:alertsSummary', async (_event, filter: unknown) => {
      assertAttendanceRole(getAuthStatus(), ['super_admin', 'admin'])
      const f = (filter && typeof filter === 'object' ? filter : {}) as Record<string, unknown>
      if (f.date !== undefined && f.date !== '' && (typeof f.date !== 'string' || !DATE_REGEX.test(f.date))) {
        throw new Error('Invalid date (expected YYYY-MM-DD)')
      }
      return getAttendanceAlertsSummary({
        date: typeof f.date === 'string' && f.date !== '' ? f.date : undefined
      })
    })

    // --- Advanced Admin Analytics ---
    const validateAnalyticsDateRange = (f: Record<string, unknown>): void => {
      if (f.from !== undefined && f.from !== '' && (typeof f.from !== 'string' || !DATE_REGEX.test(f.from))) {
        throw new Error('Invalid from date (expected YYYY-MM-DD)')
      }
      if (f.to !== undefined && f.to !== '' && (typeof f.to !== 'string' || !DATE_REGEX.test(f.to))) {
        throw new Error('Invalid to date (expected YYYY-MM-DD)')
      }
      if (f.limit !== undefined && (typeof f.limit !== 'number' || !Number.isFinite(f.limit))) {
        throw new Error('Invalid limit')
      }
      if (f.offset !== undefined && (typeof f.offset !== 'number' || !Number.isFinite(f.offset))) {
        throw new Error('Invalid offset')
      }
    }

    handleIpc('analytics:productivity', async (_event, filter: unknown) => {
      assertAnalyticsRole(getAuthStatus(), ['super_admin', 'admin'])
      const f = (filter && typeof filter === 'object' ? filter : {}) as Record<string, unknown>
      validateAnalyticsDateRange(f)
      const sort =
        f.sort === 'duration_desc' || f.sort === 'duration_asc' || f.sort === 'name_asc'
          ? f.sort
          : undefined
      return getAnalyticsProductivity({
        from: typeof f.from === 'string' && f.from !== '' ? f.from : undefined,
        to: typeof f.to === 'string' && f.to !== '' ? f.to : undefined,
        q: typeof f.q === 'string' ? f.q : undefined,
        sort,
        limit: typeof f.limit === 'number' ? f.limit : undefined,
        offset: typeof f.offset === 'number' ? f.offset : undefined
      })
    })

    handleIpc('analytics:compare', async (_event, filter: unknown) => {
      assertAnalyticsRole(getAuthStatus(), ['super_admin', 'admin'])
      const f = (filter && typeof filter === 'object' ? filter : {}) as Record<string, unknown>
      validateAnalyticsDateRange(f)
      if (!Array.isArray(f.user_ids) || f.user_ids.length < 2) {
        throw new Error('Select at least 2 users to compare')
      }
      const userIds = f.user_ids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      return getAnalyticsCompare({
        user_ids: userIds,
        from: typeof f.from === 'string' && f.from !== '' ? f.from : undefined,
        to: typeof f.to === 'string' && f.to !== '' ? f.to : undefined
      })
    })

    handleIpc('analytics:workload', async (_event, filter: unknown) => {
      assertAnalyticsRole(getAuthStatus(), ['super_admin', 'admin'])
      const f = (filter && typeof filter === 'object' ? filter : {}) as Record<string, unknown>
      validateAnalyticsDateRange(f)
      return getAnalyticsWorkload({
        from: typeof f.from === 'string' && f.from !== '' ? f.from : undefined,
        to: typeof f.to === 'string' && f.to !== '' ? f.to : undefined,
        q: typeof f.q === 'string' ? f.q : undefined,
        limit: typeof f.limit === 'number' ? f.limit : undefined,
        offset: typeof f.offset === 'number' ? f.offset : undefined
      })
    })

    handleIpc('analytics:overtime', async (_event, filter: unknown) => {
      assertAnalyticsRole(getAuthStatus(), ['super_admin', 'admin'])
      const f = (filter && typeof filter === 'object' ? filter : {}) as Record<string, unknown>
      validateAnalyticsDateRange(f)
      return getAnalyticsOvertime({
        from: typeof f.from === 'string' && f.from !== '' ? f.from : undefined,
        to: typeof f.to === 'string' && f.to !== '' ? f.to : undefined,
        q: typeof f.q === 'string' ? f.q : undefined,
        limit: typeof f.limit === 'number' ? f.limit : undefined,
        offset: typeof f.offset === 'number' ? f.offset : undefined
      })
    })

    handleIpc('analytics:weekly', async (_event, filter: unknown) => {
      assertAnalyticsRole(getAuthStatus(), ['super_admin', 'admin'])
      const f = (filter && typeof filter === 'object' ? filter : {}) as Record<string, unknown>
      validateAnalyticsDateRange(f)
      return getAnalyticsWeekly({
        from: typeof f.from === 'string' && f.from !== '' ? f.from : undefined,
        to: typeof f.to === 'string' && f.to !== '' ? f.to : undefined,
        user_id: typeof f.user_id === 'string' && f.user_id !== '' ? f.user_id : undefined,
        limit: typeof f.limit === 'number' ? f.limit : undefined,
        offset: typeof f.offset === 'number' ? f.offset : undefined
      })
    })

    handleIpc('analytics:monthly', async (_event, filter: unknown) => {
      assertAnalyticsRole(getAuthStatus(), ['super_admin', 'admin'])
      const f = (filter && typeof filter === 'object' ? filter : {}) as Record<string, unknown>
      validateAnalyticsDateRange(f)
      return getAnalyticsMonthly({
        from: typeof f.from === 'string' && f.from !== '' ? f.from : undefined,
        to: typeof f.to === 'string' && f.to !== '' ? f.to : undefined,
        q: typeof f.q === 'string' ? f.q : undefined,
        limit: typeof f.limit === 'number' ? f.limit : undefined,
        offset: typeof f.offset === 'number' ? f.offset : undefined
      })
    })

    handleIpc('analytics:apps', async (_event, filter: unknown) => {
      assertAnalyticsRole(getAuthStatus(), ['super_admin', 'admin'])
      const f = (filter && typeof filter === 'object' ? filter : {}) as Record<string, unknown>
      validateAnalyticsDateRange(f)
      return getAnalyticsApps({
        from: typeof f.from === 'string' && f.from !== '' ? f.from : undefined,
        to: typeof f.to === 'string' && f.to !== '' ? f.to : undefined,
        q: typeof f.q === 'string' ? f.q : undefined,
        limit: typeof f.limit === 'number' ? f.limit : undefined,
        offset: typeof f.offset === 'number' ? f.offset : undefined
      })
    })

    handleIpc('analytics:anomalies', async (_event, filter: unknown) => {
      assertAnalyticsRole(getAuthStatus(), ['super_admin', 'admin'])
      const f = (filter && typeof filter === 'object' ? filter : {}) as Record<string, unknown>
      validateAnalyticsDateRange(f)
      return getAnalyticsAnomalies({
        from: typeof f.from === 'string' && f.from !== '' ? f.from : undefined,
        to: typeof f.to === 'string' && f.to !== '' ? f.to : undefined,
        q: typeof f.q === 'string' ? f.q : undefined,
        limit: typeof f.limit === 'number' ? f.limit : undefined,
        offset: typeof f.offset === 'number' ? f.offset : undefined
      })
    })

    // --- Activity Categories ---
    const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    handleIpc('activity:listCategories', async () => {
      assertActivityCategoryRole(getAuthStatus(), ['super_admin', 'admin'])
      return listAppCategories()
    })

    handleIpc('activity:userSummary', async (_event, input: unknown) => {
      assertActivityCategoryRole(getAuthStatus(), ['super_admin', 'admin'])
      const payload = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
      if (typeof payload.userId !== 'string' || !UUID_REGEX.test(payload.userId.trim())) {
        throw new Error('Invalid userId (expected UUID)')
      }
      validateAnalyticsDateRange({
        from: payload.from,
        to: payload.to
      })
      return getUserActivitySummary({
        userId: payload.userId.trim(),
        from: typeof payload.from === 'string' && payload.from !== '' ? payload.from : undefined,
        to: typeof payload.to === 'string' && payload.to !== '' ? payload.to : undefined
      })
    })

    handleIpc('activity:upsertCategory', async (_event, input: unknown) => {
      assertActivityCategoryRole(getAuthStatus(), ['super_admin'])
      const payload = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
      const targetValue = typeof payload.target_value === 'string' ? payload.target_value.trim() : ''
      if (!targetValue || targetValue.length > 255) {
        throw new Error('App name is required (1-255 characters)')
      }
      if (
        payload.category !== 'productive' &&
        payload.category !== 'neutral' &&
        payload.category !== 'unproductive'
      ) {
        throw new Error('Invalid category (expected productive, neutral, or unproductive)')
      }
      return upsertAppCategory({
        target_type: 'app',
        target_value: targetValue,
        category: payload.category as ActivityCategory
      })
    })

    // --- AI Daily Summary & App Classification ---
    handleIpc('ai:dailySummary', async (_event, input: unknown) => {
      assertAiRole(getAuthStatus(), ['super_admin', 'admin'])
      const payload = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
      if (typeof payload.user_id !== 'string' || !UUID_REGEX.test(payload.user_id.trim())) {
        throw new Error('Invalid user_id (expected UUID)')
      }
      if (typeof payload.date !== 'string' || !DATE_REGEX.test(payload.date.trim())) {
        throw new Error('Invalid date (expected YYYY-MM-DD)')
      }
      return getAiDailySummary({
        user_id: payload.user_id.trim(),
        date: payload.date.trim()
      })
    })

    handleIpc('ai:suggestAppCategories', async () => {
      assertAiRole(getAuthStatus(), ['super_admin', 'admin'])
      return suggestAppCategories()
    })

    const ANOMALY_TYPES = new Set<AiAnomalyType>([
      'hours_spike',
      'hours_drop',
      'after_hours_burst',
      'low_input_long_session',
      'unproductive_spike',
      'work_on_leave'
    ])
    handleIpc('ai:explainAnomaly', async (_event, input: unknown) => {
      assertAiRole(getAuthStatus(), ['super_admin', 'admin'])
      const payload = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
      if (typeof payload.user_id !== 'string' || !UUID_REGEX.test(payload.user_id.trim())) {
        throw new Error('Invalid user_id (expected UUID)')
      }
      if (typeof payload.date !== 'string' || !DATE_REGEX.test(payload.date.trim())) {
        throw new Error('Invalid date (expected YYYY-MM-DD)')
      }
      if (
        typeof payload.anomaly_type !== 'string' ||
        !ANOMALY_TYPES.has(payload.anomaly_type as AiAnomalyType)
      ) {
        throw new Error('Invalid anomaly_type')
      }
      return explainAnomaly({
        user_id: payload.user_id.trim(),
        date: payload.date.trim(),
        anomaly_type: payload.anomaly_type as AiAnomalyType
      })
    })

    handleIpc('ai:nlAnalyticsQuery', async (_event, input: unknown) => {
      assertAiRole(getAuthStatus(), ['super_admin', 'admin'])
      const payload = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
      const question = typeof payload.question === 'string' ? payload.question.trim() : ''
      if (!question || question.length > 300) {
        throw new Error('Question is required (1-300 characters)')
      }
      return queryNlAnalytics({ question })
    })

    registerLeaveIpcHandlers(handleIpc)
    registerNotificationIpcHandlers(handleIpc)
    registerAnnouncementIpcHandlers(handleIpc)
    registerMeetingIpcHandlers(handleIpc)

    onAccessTokenRefreshed(() => {
      void reconnectNotificationSocketWithNewToken()
    })

    // Hook blocked & re-login lifecycle across timer, sync, and screenshot services
    registerAccountBlockedHook(() => {
      try {
        stopTimer()
      } catch (err) {
        logWarn('auth', 'Failed to stop timer on account blocked', err)
      }
      stopSyncWorker()
      stopScreenshotMonitor()
      stopLeaveRefreshScheduler()
      stopNotificationSocket()
      void purgeOfflineScreenshotQueue()
      clearTasksCache()
    })

    registerLoginSuccessHook(() => {
      const activeUserId = getAuthStatus().user?.id
      if (activeUserId) {
        closeOpenSessionsForOtherUsers(activeUserId)
      }
      initSyncWorker()
      initScreenshotMonitor()
      resetBackoffAndTrigger()
      void refreshTasks()
      startLeaveRefreshScheduler()
      void startNotificationSocket()
    })

    onSyncSuccess(() => {
      void refreshTasks()
    })

    // Initialize boot auto-start and system tray
    initAutoStart()
    initTray()

    // Initialize background sync worker and task session observer
    initTaskSessionObserver()
    initSyncWorker()
    initScreenshotMonitor()
    startLeaveRefreshScheduler()
    void startNotificationSocket()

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
        stopLeaveRefreshScheduler()
        stopNotificationSocket()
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
