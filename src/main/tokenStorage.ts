// src/main/tokenStorage.ts
// Secure refresh token storage in the main process using Electron's built-in safeStorage.
// Strictly prevents plain text or base64 fallbacks and never exposes raw tokens to the renderer.

import { safeStorage } from 'electron'
import { getSetting, setSetting } from './db'

const REFRESH_TOKEN_KEY = 'refresh_token_enc'
const LEGACY_DEVICE_TOKEN_KEY = 'device_token_enc'

export interface TokenStorageDeps {
  isEncryptionAvailable?: () => boolean
  getSelectedStorageBackend?: () => string
  getPlatform?: () => NodeJS.Platform
  encryptString?: (plainText: string) => Buffer
  decryptString?: (encrypted: Buffer) => string
  getSetting?: (key: string, defaultValue: string) => string
  setSetting?: (key: string, value: string) => void
}

let inMemoryRefreshToken: string | null = null
let deps: Required<TokenStorageDeps> = createDefaultDeps()

function createDefaultDeps(): Required<TokenStorageDeps> {
  return {
    isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
    getSelectedStorageBackend: () =>
      typeof safeStorage.getSelectedStorageBackend === 'function'
        ? safeStorage.getSelectedStorageBackend()
        : 'unknown',
    getPlatform: () => process.platform,
    encryptString: (plainText: string) => safeStorage.encryptString(plainText),
    decryptString: (encrypted: Buffer) => safeStorage.decryptString(encrypted),
    getSetting,
    setSetting
  }
}

export function _setTokenStorageDepsForTest(overrides?: TokenStorageDeps): void {
  inMemoryRefreshToken = null
  deps = { ...createDefaultDeps(), ...overrides }
}

/**
 * Checks if OS-level encryption is available on the current platform.
 * On Linux, treats 'basic_text' backend as unavailable (never stores plain text).
 */
export function isEncryptionAvailable(): boolean {
  try {
    if (!deps.isEncryptionAvailable()) {
      return false
    }
    if (deps.getPlatform() === 'linux' && deps.getSelectedStorageBackend() === 'basic_text') {
      return false
    }
    return true
  } catch {
    return false
  }
}

/**
 * Encrypts and securely stores the refresh token in SQLite settings.
 * Falls back to memory-only when safeStorage is unavailable; NEVER stores plain text.
 */
export function storeRefreshToken(token: string): { success: boolean; error?: string } {
  try {
    if (!token || typeof token !== 'string' || token.trim() === '') {
      return { success: false, error: 'Invalid or empty token provided.' }
    }

    const trimmed = token.trim()
    inMemoryRefreshToken = trimmed

    if (!isEncryptionAvailable()) {
      return {
        success: false,
        error: 'OS credential encryption is unavailable; sign-in will not be remembered on this device.'
      }
    }

    const encryptedBuffer = deps.encryptString(trimmed)
    deps.setSetting(REFRESH_TOKEN_KEY, encryptedBuffer.toString('base64'))
    return { success: true }
  } catch {
    return { success: false, error: 'Failed to encrypt refresh token.' }
  }
}

/**
 * Retrieves and decrypts the refresh token in the main process.
 * Never deletes stored data just because the keyring isn't unlocked yet;
 * only deletes when decryption actually throws while encryption is available.
 */
export function getRefreshToken(): string | null {
  if (inMemoryRefreshToken) {
    return inMemoryRefreshToken
  }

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
    if (!decrypted) {
      clearRefreshToken()
      return null
    }
    return decrypted
  } catch {
    // Corrupt file or wrong machine/user while encryption is available -> delete cleanly
    clearRefreshToken()
    return null
  }
}

/**
 * Clears the stored refresh token (both memory and persisted).
 */
export function clearRefreshToken(): void {
  inMemoryRefreshToken = null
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
