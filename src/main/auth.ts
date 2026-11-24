// src/main/auth.ts
// Device authentication and registration management in the main process.
// Raw tokens are securely stored using tokenStorage and never emitted over IPC.

import { net } from 'electron'
import * as os from 'os'
import {
  isEncryptionAvailable,
  storeDeviceToken,
  hasDeviceToken,
  clearDeviceToken,
  getDeviceToken
} from './tokenStorage'
import { getSetting, setSetting } from './db'

export { hasDeviceToken } from './tokenStorage'

export const DEFAULT_SERVER_URL = 'http://localhost:3000'
const SERVER_URL_KEY = 'sync_server_url'
const DEVICE_ID_KEY = 'device_id'
const DEVICE_NAME_KEY = 'device_name'

export interface AuthStatus {
  isAuthenticated: boolean
  encryptionAvailable: boolean
  serverUrl: string
  deviceId: string | null
  deviceName: string
  error?: string | null
}

/**
 * Returns current API base URL from settings (defaults to http://localhost:3000).
 */
export function getServerUrl(): string {
  try {
    const url = getSetting(SERVER_URL_KEY, DEFAULT_SERVER_URL).trim()
    return url.replace(/\/+$/, '') || DEFAULT_SERVER_URL
  } catch {
    return DEFAULT_SERVER_URL
  }
}

/**
 * Updates stored API base URL.
 */
export function setServerUrl(url: string): void {
  try {
    const cleanUrl = url.trim().replace(/\/+$/, '')
    setSetting(SERVER_URL_KEY, cleanUrl || DEFAULT_SERVER_URL)
  } catch (err) {
    console.error('[auth] Error setting server URL:', err)
  }
}

/**
 * Returns authentication and credential availability status.
 * Note: Raw token is strictly withheld.
 */
export function getAuthStatus(): AuthStatus {
  const encAvail = isEncryptionAvailable()
  return {
    isAuthenticated: encAvail && hasDeviceToken(),
    encryptionAvailable: encAvail,
    serverUrl: getServerUrl(),
    deviceId: getSetting(DEVICE_ID_KEY, '') || null,
    deviceName: getSetting(DEVICE_NAME_KEY, os.hostname())
  }
}

/**
 * Registers this device with the backend server and stores the returned Bearer token.
 */
export async function registerDevice(
  serverUrl?: string,
  deviceName?: string
): Promise<{ success: boolean; deviceId?: string; error?: string }> {
  try {
    if (!isEncryptionAvailable()) {
      return {
        success: false,
        error: 'OS encryption (safeStorage) is unavailable on this system. Cannot store device token.'
      }
    }

    if (serverUrl) {
      setServerUrl(serverUrl)
    }

    const effectiveServerUrl = getServerUrl()
    const effectiveDeviceName = (deviceName || getSetting(DEVICE_NAME_KEY, os.hostname())).trim()
    setSetting(DEVICE_NAME_KEY, effectiveDeviceName)

    const endpoint = `${effectiveServerUrl}/api/auth/register-device`
    console.log(`[auth] Registering device "${effectiveDeviceName}" at ${endpoint}...`)

    const response = await net.fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        device_name: effectiveDeviceName,
        platform: process.platform,
        hostname: os.hostname()
      })
    })

    if (!response.ok) {
      const errText = await response.text()
      const message = `Registration failed with HTTP ${response.status}: ${errText || response.statusText}`
      console.error(`[auth] ${message}`)
      return { success: false, error: message }
    }

    const data = (await response.json()) as { token?: string; device_id?: string }
    if (!data.token) {
      return { success: false, error: 'Server did not return an authentication token.' }
    }

    const storeResult = storeDeviceToken(data.token)
    if (!storeResult.success) {
      return { success: false, error: storeResult.error }
    }

    if (data.device_id) {
      setSetting(DEVICE_ID_KEY, data.device_id)
    }

    console.log('[auth] Device registration successful.')
    return { success: true, deviceId: data.device_id }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error('[auth] Network or server error during registration:', err)
    return { success: false, error: `Could not connect to server: ${msg}` }
  }
}

/**
 * Manually logs in / pairs using an existing Bearer token.
 */
export function loginWithToken(
  token: string,
  serverUrl?: string
): { success: boolean; error?: string } {
  try {
    if (!isEncryptionAvailable()) {
      return {
        success: false,
        error: 'OS encryption (safeStorage) is unavailable on this system. Cannot store token.'
      }
    }

    if (serverUrl) {
      setServerUrl(serverUrl)
    }

    const result = storeDeviceToken(token)
    if (result.success) {
      console.log('[auth] Token stored successfully via manual entry.')
    }
    return result
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { success: false, error: msg }
  }
}

/**
 * Logs out the device by clearing stored tokens and credentials.
 */
export function logoutDevice(): { success: boolean } {
  clearDeviceToken()
  setSetting(DEVICE_ID_KEY, '')
  console.log('[auth] Device logged out.')
  return { success: true }
}

/**
 * Exposes Bearer token internally to the sync worker module only.
 */
export function getInternalAuthHeader(): string | null {
  const token = getDeviceToken()
  return token ? `Bearer ${token}` : null
}
