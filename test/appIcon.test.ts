import { describe, it, expect } from 'vitest'
import { APP_ICON_PALETTE, getAppIconMeta } from '../src/renderer/src/components/ui/appIconMeta'

describe('getAppIconMeta', () => {
  it('returns uppercase first letter for normal app names', () => {
    expect(getAppIconMeta('Slack').letter).toBe('S')
    expect(getAppIconMeta('Visual Studio Code').letter).toBe('V')
  })

  it('strips trailing .exe (case-insensitive) before picking the letter', () => {
    expect(getAppIconMeta('chrome.exe').letter).toBe('C')
    expect(getAppIconMeta('NOTEPAD.EXE').letter).toBe('N')
    expect(getAppIconMeta('.exe').letter).toBe('?')
  })

  it('uppercases lowercase input', () => {
    expect(getAppIconMeta('firefox').letter).toBe('F')
  })

  it('falls back to "?" for empty, whitespace-only, null, or undefined inputs', () => {
    expect(getAppIconMeta('').letter).toBe('?')
    expect(getAppIconMeta('   \t  ').letter).toBe('?')
    expect(getAppIconMeta(null).letter).toBe('?')
    expect(getAppIconMeta(undefined).letter).toBe('?')
  })

  it('keeps leading digits and falls back to "?" for leading symbols', () => {
    expect(getAppIconMeta('7zFM.exe').letter).toBe('7')
    expect(getAppIconMeta('@electron/app').letter).toBe('?')
    expect(getAppIconMeta('_internal').letter).toBe('?')
  })

  it('handles non-Latin names and emoji first characters safely with Array.from', () => {
    expect(getAppIconMeta('яндекс').letter).toBe('Я')
    expect(getAppIconMeta('東京').letter).toBe('東')
    expect(getAppIconMeta('🚀 Rocket').letter).toBe('?')
  })

  it('produces deterministic colorIndex within palette bounds across casing and surrounding whitespace', () => {
    const a = getAppIconMeta('Chrome.exe')
    const b = getAppIconMeta('  chrome.exe  ')
    const c = getAppIconMeta('CHROME.EXE')

    expect(a.colorIndex).toBe(b.colorIndex)
    expect(b.colorIndex).toBe(c.colorIndex)
    expect(a.colorIndex).toBeGreaterThanOrEqual(0)
    expect(a.colorIndex).toBeLessThan(APP_ICON_PALETTE.length)
  })
})
