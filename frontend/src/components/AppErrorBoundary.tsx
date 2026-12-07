import { Component, type ErrorInfo, type ReactNode } from 'react'
import { reloadOnceForStaleChunk } from '../routeImports'

type State = { failed: boolean }

/**
 * Last line of defence: a page that throws while rendering (or whose code failed to load) used to unmount the whole
 * app and leave a plain white page. A stale-chunk error reloads once to fetch the current build; anything else shows
 * a short message with a reload button.
 */
export class AppErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false }

  static getDerivedStateFromError(): State {
    return { failed: true }
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    if (reloadOnceForStaleChunk(error)) return
    console.error('[app] render failed', error, info.componentStack)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <main
        role="alert"
        style={{
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          padding: '24px',
          background: 'var(--ds-surface, #fff)',
          color: 'var(--ds-text, #1f2937)',
          fontFamily: 'inherit',
        }}
      >
        <div style={{ maxWidth: 420, textAlign: 'center' }}>
          <h1 style={{ fontSize: '1.375rem', margin: '0 0 8px' }}>Something went wrong</h1>
          <p style={{ margin: '0 0 20px', color: 'var(--ds-text-secondary, #4b5563)' }}>
            This page didn’t load properly. Reloading usually fixes it — your account and progress are safe.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              minHeight: 44,
              padding: '0 20px',
              borderRadius: 8,
              border: 0,
              background: 'var(--ds-brand, #2563eb)',
              color: '#fff',
              font: 'inherit',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Reload page
          </button>
        </div>
      </main>
    )
  }
}
