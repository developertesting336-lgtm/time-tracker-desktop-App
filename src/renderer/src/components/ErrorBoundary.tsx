import React from 'react'

interface ErrorBoundaryProps {
  children: React.ReactNode
}

interface ErrorBoundaryState {
  hasError: boolean
  message: string
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props)
    this.state = { hasError: false, message: '' }
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected UI error occurred.'
    }
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    console.error('[ErrorBoundary] Uncaught React render error:', error, errorInfo.componentStack)
    try {
      window.api?.diagnostics?.reportRendererError({
        source: 'ErrorBoundary',
        message: error?.message || String(error),
        stack: [error?.stack, errorInfo.componentStack].filter(Boolean).join('\n')
      })
    } catch {
      // Ignore bridge failure if preload is unavailable
    }
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#0f1118] text-[#f8fafc] p-6">
          <div className="max-w-md w-full rounded-xl border border-rose-500/30 bg-[#131620] p-6 space-y-4 shadow-xl">
            <h1 className="text-lg font-semibold text-rose-300">Something went wrong</h1>
            <p className="text-sm text-[#94a3b8]">
              {this.state.message || 'An unexpected error occurred in the interface.'}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium cursor-pointer transition-colors"
            >
              Reload App
            </button>
          </div>
        </div>
      )
    }

    return this.props.children
  }
}
