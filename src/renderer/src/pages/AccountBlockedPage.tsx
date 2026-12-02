import React from 'react'
import { ShieldOff, LogIn } from 'lucide-react'
import { AuthStatus } from '../../../preload'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'

interface AccountBlockedPageProps {
  authStatus: AuthStatus
  onSwitchAccount: () => void
}

export function AccountBlockedPage({
  authStatus,
  onSwitchAccount
}: AccountBlockedPageProps): React.JSX.Element {
  return (
    <div className="min-h-screen w-full bg-[#090a0f] text-[var(--text-primary)] flex items-center justify-center p-6">
      <Card className="w-full max-w-md bg-[#131620] border border-[var(--color-danger)]/35 rounded-2xl p-6 space-y-5 text-center">
        <div className="w-12 h-12 mx-auto rounded-xl bg-[var(--color-danger-bg)] text-[var(--color-danger)] border border-[var(--color-danger)]/30 flex items-center justify-center">
          <ShieldOff className="w-6 h-6" />
        </div>

        <div className="space-y-2">
          <h1 className="text-lg font-semibold text-[var(--text-primary)]">
            Your account is blocked
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">
            {authStatus.user?.email
              ? `Access for ${authStatus.user.email} has been suspended by an administrator.`
              : 'Access to this account has been suspended by an administrator.'}
          </p>
          <p className="text-xs text-[var(--text-muted)]">
            Any local time entries have been saved safely on this device and will sync once your
            account is unblocked or you sign in with an active account.
          </p>
        </div>

        <Button
          type="button"
          variant="primary"
          className="w-full"
          onClick={onSwitchAccount}
        >
          <LogIn className="w-4 h-4 mr-2" />
          Sign in with another account
        </Button>
      </Card>
    </div>
  )
}
