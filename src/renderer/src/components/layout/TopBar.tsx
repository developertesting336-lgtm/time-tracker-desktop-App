import React from 'react'
import { CloudCheck, RefreshCw, AlertCircle, ShieldAlert, LogOut } from 'lucide-react'
import { SyncStateSnapshot, AuthStatus, TimerStatus } from '../../../../preload'
import { NotificationBell } from '../../pages/notifications/NotificationBell'

export type NavTab =
  | 'dashboard'
  | 'timeline'
  | 'tasks'
  | 'leave'
  | 'holidays'
  | 'announcements'
  | 'meetings'
  | 'notifications'
  | 'account'
  | 'admin'
  | 'superadmin'

interface TopBarProps {
  currentTab: NavTab
  onSelectTab: (tab: NavTab) => void
  syncState?: SyncStateSnapshot
  authStatus?: AuthStatus
  timerStatus?: TimerStatus
  announcementUnreadCount?: number
  onManualSync?: () => void
  onSignOut?: () => void
}

function getUserInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'U'
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase()
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
}

function getUserHandle(email?: string, name?: string): string {
  if (email && email.includes('@')) {
    return `@${email.split('@')[0]}`
  }
  if (name) {
    return `@${name.trim().toLowerCase().replace(/\s+/g, '')}`
  }
  return '@user'
}

export function TopBar({
  currentTab,
  onSelectTab,
  syncState,
  authStatus,
  timerStatus = 'stopped',
  announcementUnreadCount = 0,
  onManualSync,
  onSignOut
}: TopBarProps): React.JSX.Element {
  const timerActive = timerStatus === 'running' || timerStatus === 'paused'
  const canAccessAdmin =
    Boolean(authStatus?.authenticated) &&
    (authStatus?.user?.role === 'admin' || authStatus?.user?.role === 'manager')
  const canAccessSuperAdmin =
    Boolean(authStatus?.authenticated) && authStatus?.user?.role === 'super_admin'

  const isEmployee = Boolean(authStatus?.authenticated) && authStatus?.user?.role === 'user'

  const tabs: Array<{ id: NavTab; label: string }> = [
    { id: 'dashboard', label: 'Tracker' },
    { id: 'timeline', label: 'Timeline' },
    ...(isEmployee ? [{ id: 'tasks' as const, label: 'My Tasks' }] : []),
    ...(authStatus?.authenticated ? [{ id: 'leave' as const, label: 'Leave' }] : []),
    ...(authStatus?.authenticated ? [{ id: 'holidays' as const, label: 'Holidays' }] : []),
    ...(authStatus?.authenticated
      ? [{ id: 'announcements' as const, label: 'Announcements' }]
      : []),
    ...(authStatus?.authenticated ? [{ id: 'meetings' as const, label: 'Meetings' }] : []),
    ...(authStatus?.authenticated ? [{ id: 'notifications' as const, label: 'Notifications' }] : []),
    { id: 'account', label: 'Account' },
    ...(canAccessAdmin ? [{ id: 'admin' as const, label: 'Admin Panel' }] : []),
    ...(canAccessSuperAdmin ? [{ id: 'superadmin' as const, label: 'Superadmin Console' }] : [])
  ]

  return (
    <header className="h-16 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 lg:px-8 flex items-center justify-between gap-3 shrink-0 select-none">
      {/* Top Tab Bar Navigation */}
      <nav className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto">
        {tabs.map((tab) => {
          const isActive = currentTab === tab.id
          const isSuperAdminTab = tab.id === 'superadmin'
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              className={`px-3.5 py-2 rounded-[var(--radius-sm)] text-sm font-semibold whitespace-nowrap transition-all cursor-pointer ${
                isSuperAdminTab
                  ? isActive
                    ? 'bg-[#635bff] text-white shadow-[var(--shadow-sm)]'
                    : 'bg-[#635bff]/20 text-[#c7c3ff] border border-[#635bff]/40 hover:bg-[#635bff]/30'
                  : isActive
                    ? 'bg-[var(--accent-primary)] text-white shadow-[var(--shadow-sm)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {tab.label}
              {tab.id === 'announcements' && announcementUnreadCount > 0 && (
                <span
                  aria-label={`${announcementUnreadCount} unread announcements`}
                  className="ml-1.5 inline-flex items-center justify-center rounded-full bg-[var(--color-danger)] px-1.5 py-0.5 text-[10px] font-bold leading-none text-white"
                >
                  {announcementUnreadCount > 99 ? '99+' : announcementUnreadCount}
                </span>
              )}
            </button>
          )
        })}
      </nav>

      {/* Right Controls: Notification Bell, Sync Pill, Profile Pill, Sign out */}
      <div className="flex items-center gap-2.5 shrink-0">
        {authStatus?.authenticated && (
          <NotificationBell authStatus={authStatus} onSelectTab={onSelectTab} />
        )}

        {authStatus && (
          <div className="hidden md:flex items-center">
            {!authStatus.encryptionAvailable ? (
              <div
                className="flex items-center gap-1.5 px-3 py-1 rounded-[var(--radius-full)] text-xs font-medium bg-[var(--color-danger-bg)] text-[var(--color-danger)] border border-[var(--color-danger)]/30"
                title="safeStorage encryption unavailable. Cloud sync disabled for security."
              >
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                <span>Sync Disabled</span>
              </div>
            ) : syncState?.isSyncing ? (
              <div className="flex items-center gap-1.5 px-3 py-1 rounded-[var(--radius-full)] text-xs font-medium bg-[var(--accent-muted)] text-[var(--accent-text)] border border-[var(--accent-primary)]/30">
                <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>Syncing...</span>
              </div>
            ) : syncState?.lastError ? (
              <div
                className="flex items-center gap-1.5 px-3 py-1 rounded-[var(--radius-full)] text-xs font-medium bg-[var(--color-warning-bg)] text-[var(--color-warning)] border border-[var(--color-warning)]/30 cursor-pointer"
                title={syncState.lastError}
                onClick={onManualSync}
              >
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>Sync Warning</span>
              </div>
            ) : syncState && syncState.pendingCount > 0 ? (
              <div
                className="flex items-center gap-1.5 px-3 py-1 rounded-[var(--radius-full)] text-xs font-medium bg-[var(--color-warning-bg)] text-[var(--color-warning)] border border-[var(--color-warning)]/30 cursor-pointer"
                onClick={onManualSync}
                title="Click to push pending changes now"
              >
                <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                <span>{syncState.pendingCount} pending</span>
              </div>
            ) : authStatus.authenticated ? (
              <div
                className="flex items-center gap-1.5 px-3 py-1 rounded-[var(--radius-full)] text-xs font-medium bg-[var(--color-success-bg)] text-[var(--color-success)] border border-[var(--color-success)]/30 cursor-pointer"
                onClick={onManualSync}
                title="Cloud synced. Click to check for updates."
              >
                <CloudCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Synced</span>
              </div>
            ) : null}
          </div>
        )}

        {authStatus?.user && (
          <div className="flex items-center gap-2.5 px-3 py-1.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-app)]">
            <div className="w-7 h-7 rounded-[var(--radius-full)] bg-[var(--accent-muted)] text-[var(--accent-text)] border border-[var(--accent-primary)]/30 flex items-center justify-center text-xs font-bold shrink-0">
              {getUserInitials(authStatus.user.name)}
            </div>
            <div className="hidden sm:block leading-tight min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-[var(--text-primary)] truncate max-w-[9rem]">
                  {authStatus.user.name}
                </span>
                <span className="text-[0.625rem] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-[var(--radius-full)] bg-[var(--accent-muted)] text-[var(--accent-text)] border border-[var(--accent-primary)]/30">
                  {authStatus.user.role === 'super_admin' ? 'SUPERADMIN' : authStatus.user.role}
                </span>
              </div>
              <div className="text-[0.6875rem] text-[var(--text-muted)] truncate max-w-[11rem]">
                {getUserHandle(authStatus.user.email, authStatus.user.name)}
              </div>
            </div>
          </div>
        )}

        {authStatus?.user && onSignOut && (
          <button
            type="button"
            onClick={onSignOut}
            disabled={timerActive}
            title={timerActive ? 'Stop the timer before signing out' : 'Sign out'}
            aria-label="Sign out"
            className="p-2 rounded-[var(--radius-sm)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            <LogOut className="w-4 h-4" />
          </button>
        )}
      </div>
    </header>
  )
}
