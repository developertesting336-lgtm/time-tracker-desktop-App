export interface AppIconPaletteEntry {
  bg: string
  text: string
  border: string
}

export const APP_ICON_PALETTE: readonly AppIconPaletteEntry[] = [
  { bg: 'bg-indigo-500/15', text: 'text-indigo-300', border: 'border-indigo-500/30' },
  { bg: 'bg-emerald-500/15', text: 'text-emerald-300', border: 'border-emerald-500/30' },
  { bg: 'bg-sky-500/15', text: 'text-sky-300', border: 'border-sky-500/30' },
  { bg: 'bg-amber-500/15', text: 'text-amber-300', border: 'border-amber-500/30' },
  { bg: 'bg-violet-500/15', text: 'text-violet-300', border: 'border-violet-500/30' },
  { bg: 'bg-rose-500/15', text: 'text-rose-300', border: 'border-rose-500/30' },
  { bg: 'bg-teal-500/15', text: 'text-teal-300', border: 'border-teal-500/30' },
  { bg: 'bg-orange-500/15', text: 'text-orange-300', border: 'border-orange-500/30' }
] as const

export interface AppIconMeta {
  letter: string
  colorIndex: number
}

const LETTER_OR_DIGIT_RE = /^[\p{L}\p{N}]$/u

/**
 * Derives a deterministic uppercase first character and palette index for an application name.
 * Strips trailing ".exe" (case-insensitive) before picking the character, and falls back to "?"
 * when empty, whitespace-only, or starting with a non-letter/non-digit (e.g. symbol or emoji).
 */
export function getAppIconMeta(appName: string | null | undefined): AppIconMeta {
  const trimmed = (appName ?? '').trim()
  const base = trimmed.replace(/\.exe$/i, '').trim()
  const firstChar = Array.from(base)[0] ?? ''
  const letter = LETTER_OR_DIGIT_RE.test(firstChar) ? firstChar.toUpperCase() : '?'

  const normalized = trimmed.toLowerCase()
  let hash = 2166136261
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  const colorIndex = (hash >>> 0) % APP_ICON_PALETTE.length

  return { letter, colorIndex }
}
