import React, { useState } from 'react'
import { Camera, Check, ShieldCheck, X } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { AuthStatus, ScreenshotSettingsState } from '../../../preload'

interface ScreenshotConsentPageProps {
  authStatus: AuthStatus
  settings: ScreenshotSettingsState
  onAccepted: (nextSettings: ScreenshotSettingsState) => void
  onDeclined: (nextSettings: ScreenshotSettingsState) => void
}

export function ScreenshotConsentPage({
  authStatus,
  settings,
  onAccepted,
  onDeclined
}: ScreenshotConsentPageProps): React.JSX.Element {
  const [submitting, setSubmitting] = useState<'accept' | 'decline' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const handleAccept = async (): Promise<void> => {
    setSubmitting('accept')
    setError(null)
    try {
      const res = await window.api.screenshots.acceptConsent()
      if (!res.success) {
        setError(res.error || 'Could not record consent. Please try again.')
        return
      }
      onAccepted(res.settings)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record consent.')
    } finally {
      setSubmitting(null)
    }
  }

  const handleDecline = async (): Promise<void> => {
    setSubmitting('decline')
    setError(null)
    try {
      const next = await window.api.screenshots.declineConsent()
      onDeclined(next)
    } catch {
      onDeclined({ ...settings, local_declined: true, consent_accepted: false })
    } finally {
      setSubmitting(null)
    }
  }

  return (
    <div className="min-h-screen w-screen bg-[var(--bg-app)] text-[var(--text-primary)] flex items-center justify-center p-6">
      <Card className="w-full max-w-lg border-[var(--border-strong)] bg-[var(--bg-card)] shadow-2xl p-8 space-y-6">
        <div className="flex items-start gap-4">
          <div className="w-11 h-11 rounded-[var(--radius-md)] bg-[var(--accent-muted)] text-[var(--accent-text)] border border-[var(--accent-primary)]/30 flex items-center justify-center shrink-0">
            <Camera className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-[var(--text-primary)]">
              Screen Monitoring Consent
            </h1>
            <p className="text-xs text-[var(--text-secondary)] mt-1">
              Signed in as {authStatus.user?.name} ({authStatus.user?.email})
            </p>
          </div>
        </div>

        <div className="space-y-3 text-sm text-[var(--text-secondary)] leading-relaxed">
          <p>
            Your organization has enabled optional screen monitoring for work verification. Before
            entering the app, please review how it works:
          </p>

          <ul className="space-y-2 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--bg-app)] p-4 text-xs text-[var(--text-secondary)]">
            <li className="flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-[var(--color-success)] shrink-0 mt-0.5" />
              <span>
                <strong className="text-[var(--text-primary)]">Only while tracking time:</strong>{' '}
                Screenshots of your primary display are captured only when your timer is actively
                running and an admin or manager requests one.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-[var(--color-success)] shrink-0 mt-0.5" />
              <span>
                <strong className="text-[var(--text-primary)]">Work verification:</strong> Captures
                are used by authorized admins and managers to verify active work sessions.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-[var(--color-success)] shrink-0 mt-0.5" />
              <span>
                <strong className="text-[var(--text-primary)]">Retention &amp; cap:</strong> Up to
                10 screenshots are kept per user and automatically purged after the retention
                period (default 30 days).
              </span>
            </li>
          </ul>

          <p className="text-xs text-[var(--text-muted)]">
            If you decline, you can still sign in and track time, and screen capture will remain
            disabled for your account.
          </p>
        </div>

        {error && (
          <div className="px-3.5 py-2.5 rounded-[var(--radius-sm)] border border-[var(--color-danger)]/30 bg-[var(--color-danger-bg)] text-xs text-[var(--color-danger)]">
            {error}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-[var(--border-subtle)]">
          <Button
            type="button"
            variant="outline"
            size="md"
            onClick={handleDecline}
            disabled={submitting !== null}
            isLoading={submitting === 'decline'}
            className="gap-1.5"
          >
            <X className="w-4 h-4" />
            <span>Decline</span>
          </Button>
          <Button
            type="button"
            variant="primary"
            size="md"
            onClick={handleAccept}
            disabled={submitting !== null}
            isLoading={submitting === 'accept'}
            className="gap-1.5"
          >
            <Check className="w-4 h-4" />
            <span>Accept &amp; Continue</span>
          </Button>
        </div>
      </Card>
    </div>
  )
}
