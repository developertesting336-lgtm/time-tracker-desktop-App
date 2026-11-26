// src/main/tokenStorage.ts
// Secure refresh token storage in the main process using Electron's built-in safeStorage.
// Strictly prevents plain text or base64 fallbacks and never exposes raw tokens to the renderer.

import { safeStorage } from 'electron'
import { getSetting, setSetting } from './db'

const REFRESH_TOKEN_KEY = 'refresh_token_enc'
const LEGACY_DEVICE_TOKEN_KEY = 'device_token_enc'

export interface TokenStorageDeps {
  isEncryptionAvailable?: () => boolean
  encryptString?: (plainText: string) => Buffer
  decryptString?: (encrypted: Buffer) => string
  getSetting?: (key: string, defaultValue: string) => string
  setSetting?: (key: string, value: string) => void
}

let deps: Required<TokenStorageDeps> = createDefaultDeps()

function createDefaultDeps(): Required<TokenStorageDeps> {
  return {
    isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
    encryptString: (plainText: string) => safeStorage.encryptString(plainText),
    decryptString: (encrypted: Buffer) => safeStorage.decryptString(encrypted),
    getSetting,
    setSetting
  }
}

export function _setTokenStorageDepsForTest(overrides?: TokenStorageDeps): void {
  deps = { ...createDefaultDeps(), ...overrides }
}

/**
 * Checks if OS-level encryption is available on the current platform.
 */
export function isEncryptionAvailable(): boolean {
  try {
    return deps.isEncryptionAvailable()
  } catch {
    return false
  }
}

/**
 * Encrypts and securely stores the refresh token in SQLite settings.
 * Fails gracefully if safeStorage is unavailable; NEVER stores plain text or base64.
 */
export function storeRefreshToken(token: string): { success: boolean; error?: string } {
  try {
    if (!token || typeof token !== 'string' || token.trim() === '') {
      return { success: false, error: 'Invalid or empty token provided.' }
    }

    if (!isEncryptionAvailable()) {
      return {
        success: false,
        error: 'OS credential encryption is unavailable; sign-in will not be remembered on this device.'
      }
    }

    const encryptedBuffer = deps.encryptString(token.trim())
    deps.setSetting(REFRESH_TOKEN_KEY, encryptedBuffer.toString('base64'))
    return { success: true }
  } catch {
    return { success: false, error: 'Failed to encrypt refresh token.' }
  }
}

/**
 * Retrieves and decrypts the refresh token in the main process.
 * Never forwarded to the renderer.
 */
export function getRefreshToken(): string | null {
  try {
    if (!isEncryptionAvailable()) {
      return null
    }

    const encoded = deps.getSetting(REFRESH_TOKEN_KEY, '')
    if (!encoded) {
      return null
    }

    const encryptedBuffer = Buffer.from(encoded, 'base64')
    const decrypted = deps.decryptString(encryptedBuffer)
    return decrypted || null
  } catch {
    return null
  }
}

/**
 * Clears the stored refresh token.
 */
export function clearRefreshToken(): void {
  try {
    deps.setSetting(REFRESH_TOKEN_KEY, '')
  } catch {
    // ignore
  }
}

/**
 * Clears the legacy device token from settings on new user login or logout.
 */
export function clearDeviceToken(): void {
  try {
    deps.setSetting(LEGACY_DEVICE_TOKEN_KEY, '')
  } catch {
    // ignore
  }
}
