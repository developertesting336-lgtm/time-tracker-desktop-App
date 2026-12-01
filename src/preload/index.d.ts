// src/preload/index.d.ts
// Global TypeScript definitions for the typed window.api bridge.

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

export type UserRole = 'admin' | 'manager' | 'employee'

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
  status: string
  click_count: number
  key_count: number
  mouse_active_seconds: number
}

export interface UserActivitySegmentItem {
  id: string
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

export interface TeamUser {
  id: string
  email: string
  name: string
  role: 'admin' | 'manager' | 'employee'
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
  role: 'admin' | 'manager' | 'employee'
  temporary_password: string
}

export interface UpdateUserInput {
  name?: string
  role?: 'admin' | 'manager' | 'employee'
  is_active?: boolean
}

export type UsersResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: { status: number; message: string } }

export interface ScreenshotSettingsState {
  enabled: boolean
  interval_minutes: number
  consent_version_required: number
  consent_accepted: boolean
  local_declined: boolean
  loaded: boolean
}

export interface Api {
  timer: {
    start: (projectId?: string | null) => Promise<TimerState>
    pause: (reason?: PauseReason) => Promise<TimerState>
    resume: () => Promise<TimerState>
    stop: () => Promise<TimerState>
    getState: () => Promise<TimerState>
    getRecoveryNotice: () => Promise<string | null>
    onTimerUpdate: (callback: (state: TimerState) => void) => () => void
  }
  activity: {
    getState: () => Promise<ActivityState>
    getToday: () => Promise<ActivityLog[]>
    getTodaySegments: () => Promise<ActivitySegment[]>
    onStateChange: (callback: (state: ActivityState) => void) => () => void
    onSegmentsChanged: (callback: () => void) => () => void
  }
  system: {
    openSettings: () => Promise<void>
  }
  projects: {
    getAll: () => Promise<Project[]>
    refresh: () => Promise<Project[]>
    onChanged: (callback: () => void) => () => void
  }
  entries: {
    getToday: () => Promise<TimeEntry[]>
  }
  auth: {
    getStatus: () => Promise<AuthStatus>
    login: (
      serverUrl: string | undefined,
      email: string,
      password: string
    ) => Promise<{ success: boolean; status?: AuthStatus; warning?: string; error?: string }>
    logout: () => Promise<{ success: boolean; error?: string }>
    changePassword: (
      currentPassword: string,
      newPassword: string
    ) => Promise<{ success: boolean; error?: string }>
    setServerUrl: (url: string) => Promise<{ success: boolean; error?: string }>
    onChanged: (callback: (status: AuthStatus) => void) => () => void
    onUnauthorized: (callback: () => void) => () => void
  }
  sync: {
    getState: () => Promise<SyncStateSnapshot>
    trigger: () => Promise<void>
    notifyOnline: () => void
    onStateChange: (callback: (state: SyncStateSnapshot) => void) => () => void
  }
  input: {
    getTodayTotals: () => Promise<InputTotals>
    getStatus: () => Promise<InputStatus>
    setEnabled: (enabled: boolean) => Promise<InputStatus>
    onStatsChanged: (callback: (stats: InputStats) => void) => () => void
  }
  reports: {
    summary: (params: ReportsQueryParams) => Promise<ReportResult<ReportSummaryResponse>>
    byUser: (
      params: ReportsQueryParams
    ) => Promise<ReportResult<PaginatedReportResponse<ReportByUserItem>>>
    byProject: (
      params: ReportsQueryParams
    ) => Promise<ReportResult<PaginatedReportResponse<ReportByProjectItem>>>
    byDay: (
      params: ReportsQueryParams
    ) => Promise<ReportResult<PaginatedReportResponse<ReportByDayItem>>>
    userDetails: (userId: string) => Promise<ReportResult<UserDetailsResponse>>
  }
  users: {
    list: () => Promise<UsersResult<TeamUser[]>>
    create: (input: CreateUserInput) => Promise<UsersResult<TeamUser>>
    update: (userId: string, updates: UpdateUserInput) => Promise<UsersResult<TeamUser>>
    resetPassword: (
      userId: string,
      temporaryPassword: string
    ) => Promise<UsersResult<{ success: true }>>
  }

  screenshots: {
    getSettings: () => Promise<ScreenshotSettingsState>
    refreshSettings: () => Promise<ScreenshotSettingsState>
    acceptConsent: () => Promise<{
      success: boolean
      settings: ScreenshotSettingsState
      error?: string
    }>
    declineConsent: () => Promise<ScreenshotSettingsState>
    updateScreenshotSettings: (userId: string, enabled: boolean) => Promise<{
      settings: ScreenshotSettingsState
    }>
    getUserScreenshotSettings: (userId: string) => Promise<{
      settings: ScreenshotSettingsState
    }>
    onSettingsChanged: (callback: (settings: ScreenshotSettingsState) => void) => () => void
  }

  // Compatibility methods
  startTimer: (projectId?: string | null) => Promise<TimerState>
  stopTimer: () => Promise<TimerState>
  getTimerState: () => Promise<TimerState>
  resumeTimer: () => Promise<TimerState>
  getRecoveryNotice: () => Promise<string | null>
  getProjects: () => Promise<Project[]>
  getTodayEntries: () => Promise<TimeEntry[]>
  getTodayActivity: () => Promise<ActivityLog[]>
  onActivityChanged: (callback: (state: ActivityState) => void) => () => void
}

declare global {
  interface Window {
    api: Api
  }
}
