// src/main/services/secureStorage.ts
// Secure token and secret storage utilizing Electron's native safeStorage API.

import { safeStorage } from 'electron'

/**
 * Checks whether native encryption is available on the current platform.
 */
export function isSecureStorageAvailable(): boolean {
  try {
    return safeStorage.isEncryptionAvailable()
  } catch {
    return false
  }
}

/**
 * Encrypts a plaintext string into a base64-encoded encrypted buffer string.
 */
export function encryptSecret(plainText: string): string {
  if (!isSecureStorageAvailable()) {
    // Fallback if encryption is unavailable in current OS environment
    return Buffer.from(plainText, 'utf-8').toString('base64')
  }
  const encrypted = safeStorage.encryptString(plainText)
  return encrypted.toString('base64')
}

/**
 * Decrypts a base64-encoded encrypted buffer string back into plaintext.
 */
export function decryptSecret(base64Ciphertext: string): string {
  const buffer = Buffer.from(base64Ciphertext, 'base64')
  if (!isSecureStorageAvailable()) {
    return buffer.toString('utf-8')
  }
  return safeStorage.decryptString(buffer)
}
