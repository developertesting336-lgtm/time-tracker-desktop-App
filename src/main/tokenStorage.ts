// src/main/tokenStorage.ts
// Secure token storage in the main process using Electron's built-in safeStorage.
// Strictly prevents plain text fallbacks and never exposes raw tokens to the renderer.

import { safeStorage } from 'electron'
import { getSetting, setSetting } from './db'

const SETTINGS_KEY = 'device_token_enc'

/**
 * Checks if OS-level encryption is available on the current platform.
 * (e.g. DPAPI on Windows, Keychain on macOS, Secret Service / Keyring on Linux).
 */
export function isEncryptionAvailable(): boolean {
  try {
    return safeStorage.isEncryptionAvailable()
  } catch (err) {
    console.error('[tokenStorage] Error checking safeStorage availability:', err)
    return false
  }
}

/**
 * Encrypts and securely stores the device Bearer token in SQLite settings.
 * Fails gracefully if safeStorage is unavailable; NEVER stores plain text.
 */
export function storeDeviceToken(token: string): { success: boolean; error?: string } {
  try {
    if (!token || typeof token !== 'string' || token.trim() === '') {
      return { success: false, error: 'Invalid or empty token provided.' }
    }

    if (!isEncryptionAvailable()) {
      const errorMsg =
        'OS credential encryption is not available on this system. Secure token storage requires safeStorage.'
      console.error(`[tokenStorage] ${errorMsg}`)
      return { success: false, error: errorMsg }
    }

    const encryptedBuffer = safeStorage.encryptString(token.trim())
    setSetting(SETTINGS_KEY, encryptedBuffer.toString('base64'))
    console.log('[tokenStorage] Device token encrypted and securely saved.')
    return { success: true }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[tokenStorage] Failed to encrypt device token:', err)
    return { success: false, error: `Failed to encrypt device token: ${message}` }
  }
}

/**
 * Retrieves and decrypts the device Bearer token in the main process.
 * Used exclusively by main process sync workers; never forwarded to the renderer.
 */
export function getDeviceToken(): string | null {
  try {
    if (!isEncryptionAvailable()) {
      return null
    }

    const encoded = getSetting(SETTINGS_KEY, '')
    if (!encoded) {
      return null
    }

    const encryptedBuffer = Buffer.from(encoded, 'base64')
    const decrypted = safeStorage.decryptString(encryptedBuffer)
    return decrypted || null
  } catch (err) {
    console.error('[tokenStorage] Failed to decrypt device token (keyring may have changed):', err)
    return null
  }
}

/**
 * Checks whether an encrypted device token exists and can be decrypted.
 */
export function hasDeviceToken(): boolean {
  return getDeviceToken() !== null
}

/**
 * Clears the stored device token (e.g. on logout or HTTP 401 unauthorized).
 */
export function clearDeviceToken(): void {
  try {
    setSetting(SETTINGS_KEY, '')
    console.log('[tokenStorage] Device token cleared.')
  } catch (err) {
    console.error('[tokenStorage] Error clearing device token:', err)
  }
}
