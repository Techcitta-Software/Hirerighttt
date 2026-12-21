import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './styles/hire-theme.css'
import './styles/hr-marketing-ui.css'
import './styles/system.css'
import './styles/marketing-fyn-theme.css'
import App from './App.tsx'
import { AppErrorBoundary } from './components/AppErrorBoundary'
import { loadRouteForFirstPaint } from './routeImports'

// Enforce light theme and clear any previously stored dark-mode preference.
if (typeof document !== 'undefined') {
  document.documentElement.classList.remove('dark')
  document.documentElement.classList.remove('light')
  document.documentElement.removeAttribute('data-theme')
}
try {
  window.localStorage?.removeItem('hireright.theme')
} catch {
  /* ignore storage failures */
}

// Wake the API the moment any page opens (fire and forget): on the free hosting plan it sleeps when idle and takes
// ~30 s to wake, so it starts waking while the visitor is still reading the page or typing their password.
if (import.meta.env.PROD && typeof fetch === 'function') {
  const base = String(import.meta.env.VITE_API_URL || '').replace(/\/$/, '')
  void fetch(`${base}/api/health/live`, { cache: 'no-store', keepalive: true }).catch(() => undefined)
}

// Fetch the current page's code first and render once it is here: the page then paints in a single pass
// instead of showing an empty Suspense fallback that React holds on screen for at least 300ms.
void loadRouteForFirstPaint(window.location.pathname).then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    </StrictMode>,
  )
})
