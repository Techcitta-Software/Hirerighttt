import { useEffect, useState } from 'react'

export type ThemeMode = 'light' | 'dark'

const THEME_STORAGE_KEY = 'hireright.theme'
const THEME_CHANGE_EVENT = 'hireright-theme-change'

export function getStoredTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'light'
  try {
    const raw = window.localStorage?.getItem(THEME_STORAGE_KEY)
    if (raw === 'dark' || raw === 'light') return raw
  } catch {
    /* ignore storage failures */
  }
  return 'light'
}

export function applyTheme(mode: ThemeMode): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.classList.toggle('dark', mode === 'dark')
  root.classList.toggle('light', mode === 'light')
  root.setAttribute('data-theme', mode)
}

export function setTheme(mode: ThemeMode): void {
  try {
    window.localStorage?.setItem(THEME_STORAGE_KEY, mode)
  } catch {
    /* ignore */
  }
  applyTheme(mode)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<ThemeMode>(THEME_CHANGE_EVENT, { detail: mode }))
  }
}

export function initTheme(): ThemeMode {
  const mode = getStoredTheme()
  applyTheme(mode)
  return mode
}

export function useTheme(): { theme: ThemeMode; isDark: boolean; toggleTheme: () => void; setTheme: (m: ThemeMode) => void } {
  const [theme, setLocalTheme] = useState<ThemeMode>(() => getStoredTheme())

  useEffect(() => {
    const current = getStoredTheme()
    applyTheme(current)
    setLocalTheme(current)

    const onSync = () => setLocalTheme(getStoredTheme())
    window.addEventListener(THEME_CHANGE_EVENT, onSync)
    window.addEventListener('storage', onSync)
    return () => {
      window.removeEventListener(THEME_CHANGE_EVENT, onSync)
      window.removeEventListener('storage', onSync)
    }
  }, [])

  return {
    theme,
    isDark: theme === 'dark',
    toggleTheme: () => {
      const next: ThemeMode = getStoredTheme() === 'dark' ? 'light' : 'dark'
      setTheme(next)
      setLocalTheme(next)
    },
    setTheme: (next: ThemeMode) => {
      setTheme(next)
      setLocalTheme(next)
    },
  }
}
