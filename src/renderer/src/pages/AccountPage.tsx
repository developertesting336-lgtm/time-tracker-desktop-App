import React, { useState } from 'react'
import { AuthStatus, SyncStateSnapshot, TimerStatus } from '../../../preload'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { useToast } from '../components/ui/Toast'
import {
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  LogOut,
  KeyRound
} from 'lucide-react'

interface AccountPageProps {
  authStatus?: AuthStatus
  syncState?: SyncStateSnapshot
  timerStatus?: TimerStatus
  onRefreshAuth?: () => void
  onManualSync?: () => void
}

export function AccountPage({
  authStatus,
  syncState,
  timerStatus = 'stopped',
  onRefreshAuth,
  onManualSync
}: AccountPageProps): React.JSX.Element {
  const { showToast } = useToast()

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [isChangingPassword, setIsChangingPassword] = useState(false)
  const [isLoggingOut, setIsLoggingOut] = useState(false)

  const timerActive = timerStatus === 'running' || timerStatus === 'paused'

  const handleLogout = async (): Promise<void> => {
    if (timerActive) return
    setIsLoggingOut(true)
    try {
      const res = await window.api.auth.logout()
      if (res.success) {
        showToast('Signed Out', 'Your session has been cleared.', 'info')
        onRefreshAuth?.()
      } else {
        showToast('Sign Out Blocked', res.error || 'Could not sign out.', 'error')
      }
    } catch (err) {
      showToast('Sign Out Failed', err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setIsLoggingOut(false)
    }
  }

  const handleChangePassword = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (newPassword.length < 12) {
      showToast('Invalid Password', 'New password must be at least 12 characters.', 'error')
      return
    }
    if (newPassword !== confirmPassword) {
      showToast('Password Mismatch', 'New password and confirmation do not match.', 'error')
      return
    }
    setIsChangingPassword(true)
    try {
      const res = await window.api.auth.changePassword(currentPassword, newPassword)
      if (res.success) {
        setCurrentPassword('')
        setNewPassword('')
        setConfirmPassword('')
        showToast('Password Updated', 'Your password has been changed.', 'success')
        onRefreshAuth?.()
      } else {
        showToast('Password Change Failed', res.error || 'Could not update password.', 'error')
      }
    } catch (err) {
      showToast('Password Change Failed', err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setIsChangingPassword(false)
    }
  }

  return (
    <div className="max-w-[42rem] mx-auto py-4 space-y-6">
      <Card className="border-[#1e2333] bg-[#131620] shadow-xl p-8 space-y-6">
        <div className="flex items-center justify-between border-b border-[#1e2333] pb-4">
          <div>
            <h2 className="text-lg font-semibold text-[#f8fafc]">Account & Sync</h2>
            <p className="text-sm text-[#94a3b8] mt-1">Manage your signed-in session and cloud sync.</p>
          </div>

          {authStatus?.authenticated && onManualSync && (
            <Button
              variant="outline"
              size="md"
              onClick={onManualSync}
              disabled={syncState?.isSyncing}
              className="gap-2 text-sm"
            >
              <RotateCcw className={`w-4 h-4 ${syncState?.isSyncing ? 'animate-spin' : ''}`} />
              <span>Sync Now</span>
            </Button>
          )}
        </div>

        {/* safeStorage Encryption Check */}
        {authStatus && !authStatus.encryptionAvailable && (
          <div className="p-4 rounded-xl border border-rose-500/30 bg-rose-950/40 text-rose-200 text-sm flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <h4 className="font-semibold text-rose-200">Encryption Unavailable</h4>
              <p className="text-sm text-rose-300 mt-1">
                OS keychain encryption is unavailable in this environment. Tokens cannot be stored securely.
              </p>
            </div>
          </div>
        )}

        {authStatus?.user ? (
          <div className="p-5 rounded-xl border border-[#2e354a] bg-[#0f1118] space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                  <span className="text-base font-semibold text-[#f8fafc]">
                    {authStatus.user.name}
                  </span>
                  <span className="text-xs font-medium uppercase tracking-wider px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                    {authStatus.user.role}
                  </span>
                </div>
                <p className="text-sm text-[#94a3b8] mt-1">{authStatus.user.email}</p>
                <p className="text-xs text-[#64748b] mt-1">Server: {authStatus.serverUrl}</p>
              </div>

              <Button
                variant="danger"
                size="md"
                onClick={handleLogout}
                disabled={timerActive || isLoggingOut}
                isLoading={isLoggingOut}
                title={timerActive ? 'Stop the timer before signing out' : 'Sign out'}
                className="text-sm px-4 gap-2 shrink-0"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign out</span>
              </Button>
            </div>

            <div className="grid grid-cols-2 gap-4 pt-4 border-t border-[#1e2333] text-center">
              <div className="bg-[#131620] p-3 rounded-xl border border-[#1e2333]">
                <span className="text-xs text-[#94a3b8] block uppercase tracking-wider font-medium">
                  Pending Push
                </span>
                <span className="text-lg font-bold font-mono text-[#f8fafc] mt-1 block">
                  {syncState?.pendingCount ?? 0}
                </span>
              </div>
              <div className="bg-[#131620] p-3 rounded-xl border border-[#1e2333]">
                <span className="text-xs text-[#94a3b8] block uppercase tracking-wider font-medium">
                  Synced Entries
                </span>
                <span className="text-lg font-bold font-mono text-[#f8fafc] mt-1 block">
                  {syncState?.syncedCount ?? 0}
                </span>
              </div>
            </div>
          </div>
        ) : (
          <div className="p-4 rounded-xl border border-[#2e354a] bg-[#0f1118] text-sm text-[#94a3b8]">
            Not signed in. Server: {authStatus?.serverUrl || 'http://localhost:3000'}
          </div>
        )}

        {authStatus?.authenticated && (
          <form onSubmit={handleChangePassword} className="space-y-4 pt-4 border-t border-[#1e2333]">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#f8fafc]">
              <KeyRound className="w-4 h-4 text-indigo-400" />
              <span>Change Password</span>
            </div>

            <div>
              <label className="text-xs font-medium text-[#94a3b8] block mb-1.5">
                Current Password
              </label>
              <Input
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
                className="h-10 text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-medium text-[#94a3b8] block mb-1.5">
                  New Password (min 12 chars)
                </label>
                <Input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                  minLength={12}
                  className="h-10 text-sm"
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
                  className="h-10 text-sm"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <Button
                type="submit"
                variant="primary"
                size="md"
                isLoading={isChangingPassword}
                className="text-sm px-5"
              >
                Update Password
              </Button>
            </div>
          </form>
        )}
      </Card>
    </div>
  )
}
