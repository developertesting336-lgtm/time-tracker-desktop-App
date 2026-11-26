import React, { useState } from 'react'
import { AuthStatus } from '../../../preload'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Eye, EyeOff, Lock, ChevronDown, ChevronRight, AlertCircle } from 'lucide-react'

interface LoginPageProps {
  authStatus?: AuthStatus
  sessionExpiredNotice?: boolean
  onLoginSuccess?: () => void
  onCancelReauth?: () => void
}

function validateClientServerUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim())
    const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'
    if (parsed.protocol === 'https:') return null
    if (parsed.protocol === 'http:' && isLocal) return null
    return 'Server URL must use HTTPS (HTTP is only allowed for localhost).'
  } catch {
    return 'Please enter a valid Server URL.'
  }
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
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [serverUrl, setServerUrl] = useState(authStatus?.serverUrl || 'http://localhost:3000')
  const [error, setError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    setError(null)

    const targetUrl = showAdvanced ? serverUrl.trim() : undefined
    if (targetUrl !== undefined) {
      const urlErr = validateClientServerUrl(targetUrl)
      if (urlErr) {
        setError(urlErr)
        return
      }
    }

    setIsSubmitting(true)
    try {
      const res = await window.api.auth.login(targetUrl, email.trim(), password)
      if (res.success) {
        setPassword('')
        onLoginSuccess?.()
      } else {
        setError(res.error || 'Sign-in failed. Please check your credentials.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen w-screen bg-[#090a0f] text-[#f8fafc] flex items-center justify-center p-6">
      <Card className="w-full max-w-[420px] border-[#1e2333] bg-[#131620] shadow-2xl p-8 space-y-6">
        <div className="text-center space-y-2">
          <div className="w-11 h-11 rounded-xl bg-indigo-600/20 border border-indigo-500/30 flex items-center justify-center mx-auto">
            <Lock className="w-5 h-5 text-indigo-400" />
          </div>
          <h1 className="text-xl font-bold text-[#f8fafc]">Sign in to Time Tracker</h1>
          <p className="text-sm text-[#94a3b8]">Enter your account credentials to sync your time entries.</p>
        </div>

        {sessionExpiredNotice && !error && (
          <div className="p-3.5 rounded-xl border border-amber-500/30 bg-amber-950/30 text-amber-200 text-sm flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>Your session expired. Sign in again to continue syncing.</span>
          </div>
        )}

        {error && (
          <div className="p-3.5 rounded-xl border border-rose-500/30 bg-rose-950/40 text-rose-200 text-sm flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="text-xs font-medium text-[#94a3b8] block mb-1.5">Email</label>
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              required
              autoFocus
              className="h-11 text-sm"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-[#94a3b8] block mb-1.5">Password</label>
            <div className="relative">
              <Input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                required
                className="h-11 text-sm pr-10"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748b] hover:text-[#cbd5e1] cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="pt-1">
            <button
              type="button"
              onClick={() => setShowAdvanced((prev) => !prev)}
              className="flex items-center gap-1.5 text-xs font-medium text-[#94a3b8] hover:text-[#f8fafc] cursor-pointer"
            >
              {showAdvanced ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
              <span>Advanced</span>
            </button>

            {showAdvanced && (
              <div className="mt-2.5">
                <label className="text-xs font-medium text-[#94a3b8] block mb-1.5">
                  Server URL
                </label>
                <Input
                  type="url"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder="https://sync.example.com"
                  className="h-10 text-sm"
                />
              </div>
            )}
          </div>

          <div className="pt-2 flex items-center gap-3">
            {onCancelReauth && (
              <Button
                type="button"
                variant="outline"
                size="lg"
                onClick={onCancelReauth}
                className="h-11 text-sm px-4"
              >
                Back
              </Button>
            )}
            <Button
              type="submit"
              variant="primary"
              size="lg"
              isLoading={isSubmitting}
              className="flex-1 h-11 text-sm font-semibold"
            >
              Sign in
            </Button>
          </div>
        </form>
      </Card>
    </div>
  )
}
