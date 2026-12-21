import React from 'react'
import { TopBar, NavTab } from './TopBar'
import { SyncStateSnapshot, AuthStatus, TimerStatus } from '../../../../preload'
import { Info, X, AlertTriangle } from 'lucide-react'

interface AppShellProps {
  currentTab: NavTab
  onSelectTab: (tab: NavTab) => void
  syncState?: SyncStateSnapshot
  authStatus?: AuthStatus
  timerStatus?: TimerStatus
  announcementUnreadCount?: number
  recoveryNotice?: string | null
  onDismissRecoveryNotice?: () => void
  onManualSync?: () => void
  onSignOut?: () => void
  onSignInFromBanner?: () => void
  embedded?: boolean
  children: React.ReactNode
}

export function AppShell({
  currentTab,
  onSelectTab,
  syncState,
  authStatus,
  timerStatus,
  announcementUnreadCount,
  recoveryNotice,
  onDismissRecoveryNotice,
  onManualSync,
  onSignOut,
  onSignInFromBanner,
  embedded = false,
  children
}: AppShellProps): React.JSX.Element {
  return (
    <div
      className={`flex flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)] ${
        embedded ? 'h-full w-full' : 'h-screen w-screen'
      }`}
    >
      {/* Top Navigation & Status Bar */}
      <TopBar
        currentTab={currentTab}
        onSelectTab={onSelectTab}
        syncState={syncState}
        authStatus={authStatus}
        timerStatus={timerStatus}
        announcementUnreadCount={announcementUnreadCount}
        onManualSync={onManualSync}
        onSignOut={onSignOut}
      />

      {/* Non-blocking Session Expired Banner while timer is open */}
      {authStatus?.sessionExpired && (
        <div className="px-6 lg:px-8 2xl:px-12 mt-4 w-full">
          <div className="px-4 py-3 rounded-xl border border-amber-500/30 bg-amber-950/35 text-amber-200 flex items-center justify-between text-sm shadow-md">
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />
              <span>Session expired, sign in to sync</span>
            </div>
            {onSignInFromBanner && (
              <button
                type="button"
                onClick={onSignInFromBanner}
                className="px-3 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 font-medium text-xs border border-amber-500/40 cursor-pointer transition-colors"
              >
                Sign in
              </button>
            )}
          </div>
        </div>
      )}

      {/* Crash Recovery Notice Banner */}
      {recoveryNotice && (
        <div className="px-6 lg:px-8 2xl:px-12 mt-4 w-full">
          <div className="px-4 py-3 rounded-xl border border-sky-500/30 bg-sky-950/40 text-sky-200 flex items-center justify-between text-sm shadow-md">
            <div className="flex items-center gap-2.5">
              <Info className="w-5 h-5 text-sky-400 shrink-0" />
              <span>{recoveryNotice}</span>
            </div>
            {onDismissRecoveryNotice && (
              <button
                onClick={onDismissRecoveryNotice}
                className="text-sky-400 hover:text-sky-200 transition-colors cursor-pointer p-1 rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Content Area: Fluid width with responsive padding */}
      <main className="flex-1 overflow-y-auto px-6 lg:px-8 2xl:px-12 py-6">
        <div className="w-full">{children}</div>
      </main>
    </div>
  )
}
