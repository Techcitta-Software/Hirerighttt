import { useCallback, useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  apiAdminDeleteContact,
  apiAdminDeleteOrganization,
  apiAdminDeleteOrganizationRequest,
  apiAdminMarkNotificationsRead,
  apiAdminOverview,
  apiAdminProvisionOrganization,
  apiAdminRejectOrganization,
  apiAdminUpdateContactStatus,
  apiAdminUpdateOrganizationPermissions,
  type AdminContactRecord,
  type AdminOrganizationRecord,
  type AdminOverviewResponse,
  type OrganizationPermissions,
  type OrganizationRequestRecord,
} from '../lib/api'
import shell from './EmployerDashboard.module.css'
import styles from './AdminDashboard.module.css'

type Tab = 'orgs' | 'permissions' | 'contacts' | 'overview'

const TABS: { id: Tab; label: string; title: string }[] = [
  { id: 'orgs', label: 'Organisation Requests', title: 'Organisation access & credentials' },
  { id: 'permissions', label: 'Organisations & Permissions', title: 'Organisations & workspace permissions' },
  { id: 'contacts', label: 'Contact & Complaints', title: 'Contact us, demos & complaints' },
  { id: 'overview', label: 'Overview', title: 'Platform admin overview' },
]

const PERMISSION_LABELS: { key: keyof OrganizationPermissions; label: string }[] = [
  { key: 'canCreateJobs', label: 'Create Jobs' },
  { key: 'canInviteCandidates', label: 'Invite Candidates' },
  { key: 'canRunAiInterviews', label: 'Run AI Interviews' },
  { key: 'canViewReports', label: 'View Candidate Reports' },
  { key: 'canManageTeam', label: 'Manage Team' },
]

function formatWhen(iso?: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/**
 * Single-Admin platform console:
 *  - Review organisation access requests & email temporary login credentials
 *  - Track all Contact Us messages, demo enquiries, and user complaints
 */
export function AdminDashboard() {
  const [searchParams, setSearchParams] = useSearchParams()
  const initialTab = searchParams.get('tab')
  const [tab, setTab] = useState<Tab>(
    initialTab === 'permissions' || initialTab === 'contacts' || initialTab === 'overview' ? initialTab : 'orgs',
  )
  const [data, setData] = useState<AdminOverviewResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState('')
  const [orgFilter, setOrgFilter] = useState<'all' | 'pending' | 'provisioned' | 'rejected'>('all')
  const [orgSearch, setOrgSearch] = useState('')
  const [contactFilter, setContactFilter] = useState<'all' | 'complaint' | 'support' | 'demo'>('all')
  const [contactSearch, setContactSearch] = useState('')
  const [orgPermSearch, setOrgPermSearch] = useState('')
  const [confirmDeleteOrgId, setConfirmDeleteOrgId] = useState('')
  const [confirmDeleteReqId, setConfirmDeleteReqId] = useState('')
  const [confirmDeleteContactId, setConfirmDeleteContactId] = useState('')
  const [copiedCreds, setCopiedCreds] = useState(false)
  const [provisionBanner, setProvisionBanner] = useState<{
    email: string
    companyName: string
    tempPassword: string
    emailSent: boolean
  } | null>(null)

  // Manual quick-provision form
  const [manualName, setManualName] = useState('')
  const [manualCompany, setManualCompany] = useState('')
  const [manualEmail, setManualEmail] = useState('')
  const [manualPhone, setManualPhone] = useState('')
  const [manualBusy, setManualBusy] = useState(false)

  const load = useCallback(async () => {
    setError('')
    try {
      const res = await apiAdminOverview()
      setData(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load admin dashboard.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const paramTab = searchParams.get('tab')
    if (paramTab === 'orgs' || paramTab === 'permissions' || paramTab === 'contacts' || paramTab === 'overview') {
      setTab(paramTab)
    }
  }, [searchParams])

  useEffect(() => {
    void load()
    const onRefresh = () => {
      void load()
    }
    window.addEventListener('hireright-admin-refresh', onRefresh)
    return () => window.removeEventListener('hireright-admin-refresh', onRefresh)
  }, [load])

  async function handleProvision(req: OrganizationRequestRecord) {
    setBusyId(req.id)
    setError('')
    setCopiedCreds(false)
    try {
      const res = await apiAdminProvisionOrganization({ requestId: req.id })
      setProvisionBanner({
        email: res.email,
        companyName: res.companyName,
        tempPassword: res.tempPassword,
        emailSent: res.emailSent,
      })
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not provision organisation.')
    } finally {
      setBusyId('')
    }
  }

  async function handleManualProvision(e: FormEvent) {
    e.preventDefault()
    if (!manualCompany.trim() || !manualEmail.trim()) {
      setError('Organisation name and work email are required.')
      return
    }
    setManualBusy(true)
    setError('')
    setCopiedCreds(false)
    try {
      const res = await apiAdminProvisionOrganization({
        name: manualName.trim() || manualCompany.trim(),
        companyName: manualCompany.trim(),
        email: manualEmail.trim().toLowerCase(),
        phone: manualPhone.trim(),
      })
      setProvisionBanner({
        email: res.email,
        companyName: res.companyName,
        tempPassword: res.tempPassword,
        emailSent: res.emailSent,
      })
      setManualName('')
      setManualCompany('')
      setManualEmail('')
      setManualPhone('')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not provision organisation.')
    } finally {
      setManualBusy(false)
    }
  }

  async function handleReject(reqId: string) {
    setBusyId(reqId)
    setError('')
    try {
      await apiAdminRejectOrganization(reqId)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reject request.')
    } finally {
      setBusyId('')
    }
  }

  async function handleContactStatus(
    item: AdminContactRecord,
    status: 'new' | 'in_review' | 'resolved',
    adminRead?: boolean,
  ) {
    setBusyId(item.id)
    setError('')
    try {
      await apiAdminUpdateContactStatus(item.id, status, adminRead)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update status.')
    } finally {
      setBusyId('')
    }
  }

  async function handleDeleteOrgRequest(reqId: string) {
    setBusyId(reqId)
    setError('')
    try {
      await apiAdminDeleteOrganizationRequest(reqId)
      setConfirmDeleteReqId('')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete organisation request.')
    } finally {
      setBusyId('')
    }
  }

  async function handleDeleteContact(contactId: string) {
    setBusyId(contactId)
    setError('')
    try {
      await apiAdminDeleteContact(contactId)
      setConfirmDeleteContactId('')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete submission.')
    } finally {
      setBusyId('')
    }
  }

  async function handleMarkRequestRead(reqId: string) {
    setBusyId(reqId)
    setError('')
    try {
      await apiAdminMarkNotificationsRead({ ids: [`org:${reqId}`] })
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not mark request as read.')
    } finally {
      setBusyId('')
    }
  }

  async function handleTogglePermission(
    org: AdminOrganizationRecord,
    permKey: keyof OrganizationPermissions,
  ) {
    setBusyId(org.id)
    setError('')
    try {
      await apiAdminUpdateOrganizationPermissions({
        organizationId: org.id,
        permissions: {
          ...org.permissions,
          [permKey]: !org.permissions[permKey],
        },
      })
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update organisation permissions.')
    } finally {
      setBusyId('')
    }
  }

  async function handleGrantAllPermissions(org: AdminOrganizationRecord) {
    setBusyId(org.id)
    setError('')
    try {
      await apiAdminUpdateOrganizationPermissions({
        organizationId: org.id,
        status: 'active',
        permissions: {
          canCreateJobs: true,
          canInviteCandidates: true,
          canRunAiInterviews: true,
          canViewReports: true,
          canManageTeam: true,
        },
      })
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not grant organisation permissions.')
    } finally {
      setBusyId('')
    }
  }

  async function handleToggleOrgStatus(org: AdminOrganizationRecord) {
    setBusyId(org.id)
    setError('')
    try {
      await apiAdminUpdateOrganizationPermissions({
        organizationId: org.id,
        status: org.status === 'suspended' ? 'active' : 'suspended',
      })
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update organisation status.')
    } finally {
      setBusyId('')
    }
  }

  async function handleDeleteOrg(org: AdminOrganizationRecord) {
    setBusyId(org.id)
    setError('')
    try {
      await apiAdminDeleteOrganization(org.id)
      setConfirmDeleteOrgId('')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete organisation.')
    } finally {
      setBusyId('')
    }
  }

  function handleCopyCredentials() {
    if (!provisionBanner) return
    const text = `Organisation: ${provisionBanner.companyName}\nEmail: ${provisionBanner.email}\nTemporary Password: ${provisionBanner.tempPassword}`
    void navigator.clipboard?.writeText(text).then(() => setCopiedCreds(true)).catch(() => undefined)
  }

  function onTabKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    const idx = TABS.findIndex((t) => t.id === tab)
    const next = TABS[(idx + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length]
    setTab(next.id)
    setSearchParams({ tab: next.id }, { replace: true })
    e.currentTarget.querySelector<HTMLButtonElement>(`#admin-tab-${next.id}`)?.focus()
  }

  const orgRequests = useMemo(() => data?.organizationRequests ?? [], [data?.organizationRequests])
  const filteredOrgRequests = useMemo(() => {
    const q = orgSearch.trim().toLowerCase()
    return orgRequests.filter((r) => {
      if (orgFilter !== 'all' && r.status !== orgFilter) return false
      if (!q) return true
      return (
        r.companyName.toLowerCase().includes(q) ||
        r.name.toLowerCase().includes(q) ||
        r.email.toLowerCase().includes(q)
      )
    })
  }, [orgRequests, orgFilter, orgSearch])

  const contactRequests = useMemo(() => data?.contactRequests ?? [], [data?.contactRequests])
  const organizations = useMemo(() => data?.organizations ?? [], [data?.organizations])
  const filteredOrganizations = useMemo(() => {
    const q = orgPermSearch.trim().toLowerCase()
    if (!q) return organizations
    return organizations.filter(
      (o) =>
        o.name.toLowerCase().includes(q) ||
        o.billingEmail.toLowerCase().includes(q) ||
        o.slug.toLowerCase().includes(q),
    )
  }, [organizations, orgPermSearch])
  const filteredContacts = useMemo(() => {
    const q = contactSearch.trim().toLowerCase()
    return contactRequests.filter((c) => {
      if (contactFilter !== 'all' && c.type !== contactFilter) return false
      if (!q) return true
      return (
        c.name.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.message.toLowerCase().includes(q)
      )
    })
  }, [contactRequests, contactFilter, contactSearch])

  const current = TABS.find((t) => t.id === tab)!

  return (
    <div className={shell.pageBleed}>
      <div className={shell.page}>
        <div className={shell.shell}>
          <header className={shell.pageHeader}>
            <div>
              <h1 className={shell.pageTitle}>{current.title}</h1>
              <p className={shell.pageSub}>
                Single-admin console for approving organisations, emailing temporary credentials, and resolving contact
                &amp; complaint submissions.
              </p>
            </div>
            <div className={styles.headerActions}>
              <button type="button" className="ds-btn ds-btn--secondary ds-btn--sm" onClick={() => void load()}>
                Refresh
              </button>
            </div>
          </header>

          <div
            className={styles.tabs}
            role="tablist"
            aria-label="Admin sections"
            onKeyDown={onTabKeyDown}
          >
            {TABS.map((t) => {
              const active = t.id === tab
              const badge =
                t.id === 'orgs'
                  ? data?.pendingRequestsCount ?? 0
                  : t.id === 'permissions'
                    ? organizations.length
                    : t.id === 'contacts'
                      ? data?.openContactsCount ?? 0
                      : 0
              return (
                <button
                  key={t.id}
                  id={`admin-tab-${t.id}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  tabIndex={active ? 0 : -1}
                  className={`${styles.tab} ${active ? styles.tabActive : ''}`}
                  onClick={() => {
                    setTab(t.id)
                    setSearchParams({ tab: t.id }, { replace: true })
                  }}
                >
                  {t.label}
                  {badge > 0 ? <span className={styles.tabBadge}>{badge}</span> : null}
                </button>
              )
            })}
          </div>

          {error ? (
            <p className="ds-alert ds-alert--error" role="alert" style={{ marginBottom: 16 }}>
              {error}
            </p>
          ) : null}

          {provisionBanner ? (
            <div className={styles.credentialBanner} role="status">
              <div>
                <strong>
                  Credentials issued for {provisionBanner.companyName} ({provisionBanner.email})
                </strong>{' '}
                —{' '}
                {provisionBanner.emailSent
                  ? 'emailed to the organisation automatically.'
                  : 'SMTP mail is not configured locally; copy & share these temporary credentials:'}
                <div className={styles.credentialCodeRow}>
                  <span>
                    Email: <code>{provisionBanner.email}</code>
                  </span>
                  <span>
                    Temporary Password: <code>{provisionBanner.tempPassword}</code>
                  </span>
                  <span>(forced change on first sign-in)</span>
                </div>
              </div>
              <button type="button" className="ds-btn ds-btn--secondary ds-btn--sm" onClick={handleCopyCredentials}>
                {copiedCreds ? 'Copied!' : 'Copy Credentials'}
              </button>
            </div>
          ) : null}

          {loading ? (
            <div className={styles.adminPanel}>
              <p className={styles.emptyState}>Loading admin records…</p>
            </div>
          ) : null}

          {!loading && tab === 'overview' && (
            <section className={styles.kpiGrid} aria-label="Platform summary">
              <div className={styles.kpiCard}>
                <span className={styles.kpiLabel}>Pending Org Requests</span>
                <strong className={styles.kpiValue}>{data?.pendingRequestsCount ?? 0}</strong>
                <span className={styles.kpiNote}>Awaiting credential approval</span>
              </div>
              <div className={styles.kpiCard}>
                <span className={styles.kpiLabel}>Open Contact / Complaints</span>
                <strong className={styles.kpiValue}>{data?.openContactsCount ?? 0}</strong>
                <span className={styles.kpiNote}>New or in review</span>
              </div>
              <div className={styles.kpiCard}>
                <span className={styles.kpiLabel}>Total Org Requests</span>
                <strong className={styles.kpiValue}>{orgRequests.length}</strong>
                <span className={styles.kpiNote}>All-time submitted forms</span>
              </div>
              <div className={styles.kpiCard}>
                <span className={styles.kpiLabel}>Active Organisations</span>
                <strong className={styles.kpiValue}>{data?.organizationsCount ?? 0}</strong>
                <span className={styles.kpiNote}>Provisioned employer workspaces</span>
              </div>
            </section>
          )}

          {!loading && tab === 'orgs' && (
            <div className={styles.adminStack}>
              <section className={styles.adminPanel} aria-label="Organisation access requests">
                <div className={styles.panelHeader}>
                  <h2 className={styles.panelTitle}>Organisation Access Requests ({filteredOrgRequests.length})</h2>
                  <div className={styles.toolbarRow}>
                    <input
                      type="search"
                      className={styles.searchBox}
                      placeholder="Search organisation, name, or email…"
                      value={orgSearch}
                      onChange={(e) => setOrgSearch(e.target.value)}
                    />
                    <div className={styles.filterPills}>
                      {(['all', 'pending', 'provisioned', 'rejected'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          className={
                            orgFilter === st ? 'ds-btn ds-btn--primary ds-btn--sm' : 'ds-btn ds-btn--secondary ds-btn--sm'
                          }
                          onClick={() => setOrgFilter(st)}
                        >
                          {st.charAt(0).toUpperCase() + st.slice(1)}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {filteredOrgRequests.length === 0 ? (
                  <p className={styles.emptyState}>
                    No organisation requests match this filter. Teams submitting the Organisation Request form appear
                    here.
                  </p>
                ) : (
                  <div className={styles.requestList}>
                    {filteredOrgRequests.map((req) => {
                      const badgeCls =
                        req.status === 'provisioned'
                          ? styles.badgeProvisioned
                          : req.status === 'rejected'
                            ? styles.badgeRejected
                            : styles.badgePending
                      return (
                        <div key={req.id} className={styles.requestCard}>
                          <div className={styles.requestMeta}>
                            <div className={styles.requestHead}>
                              <strong className={styles.requestCompany}>{req.companyName}</strong>
                              <span className={`${styles.statusBadge} ${badgeCls}`}>{req.status}</span>
                            </div>
                            <div className={styles.requestSub}>
                              {req.name} · <strong>{req.email}</strong>
                              {req.phone ? ` · ${req.phone}` : ''}
                              {req.teamSize ? ` · Team: ${req.teamSize}` : ''}
                            </div>
                            {req.notes ? <p className={styles.requestNotes}>{req.notes}</p> : null}
                            <div className={styles.requestTime}>Submitted: {formatWhen(req.createdAt)}</div>
                          </div>
                          <div className={styles.requestActions}>
                            <button
                              type="button"
                              className="ds-btn ds-btn--primary ds-btn--sm"
                              disabled={busyId === req.id}
                              onClick={() => void handleProvision(req)}
                            >
                              {busyId === req.id
                                ? 'Sending…'
                                : req.status === 'provisioned'
                                  ? 'Re-issue & Email Credentials'
                                  : 'Approve & Send Credentials'}
                            </button>
                            {req.status === 'pending' && (
                              <button
                                type="button"
                                className="ds-btn ds-btn--secondary ds-btn--sm"
                                disabled={busyId === req.id}
                                onClick={() => void handleReject(req.id)}
                              >
                                Reject
                              </button>
                            )}
                            {!req.adminRead && (
                              <button
                                type="button"
                                className="ds-btn ds-btn--secondary ds-btn--sm"
                                disabled={busyId === req.id}
                                onClick={() => void handleMarkRequestRead(req.id)}
                              >
                                Mark as Read
                              </button>
                            )}
                            {confirmDeleteReqId === req.id ? (
                              <>
                                <button
                                  type="button"
                                  className="ds-btn ds-btn--danger ds-btn--sm"
                                  disabled={busyId === req.id}
                                  onClick={() => void handleDeleteOrgRequest(req.id)}
                                >
                                  {busyId === req.id ? 'Deleting…' : 'Confirm Delete'}
                                </button>
                                <button
                                  type="button"
                                  className="ds-btn ds-btn--secondary ds-btn--sm"
                                  disabled={busyId === req.id}
                                  onClick={() => setConfirmDeleteReqId('')}
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                className="ds-btn ds-btn--secondary ds-btn--sm"
                                disabled={busyId === req.id}
                                onClick={() => setConfirmDeleteReqId(req.id)}
                              >
                                Delete
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </section>

              <section className={styles.adminPanel} aria-label="Provision organisation manually">
                <div className={styles.panelHeader}>
                  <h2 className={styles.panelTitle}>Direct Provision &amp; Email Credentials</h2>
                </div>
                <form onSubmit={handleManualProvision} className={styles.provisionForm}>
                  <input
                    className={styles.provisionInput}
                    placeholder="Contact name"
                    value={manualName}
                    onChange={(e) => setManualName(e.target.value)}
                  />
                  <input
                    className={styles.provisionInput}
                    placeholder="Organisation name *"
                    value={manualCompany}
                    onChange={(e) => setManualCompany(e.target.value)}
                    required
                  />
                  <input
                    className={styles.provisionInput}
                    type="email"
                    placeholder="Work email *"
                    value={manualEmail}
                    onChange={(e) => setManualEmail(e.target.value)}
                    required
                  />
                  <input
                    className={styles.provisionInput}
                    placeholder="Phone (optional)"
                    value={manualPhone}
                    onChange={(e) => setManualPhone(e.target.value)}
                  />
                  <button type="submit" className="ds-btn ds-btn--primary ds-btn--sm" disabled={manualBusy}>
                    {manualBusy ? 'Provisioning…' : 'Create & Email Credentials'}
                  </button>
                </form>
              </section>
            </div>
          )}

          {!loading && tab === 'permissions' && (
            <section className={styles.adminPanel} aria-label="Organisations and permissions">
              <div className={styles.panelHeader}>
                <h2 className={styles.panelTitle}>
                  Provisioned Organisations &amp; Permissions ({filteredOrganizations.length})
                </h2>
                <div className={styles.toolbarRow}>
                  <input
                    type="search"
                    className={styles.searchBox}
                    placeholder="Search organisation name or email…"
                    value={orgPermSearch}
                    onChange={(e) => setOrgPermSearch(e.target.value)}
                  />
                </div>
              </div>

              {filteredOrganizations.length === 0 ? (
                <p className={styles.emptyState}>
                  No provisioned organisations yet. Approve an organisation request or create one directly to manage its
                  permissions here.
                </p>
              ) : (
                <div className={styles.requestList}>
                  {filteredOrganizations.map((org) => {
                    const suspended = org.status === 'suspended'
                    const allGranted = PERMISSION_LABELS.every(({ key }) => org.permissions[key])
                    return (
                      <div key={org.id} className={styles.permCard}>
                        <div className={styles.permCardHeader}>
                          <div>
                            <div className={styles.requestHead}>
                              <strong className={styles.requestCompany}>{org.name}</strong>
                              <span
                                className={`${styles.statusBadge} ${
                                  suspended ? styles.badgeRejected : styles.badgeProvisioned
                                }`}
                              >
                                {suspended ? 'suspended' : 'active'}
                              </span>
                            </div>
                            <div className={styles.requestSub}>
                              {org.billingEmail || 'No billing email'} · {org.memberCount} member
                              {org.memberCount === 1 ? '' : 's'} · Created: {formatWhen(org.createdAt)}
                            </div>
                          </div>
                          <div className={styles.requestActions}>
                            {!allGranted && (
                              <button
                                type="button"
                                className="ds-btn ds-btn--primary ds-btn--sm"
                                disabled={busyId === org.id}
                                onClick={() => void handleGrantAllPermissions(org)}
                              >
                                Grant All Permissions
                              </button>
                            )}
                            <button
                              type="button"
                              className="ds-btn ds-btn--secondary ds-btn--sm"
                              disabled={busyId === org.id}
                              onClick={() => void handleToggleOrgStatus(org)}
                            >
                              {suspended ? 'Activate Access' : 'Suspend Access'}
                            </button>
                            {confirmDeleteOrgId === org.id ? (
                              <>
                                <button
                                  type="button"
                                  className="ds-btn ds-btn--danger ds-btn--sm"
                                  disabled={busyId === org.id}
                                  onClick={() => void handleDeleteOrg(org)}
                                >
                                  {busyId === org.id ? 'Deleting…' : 'Confirm Delete'}
                                </button>
                                <button
                                  type="button"
                                  className="ds-btn ds-btn--secondary ds-btn--sm"
                                  disabled={busyId === org.id}
                                  onClick={() => setConfirmDeleteOrgId('')}
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                className="ds-btn ds-btn--secondary ds-btn--sm"
                                disabled={busyId === org.id}
                                onClick={() => setConfirmDeleteOrgId(org.id)}
                              >
                                Delete
                              </button>
                            )}
                          </div>
                        </div>

                        <div className={styles.permGrid}>
                          {PERMISSION_LABELS.map(({ key, label }) => {
                            const checked = Boolean(org.permissions[key])
                            return (
                              <label key={key} className={styles.permToggle}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={busyId === org.id}
                                  onChange={() => void handleTogglePermission(org, key)}
                                />
                                <span>{label}</span>
                              </label>
                            )
                          })}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </section>
          )}

          {!loading && tab === 'contacts' && (
            <section className={styles.adminPanel} aria-label="Contact us and complaints">
              <div className={styles.panelHeader}>
                <h2 className={styles.panelTitle}>Contact Us, Demos &amp; Complaints ({filteredContacts.length})</h2>
                <div className={styles.toolbarRow}>
                  <input
                    type="search"
                    className={styles.searchBox}
                    placeholder="Search name, email, or message…"
                    value={contactSearch}
                    onChange={(e) => setContactSearch(e.target.value)}
                  />
                  <div className={styles.filterPills}>
                    {(['all', 'complaint', 'support', 'demo'] as const).map((kind) => (
                      <button
                        key={kind}
                        type="button"
                        className={
                          contactFilter === kind ? 'ds-btn ds-btn--primary ds-btn--sm' : 'ds-btn ds-btn--secondary ds-btn--sm'
                        }
                        onClick={() => setContactFilter(kind)}
                      >
                        {kind === 'all'
                          ? 'All'
                          : kind === 'complaint'
                            ? 'Complaints'
                            : kind === 'support'
                              ? 'Support'
                              : 'Demos'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {filteredContacts.length === 0 ? (
                <p className={styles.emptyState}>No contact or complaint submissions match this filter.</p>
              ) : (
                <div className={styles.requestList}>
                  {filteredContacts.map((c) => {
                    const st = c.status || 'new'
                    const typeBadge = c.type === 'complaint' ? styles.badgeComplaint : styles.badgeSupport
                    const statusBadge =
                      st === 'resolved'
                        ? styles.badgeResolved
                        : st === 'in_review'
                          ? styles.badgeReview
                          : styles.badgeNeutral
                    return (
                      <div
                        key={c.id}
                        className={`${styles.requestCard} ${c.type === 'complaint' ? styles.requestCardComplaint : ''}`}
                      >
                        <div className={styles.requestMeta}>
                          <div className={styles.requestHead}>
                            <strong>{c.name}</strong>
                            <span className={styles.requestSub}>&lt;{c.email}&gt;</span>
                            <span className={`${styles.statusBadge} ${typeBadge}`}>{c.type}</span>
                            <span className={`${styles.statusBadge} ${statusBadge}`}>{st.replace('_', ' ')}</span>
                          </div>
                          <p className={styles.requestNotes}>{c.message}</p>
                          <div className={styles.requestTime}>{formatWhen(c.createdAt)}</div>
                        </div>
                        <div className={styles.requestActions}>
                          {!c.adminRead && (
                            <button
                              type="button"
                              className="ds-btn ds-btn--secondary ds-btn--sm"
                              disabled={busyId === c.id}
                              onClick={() => void handleContactStatus(c, c.status || 'new', true)}
                            >
                              Mark as Read
                            </button>
                          )}
                          {st !== 'in_review' && (
                            <button
                              type="button"
                              className="ds-btn ds-btn--secondary ds-btn--sm"
                              disabled={busyId === c.id}
                              onClick={() => void handleContactStatus(c, 'in_review', true)}
                            >
                              Mark In Review
                            </button>
                          )}
                          {st !== 'resolved' && (
                            <button
                              type="button"
                              className="ds-btn ds-btn--primary ds-btn--sm"
                              disabled={busyId === c.id}
                              onClick={() => void handleContactStatus(c, 'resolved', true)}
                            >
                              Resolve
                            </button>
                          )}
                          {confirmDeleteContactId === c.id ? (
                            <>
                              <button
                                type="button"
                                className="ds-btn ds-btn--danger ds-btn--sm"
                                disabled={busyId === c.id}
                                onClick={() => void handleDeleteContact(c.id)}
                              >
                                {busyId === c.id ? 'Deleting…' : 'Confirm Delete'}
                              </button>
                              <button
                                type="button"
                                className="ds-btn ds-btn--secondary ds-btn--sm"
                                disabled={busyId === c.id}
                                onClick={() => setConfirmDeleteContactId('')}
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="ds-btn ds-btn--secondary ds-btn--sm"
                              disabled={busyId === c.id}
                              onClick={() => setConfirmDeleteContactId(c.id)}
                            >
                              Delete
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  )
}
