import { describe, it, expect } from 'vitest'
import {
  hasConsentPending,
  isScreenMonitoringEnabled,
  mapFetchErrorToMessage,
  optimisticUpdateSettings,
  rollbackSettings,
  shouldSkipSettingsFetch,
  type ScreenshotSettingsState
} from '../src/renderer/src/pages/dashboard/screenshotSettingsUtils'

const baseSettings: ScreenshotSettingsState = {
  enabled: true,
  interval_minutes: 10,
  consent_version_required: 1,
  consent_accepted: true,
  local_declined: false,
  loaded: true
}

describe('screenshotSettingsUtils', () => {
  describe('isScreenMonitoringEnabled', () => {
    it('returns true when settings exist and enabled is true', () => {
      expect(isScreenMonitoringEnabled(baseSettings)).toBe(true)
    })

    it('returns false when settings exist and enabled is false', () => {
      expect(isScreenMonitoringEnabled({ ...baseSettings, enabled: false })).toBe(false)
    })

    it('returns false when settings is null', () => {
      expect(isScreenMonitoringEnabled(null)).toBe(false)
    })

    it('returns false when settings is undefined', () => {
      expect(isScreenMonitoringEnabled(undefined)).toBe(false)
    })
  })

  describe('hasConsentPending', () => {
    it('returns true when enabled=true and consent_accepted=false', () => {
      expect(
        hasConsentPending({ ...baseSettings, consent_accepted: false })
      ).toBe(true)
    })

    it('returns false when enabled=false', () => {
      expect(
        hasConsentPending({ ...baseSettings, enabled: false, consent_accepted: false })
      ).toBe(false)
    })

    it('returns false when consent_accepted=true', () => {
      expect(hasConsentPending(baseSettings)).toBe(false)
    })

    it('returns false when settings is null', () => {
      expect(hasConsentPending(null)).toBe(false)
    })

    it('returns false when settings is undefined', () => {
      expect(hasConsentPending(undefined)).toBe(false)
    })
  })

  describe('optimisticUpdateSettings', () => {
    it('creates optimistic settings with enabled flipped', () => {
      const result = optimisticUpdateSettings(baseSettings, false)
      expect(result.enabled).toBe(false)
      expect(result.interval_minutes).toBe(10)
      expect(result.consent_accepted).toBe(true)
      expect(result.loaded).toBe(true)
    })

    it('uses defaults when current settings is null', () => {
      const result = optimisticUpdateSettings(null, true)
      expect(result.enabled).toBe(true)
      expect(result.interval_minutes).toBe(10)
      expect(result.consent_version_required).toBe(1)
      expect(result.consent_accepted).toBe(false)
      expect(result.local_declined).toBe(false)
      expect(result.loaded).toBe(true)
    })

    it('uses defaults when current settings is undefined', () => {
      const result = optimisticUpdateSettings(undefined, false)
      expect(result.enabled).toBe(false)
      expect(result.interval_minutes).toBe(10)
    })

    it('preserves existing fields when current settings provided', () => {
      const current: ScreenshotSettingsState = {
        enabled: false,
        interval_minutes: 15,
        consent_version_required: 2,
        consent_accepted: true,
        local_declined: true,
        loaded: true
      }
      const result = optimisticUpdateSettings(current, true)
      expect(result.enabled).toBe(true)
      expect(result.interval_minutes).toBe(15)
      expect(result.consent_version_required).toBe(2)
      expect(result.consent_accepted).toBe(true)
      expect(result.local_declined).toBe(true)
    })
  })

  describe('rollbackSettings', () => {
    it('restores previous settings when they existed', () => {
      const current = new Map([
        ['user-1', { ...baseSettings, enabled: false }]
      ])
      const previous: ScreenshotSettingsState = { ...baseSettings, enabled: true }
      const result = rollbackSettings(current, 'user-1', previous)
      expect(result.get('user-1')?.enabled).toBe(true)
    })

    it('removes userId when no previous settings existed', () => {
      const current = new Map([['user-1', baseSettings]])
      const result = rollbackSettings(current, 'user-1', null)
      expect(result.has('user-1')).toBe(false)
    })

    it('removes userId when previous settings is undefined', () => {
      const current = new Map([['user-1', baseSettings]])
      const result = rollbackSettings(current, 'user-1', undefined)
      expect(result.has('user-1')).toBe(false)
    })

    it('does not mutate the original map', () => {
      const current = new Map([['user-1', baseSettings]])
      const previous: ScreenshotSettingsState = { ...baseSettings, enabled: false }
      rollbackSettings(current, 'user-1', previous)
      expect(current.get('user-1')?.enabled).toBe(true)
    })

    it('leaves other users untouched', () => {
      const current = new Map([
        ['user-1', baseSettings],
        ['user-2', { ...baseSettings, enabled: false }]
      ])
      const result = rollbackSettings(current, 'user-1', null)
      expect(result.has('user-1')).toBe(false)
      expect(result.get('user-2')?.enabled).toBe(false)
    })
  })

  describe('mapFetchErrorToMessage', () => {
    it('maps 401 to session expired message', () => {
      expect(mapFetchErrorToMessage(401, false)).toBe('Session expired. Sign in again.')
    })

    it('maps 403 to admin only message', () => {
      expect(mapFetchErrorToMessage(403, false)).toBe('Admin only.')
    })

    it('maps 404 to server does not support message', () => {
      expect(mapFetchErrorToMessage(404, false)).toBe('Server does not support this yet.')
    })

    it('maps network error to can not reach server message', () => {
      expect(mapFetchErrorToMessage(null, true)).toBe("Can't reach server.")
    })

    it('maps network error with priority over status', () => {
      expect(mapFetchErrorToMessage(401, true)).toBe("Can't reach server.")
    })

    it('returns generic message for other statuses', () => {
      expect(mapFetchErrorToMessage(500, false)).toBe('Request failed (HTTP 500)')
    })

    it('returns generic message for null status without network error', () => {
      expect(mapFetchErrorToMessage(null, false)).toBe('Request failed (HTTP unknown)')
    })
  })

  describe('shouldSkipSettingsFetch', () => {
    it('skips when userId is null', () => {
      expect(shouldSkipSettingsFetch(null, new Set(), new Map())).toBe(true)
    })

    it('skips when userId is in flight', () => {
      expect(shouldSkipSettingsFetch('user-1', new Set(['user-1']), new Map())).toBe(true)
    })

    it('skips when userId has an error', () => {
      expect(shouldSkipSettingsFetch('user-1', new Set(), new Map([['user-1', 'Error']]))).toBe(true)
    })

    it('does not skip when userId is clean', () => {
      expect(shouldSkipSettingsFetch('user-1', new Set(), new Map())).toBe(false)
    })

    it('does not skip when a different user is in flight', () => {
      expect(shouldSkipSettingsFetch('user-1', new Set(['user-2']), new Map())).toBe(false)
    })

    it('does not skip when a different user has an error', () => {
      expect(shouldSkipSettingsFetch('user-1', new Set(), new Map([['user-2', 'Error']]))).toBe(false)
    })
  })
})
