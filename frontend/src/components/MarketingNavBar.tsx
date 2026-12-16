import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { prefetchOnIntent, prefetchRouteChunk } from '../routeImports'
import { requireApiForAuth } from '../lib/authConfig'
import { apiSessionStatus, clearStoredAuth } from '../lib/authSession'
import { getUser, type User } from '../lib/store'
import { useTheme } from '../lib/theme'
import { BrandLogo } from './BrandLogo'
import styles from './MarketingNavBar.module.css'

type NavItem = {
  to: string
  label: string
  match: readonly string[]
}

const MARKETING_NAV: readonly NavItem[] = [
  { to: '/why', label: 'Why us?', match: ['/why'] },
  { to: '/pricing', label: 'Pricing', match: ['/pricing'] },
  {
    to: '/career-view',
    label: '360° Report',
    match: ['/career-view', '/360-career-view', '/career'],
  },
  {
    to: '/organizations',
    label: 'Organisations',
    match: ['/for-recruiters', '/organizations', '/organizations/signup', '/solutions'],
  },
  { to: '/contact', label: 'Contact us', match: ['/contact'] },
]

/** Header destinations are small; fetch them once the browser is idle so a click shows the page at once. */
let idlePrefetchStarted = false
function prefetchHeaderPagesWhenIdle() {
  if (idlePrefetchStarted) return
  idlePrefetchStarted = true
  const run = () => {
    for (const item of MARKETING_NAV) void prefetchRouteChunk(item.to)
    void prefetchRouteChunk('/signup')
  }
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(run, { timeout: 4000 })
  else window.setTimeout(run, 1500)
}

function navLinkClass(pathname: string, match: readonly string[]) {
  return `${styles.navLink} ${match.includes(pathname) ? styles.navLinkActive : ''}`
}

/**
 * Public marketing header for pre-login pages only (not used on candidate dashboard / app shell).
 */
function ThemeToggleButton({ isDark, onToggle }: { isDark: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className={styles.themeToggle}
      onClick={onToggle}
      aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
      aria-pressed={isDark}
      title={isDark ? 'Light mode' : 'Dark mode'}
    >
      {isDark ? (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
        </svg>
      ) : (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
        </svg>
      )}
    </button>
  )
}

export function MarketingNavBar() {
  const { pathname } = useLocation()
  const { isDark, toggleTheme } = useTheme()
  // Stay on Log in / Sign up until a candidate or vendor session is confirmed. A leftover
  // local account, with no valid sign-in, must not show Dashboard.
  const [user, setUser] = useState<User | null>(null)
  const dashboardTo = user?.role === 'employer' ? '/employer/dashboard' : '/dashboard'
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const headerRef = useRef<HTMLElement>(null)

  useEffect(() => {
    prefetchHeaderPagesWhenIdle()
  }, [])

  useEffect(() => {
    let cancelled = false
    async function refresh() {
      const local = getUser()
      if (!local) {
        if (!cancelled) setUser(null)
        return
      }
      if (requireApiForAuth()) {
        const status = await apiSessionStatus()
        if (cancelled) return
        if (status === 'invalid') {
          clearStoredAuth()
          setUser(null)
          return
        }
      }
      if (!cancelled) setUser(getUser())
    }
    void refresh()
    window.addEventListener('hireright-auth', refresh)
    return () => {
      cancelled = true
      window.removeEventListener('hireright-auth', refresh)
    }
  }, [pathname])

  useEffect(() => {
    setMobileMenuOpen(false)
  }, [pathname])

  // Open menu: Escape or a tap outside the header closes it.
  useEffect(() => {
    if (!mobileMenuOpen) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setMobileMenuOpen(false)
    }
    function onPointer(e: PointerEvent) {
      if (!headerRef.current?.contains(e.target as Node)) setMobileMenuOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [mobileMenuOpen])

  const close = () => setMobileMenuOpen(false)

  return (
    <header className={styles.navbar} ref={headerRef}>
      <div className={styles.navInner}>
        <BrandLogo to="/" size="md" dark={isDark} className={styles.brandWrap} onClick={close} />

        <nav aria-label="Main Navigation" className={styles.navCenter}>
          <ul className={styles.navLinks}>
            {MARKETING_NAV.map((item) => (
              <li key={item.to}>
                <Link to={item.to} className={navLinkClass(pathname, item.match)} {...prefetchOnIntent(item.to)}>
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <div className={styles.navActions}>
          <ThemeToggleButton isDark={isDark} onToggle={toggleTheme} />
          {user ? (
            <Link to={dashboardTo} className={styles.navCtaBtn} {...prefetchOnIntent(dashboardTo)}>
              Dashboard
            </Link>
          ) : (
            <>
              <Link to="/login" state={{ explicitLogin: true }} className={styles.navSignIn} {...prefetchOnIntent('/login')}>
                Log in
              </Link>
              <Link to="/signup" state={{ explicitSignup: true }} className={styles.navCtaBtn} {...prefetchOnIntent('/signup')}>
                Sign up
              </Link>
            </>
          )}
        </div>

        <div className={styles.mobileControls}>
          <ThemeToggleButton isDark={isDark} onToggle={toggleTheme} />
          <button
            type="button"
            className={styles.mobileMenuBtn}
            onClick={() => setMobileMenuOpen((open) => !open)}
            aria-expanded={mobileMenuOpen}
            aria-controls="marketing-mobile-menu"
            aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
          >
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              {mobileMenuOpen ? <path d="M18 6L6 18M6 6l12 12" /> : <path d="M4 6h16M4 12h16M4 18h16" />}
            </svg>
          </button>
        </div>
      </div>

      {mobileMenuOpen ? (
        <nav id="marketing-mobile-menu" aria-label="Mobile Navigation" className={styles.mobileMenuDrawer}>
          {MARKETING_NAV.map((item) => (
            <Link key={item.to} to={item.to} className={navLinkClass(pathname, item.match)} onClick={close} {...prefetchOnIntent(item.to)}>
              {item.label}
            </Link>
          ))}
          <div className={styles.mobileAuthActions}>
            {user ? (
              <Link to={dashboardTo} className={styles.navCtaBtn} onClick={close}>
                Dashboard
              </Link>
            ) : (
              <>
                <Link to="/login" state={{ explicitLogin: true }} className={styles.navSignIn} onClick={close} {...prefetchOnIntent('/login')}>
                  Log in
                </Link>
                <Link to="/signup" state={{ explicitSignup: true }} className={styles.navCtaBtn} onClick={close}>
                  Sign up
                </Link>
              </>
            )}
          </div>
        </nav>
      ) : null}
    </header>
  )
}
