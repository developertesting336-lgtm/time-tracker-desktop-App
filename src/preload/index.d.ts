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
  task_id?: string | null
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
  temporary_password?: string
}

export interface UpdateUserInput {
  name?: string
  role?: UserRole
  is_active?: boolean
}

export type UsersResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: { status: number; message: string } }

export interface ScreenshotSettingsState {
  enabled: boolean
  interval_minutes: number
  consent_accepted: boolean
  stored_count: number
  max_per_user: number
  loaded: boolean
}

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
  unassigned?: boolean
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
  entry_id: string | null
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

export type TaskStatus = 'pending' | 'in_progress' | 'completed'

export interface Task {
  id: string
  project_id: string
  project_name: string
  assignee_id: string
  assignee_name?: string
  assignee_email?: string
  created_by?: string | null
  title: string
  description: string
  estimated_seconds: number
  actual_seconds: number
  status: TaskStatus
  completed_at: string | null
  created_at?: string
  updated_at: string
}

export interface ActiveTaskSession {
  id: string
  task_id: string
  task_title: string
  project_id: string
  user_id: string
  time_entry_id: string | null
  started_at: number
}

export interface TaskSession {
  id: string
  task_id: string
  user_id: string
  time_entry_id: string | null
  started_at: string
  ended_at: string
  active_seconds: number
  created_at: string
}

export interface TaskSessionChangeEvent {
  session: ActiveTaskSession | null
  autoClosedReason?: 'paused' | 'idle_paused' | 'stopped' | 'unavailable'
}

export interface TaskReportRow extends Task {
  active_seconds: number
  elapsed_seconds: number
  sessions_count: number
  variance_seconds: number
  variance_pct: number | null
  over_estimate: boolean
}

export interface TaskReportTotals {
  total_tasks: number
  total_estimated_seconds: number
  total_actual_seconds: number
  over_estimate_count: number
  unassigned_seconds: number
}

export interface ManagedProject {
  id: string
  name: string
  is_personal: boolean
  created_by: string | null
  created_at: string
  updated_at: string
  member_count: number
  task_count: number
  tracked_seconds: number
}

export interface ListManagedProjectsFilter {
  q?: string
  limit?: number
  offset?: number
}

export interface ListManagedProjectsResponse {
  total: number
  limit: number
  offset: number
  items: ManagedProject[]
}

export interface CreateProjectInput {
  name: string
}

export interface UpdateProjectInput {
  name: string
}

export interface MyProjectSummaryFilter {
  from?: string
  to?: string
  tz?: string
}

export interface MyProjectSummaryItem {
  project_id: string | null
  project_name: string
  is_personal: boolean
  entry_count: number
  open_entries_count: number
  total_duration_ms: number
}

export interface MyProjectSummaryResponse {
  from: string | null
  to: string | null
  grand_total_duration_ms: number
  grand_open_entries_count: number
  items: MyProjectSummaryItem[]
}

export interface EmployeeProjectBreakdownFilter {
  from?: string
  to?: string
  tz?: string
  user_id?: string
  project_id?: string
  limit?: number
  offset?: number
}

export interface EmployeeProjectBreakdownItem {
  user_id: string
  user_name: string
  user_email: string
  project_id: string
  project_name: string
  entry_count: number
  open_entries_count: number
  total_duration_ms: number
}

export interface EmployeeProjectBreakdownResponse {
  from: string | null
  to: string | null
  total: number
  limit: number
  offset: number
  grand_total_duration_ms: number
  grand_open_entries_count: number
  items: EmployeeProjectBreakdownItem[]
}

export interface ProjectMemberItem {
  project_id: string
  user_id: string
  email: string
  name: string
  global_role: string
  role_in_project: 'member' | 'manager'
  added_by: string | null
  created_at: string
}

export interface AssignableProjectUser {
  id: string
  name: string
  email: string
  global_role: string
}

export interface AssignableUsersResponse {
  total: number
  limit: number
  offset: number
  users: AssignableProjectUser[]
}

export interface AddProjectMemberResponse {
  project_id: string
  user_id: string
  role_in_project: 'member' | 'manager'
  added_by: string | null
  created_at: string
}

export type AttendanceStatus =
  | 'off_day'
  | 'holiday'
  | 'on_leave'
  | 'half_day_leave'
  | 'future'
  | 'absent'
  | 'not_checked_in'
  | 'in_progress'
  | 'incomplete'
  | 'present'
  | 'late'
  | 'early_departure'
  | 'late_early'

export type AttendanceAlertReason = 'absent' | 'incomplete' | 'not_checked_in'

export interface AttendanceSchedule {
  start_time: string
  end_time: string
  grace_minutes: number
  working_days: number[]
  timezone: string
  standard_daily_minutes: number
  min_entry_seconds: number
  updated_at: string | null
}

export interface UpdateAttendanceScheduleInput {
  start_time: string
  end_time: string
  grace_minutes: number
  working_days: number[]
  timezone: string
  standard_daily_minutes: number
  min_entry_seconds: number
}

export interface DailyAttendanceFilter {
  date?: string
  status?: AttendanceStatus
  q?: string
  limit?: number
  offset?: number
}

export interface DailyAttendanceSummary {
  present: number
  late: number
  early_departure: number
  late_early: number
  absent: number
  not_checked_in: number
  in_progress: number
  incomplete: number
  off_day: number
  early_arrival?: number
  checked_in?: number
  total: number
}

export interface DailyAttendanceItem {
  user_id: string
  user_name: string
  user_email: string
  first_check_in: string | null
  last_check_out: string | null
  total_duration_ms: number
  overtime_ms: number
  status: AttendanceStatus
  is_late: boolean
  is_early_departure: boolean
  late_minutes?: number
  early_arrival_minutes?: number
  early_leave_minutes?: number
  has_open_entry: boolean
}

export interface DailyAttendanceResponse {
  date: string
  schedule: AttendanceSchedule
  summary: DailyAttendanceSummary
  total: number
  limit: number
  offset: number
  items: DailyAttendanceItem[]
}

export interface MonthlyAttendanceFilter {
  month?: string
  q?: string
  limit?: number
  offset?: number
}

export interface MonthlyAttendanceItem {
  user_id: string
  user_name: string
  user_email: string
  working_days: number
  days_present: number
  late_days: number
  early_departures: number
  absences: number
  incomplete_days: number
  total_duration_ms: number
  overtime_ms: number
  off_day_ms: number
  leave_days?: {
    casual: number
    sick: number
    paid: number
    unpaid: number
    total: number
  }
  unpaid_leave_days?: number
}

export interface MonthlyAttendanceResponse {
  month: string
  from: string
  to: string
  schedule: AttendanceSchedule
  total: number
  limit: number
  offset: number
  items: MonthlyAttendanceItem[]
}

export interface AttendanceAlertsFilter {
  date?: string
  limit?: number
  offset?: number
}

export interface AttendanceAlertItem {
  user_id: string
  user_name: string
  user_email: string
  reason: AttendanceAlertReason
}

export interface AttendanceAlertsResponse {
  date: string
  count: number
  total: number
  limit: number
  offset: number
  items: AttendanceAlertItem[]
}

export interface AttendanceAlertsSummaryFilter {
  date?: string
}

export interface AttendanceAlertsSummaryResponse {
  date: string
  count: number
}

export interface AnalyticsProductivityFilter {
  from?: string
  to?: string
  q?: string
  sort?: 'duration_desc' | 'duration_asc' | 'name_asc'
  limit?: number
  offset?: number
}

export interface AnalyticsProductivityItem {
  user_id: string
  user_name: string
  user_email: string
  total_duration_ms: number
  entries_count: number
  active_days: number
  overtime_ms: number
  has_input_data: boolean
  activity_score: number | null
}

export interface AnalyticsProductivityResponse {
  from: string
  to: string
  timezone: string
  activity_score_label: string
  total: number
  limit: number
  offset: number
  summary: {
    total_duration_ms: number
    overtime_ms: number
    avg_activity_score: number | null
  }
  items: AnalyticsProductivityItem[]
}

export interface AnalyticsCompareFilter {
  user_ids: string[]
  from?: string
  to?: string
}

export interface AnalyticsCompareUser {
  user_id: string
  user_name: string
  user_email: string
  total_duration_ms: number
  overtime_ms: number
  days_present: number
  late_days: number
  absences: number
  has_input_data: boolean
  activity_score: number | null
}

export interface AnalyticsCompareResponse {
  from: string
  to: string
  timezone: string
  activity_score_label: string
  users: AnalyticsCompareUser[]
}

export interface AnalyticsBaseFilter {
  from?: string
  to?: string
  q?: string
  limit?: number
  offset?: number
}

export interface AnalyticsWorkloadItem {
  user_id: string
  user_name: string
  user_email: string
  total_duration_ms: number
  expected_ms: number
  utilization_pct: number
  status: 'overloaded' | 'normal'
}

export interface AnalyticsWorkloadResponse {
  from: string
  to: string
  timezone: string
  overload_threshold_pct: number
  total: number
  limit: number
  offset: number
  summary: {
    total_users: number
    overloaded_count: number
    normal_count: number
    avg_utilization: number
  }
  items: AnalyticsWorkloadItem[]
}

export interface AnalyticsOvertimeItem {
  user_id: string
  user_name: string
  user_email: string
  total_duration_ms: number
  regular_ms: number
  overtime_ms: number
  overtime_days: number
}

export interface AnalyticsOvertimeResponse {
  from: string
  to: string
  timezone: string
  total: number
  limit: number
  offset: number
  summary: {
    total_overtime_ms: number
    users_with_overtime: number
  }
  items: AnalyticsOvertimeItem[]
}

export interface AnalyticsWeeklyFilter {
  from?: string
  to?: string
  user_id?: string
  limit?: number
  offset?: number
}

export interface AnalyticsWeeklyItem {
  week_start: string
  week_end: string
  partial: boolean
  total_duration_ms: number
  entries_count: number
  active_users: number
  has_input_data: boolean
  activity_score: number | null
}

export interface AnalyticsWeeklyResponse {
  from: string
  to: string
  timezone: string
  activity_score_label: string
  total: number
  limit: number
  offset: number
  weeks: AnalyticsWeeklyItem[]
}

export interface AnalyticsMonthlyMonth {
  month: string
  from: string
  to: string
  partial: boolean
  total_duration_ms: number
  overtime_ms: number
  days_present: number
  late_days: number
  absences: number
}

export interface AnalyticsMonthlyItem {
  user_id: string
  user_name: string
  user_email: string
  total_duration_ms: number
  overtime_ms: number
  days_present: number
  late_days: number
  absences: number
}

export interface AnalyticsMonthlyResponse {
  from: string
  to: string
  timezone: string
  total: number
  limit: number
  offset: number
  months: AnalyticsMonthlyMonth[]
  items: AnalyticsMonthlyItem[]
  summary: {
    total_duration_ms: number
    overtime_ms: number
    days_present: number
    late_days: number
    absences: number
  }
}

export interface AnalyticsAppsItem {
  user_id: string
  user_name: string
  user_email: string
  productive_ms: number
  neutral_ms: number
  unproductive_ms: number
  unclassified_ms: number
  total_segment_ms: number
}

export interface AnalyticsAppsResponse {
  from: string
  to: string
  timezone: string
  label: string
  total: number
  limit: number
  offset: number
  items: AnalyticsAppsItem[]
}

export type AnomalyType =
  | 'hours_spike'
  | 'hours_drop'
  | 'after_hours_burst'
  | 'low_input_long_session'
  | 'unproductive_spike'
  | 'work_on_leave'

export interface AnalyticsAnomalyItem {
  user_id: string
  user_name: string
  user_email: string
  date: string
  anomaly_type: AnomalyType
  z_score: number
  baseline_value: number
  observed_value: number
  unit: 'minutes' | 'events_per_min'
  description: string
}

export interface AnalyticsAnomaliesResponse {
  from: string
  to: string
  timezone: string
  label: string
  disclaimer: string
  total: number
  limit: number
  offset: number
  items: AnalyticsAnomalyItem[]
}

export type ActivityCategory = 'productive' | 'neutral' | 'unproductive'

export interface AppCategoryListItem {
  app_name: string
  normalized_app: string
  category: ActivityCategory | null
  rule_exists: boolean
  total_ms: number
  updated_at: string | null
}

export interface ListAppCategoriesResponse {
  items: AppCategoryListItem[]
}

export interface UpsertAppCategoryRequest {
  target_type?: 'app'
  target_value: string
  category: ActivityCategory
}

export interface UpsertAppCategoryResponse {
  rule: {
    id: string
    target_type: 'app'
    target_value: string
    category: ActivityCategory
    updated_at: string
  }
}

export interface UserActivityAppItem {
  app_name: string
  normalized_app: string
  category: ActivityCategory | null
  rule_exists: boolean
  total_ms: number
}

export interface UserActivitySummaryResponse {
  user_id: string
  from: string
  to: string
  timezone: string
  category_totals: {
    productive_ms: number
    neutral_ms: number
    unclassified_ms: number
    unproductive_ms: number
  }
  apps: UserActivityAppItem[]
}

export interface AiDailySummaryRequest {
  user_id: string
  date: string
}

export interface AiDailySummaryDataBasis {
  date: string
  timezone: string
  is_working_day: boolean
  status: string
  first_check_in: string | null
  last_check_out: string | null
  late_minutes: number
  early_arrival_minutes: number
  total_tracked_minutes: number
  overtime_minutes: number
  running_timer_excluded: boolean
  activity_score_informational: number | null
  has_input_data: boolean
  projects: Array<{ name: string; tracked_minutes: number }>
}

export interface AiDailySummaryResponse {
  summary: string
  label: string
  model: string
  generated_at: string
  cached: boolean
  data_basis: AiDailySummaryDataBasis
}

export interface AiSavedClassificationItem {
  app_name: string
  category: ActivityCategory
  source: 'browser_rule' | 'ai_auto'
  confidence: number | null
}

export interface AiUnclassifiedAppItem {
  app_name: string
  reason: 'unclassified' | 'low_confidence' | 'missing_prediction'
  confidence: number | null
}

export interface AiSuggestAppCategoriesResponse {
  saved: AiSavedClassificationItem[]
  unclassified: AiUnclassifiedAppItem[]
  skipped_existing_count: number
  counts: {
    discovered: number
    skipped_existing: number
    saved_browsers: number
    saved_ai: number
    unclassified: number
  }
  cached: boolean
  model: string | null
}

export interface AiExplainAnomalyRequest {
  user_id: string
  date: string
  anomaly_type: AnomalyType
}

export interface AiExplainAnomalyResponse {
  explanation: string
  label: string
  disclaimer: string
  model: string
  generated_at: string
  cached: boolean
}

export interface ManagementReportWorkloadUser {
  user_id: string
  user_name: string
  user_email: string
  total_duration_ms: number
  expected_ms: number
  utilization_pct: number
  status: 'overloaded' | 'normal'
}

export interface ManagementReportProjectItem {
  project_id: string
  project_name: string
  total_duration_ms: number
  entry_count: number
}

export interface ManagementReportResponse {
  from: string
  to: string
  timezone: string
  generated_at: string
  labels: {
    app_categories: string
    anomalies: string
  }
  totals: {
    active_users: number
    total_duration_ms: number
    overtime_ms: number
    entries_count: number
  }
  attendance: {
    days_present: number
    late_days: number
    absences: number
  }
  workload: {
    overloaded_count: number
    normal_count: number
    avg_utilization_pct: number
    top_by_hours: ManagementReportWorkloadUser[]
  }
  app_categories: {
    label: string
    productive_ms: number
    neutral_ms: number
    unproductive_ms: number
    unclassified_ms: number
    total_segment_ms: number
  }
  top_projects: ManagementReportProjectItem[]
  anomalies: {
    disclaimer: string
    total_flagged: number
    by_type: Record<string, number>
  }
}

export type NlIntentType =
  | 'top_overtime'
  | 'productivity_ranking'
  | 'workload_overloaded'
  | 'attendance_summary'
  | 'app_categories'
  | 'unsupported'

export type NlPeriod =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'last_week'
  | 'this_month'
  | 'last_month'
  | 'last_7_days'
  | 'last_30_days'

export interface NlAnalyticsQueryRequest {
  question: string
}

export interface NlAnalyticsQueryResponse {
  answer: string
  label: string
  intent: NlIntentType
  period: NlPeriod
  from: string
  to: string
  model: string | null
  cached: boolean
  rows: Array<Record<string, unknown>>
}

export interface CreateTaskInput {
  project_id: string
  assignee_id: string
  title: string
  description?: string
  estimated_seconds: number
}

export interface UpdateTaskInput {
  project_id?: string
  assignee_id?: string
  title?: string
  description?: string
  estimated_seconds?: number
}

export interface ListTasksFilter {
  status?: TaskStatus
  project_id?: string
  assignee_id?: string
  q?: string
  limit?: number
  offset?: number
}

export interface TaskReportFilter {
  status?: TaskStatus
  project_id?: string
  assignee_id?: string
  from?: string
  to?: string
  sort?: 'variance_desc' | 'variance_asc' | 'variance_pct_desc' | 'actual_desc' | 'updated_desc'
}

export type LeaveCode = 'casual' | 'sick' | 'paid' | 'unpaid'
export type LeaveHalfSlot = 'full' | 'first_half' | 'second_half'
export type LeaveRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled'

export interface LeaveTypeWithPolicy {
  id: string
  code: LeaveCode
  name: string
  is_paid: boolean
  yearly_quota: number
  allow_half_day: boolean
  max_consecutive_days: number | null
  min_notice_days: number
  carry_forward_max: number
  reason_required: boolean
  updated_at: string | null
}

export interface LeaveBalanceItem {
  user_id?: string
  user_name?: string
  user_email?: string
  leave_type_id: string
  code: LeaveCode
  name: string
  is_paid: boolean
  year: number
  allocated: number
  carried_forward: number
  adjustment: number
  used: number
  pending: number
  remaining: number | null
}

export interface TeamBalancesQuery {
  year?: number
  search?: string
  page?: number
  page_size?: number
}

export interface PaginatedTeamBalanceEntry {
  leave_type_id: string
  type: LeaveCode
  name: string
  is_paid: boolean
  allocated: number | null
  carried_forward: number
  adjustment: number
  used: number
  pending: number
  remaining: number | null
}

export interface PaginatedTeamUserBalances {
  id: string
  name: string
  role: 'super_admin' | 'admin' | 'manager' | 'user'
  balances: PaginatedTeamBalanceEntry[]
}

export interface PaginatedTeamBalancesResponse {
  year: number
  page: number
  page_size: number
  total: number
  items: PaginatedTeamUserBalances[]
}

export interface LeaveRequestItem {
  id: string
  user_id: string
  user_name: string
  user_email: string
  user_role?: 'super_admin' | 'admin' | 'user'
  canReview?: boolean
  leave_type_id: string
  leave_code: LeaveCode
  leave_name: string
  start_date: string
  end_date: string
  start_half: LeaveHalfSlot
  end_half: LeaveHalfSlot
  total_days: number
  reason?: string
  status: LeaveRequestStatus
  reviewed_by: string | null
  reviewed_at: string | null
  review_note: string | null
  created_at: string
}

export interface HolidayItem {
  id: string
  holiday_date: string
  name: string
  created_at: string
}

export interface LeaveCalendarEntry {
  leave_date: string
  user_id: string
  user_name: string
  leave_code: LeaveCode
  day_fraction: number
  half_slot: LeaveHalfSlot
  status: 'approved' | 'pending'
}

export interface UpdateLeavePolicyInput {
  yearly_quota: number
  allow_half_day: boolean
  max_consecutive_days: number | null
  min_notice_days: number
  carry_forward_max: number
  reason_required: boolean
}

export interface AllocateYearlyLeaveInput {
  year: number
  leave_type_id?: string
  user_ids?: string[]
  allocated?: number
  dry_run?: boolean
  overwrite_existing?: boolean
}

export interface AllocateSkippedBelowCommitted {
  user_id: string
  leave_type_id: string
  requested_allocated: number
  committed_days: number
}

export interface AllocateYearlyLeaveResult {
  dry_run: boolean
  user_count: number
  leave_types_count: number
  estimated_rows: number
  skipped_out_of_scope_count: number
  skipped_below_committed?: AllocateSkippedBelowCommitted[]
  updated_count: number
}

export interface AdjustLeaveBalanceInput {
  user_id: string
  leave_type_id: string
  year: number
  adjustment_delta: number
  adjustment_note?: string
  force?: boolean
}

export interface RolloverLeaveYearInput {
  from_year: number
  to_year: number
  user_ids?: string[]
}

export interface ApplyLeaveInput {
  leave_type_id: string
  start_date: string
  end_date: string
  start_half?: LeaveHalfSlot
  end_half?: LeaveHalfSlot
  reason?: string
}

export interface HolidayConflict {
  date: string
  name: string
}

export type CreateHolidayInput =
  | {
      holiday_date: string
      name: string
    }
  | {
      start_date: string
      end_date: string
      skip_existing?: boolean
      name: string
    }

export interface UpdateHolidayInput {
  holiday_date: string
  name: string
  dry_run?: boolean
}

export interface UpdateHolidayResult {
  dry_run?: boolean
  id?: string
  holiday?: HolidayItem
  affected_leave_requests: number
  affected_users: number
  old_date_affected_leave_requests: number
  old_date_affected_users: number
  new_date_affected_leave_requests: number
  new_date_affected_users: number
}

export interface DeleteHolidayResult {
  dry_run?: boolean
  deleted?: boolean
  id: string
  affected_leave_requests: number
  affected_users: number
}

export interface BulkDeleteHolidaysInput {
  holiday_ids: string[]
  dry_run?: boolean
}

export interface BulkDeleteHolidaysResult {
  dry_run?: boolean
  deleted?: boolean
  count?: number
  deleted_count?: number
  affected_leave_requests: number
  affected_users: number
}

export interface LeaveYearBalanceImpact {
  year: number
  requested_days: number
  remaining_before: number | null
  remaining_after: number | null
}

export type NotificationUserRole = 'user' | 'admin' | 'super_admin'
export type NotificationLink = 'leave' | 'holidays' | 'notifications' | 'announcements' | 'meetings'
export type NotificationAudience = 'all' | 'my_team' | 'users'

export interface NotificationItem {
  id: string
  user_id: string
  type: string
  title: string
  message: string
  link: NotificationLink | null
  sender_id: string | null
  sender_name: string | null
  created_at: string
  read_at: string | null
}

export interface NotificationListQuery {
  limit?: number
  cursor?: string
  unread_only?: boolean
  search?: string
}

export interface NotificationListResponse {
  items: NotificationItem[]
  next_cursor: string | null
}

export type NotificationSendType = 'general' | 'meeting' | 'announcement'

export interface SendNotificationInput {
  title: string
  message: string
  link?: NotificationLink | null
  audience: NotificationAudience
  type?: NotificationSendType
  user_ids?: string[]
}

export interface SendNotificationPreviewResponse {
  recipient_count: number
  excluded_count: number
}

export interface SendNotificationResponse {
  sent_count: number
  excluded_count: number
}

export interface NotificationRecipientItem {
  id: string
  name: string
  role: NotificationUserRole
}

export interface NotificationRecipientsQuery {
  search?: string
  limit?: number
  cursor?: string
}

export interface NotificationRecipientsResponse {
  items: NotificationRecipientItem[]
  next_cursor: string | null
}

export type AnnouncementUserRole = 'user' | 'admin' | 'super_admin'
export type AnnouncementAudienceType = 'all' | 'my_team' | 'users'

export interface AnnouncementAttachmentItem {
  id: string
  file_name: string
  content_type: string
  size_bytes: number
  position: number
  created_at: string
}

export interface AnnouncementAttachmentUploadInput {
  name: string
  data: Uint8Array
}

export interface AnnouncementAttachmentUrlResponse {
  url: string
  expires_in_seconds: number
  file_name: string
  content_type: string
  size_bytes: number
}

export interface VisibleAnnouncementListItem {
  id: string
  title: string
  body: string
  created_by: string | null
  creator_name: string
  created_at: string
  updated_at: string
  is_read: boolean
  attachments: AnnouncementAttachmentItem[]
}

export interface DashboardAnnouncementItem {
  id: string
  title: string
  created_at: string
  is_read: boolean
}

export interface ManageAnnouncementItem {
  id: string
  title: string
  audience_type: AnnouncementAudienceType
  audience_label: string
  read_count: number
  attachment_count: number
  created_by: string | null
  creator_name: string
  creator_role: AnnouncementUserRole | null
  created_at: string
  updated_at: string
}

export interface ManageAnnouncementDetail extends ManageAnnouncementItem {
  body: string
  attachments: AnnouncementAttachmentItem[]
}

export interface AnnouncementListQuery {
  page?: number
  pageSize?: number
  unreadOnly?: boolean
  search?: string
}

export interface AnnouncementManageQuery {
  page?: number
  pageSize?: number
  scope?: 'mine' | 'all'
}

export interface CreateAnnouncementInput {
  title: string
  body: string
  audience_type: AnnouncementAudienceType
  selected_user_ids?: string[]
  files?: AnnouncementAttachmentUploadInput[]
}

export interface UpdateAnnouncementInput {
  title?: string
  body?: string
  keep_attachment_ids?: string[]
  files?: AnnouncementAttachmentUploadInput[]
}

export type MeetingAudienceType = 'all' | 'my_team' | 'users'
export type MeetingStatus = 'scheduled' | 'cancelled'

export interface MeetingListItem {
  id: string
  title: string
  description: string
  start_at: string
  end_at: string
  audience_type: MeetingAudienceType
  audience_label: string
  status: MeetingStatus
  created_by: string
  organizer_name: string
  can_join: boolean
  created_at: string
  updated_at: string
}

export interface MeetingDetailItem extends MeetingListItem {}

export interface ManagedMeetingDetail extends MeetingDetailItem {
  meet_url: string
  selected_user_ids: string[]
}

export interface MeetingListQuery {
  tab?: 'upcoming' | 'past'
  page?: number
  pageSize?: number
  search?: string
}

export interface CreateMeetingInput {
  title: string
  description?: string
  meet_link_mode?: 'auto' | 'manual'
  meet_url?: string
  start_at: string
  end_at: string
  audience_type: MeetingAudienceType
  selected_user_ids?: string[]
}

export interface UpdateMeetingInput {
  title?: string
  description?: string
  meet_link_mode?: 'keep' | 'auto' | 'manual'
  meet_url?: string
  start_at?: string
  end_at?: string
}

export type JoinMeetingResult =
  | { opened: true }
  | {
      opened: false
      error: 'not_open_yet' | 'meeting_ended' | 'cancelled'
      opens_at?: string
      server_now?: string
    }

export type NotificationRendererEvent =
  | {
      type: 'notification:new'
      payload: NotificationItem & { unread_count: number }
    }
  | {
      type: 'notification:read_all'
      payload: { unread_count: number }
    }
  | {
      type: 'unread_count'
      payload: { unread_count: number }
    }
  | {
      type: 'socket_status'
      payload: { connected: boolean }
    }

export interface LeavePreviewResult {
  days: Array<{ date: string; fraction: number }>
  total_days: number
  per_year_balance_impact: LeaveYearBalanceImpact[]
  errors: string[]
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
    listCategories: () => Promise<ListAppCategoriesResponse>
    upsertCategory: (input: UpsertAppCategoryRequest) => Promise<UpsertAppCategoryResponse>
    userSummary: (input: {
      userId: string
      from?: string
      to?: string
    }) => Promise<UserActivitySummaryResponse>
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
    onBlocked: (callback: () => void) => () => void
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
    managementReport: (filter?: {
      from?: string
      to?: string
    }) => Promise<ManagementReportResponse>
    exportPdf: (
      report: ManagementReportResponse
    ) => Promise<{ saved: boolean; filePath?: string }>
  }
  admins: {
    listUsers: (query?: AdminUsersListQuery) => Promise<UsersResult<AdminUsersListResponse>>
  }
  users: {
    list: () => Promise<UsersResult<TeamUser[]>>
    create: (input: CreateUserInput) => Promise<UsersResult<TeamUser>>
    update: (userId: string, updates: UpdateUserInput) => Promise<UsersResult<TeamUser>>
    resetPassword: (
      userId: string,
      temporaryPassword?: string,
      useDefaultPassword?: boolean
    ) => Promise<UsersResult<{ success: true }>>
    getDefaultPasswordStatus: () => Promise<
      UsersResult<{ isSet: boolean; updatedAt: string | null }>
    >
    setDefaultPassword: (input: {
      currentPassword: string
      newPassword: string
      signOutUsers?: boolean
    }) => Promise<UsersResult<{ isSet: boolean; updatedAt: string | null }>>
  }

  screenshots: {
    getSettings: () => Promise<ScreenshotSettingsState>
    refreshSettings: () => Promise<ScreenshotSettingsState>
    capture: (userId: string) => Promise<{ ok: true; screenshot_id: string | null }>
    getScreenshots: (
      params: any
    ) => Promise<{ items?: any[]; screenshots?: any[]; total?: number; max_per_user?: number }>
    getScreenshotUrl: (screenshotId: string) => Promise<{
      url: string
      filename: string
      expires_in_seconds: number
    }>
    deleteAll: (
      userId: string
    ) => Promise<{ success: boolean; deleted_count: number; failed_count: number }>
    deleteOne: (screenshotId: string) => Promise<{ success: boolean }>
    download: (
      screenshotId: string
    ) => Promise<{ ok: boolean; canceled?: boolean; filePath?: string }>
    onSettingsChanged: (callback: (settings: ScreenshotSettingsState) => void) => () => void
  }

  superAdmin: {
    dashboard: () => Promise<SuperAdminResult<SuperAdminDashboardStats>>
    listUsers: (
      query?: SuperAdminUsersQuery
    ) => Promise<
      SuperAdminResult<{ total: number; limit: number; offset: number; items: SuperAdminUserItem[] }>
    >
    updateUser: (
      userId: string,
      updates: {
        name?: string
        role?: 'admin' | 'manager' | 'user'
        is_active?: boolean
        admin_id?: string | null
      }
    ) => Promise<SuperAdminResult<{ user: SuperAdminUserItem }>>
    blockUser: (
      userId: string,
      reason?: string
    ) => Promise<SuperAdminResult<{ user: SuperAdminUserItem }>>
    unblockUser: (userId: string) => Promise<SuperAdminResult<{ user: SuperAdminUserItem }>>
    listAdmins: () => Promise<SuperAdminResult<{ admins: AdminWithDetails[] }>>
    createAdmin: (input: {
      email: string
      name: string
      password?: string
    }) => Promise<SuperAdminResult<{ admin: SuperAdminUserItem }>>
    updateAdmin: (
      adminId: string,
      updates: { name?: string; is_active?: boolean; scope_mode?: 'all' | 'assigned' }
    ) => Promise<SuperAdminResult<{ admin: SuperAdminUserItem }>>
    deactivateAdmin: (
      adminId: string
    ) => Promise<SuperAdminResult<{ admin: SuperAdminUserItem; unassigned_count: number }>>
    updateAdminPermissions: (
      adminId: string,
      permissions: Partial<AdminPermissions>
    ) => Promise<SuperAdminResult<{ permissions: AdminPermissions }>>
    assignUsers: (
      adminId: string,
      userIds: string[]
    ) => Promise<SuperAdminResult<{ assigned_count: number }>>
    listScreenshots: (
      query?: SuperAdminScreenshotsQuery
    ) => Promise<
      SuperAdminResult<{
        from: string
        to: string
        total: number
        limit: number
        offset: number
        items: SuperAdminScreenshotItem[]
      }>
    >
    getScreenshotUrl: (
      screenshotId: string
    ) => Promise<SuperAdminResult<{ url: string; expires_in_seconds: number }>>
    listAuditLogs: (query?: {
      action?: string
      actor_id?: string
      limit?: number
      offset?: number
    }) => Promise<SuperAdminResult<{ total: number; items: AuditLogItem[] }>>
    updateMyProfile: (input: {
      name?: string
      email?: string
      currentPassword?: string
    }) => Promise<SuperAdminResult<{ user: SuperAdminUserItem }>>
    changeMyPassword: (input: {
      currentPassword: string
      newPassword: string
    }) => Promise<SuperAdminResult<{ success: boolean; reauth_required?: boolean }>>
  }

  tasks: {
    getMine: () => Promise<Task[]>
    refresh: () => Promise<Task[]>
    start: (taskId: string) => Promise<ActiveTaskSession>
    stop: () => Promise<{ closed: boolean }>
    getActiveSession: () => Promise<ActiveTaskSession | null>
    setStatus: (taskId: string, status: TaskStatus) => Promise<Task>
    adminList: (
      filter?: ListTasksFilter
    ) => Promise<{ total: number; limit: number; offset: number; items: Task[] }>
    adminCreate: (input: CreateTaskInput) => Promise<{ task: Task }>
    adminUpdate: (taskId: string, input: UpdateTaskInput) => Promise<{ task: Task }>
    adminDelete: (taskId: string) => Promise<{ success: boolean }>
    adminReport: (
      filter?: TaskReportFilter
    ) => Promise<{ items: TaskReportRow[]; totals: TaskReportTotals }>
    adminSessions: (taskId: string) => Promise<{ items: TaskSession[] }>
    onChanged: (callback: (tasks: Task[]) => void) => () => void
    onSessionChanged: (callback: (event: TaskSessionChangeEvent) => void) => () => void
  }

  projectsAdmin: {
    list: (filter?: ListManagedProjectsFilter) => Promise<ListManagedProjectsResponse>
    create: (input: CreateProjectInput) => Promise<{ project: Project }>
    update: (projectId: string, input: UpdateProjectInput) => Promise<{ project: Project }>
    delete: (projectId: string) => Promise<{ deleted: boolean; id: string }>
    mySummary: (params?: MyProjectSummaryFilter) => Promise<MyProjectSummaryResponse>
    employeeBreakdown: (
      params?: EmployeeProjectBreakdownFilter
    ) => Promise<EmployeeProjectBreakdownResponse>
    listMembers: (projectId: string) => Promise<{ members: ProjectMemberItem[] }>
    listAssignableUsers: (
      projectId: string,
      filter?: { q?: string; limit?: number; offset?: number }
    ) => Promise<AssignableUsersResponse>
    addMember: (
      projectId: string,
      userId: string,
      roleInProject?: 'member' | 'manager'
    ) => Promise<{ member: AddProjectMemberResponse }>
    removeMember: (projectId: string, userId: string) => Promise<{ success: boolean }>
  }

  attendance: {
    getSchedule: () => Promise<{ schedule: AttendanceSchedule }>
    updateSchedule: (input: UpdateAttendanceScheduleInput) => Promise<{ schedule: AttendanceSchedule }>
    daily: (filter?: DailyAttendanceFilter) => Promise<DailyAttendanceResponse>
    monthly: (filter?: MonthlyAttendanceFilter) => Promise<MonthlyAttendanceResponse>
    alerts: (filter?: AttendanceAlertsFilter) => Promise<AttendanceAlertsResponse>
    alertsSummary: (
      filter?: AttendanceAlertsSummaryFilter
    ) => Promise<AttendanceAlertsSummaryResponse>
  }

  analytics: {
    productivity: (
      filter?: AnalyticsProductivityFilter
    ) => Promise<AnalyticsProductivityResponse>
    compare: (filter: AnalyticsCompareFilter) => Promise<AnalyticsCompareResponse>
    workload: (filter?: AnalyticsBaseFilter) => Promise<AnalyticsWorkloadResponse>
    overtime: (filter?: AnalyticsBaseFilter) => Promise<AnalyticsOvertimeResponse>
    weekly: (filter?: AnalyticsWeeklyFilter) => Promise<AnalyticsWeeklyResponse>
    monthly: (filter?: AnalyticsBaseFilter) => Promise<AnalyticsMonthlyResponse>
    apps: (filter?: AnalyticsBaseFilter) => Promise<AnalyticsAppsResponse>
    anomalies: (filter?: AnalyticsBaseFilter) => Promise<AnalyticsAnomaliesResponse>
  }

  ai: {
    dailySummary: (input: AiDailySummaryRequest) => Promise<AiDailySummaryResponse>
    suggestAppCategories: () => Promise<AiSuggestAppCategoriesResponse>
    explainAnomaly: (input: AiExplainAnomalyRequest) => Promise<AiExplainAnomalyResponse>
    nlAnalyticsQuery: (input: NlAnalyticsQueryRequest) => Promise<NlAnalyticsQueryResponse>
  }

  leave: {
    getTypes: () => Promise<{ items: LeaveTypeWithPolicy[] }>
    updatePolicy: (
      typeId: string,
      input: UpdateLeavePolicyInput
    ) => Promise<{ policy: LeaveTypeWithPolicy }>
    getMyBalances: (year?: number) => Promise<{ year: number; items: LeaveBalanceItem[] }>
    listTeamBalances: (filter?: {
      year?: number
      user_id?: string
    }) => Promise<{ year: number; items: LeaveBalanceItem[] }>
    teamBalances: (filter?: TeamBalancesQuery) => Promise<PaginatedTeamBalancesResponse>
    allocatePreview: (input: AllocateYearlyLeaveInput) => Promise<AllocateYearlyLeaveResult>
    allocate: (input: AllocateYearlyLeaveInput) => Promise<AllocateYearlyLeaveResult>
    adjustBalance: (input: AdjustLeaveBalanceInput) => Promise<{ balance: LeaveBalanceItem }>
    rollover: (input: RolloverLeaveYearInput) => Promise<{ rolled_over_count: number }>
    listMine: (filter?: {
      status?: LeaveRequestStatus
      year?: number
      limit?: number
      offset?: number
    }) => Promise<{
      total: number
      limit: number
      offset: number
      today_local_date?: string
      items: LeaveRequestItem[]
    }>
    preview: (input: ApplyLeaveInput) => Promise<LeavePreviewResult>
    apply: (input: ApplyLeaveInput) => Promise<{ request: LeaveRequestItem }>
    listTeamRequests: (filter?: {
      status?: LeaveRequestStatus
      user_id?: string
      year?: number
      limit?: number
      offset?: number
    }) => Promise<{ total: number; limit: number; offset: number; items: LeaveRequestItem[] }>
    approve: (requestId: string, note?: string) => Promise<{ request: LeaveRequestItem }>
    reject: (requestId: string, note?: string) => Promise<{ request: LeaveRequestItem }>
    cancel: (requestId: string) => Promise<{ request: LeaveRequestItem }>
    getCalendar: (filter: {
      from: string
      to: string
    }) => Promise<{ from: string; to: string; holidays: HolidayItem[]; leaves: LeaveCalendarEntry[] }>
    onChanged: (callback: () => void) => () => void
  }

  holidays: {
    list: (year?: number) => Promise<{ items: HolidayItem[] }>
    create: (
      input: CreateHolidayInput
    ) => Promise<{
      holiday?: HolidayItem
      holidays?: HolidayItem[]
      skipped_dates?: HolidayConflict[]
    }>
    update: (holidayId: string, input: UpdateHolidayInput) => Promise<UpdateHolidayResult>
    delete: (holidayId: string, options?: { dry_run?: boolean }) => Promise<DeleteHolidayResult>
    bulkDelete: (input: BulkDeleteHolidaysInput) => Promise<BulkDeleteHolidaysResult>
  }

  notifications: {
    list: (query?: NotificationListQuery) => Promise<NotificationListResponse>
    unreadCount: () => Promise<{ unread_count: number }>
    markRead: (
      notificationId: string
    ) => Promise<{ notification: NotificationItem; unread_count: number }>
    markAllRead: () => Promise<{ updated_count: number; unread_count: number }>
    sendPreview: (input: SendNotificationInput) => Promise<SendNotificationPreviewResponse>
    send: (input: SendNotificationInput) => Promise<SendNotificationResponse>
    recipients: (query?: NotificationRecipientsQuery) => Promise<NotificationRecipientsResponse>
    onEvent: (callback: (event: NotificationRendererEvent) => void) => () => void
  }

  announcements: {
    list: (query?: AnnouncementListQuery) => Promise<{
      items: VisibleAnnouncementListItem[]
      total: number
      page: number
      pageSize: number
    }>
    get: (announcementId: string) => Promise<{ announcement: VisibleAnnouncementListItem }>
    unreadCount: () => Promise<{ unread_count: number }>
    dashboard: () => Promise<{
      items: DashboardAnnouncementItem[]
    }>
    markRead: (announcementId: string) => Promise<{ read: true }>
    markAllRead: () => Promise<{ marked_count: number }>
    getAttachmentUrl: (
      announcementId: string,
      attachmentId: string
    ) => Promise<AnnouncementAttachmentUrlResponse>
    manageList: (query?: AnnouncementManageQuery) => Promise<{
      items: ManageAnnouncementItem[]
      total: number
      page: number
      pageSize: number
    }>
    manageGet: (announcementId: string) => Promise<{ announcement: ManageAnnouncementDetail }>
    create: (input: CreateAnnouncementInput) => Promise<{ announcement: ManageAnnouncementDetail }>
    update: (
      announcementId: string,
      input: UpdateAnnouncementInput
    ) => Promise<{ announcement: ManageAnnouncementDetail }>
    delete: (announcementId: string) => Promise<{ deleted: true }>
    onChanged: (callback: () => void) => () => void
  }

  meetings: {
    list: (query?: MeetingListQuery) => Promise<{
      items: MeetingListItem[]
      total: number
      page: number
      pageSize: number
      server_now: string
    }>
    get: (meetingId: string) => Promise<{ meeting: MeetingDetailItem; server_now: string }>
    manageGet: (meetingId: string) => Promise<{ meeting: ManagedMeetingDetail; server_now: string }>
    create: (
      input: CreateMeetingInput
    ) => Promise<{ meeting: ManagedMeetingDetail; server_now: string }>
    update: (
      meetingId: string,
      input: UpdateMeetingInput
    ) => Promise<{ meeting: ManagedMeetingDetail; server_now: string }>
    cancel: (meetingId: string) => Promise<{ cancelled: true }>
    delete: (meetingId: string) => Promise<{ deleted: true }>
    join: (meetingId: string) => Promise<JoinMeetingResult>
    onChanged: (callback: () => void) => () => void
  }

  diagnostics: {
    reportRendererError: (payload: { source: string; message: string; stack?: string }) => void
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
