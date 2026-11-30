import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.mock('electron', () => ({
  net: {
    fetch: vi.fn()
  }
}))

vi.mock('../src/main/auth', () => ({
  getAuthStatus: vi.fn(),
  getAccessToken: vi.fn(),
  forceRefreshAccessToken: vi.fn(),
  markSessionExpired: vi.fn()
}))

import {
  _setUsersServiceDepsForTest,
  canManageUsers,
  validateCreateUserInput,
  validateUpdateUserInput,
  listUsers,
  createUser,
  updateUser,
  TeamUser
} from '../src/main/usersService'
import { escapeCsvCell, buildCsv } from '../src/renderer/src/pages/dashboard/csvUtils'
import {
  filterAndSortUsers,
  getPasswordStrengthHint,
  scheduleDebounced
} from '../src/renderer/src/pages/dashboard/teamUtils'

const ADMIN_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_USER_ID = '22222222-2222-4222-8222-222222222222'

describe('usersService role gate and validation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    _setUsersServiceDepsForTest()
    vi.restoreAllMocks()
  })

  it('allows only admin in canManageUsers and refuses employee/manager without fetching', async () => {
    expect(canManageUsers({ authenticated: false, user: null })).toBe(false)
    expect(
      canManageUsers({
        authenticated: true,
        user: { id: OTHER_USER_ID, email: 'e@x.com', name: 'Emp', role: 'employee' }
      })
    ).toBe(false)
    expect(
      canManageUsers({
        authenticated: true,
        user: { id: OTHER_USER_ID, email: 'm@x.com', name: 'Mgr', role: 'manager' }
      })
    ).toBe(false)
    expect(
      canManageUsers({
        authenticated: true,
        user: { id: ADMIN_ID, email: 'a@x.com', name: 'Adm', role: 'admin' }
      })
    ).toBe(true)

    const fetchFn = vi.fn()
    const getAccessToken = vi.fn()

    for (const role of ['employee', 'manager'] as const) {
      _setUsersServiceDepsForTest({
        getAuthStatus: () => ({
          authenticated: true,
          user: { id: OTHER_USER_ID, email: `${role}@x.com`, name: role, role }
        }),
        getAccessToken,
        fetchFn
      })

      const res = await listUsers()
      expect(res.ok).toBe(false)
      if (!res.ok) expect(res.error.status).toBe(403)
    }

    expect(fetchFn).not.toHaveBeenCalled()
    expect(getAccessToken).not.toHaveBeenCalled()
  })

  it('validates createUser and updateUser inputs in main', () => {
    expect(
      validateCreateUserInput({
        email: 'bad-email',
        name: 'Jane',
        role: 'employee',
        temporary_password: 'longenoughpassword'
      }).valid
    ).toBe(false)

    const shortPw = 'short123'
    const shortRes = validateCreateUserInput({
      email: 'jane@company.com',
      name: 'Jane',
      role: 'employee',
      temporary_password: shortPw
    })
    expect(shortRes.valid).toBe(false)
    if (!shortRes.valid) {
      expect(shortRes.error.status).toBe(400)
      expect(shortRes.error.message).not.toContain(shortPw)
    }

    const validCreate = validateCreateUserInput({
      email: '  Jane@Company.com ',
      name: '  Jane Doe ',
      role: 'manager',
      temporary_password: 'CorrectHorseBattery1!'
    })
    expect(validCreate.valid).toBe(true)
    if (validCreate.valid) {
      expect(validCreate.normalized.email).toBe('jane@company.com')
      expect(validCreate.normalized.name).toBe('Jane Doe')
    }

    expect(validateUpdateUserInput('not-a-uuid', { is_active: false }).valid).toBe(false)
    expect(validateUpdateUserInput(OTHER_USER_ID, {}).valid).toBe(false)
    expect(validateUpdateUserInput(OTHER_USER_ID, { is_active: false }).valid).toBe(true)
  })

  it('prevents self-demotion and self-deactivation in main', async () => {
    const fetchFn = vi.fn()
    _setUsersServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: ADMIN_ID, email: 'a@x.com', name: 'Adm', role: 'admin' }
      }),
      fetchFn
    })

    const demoteRes = await updateUser(ADMIN_ID, { role: 'manager' })
    expect(demoteRes.ok).toBe(false)
    if (!demoteRes.ok) expect(demoteRes.error.status).toBe(400)

    const deactivateRes = await updateUser(ADMIN_ID, { is_active: false })
    expect(deactivateRes.ok).toBe(false)
    if (!deactivateRes.ok) expect(deactivateRes.error.status).toBe(400)

    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('refreshes once on 401 and never leaks token or temporary password in return or logs', async () => {
    const initialToken = 'secret-admin-access-token-1'
    const refreshedToken = 'secret-admin-access-token-2'
    const tempPassword = 'SuperSecretTempPassword123!'

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const createdUser: TeamUser = {
      id: OTHER_USER_ID,
      email: 'new@company.com',
      name: 'New User',
      role: 'employee',
      is_active: true,
      must_change_password: true,
      failed_login_count: 0,
      locked_until: null,
      created_at: '2026-11-27T00:00:00.000Z',
      updated_at: '2026-11-27T00:00:00.000Z'
    }

    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Expired' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' }
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ user: createdUser }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' }
        })
      )

    _setUsersServiceDepsForTest({
      getAuthStatus: () => ({
        authenticated: true,
        user: { id: ADMIN_ID, email: 'a@x.com', name: 'Adm', role: 'admin' },
        serverUrl: 'http://localhost:4000'
      }),
      getAccessToken: vi.fn().mockResolvedValue(initialToken),
      forceRefreshAccessToken: vi.fn().mockResolvedValue(refreshedToken),
      markSessionExpired: vi.fn(),
      fetchFn
    })

    const res = await createUser({
      email: 'new@company.com',
      name: 'New User',
      role: 'employee',
      temporary_password: tempPassword
    })

    expect(res.ok).toBe(true)
    expect(fetchFn).toHaveBeenCalledTimes(2)

    const serialized = JSON.stringify(res)
    expect(serialized).not.toContain(initialToken)
    expect(serialized).not.toContain(refreshedToken)
    expect(serialized).not.toContain(tempPassword)

    for (const spy of [logSpy, warnSpy, errorSpy]) {
      const output = spy.mock.calls.flat().join(' ')
      expect(output).not.toContain(initialToken)
      expect(output).not.toContain(refreshedToken)
      expect(output).not.toContain(tempPassword)
    }
  })
})

describe('csvUtils escaping', () => {
  it('prevents CSV formula injection and quotes special characters', () => {
    expect(escapeCsvCell('=CMD()')).toBe("'=CMD()")
    expect(escapeCsvCell('+1+1')).toBe("'+1+1")
    expect(escapeCsvCell('-2+3')).toBe("'-2+3")
    expect(escapeCsvCell('@SUM(A1)')).toBe("'@SUM(A1)")
    expect(escapeCsvCell('=1,2')).toBe('"\'=1,2"')
    expect(escapeCsvCell('hello "world"')).toBe('"hello ""world"""')
    expect(escapeCsvCell(null)).toBe('')

    const csv = buildCsv(['Name', 'Formula'], [['Alice', '=1+1']])
    expect(csv).toBe("Name,Formula\r\nAlice,'=1+1")
  })
})

describe('teamUtils filtering, password hint, and debounce', () => {
  const sampleUsers: TeamUser[] = [
    {
      id: '1',
      email: 'zoe@co.com',
      name: 'Zoe',
      role: 'employee',
      is_active: true,
      must_change_password: false,
      failed_login_count: 0,
      locked_until: null,
      created_at: '2026-11-26T00:00:00.000Z',
      updated_at: '2026-11-26T00:00:00.000Z'
    },
    {
      id: '2',
      email: 'adam@co.com',
      name: 'Adam',
      role: 'manager',
      is_active: false,
      must_change_password: true,
      failed_login_count: 0,
      locked_until: null,
      created_at: '2026-11-27T00:00:00.000Z',
      updated_at: '2026-11-27T00:00:00.000Z'
    }
  ]

  it('filters by search/role/status and sorts client-side', () => {
    expect(
      filterAndSortUsers(sampleUsers, {
        search: 'adam@co',
        role: 'all',
        status: 'inactive',
        sort: 'name_asc'
      }).map((u) => u.id)
    ).toEqual(['2'])

    expect(
      filterAndSortUsers(sampleUsers, {
        search: '',
        role: 'all',
        status: 'all',
        sort: 'name_asc'
      }).map((u) => u.name)
    ).toEqual(['Adam', 'Zoe'])
  })

  it('validates 12-character password strength hint', () => {
    expect(getPasswordStrengthHint('short').valid).toBe(false)
    expect(getPasswordStrengthHint('twelvechars1').valid).toBe(true)
  })

  it('debounces rapid calls and invokes only once after delay', () => {
    vi.useFakeTimers()
    const fn = vi.fn()
    let timer: ReturnType<typeof setTimeout> | null = null

    timer = scheduleDebounced(timer, 250, () => fn('a'))
    vi.advanceTimersByTime(100)
    timer = scheduleDebounced(timer, 250, () => fn('ab'))
    vi.advanceTimersByTime(249)
    expect(fn).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(fn).toHaveBeenCalledWith('ab')
    clearTimeout(timer)
    vi.useRealTimers()
  })
})
