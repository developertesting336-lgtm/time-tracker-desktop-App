import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  formatLogLine,
  logError,
  logErrorThrottled,
  logInfo,
  logWarn,
  redactSensitive,
  redactString,
  resetLogThrottle
} from '../src/main/logger'

describe('main logger and redaction', () => {
  beforeEach(() => {
    resetLogThrottle()
    vi.restoreAllMocks()
  })

  afterEach(() => {
    resetLogThrottle()
    vi.restoreAllMocks()
  })

  it('formats log lines as [time] [LEVEL] [area] message', () => {
    const line = formatLogLine('ERROR', 'syncWorker', 'Push failed')
    expect(line).toMatch(/^\[\d{4}-\d{2}-\d{2}T.*Z\] \[ERROR\] \[syncWorker\] Push failed$/)

    const infoSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    logInfo('auth', 'Signed in')
    logWarn('reports', 'HTTP 404')
    logError('ipc', 'Handler crashed')

    expect(infoSpy.mock.calls[0][0]).toContain('[INFO] [auth] Signed in')
    expect(warnSpy.mock.calls[0][0]).toContain('[WARN] [reports] HTTP 404')
    expect(errSpy.mock.calls[0][0]).toContain('[ERROR] [ipc] Handler crashed')
  })

  it('redacts passwords, tokens, secrets, cookies, authorization headers, and binary buffers', () => {
    const input = {
      email: 'user@example.com',
      password: 'my-secret-password',
      temporary_password: 'temp-password-1234',
      access_token: 'eyJhbGciOiJIUzI1NiJ9.abc.def',
      refresh_token: 'opaque-refresh-token',
      secret: 'jwt-secret-value',
      authorization: 'Bearer header-token-123',
      cookie: 'session=abc123',
      image: Buffer.from([1, 2, 3, 4]),
      nested: {
        token: 'nested-token',
        safe: 'ok'
      }
    }

    const redacted = redactSensitive(input) as Record<string, unknown>
    expect(redacted.email).toBe('user@example.com')
    expect(redacted.password).toBe('[REDACTED]')
    expect(redacted.temporary_password).toBe('[REDACTED]')
    expect(redacted.access_token).toBe('[REDACTED]')
    expect(redacted.refresh_token).toBe('[REDACTED]')
    expect(redacted.secret).toBe('[REDACTED]')
    expect(redacted.authorization).toBe('[REDACTED]')
    expect(redacted.cookie).toBe('[REDACTED]')
    expect(redacted.image).toBe('[REDACTED]')
    expect((redacted.nested as Record<string, unknown>).token).toBe('[REDACTED]')
    expect((redacted.nested as Record<string, unknown>).safe).toBe('ok')

    expect(redactString('Authorization: Bearer abc.def.ghi failed')).toBe(
      'Authorization: Bearer [REDACTED] failed'
    )
    expect(redactSensitive(new Uint8Array([10, 20, 30]))).toBe('[Binary 3 bytes]')
  })

  it('throttles repeated polling errors and resumes after reset', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(logErrorThrottled('poll:key', 'activityPoller', 'Poll failed', undefined, 60_000)).toBe(
      true
    )
    expect(logErrorThrottled('poll:key', 'activityPoller', 'Poll failed', undefined, 60_000)).toBe(
      false
    )
    expect(errSpy).toHaveBeenCalledTimes(1)

    resetLogThrottle('poll:key')
    expect(logErrorThrottled('poll:key', 'activityPoller', 'Poll failed', undefined, 60_000)).toBe(
      true
    )
    expect(errSpy).toHaveBeenCalledTimes(2)
  })
})
