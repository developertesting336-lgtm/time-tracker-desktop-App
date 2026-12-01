export interface ScreenshotSettingsState {
  enabled: boolean
  interval_minutes: number
  consent_version_required: number
  consent_accepted: boolean
  local_declined: boolean
  loaded: boolean
}

export type ScreenMonitoringStatus = 'off' | 'on' | 'consent_pending'

export function isScreenMonitoringEnabled(
  settings: ScreenshotSettingsState | null | undefined
): boolean {
  return Boolean(settings?.enabled)
}

export function hasConsentPending(
  settings: ScreenshotSettingsState | null | undefined
): boolean {
  return Boolean(settings?.enabled && !settings.consent_accepted)
}

export function getScreenMonitoringStatus(
  settings: ScreenshotSettingsState | null | undefined
): ScreenMonitoringStatus {
  if (!settings?.enabled) return 'off'
  if (!settings.consent_accepted) return 'consent_pending'
  return 'on'
}

export function optimisticUpdateSettings(
  current: ScreenshotSettingsState | null | undefined,
  next: boolean
): ScreenshotSettingsState {
  return {
    enabled: next,
    interval_minutes: current?.interval_minutes ?? 10,
    consent_version_required: current?.consent_version_required ?? 1,
    consent_accepted: current?.consent_accepted ?? false,
    local_declined: current?.local_declined ?? false,
    loaded: true
  }
}

export function rollbackSettings(
  current: Map<string, ScreenshotSettingsState>,
  userId: string,
  previous: ScreenshotSettingsState | null | undefined
): Map<string, ScreenshotSettingsState> {
  const next = new Map(current)
  if (previous) {
    next.set(userId, previous)
  } else {
    next.delete(userId)
  }
  return next
}

export function mapFetchErrorToMessage(
  status: number | null,
  isNetworkError: boolean
): string {
  if (isNetworkError) return "Can't reach server."
  if (status === 401) return 'Session expired. Sign in again.'
  if (status === 403) return 'Admin only.'
  if (status === 404) return 'Server does not support this yet.'
  return `Request failed (HTTP ${status ?? 'unknown'})`
}

export function shouldSkipSettingsFetch(
  userId: string | null,
  inFlight: Set<string>,
  errors: Map<string, string>
): boolean {
  if (!userId) return true
  if (inFlight.has(userId)) return true
  if (errors.has(userId)) return true
  return false
}
