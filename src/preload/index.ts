// src/preload/index.ts
// Preload script exposing ONLY specific, typed, named functions via contextBridge.

import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron'

export type TimerStatus = 'running' | 'paused' | 'stopped'
export type PauseReason = 'manual' | 'idle' | 'locked' | 'sleep' | null

export interface TimerState {
  entryId: string | null
  projectId: string | null
  startedAt: number | null
  accumulatedMs: number
  status: TimerStatus
  pauseReason: PauseReason
  pausedAt: number | null
  lastHeartbeatAt: number | null
  elapsedSeconds: number
}

export type ActivityStatus =
  | 'tracking'
  | 'desktop'
  | 'self'
  | 'locked'
  | 'idle'
  | 'sleeping'
  | 'paused'
  | 'permission_denied'

export interface ActivityState {
  status: ActivityStatus
  appName: string | null
  windowTitle: string | null
  updatedAt: number
}

export interface ActivitySegment {
  id: string
  entry_id: string | null
  app_name: string
  window_title: string
  started_at: number
  ended_at: number
}

export type SyncStatus = 'pending' | 'synced' | 'failed'

export type UserRole = 'super_admin' | 'admin' | 'manager' | 'user'

export interface AuthUser {
  id: string
  email: string
  name: string
  role: UserRole
}

export interface AuthStatus {
  authenticated: boolean
  user: AuthUser | null
  mustChangePassword: boolean
  serverUrl: string
  sessionExpired: boolean
  blocked?: boolean
  encryptionAvailable: boolean
}

export interface SyncStateSnapshot {
  isSyncing: boolean
  pendingCount: number
  failedCount: number
  syncedCount: number
  lastSyncedAt: number | null
  lastError: string | null
}

export interface TimeEntry {
  id: string
  project_id: string | null
  started_at: number
  ended_at: number | null
  duration_ms?: number
  accumulated_ms?: number
  status?: string
  pause_reason?: string | null
  idle_seconds?: number
  last_seen_at?: number | null
  sync_status?: SyncStatus
  sync_attempts?: number
  last_error?: string | null
  synced?: number
  created_at?: number
  updated_at: number | null
  project_name?: string | null
}

export interface ActivityLog {
  id: number
  app_name: string
  title: string
  started_at: number
  ended_at?: number | null
  duration_ms: number
  category: 'app' | 'system'
  time_entry_id: string | null
}

export interface Project {
  id: string
  name: string
  is_personal?: number | boolean
  archived?: number | boolean
  my_role?: string | null
}

export type InputStatusReason =
  | 'ok'
  | 'disabled'
  | 'permission-denied'
  | 'unsupported-wayland'
  | 'load-failed'
  | 'crash-guard'

export interface InputStatus {
  available: boolean
  enabled: boolean
  reason: InputStatusReason
}

export interface InputStats {
  keys: number
  clicks: number
  mouseActiveSeconds: number
  bucketStart: number
  entryId: string | null
}

export interface InputTotals {
  keys: number
  clicks: number
  mouseActiveSeconds: number
}

export interface ReportsQueryParams {
  from: string
  to: string
  tz?: string
  project_id?: string
  user_id?: string
  limit?: number
  offset?: number
}

export interface InputTotalsReport {
  key_count: number
  click_count: number
  mouse_active_seconds: number
}

export interface OpenReportEntry {
  id: string
  user_id: string | null
  user_name: string | null
  user_email: string | null
  project_id: string | null
  project_name: string | null
  device_name?: string | null
  status: string
  started_at: string
}

export interface ReportSummaryResponse {
  from: string
  to: string
  totals: {
    entry_count: number
    total_duration_ms: number
    flagged_entries_count: number
    input_totals: InputTotalsReport
  }
  open_entries: {
    count: number
    entries: OpenReportEntry[]
  }
}

export interface ReportByUserItem {
  user_id: string | null
  user_name: string
  user_email: string | null
  entry_count: number
  total_duration_ms: number
  flagged_entries_count: number
  open_entries_count: number
  devices_used?: string[]
  input_totals: InputTotalsReport
}

export interface ReportByProjectItem {
  project_id: string | null
  project_name: string
  is_personal: boolean
  entry_count: number
  total_duration_ms: number
  flagged_entries_count: number
  open_entries_count: number
  input_totals: InputTotalsReport
}

export interface ReportByDayItem {
  date: string
  entry_count: number
  total_duration_ms: number
  flagged_entries_count: number
  open_entries_count: number
  input_totals: InputTotalsReport
}

export interface PaginatedReportResponse<T> {
  from: string
  to: string
  total: number
  limit: number
  offset: number
  items: T[]
}

export type ReportResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: { status: number; message: string } }

export interface UserSessionItem {
  id: string
  started_at: string
  ended_at: string | null
  duration_ms: number
  accumulated_ms: number
  updated_at: string | null
  status: string
  click_count: number
  key_count: number
  mouse_active_seconds: number
  segments?: UserActivitySegmentItem[]
}

export interface UserActivitySegmentItem {
  id: string
  entry_id?: string
  app_name: string
  window_title: string
  started_at: string
  ended_at: string
  duration_ms: number
}

export interface UserDetailsResponse {
  supported: boolean
  sessions: UserSessionItem[]
  segments: UserActivitySegmentItem[]
}

export interface AdminUsersListQuery {
  search?: string
  role?: 'admin' | 'manager' | 'user'
  status?: 'active' | 'blocked'
  page?: number
  pageSize?: number
  sort?: string
  from?: string
  to?: string
  tz?: string
}

export interface AdminUserListItem {
  id: string
  email: string
  name: string
  role: 'admin' | 'manager' | 'user'
  is_active: boolean
  status: 'active' | 'blocked'
  uses_default_password: boolean
  tracking_status: 'running' | 'paused' | 'stopped'
  today_duration_ms: number
  total_duration_ms: number
  today_clicks: number
  total_clicks: number
  today_keys: number
  total_keys: number
  today_mouse_seconds: number
  created_at: string
  updated_at: string
}

export interface AdminUsersListResponse {
  items: AdminUserListItem[]
  total: number
  page: number
  pageSize: number
}

export interface TeamUser {
  id: string
  email: string
  name: string
  role: 'admin' | 'manager' | 'user'
  is_active: boolean
  must_change_password: boolean
  failed_login_count: number
  locked_until: string | null
  created_at: string
  updated_at: string
}

export interface CreateUserInput {
  email: string
  name: string
  role: UserRole
  temporary_password: string
}

export interface UpdateUserInput {
  name?: string
  role?: UserRole
  is_active?: boolean
}

export interface ScreenshotSettingsState {
  enabled: boolean
  interval_minutes: number
  consent_accepted: boolean
  stored_count: number
  max_per_user: number
  loaded: boolean
}

export type UsersResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: { status: number; message: string } }

export interface SuperAdminDashboardStats {
  total_users: number
  active_users: number
  blocked_users: number
  total_admins: number
  active_admins: number
  blocked_admins?: number
  total_employees?: number
  active_employees?: number
  total_screenshots: number
  active_timers: number
  live_sessions?: number
}

export interface SuperAdminUserItem {
  id: string
  email: string
  name: string
  role: UserRole
  is_active: boolean
  must_change_password: boolean
  status: 'active' | 'blocked'
  blocked_at: string | null
  blocked_by: string | null
  cascade_blocked_by?: string | null
  admin_id: string | null
  admin_name?: string | null
  admin_email?: string | null
  scope_mode: 'all' | 'assigned'
  today_duration_ms?: number
  total_duration_ms?: number
  total_clicks?: number
  total_keys?: number
  created_at: string
  updated_at: string
}

export interface AdminPermissions {
  view_screenshots: boolean
  create_users: boolean
  export_reports: boolean
  edit_projects: boolean
}

export interface AdminWithDetails extends SuperAdminUserItem {
  assigned_users_count: number
  total_duration_ms?: number
  permissions: AdminPermissions
}

export interface SuperAdminUsersQuery {
  search?: string
  role?: UserRole
  status?: 'active' | 'blocked'
  admin_id?: string
  is_active?: boolean
  tz?: string
  limit?: number
  offset?: number
}

export interface SuperAdminScreenshotsQuery {
  admin_id?: string
  user_id?: string
  from?: string
  to?: string
  limit?: number
  offset?: number
}

export interface SuperAdminScreenshotItem {
  id: string
  entry_id: string
  user_id: string
  user_name: string | null
  user_email: string | null
  admin_id: string | null
  captured_at: string
  size_bytes: number
  width: number | null
  height: number | null
  created_at: string
}

export interface AuditLogItem {
  id: string
  actor_id: string | null
  actor_email?: string | null
  actor_name?: string | null
  action: string
  target_type: string
  target_id: string | null
  metadata: Record<string, unknown>
  created_at: string
}

export type SuperAdminResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: { status: number; message: string } }

// Named, strictly validated API bridge
const api = {
  // Timer Service
  timer: {
    start: (projectId?: string | null): Promise<TimerState> =>
      ipcRenderer.invoke('timer:start', projectId),
    pause: (reason: PauseReason = 'manual'): Promise<TimerState> =>
      ipcRenderer.invoke('timer:pause', reason),
    resume: (): Promise<TimerState> =>
      ipcRenderer.invoke('timer:resume'),
    stop: (): Promise<TimerState> => ipcRenderer.invoke('timer:stop'),
    getState: (): Promise<TimerState> => ipcRenderer.invoke('timer:getState'),
    getRecoveryNotice: (): Promise<string | null> =>
      ipcRenderer.invoke('timer:getRecoveryNotice'),
    onTimerUpdate: (callback: (state: TimerState) => void): (() => void) => {
      const listener = (_: IpcRendererEvent, state: TimerState): void => callback(state)
      ipcRenderer.on('timer:stateChanged', listener)
      return () => {
        ipcRenderer.removeListener('timer:stateChanged', listener)
      }
    }
  },

  // Activity Tracking & State Machine
  activity: {
    getState: (): Promise<ActivityState> => ipcRenderer.invoke('activity:getState'),
    getToday: (): Promise<ActivityLog[]> => ipcRenderer.invoke('activity:getToday'),
    getTodaySegments: (): Promise<ActivitySegment[]> =>
      ipcRenderer.invoke('activity:getTodaySegments'),
    onStateChange: (callback: (state: ActivityState) => void): (() => void) => {
      const listener = (_: IpcRendererEvent, state: ActivityState): void => callback(state)
      ipcRenderer.on('activity:stateChanged', listener)
      return () => {
        ipcRenderer.removeListener('activity:stateChanged', listener)
      }
    },
    onSegmentsChanged: (callback: () => void): (() => void) => {
      const listener = (): void => callback()
      ipcRenderer.on('activity:segmentsChanged', listener)
      return () => {
        ipcRenderer.removeListener('activity:segmentsChanged', listener)
      }
    }
  },

  // System actions
  system: {
    openSettings: (): Promise<void> => ipcRenderer.invoke('system:openSettings')
  },

  // Projects & Entries
  projects: {
    getAll: (): Promise<Project[]> => ipcRenderer.invoke('projects:getAll'),
    refresh: (): Promise<Project[]> => ipcRenderer.invoke('projects:refresh'),
    onChanged: (callback: () => void): (() => void) => {
      const listener = (): void => callback()
      ipcRenderer.on('projects:changed', listener)
      return () => {
        ipcRenderer.removeListener('projects:changed', listener)
      }
    }
  },
  entries: {
    getToday: (): Promise<TimeEntry[]> => ipcRenderer.invoke('entries:getToday')
  },

  // Auth & Sync
  auth: {
    getStatus: (): Promise<AuthStatus> => ipcRenderer.invoke('auth:getStatus'),
    login: (
      serverUrl: string | undefined,
      email: string,
      password: string
    ): Promise<{ success: boolean; status?: AuthStatus; warning?: string; error?: string }> =>
      ipcRenderer.invoke('auth:login', serverUrl, email, password),
    logout: (): Promise<{ success: boolean; error?: string }> => ipcRenderer.invoke('auth:logout'),
    changePassword: (
      currentPassword: string,
      newPassword: string
    ): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('auth:changePassword', currentPassword, newPassword),
    setServerUrl: (url: string): Promise<{ success: boolean; error?: string }> =>
      ipcRenderer.invoke('auth:setServerUrl', url),
    onChanged: (callback: (status: AuthStatus) => void): (() => void) => {
      const listener = (_: IpcRendererEvent, status: AuthStatus): void => callback(status)
      ipcRenderer.on('auth:changed', listener)
      return () => {
        ipcRenderer.removeListener('auth:changed', listener)
      }
    },
    onUnauthorized: (callback: () => void): (() => void) => {
      const listener = (): void => callback()
      ipcRenderer.on('auth:unauthorized', listener)
      return () => {
        ipcRenderer.removeListener('auth:unauthorized', listener)
      }
    },
    onBlocked: (callback: () => void): (() => void) => {
      const listener = (): void => callback()
      ipcRenderer.on('auth:blocked', listener)
      return () => {
        ipcRenderer.removeListener('auth:blocked', listener)
      }
    }
  },
  sync: {
    getState: (): Promise<SyncStateSnapshot> => ipcRenderer.invoke('sync:getState'),
    trigger: (): Promise<void> => ipcRenderer.invoke('sync:trigger'),
    notifyOnline: (): void => ipcRenderer.send('network:online'),
    onStateChange: (callback: (state: SyncStateSnapshot) => void): (() => void) => {
      const listener = (_: IpcRendererEvent, state: SyncStateSnapshot): void => callback(state)
      ipcRenderer.on('sync:stateChanged', listener)
      return () => {
        ipcRenderer.removeListener('sync:stateChanged', listener)
      }
    }
  },

  // Input Tracking (opt-in, privacy-safe counts only)
  input: {
    getTodayTotals: (): Promise<InputTotals> => ipcRenderer.invoke('input:getTodayTotals'),
    getStatus: (): Promise<InputStatus> => ipcRenderer.invoke('input:getStatus'),
    setEnabled: (enabled: boolean): Promise<InputStatus> =>
      ipcRenderer.invoke('input:setEnabled', enabled),
    onStatsChanged: (callback: (stats: InputStats) => void): (() => void) => {
      const listener = (_: IpcRendererEvent, stats: InputStats): void => callback(stats)
      ipcRenderer.on('input:statsChanged', listener)
      return () => {
        ipcRenderer.removeListener('input:statsChanged', listener)
      }
    }
  },

  // Admin / Manager Reports
  reports: {
    summary: (params: ReportsQueryParams): Promise<ReportResult<ReportSummaryResponse>> =>
      ipcRenderer.invoke('reports:summary', params),
    byUser: (
      params: ReportsQueryParams
    ): Promise<ReportResult<PaginatedReportResponse<ReportByUserItem>>> =>
      ipcRenderer.invoke('reports:byUser', params),
    byProject: (
      params: ReportsQueryParams
    ): Promise<ReportResult<PaginatedReportResponse<ReportByProjectItem>>> =>
      ipcRenderer.invoke('reports:byProject', params),
    byDay: (
      params: ReportsQueryParams
    ): Promise<ReportResult<PaginatedReportResponse<ReportByDayItem>>> =>
      ipcRenderer.invoke('reports:byDay', params),
    userDetails: (userId: string): Promise<ReportResult<UserDetailsResponse>> =>
      ipcRenderer.invoke('reports:userDetails', userId)
  },

  // Admin User Management
  admins: {
    listUsers: (query?: AdminUsersListQuery): Promise<UsersResult<AdminUsersListResponse>> =>
      ipcRenderer.invoke('admins:listUsers', query)
  },

  users: {
    list: (): Promise<UsersResult<TeamUser[]>> => ipcRenderer.invoke('users:list'),
    create: (input: CreateUserInput): Promise<UsersResult<TeamUser>> =>
      ipcRenderer.invoke('users:create', input),
    update: (userId: string, updates: UpdateUserInput): Promise<UsersResult<TeamUser>> =>
      ipcRenderer.invoke('users:update', userId, updates),
    resetPassword: (
      userId: string,
      temporaryPassword?: string,
      useDefaultPassword?: boolean
    ): Promise<UsersResult<{ success: true }>> =>
      ipcRenderer.invoke('users:resetPassword', userId, temporaryPassword, useDefaultPassword),
    getDefaultPasswordStatus: (): Promise<
      UsersResult<{ isSet: boolean; updatedAt: string | null }>
    > => ipcRenderer.invoke('users:getDefaultPasswordStatus'),
    setDefaultPassword: (input: {
      currentPassword: string
      newPassword: string
      signOutUsers?: boolean
    }): Promise<UsersResult<{ isSet: boolean; updatedAt: string | null }>> =>
      ipcRenderer.invoke('users:setDefaultPassword', input)
  },

  // Screenshot Monitoring
  screenshots: {
    getSettings: (): Promise<ScreenshotSettingsState> =>
      ipcRenderer.invoke('screenshots:getSettings'),
    refreshSettings: (): Promise<ScreenshotSettingsState> =>
      ipcRenderer.invoke('screenshots:refreshSettings'),
    capture: (userId: string): Promise<{ ok: true; screenshot_id: string | null }> =>
      ipcRenderer.invoke('screenshots:capture', userId),
    getScreenshots: (
      params: any
    ): Promise<{ items?: any[]; screenshots?: any[]; total?: number; max_per_user?: number }> =>
      ipcRenderer.invoke('screenshots:getScreenshots', params),
    getScreenshotUrl: (screenshotId: string): Promise<{ url: string; filename: string; expires_in_seconds: number }> =>
      ipcRenderer.invoke('screenshots:getScreenshotUrl', screenshotId),
    deleteAll: (
      userId: string
    ): Promise<{ success: boolean; deleted_count: number; failed_count: number }> =>
      ipcRenderer.invoke('screenshots:deleteAll', userId),
    deleteOne: (screenshotId: string): Promise<{ success: boolean }> =>
      ipcRenderer.invoke('screenshots:deleteOne', screenshotId),
    download: (
      screenshotId: string
    ): Promise<{ ok: boolean; canceled?: boolean; filePath?: string }> =>
      ipcRenderer.invoke('screenshots:download', screenshotId),
    onSettingsChanged: (callback: (settings: ScreenshotSettingsState) => void): (() => void) => {
      const listener = (_: IpcRendererEvent, settings: ScreenshotSettingsState): void =>
        callback(settings)
      ipcRenderer.on('screenshots:settingsChanged', listener)
      return () => {
        ipcRenderer.removeListener('screenshots:settingsChanged', listener)
      }
    }
  },

  // Super Admin
  superAdmin: {
    dashboard: (): Promise<SuperAdminResult<SuperAdminDashboardStats>> =>
      ipcRenderer.invoke('superAdmin:dashboard'),
    listUsers: (
      query?: SuperAdminUsersQuery
    ): Promise<
      SuperAdminResult<{ total: number; limit: number; offset: number; items: SuperAdminUserItem[] }>
    > => ipcRenderer.invoke('superAdmin:listUsers', query),
    updateUser: (
      userId: string,
      updates: {
        name?: string
        role?: 'admin' | 'manager' | 'user'
        is_active?: boolean
        admin_id?: string | null
      }
    ): Promise<SuperAdminResult<{ user: SuperAdminUserItem }>> =>
      ipcRenderer.invoke('superAdmin:updateUser', userId, updates),
    blockUser: (
      userId: string,
      reason?: string
    ): Promise<SuperAdminResult<{ user: SuperAdminUserItem }>> =>
      ipcRenderer.invoke('superAdmin:blockUser', userId, reason),
    unblockUser: (userId: string): Promise<SuperAdminResult<{ user: SuperAdminUserItem }>> =>
      ipcRenderer.invoke('superAdmin:unblockUser', userId),
    listAdmins: (): Promise<SuperAdminResult<{ admins: AdminWithDetails[] }>> =>
      ipcRenderer.invoke('superAdmin:listAdmins'),
    createAdmin: (input: {
      email: string
      name: string
      password?: string
    }): Promise<SuperAdminResult<{ admin: SuperAdminUserItem }>> =>
      ipcRenderer.invoke('superAdmin:createAdmin', input),
    updateAdmin: (
      adminId: string,
      updates: { name?: string; is_active?: boolean; scope_mode?: 'all' | 'assigned' }
    ): Promise<SuperAdminResult<{ admin: SuperAdminUserItem }>> =>
      ipcRenderer.invoke('superAdmin:updateAdmin', adminId, updates),
    deactivateAdmin: (
      adminId: string
    ): Promise<SuperAdminResult<{ admin: SuperAdminUserItem; unassigned_count: number }>> =>
      ipcRenderer.invoke('superAdmin:deactivateAdmin', adminId),
    updateAdminPermissions: (
      adminId: string,
      permissions: Partial<AdminPermissions>
    ): Promise<SuperAdminResult<{ permissions: AdminPermissions }>> =>
      ipcRenderer.invoke('superAdmin:updateAdminPermissions', adminId, permissions),
    assignUsers: (
      adminId: string,
      userIds: string[]
    ): Promise<SuperAdminResult<{ assigned_count: number }>> =>
      ipcRenderer.invoke('superAdmin:assignUsers', adminId, userIds),
    listScreenshots: (
      query?: SuperAdminScreenshotsQuery
    ): Promise<
      SuperAdminResult<{
        from: string
        to: string
        total: number
        limit: number
        offset: number
        items: SuperAdminScreenshotItem[]
      }>
    > => ipcRenderer.invoke('superAdmin:listScreenshots', query),
    getScreenshotUrl: (
      screenshotId: string
    ): Promise<SuperAdminResult<{ url: string; expires_in_seconds: number }>> =>
      ipcRenderer.invoke('superAdmin:getScreenshotUrl', screenshotId),
    listAuditLogs: (query?: {
      action?: string
      actor_id?: string
      limit?: number
      offset?: number
    }): Promise<SuperAdminResult<{ total: number; items: AuditLogItem[] }>> =>
      ipcRenderer.invoke('superAdmin:listAuditLogs', query),
    updateMyProfile: (input: {
      name?: string
      email?: string
      currentPassword?: string
    }): Promise<SuperAdminResult<{ user: SuperAdminUserItem }>> =>
      ipcRenderer.invoke('superAdmin:updateMyProfile', input),
    changeMyPassword: (input: {
      currentPassword: string
      newPassword: string
    }): Promise<SuperAdminResult<{ success: boolean; reauth_required?: boolean }>> =>
      ipcRenderer.invoke('superAdmin:changeMyPassword', input)
  },

  diagnostics: {
    reportRendererError: (payload: { source: string; message: string; stack?: string }): void => {
      ipcRenderer.send('renderer:logError', payload)
    }
  },

  // Backward compatibility flat functions
  startTimer: (projectId?: string | null): Promise<TimerState> =>
    ipcRenderer.invoke('timer:start', projectId),
  stopTimer: (): Promise<TimerState> => ipcRenderer.invoke('timer:stop'),
  getTimerState: (): Promise<TimerState> => ipcRenderer.invoke('timer:getState'),
  resumeTimer: (): Promise<TimerState> => ipcRenderer.invoke('timer:resume'),
  getRecoveryNotice: (): Promise<string | null> =>
    ipcRenderer.invoke('timer:getRecoveryNotice'),
  getProjects: (): Promise<Project[]> => ipcRenderer.invoke('projects:getAll'),
  getTodayEntries: (): Promise<TimeEntry[]> => ipcRenderer.invoke('entries:getToday'),
  getTodayActivity: (): Promise<ActivityLog[]> => ipcRenderer.invoke('activity:getToday'),
  onActivityChanged: (callback: (state: ActivityState) => void): (() => void) => {
    const listener = (_: IpcRendererEvent, state: ActivityState): void => callback(state)
    ipcRenderer.on('activity:stateChanged', listener)
    ipcRenderer.on('activity-changed', listener)
    return () => {
      ipcRenderer.removeListener('activity:stateChanged', listener)
      ipcRenderer.removeListener('activity-changed', listener)
    }
  }
}

// Expose in main world via contextBridge
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error('[Preload] Failed to expose api via contextBridge:', error)
  }
} else {
  // @ts-ignore
  window.api = api
}
