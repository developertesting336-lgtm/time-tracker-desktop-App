import React from 'react'
import { CloudCheck, RefreshCw, AlertCircle, ShieldAlert, LogOut, BarChart3 } from 'lucide-react'
import { SyncStateSnapshot, AuthStatus, TimerStatus } from '../../../../preload'

export type NavTab = 'dashboard' | 'timeline' | 'account'

interface TopBarProps {
  currentTab: NavTab
  onSelectTab: (tab: NavTab) => void
  syncState?: SyncStateSnapshot
  authStatus?: AuthStatus
  timerStatus?: TimerStatus
  onManualSync?: () => void
  onSignOut?: () => void
  onOpenDashboard?: () => void
}

export function TopBar({
  currentTab,
  onSelectTab,
  syncState,
  authStatus,
  timerStatus = 'stopped',
  onManualSync,
  onSignOut,
  onOpenDashboard
}: TopBarProps): React.JSX.Element {
  const timerActive = timerStatus === 'running' || timerStatus === 'paused'
  const canOpenDashboard =
    Boolean(authStatus?.authenticated) &&
    (authStatus?.user?.role === 'admin' || authStatus?.user?.role === 'manager')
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

      {/* Right Controls: Dashboard button (admin/manager), User info, Sign out, Sync Status Pill */}
      <div className="flex items-center gap-3 shrink-0">
        {canOpenDashboard && onOpenDashboard && (
          <button
            type="button"
            onClick={onOpenDashboard}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium bg-indigo-600/20 text-indigo-300 border border-indigo-500/30 hover:bg-indigo-600/30 cursor-pointer transition-colors"
            title="Open Admin/Manager Dashboard"
          >
            <BarChart3 className="w-4 h-4" />
            <span>Dashboard</span>
          </button>
        )}
        {authStatus?.user && (
          <div className="hidden sm:flex items-center gap-2 pr-1">
            <span className="text-sm font-medium text-[#e2e8f0] truncate max-w-[140px]">
              {authStatus.user.name}
            </span>
            <span className="text-[11px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
              {authStatus.user.role}
            </span>
            {onSignOut && (
              <button
                type="button"
                onClick={onSignOut}
                disabled={timerActive}
                title={timerActive ? 'Stop the timer before signing out' : 'Sign out'}
                className="p-1.5 rounded-lg text-[#94a3b8] hover:text-[#f8fafc] hover:bg-[#181c28] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
              >
                <LogOut className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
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
            ) : authStatus.authenticated ? (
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
