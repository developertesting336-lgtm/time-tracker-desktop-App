import React from 'react'
import { TopBar, NavTab } from './TopBar'
import { SyncStateSnapshot, AuthStatus } from '../../../../preload'
import { Info, X } from 'lucide-react'

interface AppShellProps {
  currentTab: NavTab
  onSelectTab: (tab: NavTab) => void
  syncState?: SyncStateSnapshot
  authStatus?: AuthStatus
  recoveryNotice?: string | null
  onDismissRecoveryNotice?: () => void
  onManualSync?: () => void
  children: React.ReactNode
}

export function AppShell({
  currentTab,
  onSelectTab,
  syncState,
  authStatus,
  recoveryNotice,
  onDismissRecoveryNotice,
  onManualSync,
  children
}: AppShellProps): React.JSX.Element {
  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-[#090a0f] text-[#f8fafc]">
      {/* Top Navigation & Status Bar */}
      <TopBar
        currentTab={currentTab}
        onSelectTab={onSelectTab}
        syncState={syncState}
        authStatus={authStatus}
        onManualSync={onManualSync}
      />

      {/* Crash Recovery Notice Banner */}
      {recoveryNotice && (
        <div className="px-6 lg:px-8 mt-4 max-w-[1400px] w-full mx-auto">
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

      {/* Main Content Area: Spacious, centered, max 1400px */}
      <main className="flex-1 overflow-y-auto px-6 lg:px-8 py-6">
        <div className="max-w-[1400px] mx-auto w-full">{children}</div>
      </main>
    </div>
  )
}
