import './assets/styles/globals.css'
import './assets/main.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { ToastProvider } from './components/ui/Toast'
import { ErrorBoundary } from './components/ErrorBoundary'

function reportToMain(source: string, err: unknown): void {
  const message = err instanceof Error ? err.message : String(err)
  const stack = err instanceof Error ? err.stack : undefined
  try {
    window.api?.diagnostics?.reportRendererError({ source, message, stack })
  } catch {
    // Ignore bridge failure if preload is unavailable
  }
}

window.addEventListener('error', (event) => {
  const err = event.error ?? event.message ?? 'Unknown window error'
  console.error('[Renderer] Unhandled window error:', err)
  reportToMain('window.error', err)
})

window.addEventListener('unhandledrejection', (event) => {
  console.error('[Renderer] Unhandled promise rejection:', event.reason)
  reportToMain('window.unhandledrejection', event.reason)
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <ToastProvider>
        <App />
      </ToastProvider>
    </ErrorBoundary>
  </StrictMode>
)
