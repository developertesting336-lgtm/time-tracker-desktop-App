import { useEffect, useState } from 'react'
import { TeamUser, UserRole } from '../../../../preload'

export type TeamRoleFilter = 'all' | UserRole
export type TeamStatusFilter = 'all' | 'active' | 'inactive'
export type TeamSortOption = 'created_desc' | 'name_asc' | 'name_desc' | 'role_asc'

export function scheduleDebounced(
  prevTimer: ReturnType<typeof setTimeout> | null,
  delayMs: number,
  fn: () => void
): ReturnType<typeof setTimeout> {
  if (prevTimer !== null) {
    clearTimeout(prevTimer)
  }
  return setTimeout(fn, delayMs)
}

export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState<T>(value)

  useEffect(() => {
    const timer = scheduleDebounced(null, delayMs, () => {
      setDebounced(value)
    })
    return () => {
      clearTimeout(timer)
    }
  }, [value, delayMs])

  return debounced
}

export function getPasswordStrengthHint(password: string): {
  valid: boolean
  label: string
} {
  if (!password) {
    return { valid: false, label: 'Minimum 12 characters required.' }
  }
  if (password.length < 12) {
    return {
      valid: false,
      label: `Too short (${password.length}/12 characters minimum).`
    }
  }
  const hasLower = /[a-z]/.test(password)
  const hasUpper = /[A-Z]/.test(password)
  const hasDigit = /\d/.test(password)
  const hasSymbol = /[^A-Za-z0-9]/.test(password)
  const variety = [hasLower, hasUpper, hasDigit, hasSymbol].filter(Boolean).length

  if (password.length >= 16 && variety >= 3) {
    return { valid: true, label: 'Strong temporary password.' }
  }
  if (variety >= 2) {
    return { valid: true, label: 'Good length (meets 12-character minimum).' }
  }
  return {
    valid: true,
    label: 'Meets 12-character minimum (mix letters, numbers, or symbols for stronger security).'
  }
}

export function filterAndSortUsers(
  users: TeamUser[],
  options: {
    search: string
    role: TeamRoleFilter
    status: TeamStatusFilter
    sort: TeamSortOption
  }
): TeamUser[] {
  const q = options.search.trim().toLowerCase()

  const filtered = users.filter((u) => {
    if (options.role !== 'all' && u.role !== options.role) return false
    if (options.status === 'active' && !u.is_active) return false
    if (options.status === 'inactive' && u.is_active) return false
    if (q) {
      const nameMatch = u.name.toLowerCase().includes(q)
      const emailMatch = u.email.toLowerCase().includes(q)
      if (!nameMatch && !emailMatch) return false
    }
    return true
  })

  const sorted = [...filtered]
  sorted.sort((a, b) => {
    if (options.sort === 'name_asc') return a.name.localeCompare(b.name)
    if (options.sort === 'name_desc') return b.name.localeCompare(a.name)
    if (options.sort === 'role_asc') {
      const cmp = a.role.localeCompare(b.role)
      return cmp !== 0 ? cmp : a.name.localeCompare(b.name)
    }
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  })

  return sorted
}
