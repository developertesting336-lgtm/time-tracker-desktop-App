import React, { useState } from 'react'
import { AuthStatus, SyncStateSnapshot } from '../../../preload'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { useToast } from '../components/ui/Toast'
import {
  CheckCircle2,
  AlertTriangle,
  RotateCcw
} from 'lucide-react'

interface AccountPageProps {
  authStatus?: AuthStatus
  syncState?: SyncStateSnapshot
  onRefreshAuth?: () => void
  onManualSync?: () => void
}

export function AccountPage({
  authStatus,
  syncState,
  onRefreshAuth,
  onManualSync
}: AccountPageProps): React.JSX.Element {
  const { showToast } = useToast()

  const [serverUrlInput, setServerUrlInput] = useState(authStatus?.serverUrl || 'http://localhost:3000')
  const [deviceNameInput, setDeviceNameInput] = useState(authStatus?.deviceName || '')
  const [isSubmitting, setIsSubmitting] = useState(false)

  const handleRegisterDevice = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    setIsSubmitting(true)
    try {
      const res = await window.api.auth.registerDevice(serverUrlInput.trim(), deviceNameInput.trim())
      if (res.success) {
        showToast('Device Registered', 'Successfully registered and paired with server.', 'success')
        onRefreshAuth?.()
      } else {
        showToast('Registration Error', res.error || 'Could not connect to server', 'error')
      }
    } catch (err) {
      showToast('Connection Error', err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleLogout = async (): Promise<void> => {
    try {
      await window.api.auth.logout()
      showToast('Logged Out', 'Device credentials cleared.', 'info')
      onRefreshAuth?.()
    } catch (err) {
      showToast('Logout Failed', String(err), 'error')
    }
  }

  return (
    <div className="max-w-[640px] mx-auto py-4">
      <Card className="border-[#1e2333] bg-[#131620] shadow-xl p-8 space-y-6">
        <div className="flex items-center justify-between border-b border-[#1e2333] pb-4">
          <div>
            <h2 className="text-lg font-semibold text-[#f8fafc]">Device Authentication & Sync</h2>
            <p className="text-sm text-[#94a3b8] mt-1">Connect this desktop client to your sync server.</p>
          </div>

          {authStatus?.isAuthenticated && onManualSync && (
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
        {!authStatus?.encryptionAvailable && (
          <div className="p-4 rounded-xl border border-rose-500/30 bg-rose-950/40 text-rose-200 text-sm flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <h4 className="font-semibold text-rose-200">Encryption Unavailable</h4>
              <p className="text-sm text-rose-300 mt-1">
                safeStorage is unavailable in this environment. Tokens cannot be stored securely.
              </p>
            </div>
          </div>
        )}

        {authStatus?.isAuthenticated ? (
          <div className="p-5 rounded-xl border border-[#2e354a] bg-[#0f1118] space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <span className="text-base font-semibold text-[#f8fafc] flex items-center gap-2">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                  Connected Device: {authStatus.deviceName}
                </span>
                <p className="text-sm text-[#94a3b8] mt-1">Server: {authStatus.serverUrl}</p>
              </div>

              <Button variant="danger" size="md" onClick={handleLogout} className="text-sm px-4">
                Disconnect
              </Button>
            </div>

            <div className="grid grid-cols-2 gap-4 pt-4 border-t border-[#1e2333] text-center">
              <div className="bg-[#131620] p-3 rounded-xl border border-[#1e2333]">
                <span className="text-xs text-[#94a3b8] block uppercase tracking-wider font-medium">Pending Push</span>
                <span className="text-lg font-bold font-mono text-[#f8fafc] mt-1 block">
                  {syncState?.pendingCount ?? 0}
                </span>
              </div>
              <div className="bg-[#131620] p-3 rounded-xl border border-[#1e2333]">
                <span className="text-xs text-[#94a3b8] block uppercase tracking-wider font-medium">Synced Entries</span>
                <span className="text-lg font-bold font-mono text-[#f8fafc] mt-1 block">
                  {syncState?.syncedCount ?? 0}
                </span>
              </div>
            </div>
          </div>
        ) : (
          <form onSubmit={handleRegisterDevice} className="space-y-5">
            <div>
              <label className="text-sm font-medium text-[#94a3b8] block mb-1.5">
                Server Base URL
              </label>
              <Input
                value={serverUrlInput}
                onChange={(e) => setServerUrlInput(e.target.value)}
                placeholder="http://localhost:3000"
                className="text-base h-11"
              />
            </div>

            <div>
              <label className="text-sm font-medium text-[#94a3b8] block mb-1.5">
                Device Name
              </label>
              <Input
                value={deviceNameInput}
                onChange={(e) => setDeviceNameInput(e.target.value)}
                placeholder="Workstation PC"
                className="text-base h-11"
              />
            </div>

            <div className="flex justify-end pt-3">
              <Button type="submit" variant="primary" size="lg" isLoading={isSubmitting} className="min-h-[44px] h-11 text-base px-6">
                Register Device
              </Button>
            </div>
          </form>
        )}
      </Card>
    </div>
  )
}
