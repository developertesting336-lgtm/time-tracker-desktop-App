import React, { useState } from 'react'
import { AuthStatus } from '../../../preload'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Eye, EyeOff, Clock, ShieldCheck, AlertCircle, ShieldOff } from 'lucide-react'

interface LoginPageProps {
  authStatus?: AuthStatus
  sessionExpiredNotice?: boolean
  onLoginSuccess?: () => void
  onCancelReauth?: () => void
}

export function LoginPage({
  authStatus,
  sessionExpiredNotice = false,
  onLoginSuccess,
  onCancelReauth
}: LoginPageProps): React.JSX.Element {
  const [email, setEmail] = useState(authStatus?.user?.email || '')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const serverNotConfigured = authStatus !== undefined && !authStatus.serverUrl

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    setError(null)

    if (serverNotConfigured) {
      setError('Server URL is not configured for this build. Contact your administrator.')
      return
    }

    setIsSubmitting(true)
    try {
      const res = await window.api.auth.login(undefined, email.trim(), password)
      if (res.success) {
        setPassword('')
        onLoginSuccess?.()
      } else {
        const msg = res.error || 'Sign-in failed. Please check your credentials.'
        if (/reach|fetch|network|econnrefused|etimedout/i.test(msg)) {
          setError('Cannot reach the sync server. Check your internet connection and try again.')
        } else {
          setError(msg)
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sign in.'
      if (/reach|fetch|network|econnrefused|etimedout/i.test(msg)) {
        setError('Cannot reach the sync server. Check your internet connection and try again.')
      } else {
        setError(msg)
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen w-full bg-[var(--bg-app)] text-[var(--text-primary)] flex items-center justify-center p-4 sm:p-6 overflow-y-auto">
      <Card className="w-full max-w-[58rem] border-[var(--border-subtle)] bg-[var(--bg-card)] shadow-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-2 p-0">
        {/* Brand Panel (collapses on narrow windows) */}
        <div className="hidden lg:flex flex-col justify-between p-10 bg-[var(--bg-surface)] border-r border-[var(--border-subtle)]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--accent-muted)] border border-[var(--accent-primary)]/35 flex items-center justify-center">
              <Clock className="w-5 h-5 text-[var(--accent-text)]" />
            </div>
            <span className="text-lg font-bold tracking-tight text-[var(--text-primary)]">
              Time Tracker
            </span>
          </div>

          <div className="space-y-4 my-8">
            <h2 className="text-2xl font-bold leading-snug text-[var(--text-primary)]">
              Focused time tracking, effortless team visibility.
            </h2>
            <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
              Track work sessions reliably offline or online, review daily timelines, and sync
              automatically with your workspace.
            </p>
          </div>

          <div className="flex items-center gap-2.5 text-xs text-[var(--text-muted)]">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Encrypted session persistence &amp; automatic background sync</span>
          </div>
        </div>

        {/* Sign-in Form Panel */}
        <div className="p-6 sm:p-10 flex flex-col justify-center space-y-6">
          <div className="space-y-2 text-center lg:text-left">
            <div className="flex items-center justify-center lg:hidden gap-2.5 mb-3">
              <div className="w-9 h-9 rounded-xl bg-[var(--accent-muted)] border border-[var(--accent-primary)]/35 flex items-center justify-center">
                <Clock className="w-4 h-4 text-[var(--accent-text)]" />
              </div>
              <span className="text-base font-bold text-[var(--text-primary)]">Time Tracker</span>
            </div>
            <h1 className="text-xl font-bold text-[var(--text-primary)] tracking-tight">
              Sign in to your account
            </h1>
            <p className="text-sm text-[var(--text-secondary)]">
              Enter your workspace email and password to continue.
            </p>
          </div>

          {authStatus?.blocked && (
            <div className="p-3 rounded-[var(--radius-sm)] bg-[var(--color-danger-bg)] border border-[var(--color-danger)]/35 flex items-start gap-2.5 text-xs text-[var(--text-primary)]">
              <ShieldOff className="w-4 h-4 text-[var(--color-danger)] shrink-0 mt-0.5" />
              <span>Your account is blocked. Contact your administrator to restore access.</span>
            </div>
          )}

          {sessionExpiredNotice && !authStatus?.blocked && (
            <div className="p-3 rounded-[var(--radius-sm)] bg-[var(--color-warning-bg)] border border-[var(--color-warning)]/35 flex items-start gap-2.5 text-xs text-[var(--text-primary)]">
              <AlertCircle className="w-4 h-4 text-[var(--color-warning)] shrink-0 mt-0.5" />
              <span>Your session expired. Sign in again to continue syncing.</span>
            </div>
          )}

          {serverNotConfigured && (
            <div className="p-3 rounded-[var(--radius-sm)] bg-[var(--color-danger-bg)] border border-[var(--color-danger)]/35 flex items-start gap-2.5 text-xs text-[var(--color-danger)]">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>Server URL is not configured for this build. Contact your administrator.</span>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-[var(--radius-sm)] bg-[var(--color-danger-bg)] border border-[var(--color-danger)]/35 flex items-start gap-2.5 text-xs text-[var(--color-danger)]">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="login-email"
                className="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Email Address
              </label>
              <Input
                id="login-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
                disabled={isSubmitting}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="login-password"
                className="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Password
              </label>
              <div className="relative">
                <Input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  disabled={isSubmitting}
                  className="pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="space-y-2.5 pt-1">
              <Button
                type="submit"
                variant="primary"
                className="w-full"
                isLoading={isSubmitting}
                disabled={isSubmitting || serverNotConfigured}
              >
                Sign In
              </Button>

              {onCancelReauth && (
                <Button
                  type="button"
                  variant="ghost"
                  className="w-full"
                  disabled={isSubmitting}
                  onClick={onCancelReauth}
                >
                  Continue working offline
                </Button>
              )}
            </div>
          </form>
        </div>
      </Card>
    </div>
  )
}
