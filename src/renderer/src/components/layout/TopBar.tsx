import React from 'react'
import { CloudCheck, RefreshCw, AlertCircle, ShieldAlert } from 'lucide-react'
import { SyncStateSnapshot, AuthStatus } from '../../../../preload'

export type NavTab = 'dashboard' | 'timeline' | 'account'

interface TopBarProps {
  currentTab: NavTab
  onSelectTab: (tab: NavTab) => void
  syncState?: SyncStateSnapshot
  authStatus?: AuthStatus
  onManualSync?: () => void
}

export function TopBar({
  currentTab,
  onSelectTab,
  syncState,
  authStatus,
  onManualSync
}: TopBarProps): React.JSX.Element {
  const tabs: Array<{ id: NavTab; label: string }> = [
    { id: 'dashboard', label: 'Tracker' },
    { id: 'timeline', label: 'Timeline' },
    { id: 'account', label: 'Account' }
  ]

  return (
    <header className="h-16 border-b border-[#1e2333] bg-[#0f1118] px-6 lg:px-8 flex items-center justify-between shrink-0 select-none">
      {/* Top Tab Bar Navigation */}
      <nav className="flex items-center gap-2">
        {tabs.map((tab) => {
          const isActive = currentTab === tab.id
          return (
            <button
              key={tab.id}
              onClick={() => onSelectTab(tab.id)}
              className={`px-4 py-2 rounded-xl text-[15px] font-semibold transition-all cursor-pointer ${
                isActive
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-[#94a3b8] hover:text-[#f8fafc] hover:bg-[#181c28]'
              }`}
            >
              {tab.label}
            </button>
          )
        })}
      </nav>

      {/* Right Controls: Bigger Sync Status Pill (14px) */}
      <div className="flex items-center gap-3 shrink-0">
        {authStatus && (
          <div className="flex items-center">
            {!authStatus.encryptionAvailable ? (
              <div
                className="flex items-center gap-2 px-3.5 py-1.5 rounded-full text-sm font-medium bg-rose-500/15 text-rose-300 border border-rose-500/30"
                title="safeStorage encryption unavailable. Cloud sync disabled for security."
              >
                <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
                <span>Sync Disabled</span>
              </div>
            ) : syncState?.isSyncing ? (
              <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-full text-sm font-medium bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                <RefreshCw className="w-4 h-4 text-indigo-400 animate-spin shrink-0" />
                <span>Syncing...</span>
              </div>
            ) : syncState?.lastError ? (
              <div
                className="flex items-center gap-2 px-3.5 py-1.5 rounded-full text-sm font-medium bg-amber-500/15 text-amber-300 border border-amber-500/30 cursor-pointer hover:bg-amber-500/25 transition-colors"
                title={syncState.lastError}
                onClick={onManualSync}
              >
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>Sync Warning</span>
              </div>
            ) : syncState && syncState.pendingCount > 0 ? (
              <div
                className="flex items-center gap-2 px-3.5 py-1.5 rounded-full text-sm font-medium bg-amber-500/15 text-amber-300 border border-amber-500/30 cursor-pointer hover:bg-amber-500/25 transition-colors"
                onClick={onManualSync}
                title="Click to push pending changes now"
              >
                <RefreshCw className="w-4 h-4 text-amber-400 shrink-0" />
                <span>{syncState.pendingCount} pending</span>
              </div>
            ) : authStatus.isAuthenticated ? (
              <div
                className="flex items-center gap-2 px-3.5 py-1.5 rounded-full text-sm font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 cursor-pointer hover:bg-emerald-500/25 transition-colors"
                onClick={onManualSync}
                title="Cloud synced. Click to check for updates."
              >
                <CloudCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Synced</span>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </header>
  )
}
