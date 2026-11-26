import React, { useState } from 'react'
import { AuthStatus, TimerStatus } from '../../../preload'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { KeyRound, AlertCircle, LogOut } from 'lucide-react'

interface MustChangePasswordPageProps {
  authStatus?: AuthStatus
  timerStatus?: TimerStatus
  onPasswordChanged?: () => void
  onLoggedOut?: () => void
}

export function MustChangePasswordPage({
  authStatus,
  timerStatus = 'stopped',
  onPasswordChanged,
  onLoggedOut
}: MustChangePasswordPageProps): React.JSX.Element {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const timerActive = timerStatus === 'running' || timerStatus === 'paused'

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    setError(null)

    if (newPassword.length < 12) {
      setError('New password must be at least 12 characters.')
      return
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.')
      return
    }

    setIsSubmitting(true)
    try {
      const res = await window.api.auth.changePassword(currentPassword, newPassword)
      if (res.success) {
        setCurrentPassword('')
        setNewPassword('')
        setConfirmPassword('')
        onPasswordChanged?.()
      } else {
        setError(res.error || 'Could not update password.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update password.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleLogout = async (): Promise<void> => {
    if (timerActive) return
    const res = await window.api.auth.logout()
    if (res.success) {
      onLoggedOut?.()
    } else if (res.error) {
      setError(res.error)
    }
  }

  return (
    <div className="min-h-screen w-screen bg-[#090a0f] text-[#f8fafc] flex items-center justify-center p-6">
      <Card className="w-full max-w-[440px] border-[#1e2333] bg-[#131620] shadow-2xl p-8 space-y-6">
        <div className="text-center space-y-2">
          <div className="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center mx-auto">
            <KeyRound className="w-5 h-5 text-amber-400" />
          </div>
          <h1 className="text-xl font-bold text-[#f8fafc]">Password Change Required</h1>
          <p className="text-sm text-[#94a3b8]">
            {authStatus?.user?.email
              ? `Set a new password for ${authStatus.user.email} before continuing.`
              : 'Set a new password before continuing.'}
          </p>
        </div>

        {error && (
          <div className="p-3.5 rounded-xl border border-rose-500/30 bg-rose-950/40 text-rose-200 text-sm flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="text-xs font-medium text-[#94a3b8] block mb-1.5">
              Current Password
            </label>
            <Input
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              required
              autoFocus
              className="h-11 text-sm"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-[#94a3b8] block mb-1.5">
              New Password (min 12 characters)
            </label>
            <Input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
              minLength={12}
              className="h-11 text-sm"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-[#94a3b8] block mb-1.5">
              Confirm New Password
            </label>
            <Input
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              minLength={12}
              className="h-11 text-sm"
            />
          </div>

          <div className="pt-2 flex items-center justify-between gap-3">
            <Button
              type="button"
              variant="outline"
              size="md"
              onClick={handleLogout}
              disabled={timerActive}
              title={timerActive ? 'Stop the timer before signing out' : 'Sign out'}
              className="h-11 text-sm gap-2"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign out</span>
            </Button>

            <Button
              type="submit"
              variant="primary"
              size="lg"
              isLoading={isSubmitting}
              className="flex-1 h-11 text-sm font-semibold"
            >
              Update Password
            </Button>
          </div>
        </form>
      </Card>
    </div>
  )
}
