import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { apiAdminMarkNotificationsRead, apiAdminOverview, type AdminOverviewResponse } from '../lib/api'
import { ensureApiSession } from '../lib/apiSession'
import styles from './CandidateNotificationBell.module.css'
import toastStyles from './AdminNotificationBell.module.css'

type AdminAlertItem = {
  id: string
  tab: 'orgs' | 'contacts'
  kind: 'org_request' | 'complaint' | 'support' | 'demo'
  title: string
  body: string
  createdAt: string
}

const SEEN_STORAGE_KEY = 'hireright_admin_seen_alerts_v1'
const POLL_INTERVAL_MS = 15_000

function readSeenIds(): Set<string> {
  try {
    const raw = localStorage.getItem(SEEN_STORAGE_KEY)
    const arr = raw ? (JSON.parse(raw) as unknown) : []
    return new Set(Array.isArray(arr) ? arr.map(String) : [])
  } catch {
    return new Set()
  }
}

function writeSeenIds(ids: Set<string>) {
  try {
    localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify([...ids].slice(-200)))
  } catch {
    /* ignore storage quota errors */
  }
}

function buildAdminAlerts(overview: AdminOverviewResponse): AdminAlertItem[] {
  const orgAlerts: AdminAlertItem[] = (overview.organizationRequests ?? [])
    .filter((r) => r.status === 'pending' && !r.adminRead)
    .map((r) => ({
      id: `org:${r.id}`,
      tab: 'orgs',
      kind: 'org_request',
      title: `New organisation request: ${r.companyName}`,
      body: `${r.name} (${r.email}) requested workspace access.`,
      createdAt: r.createdAt,
    }))

  const contactAlerts: AdminAlertItem[] = (overview.contactRequests ?? [])
    .filter((c) => (c.status || 'new') !== 'resolved' && !c.adminRead)
    .map((c) => ({
      id: `contact:${c.id}`,
      tab: 'contacts',
      kind: c.type === 'complaint' ? 'complaint' : c.type === 'demo' ? 'demo' : 'support',
      title:
        c.type === 'complaint'
          ? `New complaint from ${c.name}`
          : c.type === 'demo'
            ? `Demo request from ${c.name}`
            : `Support message from ${c.name}`,
      body: c.message,
      createdAt: c.createdAt,
    }))

  return [...orgAlerts, ...contactAlerts].sort(
    (a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0),
  )
}

function timeAgo(iso: string) {
  const ms = Date.now() - Date.parse(iso)
  if (!Number.isFinite(ms) || ms < 0) return 'Just now'
  const mins = Math.floor(ms / 60_000)
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.floor(hrs / 24)}d ago`
}

function kindLabel(kind: AdminAlertItem['kind']) {
  if (kind === 'org_request') return 'Org request'
  if (kind === 'complaint') return 'Complaint'
  if (kind === 'demo') return 'Demo'
  return 'Support'
}

export function AdminNotificationBell() {
  const navigate = useNavigate()
  const wrapRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<AdminAlertItem[]>([])
  const [toasts, setToasts] = useState<AdminAlertItem[]>([])
  const poppedIdsRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    let alive = true

    async function poll() {
      try {
        await ensureApiSession()
        const overview = await apiAdminOverview()
        if (!alive) return
        const alerts = buildAdminAlerts(overview)
        const seen = readSeenIds()
        const unread = alerts.filter((a) => !seen.has(a.id))
        setItems(unread)

        const freshToasts = unread.filter((a) => !poppedIdsRef.current.has(a.id))
        if (freshToasts.length > 0) {
          freshToasts.forEach((a) => poppedIdsRef.current.add(a.id))
          setToasts((prev) => [...freshToasts.slice(0, 3), ...prev].slice(0, 3))
          window.dispatchEvent(new CustomEvent('hireright-admin-refresh'))
        }
      } catch {
        /* ignore background poll errors */
      }
    }

    void poll()
    const timer = window.setInterval(() => void poll(), POLL_INTERVAL_MS)
    return () => {
      alive = false
      window.clearInterval(timer)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    function onPointerDown(e: globalThis.MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false)
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  function dismissOne(id: string) {
    const seen = readSeenIds()
    seen.add(id)
    writeSeenIds(seen)
    setItems((prev) => prev.filter((item) => item.id !== id))
    setToasts((prev) => prev.filter((item) => item.id !== id))
    void apiAdminMarkNotificationsRead({ ids: [id] }).catch(() => undefined)
  }

  function dismissAll() {
    const seen = readSeenIds()
    items.forEach((item) => seen.add(item.id))
    writeSeenIds(seen)
    setItems([])
    setToasts([])
    void apiAdminMarkNotificationsRead({ all: true }).catch(() => undefined)
  }

  function openAlert(item: AdminAlertItem) {
    dismissOne(item.id)
    setOpen(false)
    navigate(`/admin?tab=${item.tab}`)
    window.dispatchEvent(new CustomEvent('hireright-admin-refresh'))
  }

  return (
    <>
      <div className={styles.wrap} ref={wrapRef}>
        <button
          type="button"
          className={styles.bellBtn}
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-haspopup="menu"
          aria-label={items.length > 0 ? `Admin notifications (${items.length} new)` : 'Admin notifications'}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
            <path d="M13.73 21a2 2 0 0 1-3.46 0" />
          </svg>
          {items.length > 0 && (
            <span className={styles.badge}>{items.length > 9 ? '9+' : items.length}</span>
          )}
        </button>

        <AnimatePresence>
          {open && (
            <motion.div
              className={styles.panel}
              role="menu"
              aria-label="Admin notifications"
              initial={{ opacity: 0, y: -4, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -4, scale: 0.98 }}
              transition={{ duration: 0.14 }}
            >
              <div className={styles.panelHead}>
                <span className={styles.panelTitle}>Admin notifications</span>
                {items.length > 0 && (
                  <button type="button" className={styles.markAllBtn} onClick={dismissAll}>
                    Mark all read
                  </button>
                )}
              </div>

              {items.length === 0 ? (
                <div className={styles.empty}>
                  <p>No unread requests or complaints.</p>
                  <span>New organisation forms and contact/complaints will pop up here.</span>
                </div>
              ) : (
                <ul className={styles.list}>
                  {items.map((item) => (
                    <li key={item.id} className={`${styles.item} ${styles.itemUnread}`}>
                      <button
                        type="button"
                        className={styles.itemBody}
                        onClick={() => openAlert(item)}
                      >
                        <div className={styles.itemTop}>
                          <span className={styles.kind}>{kindLabel(item.kind)}</span>
                          <span className={styles.time}>{timeAgo(item.createdAt)}</span>
                        </div>
                        <p className={styles.itemTitle}>{item.title}</p>
                        <p className={styles.itemText}>{item.body}</p>
                      </button>
                      <button
                        type="button"
                        className={styles.dismissBtn}
                        onClick={() => dismissOne(item.id)}
                        aria-label="Dismiss notification"
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <div className={toastStyles.toastStack} aria-live="polite" aria-label="Live admin alerts">
        <AnimatePresence>
          {toasts.map((toast) => (
            <motion.div
              key={toast.id}
              className={`${toastStyles.toastCard} ${
                toast.kind === 'complaint' ? toastStyles.toastCardComplaint : ''
              }`}
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.96 }}
              transition={{ duration: 0.18 }}
              role="status"
            >
              <div className={toastStyles.toastTop}>
                <span
                  className={`${toastStyles.toastBadge} ${
                    toast.kind === 'complaint' ? toastStyles.toastBadgeComplaint : ''
                  }`}
                >
                  {kindLabel(toast.kind)}
                </span>
                <button
                  type="button"
                  className={toastStyles.toastClose}
                  aria-label="Close alert"
                  onClick={() => dismissOne(toast.id)}
                >
                  ×
                </button>
              </div>
              <p className={toastStyles.toastTitle}>{toast.title}</p>
              <p className={toastStyles.toastBody}>{toast.body}</p>
              <div className={toastStyles.toastActions}>
                <button type="button" className={toastStyles.toastBtn} onClick={() => openAlert(toast)}>
                  View in Admin
                </button>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </>
  )
}
