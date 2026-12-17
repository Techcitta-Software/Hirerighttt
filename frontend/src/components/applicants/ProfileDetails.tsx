import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  availabilityLabel,
  experienceLabel,
  resumeCertifications,
  resumeEducationEntries,
  resumeExperienceEntries,
  resumeLanguages,
  resumeProjects,
  resumeSummary,
  sourceLabel,
  type IndexedApplicant,
  type PanelTabKey,
} from '../../lib/applicantSearch'
import { formatPhoneForDisplay, phoneTelHref } from '../../lib/phone'
import { resolveReportDimensions } from '../../lib/reportDimensions'
import type { InviteStatus } from '../../lib/vendorApi'
import { HrIcon, type HrIconName } from '../HrIcon'
import { Highlighted } from './Highlighted'
import { inviteStatusText } from './inviteStatus'
import styles from './Applicants.module.css'

type Props = {
  row: IndexedApplicant
  terms: string[]
  /** The row has an e-mail address (the API returns contact details for every candidate it lists). */
  contactVisible: boolean
  /** Rank among interviewed applicants for the job, when there are at least two. */
  rank?: { rank: number; total: number } | null
  /** Candidates page: job-specific tiles (rank, fit) only when they apply. */
  directory?: boolean
  now: number
  invite?: InviteStatus | null
  busy?: string
  onShortlist?: () => void
  onInvite?: () => void
  onOpenReport: () => void
  onOpenTab?: (tab: PanelTabKey) => void
}

type WorkRole = {
  title: string
  company: string
  period: string
  location: string
  employmentType: string
  points: string[]
}

type EduEntry = {
  title: string
  subtitle: string
  period: string
}

type CertEntry = {
  name: string
  organization: string
  meta: string
}

const HIDDEN_EVAL_RE =
  /^(role skills on r[ée]sum[ée]|role skills fit|role fit|resume fit score)(?![a-z])|\b(answer correctness|situation fit|ownership\s*&\s*result|role skills fit|show depth in these role skills)\b/i

const INITIAL_SKILLS_SHOWN = 24
const MONOGRAM_TONES = ['indigo', 'blue', 'teal', 'slate'] as const

function shortDate(iso: string | undefined): string {
  const d = new Date(String(iso ?? ''))
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

function initialsOf(name: string): string {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return 'C'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
}

function orgMonogram(name: string): string {
  const clean = String(name || '').trim()
  if (!clean) return '•'
  const words = clean.split(/\s+/).filter((w) => /[a-z0-9]/i.test(w))
  if (!words.length) return clean.slice(0, 1).toUpperCase()
  if (words.length === 1) return words[0].slice(0, 1).toUpperCase()
  return `${words[0][0]}${words[1][0]}`.toUpperCase()
}

function splitBullets(raw: string | undefined): string[] {
  const text = String(raw || '').trim()
  if (!text) return []
  const chunks = text
    .split(/(?:[\r\n]+|\s*[•·▪◦]\s+)/)
    .map((s) => s.replace(/^[-*–—•·▪◦]\s*/, '').trim())
    .filter((s) => s.length >= 6)
  return chunks.slice(0, 8)
}

function normalizeTextKey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 48)
}

function scoreToneClass(score: number): string {
  if (score >= 75) return styles.barGood
  if (score >= 55) return styles.barBrand
  if (score >= 40) return styles.barWarn
  return styles.barLow
}

function bandFor100(score: number): string {
  if (score >= 85) return 'Premium Market-Ready'
  if (score >= 70) return 'Industry Ready'
  if (score >= 55) return 'Growth Potential'
  return 'Skill Enhancement Recommended'
}

function cleanInsight(line: string): string {
  return String(line || '')
    .replace(/\bCommunication is clear and well structured\.?/gi, 'Responses are clear, structured, and easy to follow.')
    .replace(/\bShow depth in these role skills:/gi, 'Build applied examples around:')
    .replace(/\b(Answer Correctness|Role Skills Fit|Situation fit|Ownership & result)\b/gi, 'Core proficiency')
    .trim()
}

function filterInsights(items: string[] | undefined, limit: number): string[] {
  if (!Array.isArray(items)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of items) {
    const trimmed = String(raw || '').trim()
    if (!trimmed || HIDDEN_EVAL_RE.test(trimmed)) continue
    const cleaned = cleanInsight(trimmed)
    const key = cleaned.toLowerCase()
    if (!cleaned || seen.has(key)) continue
    seen.add(key)
    out.push(cleaned)
    if (out.length >= limit) break
  }
  return out
}

function clamp100(n: number): number {
  return Math.max(0, Math.min(100, Math.round(Number.isFinite(n) ? n : 0)))
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle')
  useEffect(() => {
    if (state === 'idle') return
    const t = window.setTimeout(() => setState('idle'), 2000)
    return () => window.clearTimeout(t)
  }, [state])
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setState('done')
    } catch {
      setState('failed')
    }
  }
  return (
    <button type="button" className={styles.copyBtn} onClick={() => void copy()} aria-label={`Copy ${label}`}>
      <HrIcon name={state === 'done' ? 'check' : 'clipboard'} size={13} />
      <span aria-live="polite">{state === 'done' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy'}</span>
    </button>
  )
}

function Section({
  id,
  title,
  aside,
  className,
  children,
}: {
  id: string
  title: string
  aside?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <section
      className={`${styles.pSection}${className ? ` ${className}` : ''}`}
      aria-labelledby={`profile-${id}`}
      data-testid={`profile-${id}`}
    >
      <div className={styles.pSectionHead}>
        <h3 id={`profile-${id}`} className={styles.pH3}>
          {title}
        </h3>
        {aside ? <span className={styles.pAside}>{aside}</span> : null}
      </div>
      {children}
    </section>
  )
}

function InfoRow({ icon, label, children }: { icon: HrIconName; label: string; children: ReactNode }) {
  return (
    <div className={styles.infoRow}>
      <span className={styles.infoIcon} aria-hidden="true">
        <HrIcon name={icon} size={14} />
      </span>
      <div className={styles.infoBody}>
        <dt>{label}</dt>
        <dd>{children}</dd>
      </div>
    </div>
  )
}

function formatScheduledSlot(iso: string | null | undefined): string {
  const d = new Date(String(iso ?? ''))
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

/**
 * The Profile tab: 3-column candidate analysis layout (left candidate card & personal info,
 * center hiring progress / overview / experience / education / skills, right score breakdown /
 * interview schedule / highlights / certifications). Uses only real profile, application,
 * invite and interview data; sections with nothing to show are omitted.
 */
export function ProfileDetails({
  row,
  terms,
  contactVisible,
  rank,
  invite = null,
  busy = '',
  onShortlist,
  onInvite,
  onOpenReport,
  onOpenTab,
}: Props) {
  const a = row.applicant
  const text = a.resumeText
  const [showAllSkills, setShowAllSkills] = useState(false)

  useEffect(() => {
    setShowAllSkills(false)
  }, [a.id])

  const roles = useMemo<WorkRole[]>(() => {
    const structured = (a.workExperiences || [])
      .filter((w) => w && (w.jobTitle?.trim() || w.company?.trim()))
      .map((w) => {
        const start = String(w.startDate || '').trim()
        const end = w.currentlyWorking ? 'Present' : String(w.endDate || '').trim()
        const period = start && end ? `${start} – ${end}` : start || end
        return {
          title: String(w.jobTitle || '').trim() || 'Role',
          company: String(w.company || '').trim(),
          period,
          location: String(w.location || '').trim(),
          employmentType: String(w.employmentType || '').trim(),
          points: splitBullets(w.responsibilities),
        }
      })
    if (structured.length) return structured
    return resumeExperienceEntries(text).map((r) => ({
      title: r.title,
      company: r.company,
      period: r.period,
      location: r.location,
      employmentType: '',
      points: r.points,
    }))
  }, [a.workExperiences, text])

  const education = useMemo<EduEntry[]>(() => {
    const structured = (a.education || [])
      .filter((e) => e && (e.degree?.trim() || e.institution?.trim()))
      .map((e) => {
        const degreePart = [e.degree?.trim(), e.fieldOfStudy?.trim()].filter(Boolean).join(' in ')
        const years = [e.startYear?.trim(), e.endYear?.trim()].filter(Boolean).join(' – ')
        const period = [years, e.gpa?.trim() ? `GPA ${e.gpa.trim()}` : ''].filter(Boolean).join(' · ')
        return {
          title: e.institution?.trim() || degreePart,
          subtitle: e.institution?.trim() ? degreePart : '',
          period,
        }
      })
    if (structured.length) return structured
    return resumeEducationEntries(text).map((line) => ({
      title: line,
      subtitle: '',
      period: '',
    }))
  }, [a.education, text])

  const certifications = useMemo<CertEntry[]>(() => {
    const structured = (a.certifications || [])
      .filter((c) => c && c.name?.trim())
      .map((c) => ({
        name: c.name.trim(),
        organization: String(c.organization || '').trim(),
        meta: [c.dateEarned?.trim(), c.credentialId?.trim() ? `ID ${c.credentialId.trim()}` : ''].filter(Boolean).join(' · '),
      }))
    if (structured.length) return structured
    return resumeCertifications(text).map((name) => ({ name, organization: '', meta: '' }))
  }, [a.certifications, text])

  const projects = useMemo(() => resumeProjects(text), [text])
  const languages = useMemo(() => resumeLanguages(text), [text])

  const about = useMemo(() => {
    const expSum = String(a.experienceSummary || '').trim()
    if (expSum) return expSum
    const intro = String(a.whoAreYou || '').trim()
    if (intro) return intro
    const parsed = resumeSummary(text, 900)
    if (parsed) return parsed
    const band = String(a.interviewResult?.scorecard?.bandInterpretation || '').trim()
    return band
  }, [a.experienceSummary, a.whoAreYou, text, a.interviewResult?.scorecard?.bandInterpretation])

  // Deduplicate achievements that merely repeat work experience bullets.
  const achievements = useMemo(() => {
    const roleBulletKeys = roles.flatMap((r) => r.points.map(normalizeTextKey)).filter(Boolean)
    const raw = [...(a.achievements || []), ...(a.awards || [])]
    const out: string[] = []
    const seen = new Set<string>()
    for (const item of raw) {
      const cleaned = String(item || '').trim()
      if (!cleaned) continue
      const key = normalizeTextKey(cleaned)
      if (!key || seen.has(key)) continue
      const dupOfRole = roleBulletKeys.some((rk) => rk.startsWith(key.slice(0, 32)) || key.startsWith(rk.slice(0, 32)))
      if (dupOfRole) continue
      seen.add(key)
      out.push(cleaned)
    }
    return out.slice(0, 6)
  }, [a.achievements, a.awards, roles])

  const hit = (s: string) => {
    const k = s.toLowerCase()
    return terms.some((t) => k.includes(t) || t.includes(k))
  }
  const skills = [...row.skills].sort((x, y) => Number(hit(y)) - Number(hit(x)))
  const hits = terms.length ? skills.filter(hit).length : 0
  const collapsibleSkills = skills.length > 28 && terms.length === 0
  const visibleSkills = collapsibleSkills && !showAllSkills ? skills.slice(0, INITIAL_SKILLS_SHOWN) : skills

  const jobTitles = Array.from(
    new Set(
      (a.applications?.length ? a.applications.map((x) => x.jobTitle) : [a.jobTitle])
        .map((t) => String(t ?? '').trim())
        .filter(Boolean),
    ),
  )
  const isApplication = a.recordSource === 'application' || (!a.recordSource && Boolean(a.jobId))
  const shortlisted = a.status === 'Shortlisted'
  const rejected = a.status === 'Rejected'
  const withdrawn = a.status === 'Withdrawn'
  const inProgress = a.interviewSessionStatus === 'active'
  const active = availabilityLabel(a.noticePeriod)
  const applied = jobTitles.length ? shortDate(a.appliedAt) : ''
  const expLabel = experienceLabel(row)
  const locLabel = row.headline.location || String(a.currentLocation || '').trim()
  const title = row.headline.title || row.roleLabel || ''
  const roleLine = title && row.headline.company ? `${title} at ${row.headline.company}` : title

  const hasInterview = Boolean(a.interviewResult)
  const pillars = useMemo(
    () => (a.interviewResult ? resolveReportDimensions(a.interviewResult) : []),
    [a.interviewResult],
  )
  const strengths = useMemo(
    () => filterInsights(a.interviewResult?.strengths, 3),
    [a.interviewResult?.strengths],
  )
  const improvements = useMemo(
    () => filterInsights(a.interviewResult?.improvements, 3),
    [a.interviewResult?.improvements],
  )

  const resumeFit = useMemo(() => {
    const raw =
      a.interviewResult?.resumeFitScore ??
      a.interviewResult?.scorecard?.industryAlignment ??
      a.jdMatchScore ??
      a.atsScore
    return typeof raw === 'number' && Number.isFinite(raw) ? clamp100(raw) : null
  }, [a.interviewResult?.resumeFitScore, a.interviewResult?.scorecard?.industryAlignment, a.jdMatchScore, a.atsScore])

  const fitLabel =
    a.interviewResult?.resumeFitScore != null || a.interviewResult?.scorecard?.industryAlignment != null
      ? 'Resume Fit'
      : a.jdMatchScore != null
        ? 'JD Match'
        : 'ATS Score'

  const statusText = shortlisted
    ? 'Shortlisted'
    : rejected
      ? 'Rejected'
      : withdrawn
        ? 'Withdrawn'
        : inProgress
          ? 'Interview in progress'
          : hasInterview
            ? 'Interview completed'
            : invite && invite.state !== 'expired' && invite.state !== 'completed'
              ? inviteStatusText(invite)
              : a.status === 'In Review'
                ? 'In Review'
                : 'New'

  const statusTone = shortlisted
    ? styles.pStatusGood
    : rejected || withdrawn
      ? styles.pStatusMuted
      : hasInterview || inProgress
        ? styles.pStatusBrand
        : styles.pStatusNeutral

  const progressSteps = useMemo(() => {
    const step1Label = jobTitles.length ? 'Applied' : 'Sourced'
    const profileReady = Boolean(about || skills.length || roles.length || a.hasResumeFile || hasInterview)
    const interviewDone = hasInterview
    const interviewActive = !interviewDone && (inProgress || Boolean(invite && invite.state !== 'expired'))
    const step4Label = shortlisted
      ? 'Shortlisted'
      : rejected
        ? 'Rejected'
        : withdrawn
          ? 'Withdrawn'
          : 'Decision'
    const step4State: 'done' | 'active' | 'rejected' | 'upcoming' = shortlisted
      ? 'done'
      : rejected || withdrawn
        ? 'rejected'
        : interviewDone
          ? 'active'
          : 'upcoming'
    return [
      { label: step1Label, state: 'done' as const },
      { label: 'Profile review', state: (profileReady ? 'done' : 'active') as 'done' | 'active' },
      {
        label: 'AI interview',
        state: (interviewDone ? 'done' : interviewActive ? 'active' : 'upcoming') as 'done' | 'active' | 'upcoming',
      },
      { label: step4Label, state: step4State },
    ]
  }, [jobTitles.length, about, skills.length, roles.length, a.hasResumeFile, hasInterview, inProgress, invite, shortlisted, rejected, withdrawn])

  const sessionStats = a.interviewResult?.scorecard?.sessionStats
  const interviewDate = shortDate(a.interviewResult?.date)
  const questionCount = sessionStats?.questionCount ?? a.interviewResult?.answers?.length ?? 0
  const durationMinutes = sessionStats?.durationMinutes
  const activeInvite = invite && invite.state !== 'completed' && invite.state !== 'expired' ? invite : null
  const scheduledSlot = formatScheduledSlot(activeInvite?.scheduledStart)

  const hasResumeDetails = Boolean(
    about ||
      skills.length ||
      roles.length ||
      projects.length ||
      education.length ||
      certifications.length ||
      languages.length ||
      achievements.length,
  )

  const statPrimary =
    row.score !== null
      ? { value: `${Math.round(row.score)}%`, label: 'interview' }
      : resumeFit !== null
        ? { value: `${resumeFit}%`, label: 'fit' }
        : { value: '—', label: 'score' }

  const keyStrengthsLine = String(a.keyStrengths || '').trim()
  const preferredLocs = (a.preferredLocations || []).filter(Boolean).join(', ')
  const preferredRoles = (a.preferredRoles || []).filter(Boolean).join(', ')

  return (
    <div className={styles.profile} data-testid="profile-details">
      <div className={styles.profileLayout3}>
        {/* ── Left Rail: Candidate Summary Card + Personal Info ── */}
        <aside className={styles.profileSideLeft} aria-label="Candidate summary and personal details">
          <div className={styles.pCandidateCard}>
            <div className={styles.pBigAvatar} aria-hidden="true">
              {initialsOf(a.candidateName)}
            </div>
            <h3 className={styles.pCardName}>{a.candidateName}</h3>
            {roleLine ? <p className={styles.pCardRole}>{roleLine}</p> : null}
            <span className={`${styles.pStatusPill} ${statusTone}`}>{statusText}</span>

            <div className={styles.pQuickStats}>
              <div>
                <HrIcon name="target" size={14} />
                <strong>{statPrimary.value}</strong>
                <span>{statPrimary.label}</span>
              </div>
              <span className={styles.pQuickSep} aria-hidden="true" />
              <div>
                <HrIcon name="briefcase" size={14} />
                <strong>{expLabel || '—'}</strong>
                {expLabel ? <span>exp</span> : null}
              </div>
            </div>

            <p className={styles.pSourceLine}>
              {applied ? (
                <>
                  Applied on <strong>{applied}</strong>
                </>
              ) : (
                <>
                  via <strong>{sourceLabel(a.recordSource)}</strong>
                </>
              )}
            </p>

            <div className={styles.pCardActions}>
              {contactVisible && onInvite ? (
                <button
                  type="button"
                  className={`${styles.actBtn} ${styles.actPrimary} ${styles.pCardPrimaryBtn}`}
                  onClick={onInvite}
                  disabled={busy === 'invite'}
                >
                  <HrIcon name="message" size={14} />
                  {busy === 'invite' ? 'Sending…' : activeInvite ? 'Resend invite' : 'Invite to interview'}
                </button>
              ) : null}
              {isApplication && onShortlist ? (
                <button
                  type="button"
                  className={styles.actBtn}
                  onClick={onShortlist}
                  disabled={busy === 'shortlist'}
                  aria-pressed={shortlisted}
                >
                  <HrIcon name="check" size={14} />
                  {shortlisted ? 'Shortlisted' : 'Shortlist'}
                </button>
              ) : onOpenTab ? (
                <button type="button" className={styles.actBtn} onClick={() => onOpenTab('resume')}>
                  <HrIcon name="document" size={14} />
                  Resume
                </button>
              ) : null}
            </div>
          </div>

          <Section id="contact" title="Personal info">
            <dl className={styles.infoList} data-testid="profile-contact">
              <InfoRow icon="message" label="Email">
                {contactVisible ? (
                  <>
                    <a href={`mailto:${a.candidateEmail}`}>{a.candidateEmail}</a>
                    <CopyButton value={a.candidateEmail} label="email" />
                  </>
                ) : (
                  <span className={styles.muted}>Not provided</span>
                )}
              </InfoRow>
              <InfoRow icon="user" label="Phone">
                {a.candidatePhone ? (
                  <>
                    <a href={phoneTelHref(a.candidatePhone)}>{formatPhoneForDisplay(a.candidatePhone)}</a>
                    <CopyButton value={formatPhoneForDisplay(a.candidatePhone)} label="phone number" />
                  </>
                ) : (
                  <span className={styles.muted}>Not provided</span>
                )}
              </InfoRow>
              {locLabel ? (
                <InfoRow icon="map-pin" label="Location">
                  {locLabel}
                </InfoRow>
              ) : null}
              {expLabel ? (
                <InfoRow icon="briefcase" label="Experience">
                  {expLabel}
                </InfoRow>
              ) : null}
              {active ? (
                <InfoRow icon="clock" label="Availability">
                  {active}
                </InfoRow>
              ) : null}
              {a.workMode ? (
                <InfoRow icon="building" label="Work mode">
                  {a.workMode}
                </InfoRow>
              ) : null}
              {preferredLocs ? (
                <InfoRow icon="map-pin" label="Preferred locations">
                  {preferredLocs}
                </InfoRow>
              ) : null}
              {preferredRoles ? (
                <InfoRow icon="target" label="Preferred roles">
                  {preferredRoles}
                </InfoRow>
              ) : null}
              {a.salaryExpectation ? (
                <InfoRow icon="tag" label="Expected compensation">
                  {a.salaryExpectation}
                </InfoRow>
              ) : null}
              {jobTitles.length ? (
                applied ? (
                  <InfoRow icon="calendar" label="Applied on">
                    {applied}
                  </InfoRow>
                ) : null
              ) : (
                <InfoRow icon="user" label="How they reached you">
                  {sourceLabel(a.recordSource)}
                </InfoRow>
              )}
            </dl>

            {jobTitles.length ? (
              <div className={styles.appliedRow}>
                <span className={styles.appliedLabel}>Applied to</span>
                <ul className={styles.appliedChips} aria-label="Jobs applied to">
                  {jobTitles.map((t) => (
                    <li key={t} className={styles.jobChip}>
                      <HrIcon name="briefcase" size={12} /> {t}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </Section>
        </aside>

        {/* ── Center Column: Hiring Progress + Main Profile Analysis ── */}
        <div className={styles.profileMain}>
          <section className={styles.pSection} aria-label="Hiring progress" data-testid="profile-progress">
            <div className={styles.pSectionHead}>
              <h3 className={styles.pH3}>Hiring progress</h3>
              <span className={styles.pAside}>{statusText}</span>
            </div>
            <ol className={styles.stepper}>
              {progressSteps.map((step, idx) => (
                <li
                  key={`${step.label}-${idx}`}
                  className={`${styles.step} ${
                    step.state === 'done'
                      ? styles.stepDone
                      : step.state === 'active'
                        ? styles.stepActive
                        : step.state === 'rejected'
                          ? styles.stepRejected
                          : styles.stepUpcoming
                  }`}
                  aria-current={step.state === 'active' ? 'step' : undefined}
                >
                  {step.label}
                </li>
              ))}
            </ol>
          </section>

          {about ? (
            <Section id="about" title="Overview">
              <p className={styles.profileText}>
                <Highlighted text={about} terms={terms} />
              </p>
              {keyStrengthsLine ? (
                <p className={styles.pHighlightLine}>
                  <strong>Core strengths:</strong> <Highlighted text={keyStrengthsLine} terms={terms} />
                </p>
              ) : null}
            </Section>
          ) : null}

          {roles.length ? (
            <Section
              id="experience"
              title="Experience"
              aside={`${roles.length} ${roles.length === 1 ? 'role' : 'roles'}`}
            >
              <ol className={styles.expList}>
                {roles.map((r, i) => {
                  const tone = MONOGRAM_TONES[i % MONOGRAM_TONES.length]
                  const metaLine = [r.period, r.employmentType, r.location].filter(Boolean).join(' · ')
                  return (
                    <li key={`${r.title}-${r.company}-${i}`} className={styles.expItem}>
                      <span
                        className={`${styles.expLogo} ${styles[`expLogo_${tone}`]}`}
                        aria-hidden="true"
                      >
                        {orgMonogram(r.company || r.title)}
                      </span>
                      <div className={styles.expContent}>
                        <div className={styles.expHead}>
                          <strong>
                            <Highlighted text={r.company || r.title} terms={terms} />
                          </strong>
                          {r.company ? (
                            <span className={styles.expRole}>
                              <Highlighted text={r.title} terms={terms} />
                            </span>
                          ) : null}
                        </div>
                        {metaLine ? <p className={styles.timelineMeta}>{metaLine}</p> : null}
                        {r.points.length ? (
                          <ul className={styles.timelinePoints}>
                            {r.points.map((p, j) => (
                              <li key={j}>
                                <Highlighted text={p} terms={terms} />
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                    </li>
                  )
                })}
              </ol>
            </Section>
          ) : null}

          {education.length ? (
            <Section id="education" title="Education">
              <ul className={styles.eduCardList}>
                {education.map((e, i) => (
                  <li key={`${e.title}-${i}`} className={styles.eduCardItem}>
                    <span className={styles.eduIconBadge} aria-hidden="true">
                      <HrIcon name="book" size={16} />
                    </span>
                    <div className={styles.eduContent}>
                      <strong>
                        <Highlighted text={e.title} terms={terms} />
                      </strong>
                      {e.subtitle || e.period ? (
                        <p className={styles.timelineMeta}>
                          {e.subtitle ? <Highlighted text={e.subtitle} terms={terms} /> : null}
                          {e.subtitle && e.period ? ' · ' : null}
                          {e.period}
                        </p>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}

          {skills.length ? (
            <Section
              id="skills"
              title="Key skills"
              aside={
                hits
                  ? `${hits} match${hits === 1 ? 'es' : ''} your search`
                  : `${skills.length} skill${skills.length === 1 ? '' : 's'}`
              }
            >
              <ul className={styles.panelSkills} aria-label="Key skills">
                {visibleSkills.map((s) =>
                  hit(s) ? (
                    <li key={s} className={`${styles.skillChip} ${styles.skillChipHit}`}>
                      <HrIcon name="check" size={11} />
                      <mark className={styles.markBare}>{s}</mark>
                    </li>
                  ) : (
                    <li key={s} className={styles.skillChip}>
                      {s}
                    </li>
                  ),
                )}
              </ul>
              {collapsibleSkills ? (
                <div>
                  <button
                    type="button"
                    className={styles.linkBtn}
                    onClick={() => setShowAllSkills((v) => !v)}
                  >
                    {showAllSkills ? 'Show fewer skills' : `Show all ${skills.length} skills`}
                  </button>
                </div>
              ) : null}
            </Section>
          ) : null}

          {projects.length ? (
            <Section id="projects" title="Projects">
              <ul className={styles.plainList}>
                {projects.map((p) => (
                  <li key={p}>
                    <Highlighted text={p} terms={terms} />
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}

          {achievements.length ? (
            <Section id="achievements" title="Achievements & awards">
              <ul className={styles.plainList}>
                {achievements.map((item) => (
                  <li key={item}>
                    <Highlighted text={item} terms={terms} />
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}

          {!hasResumeDetails ? (
            <p className={styles.profileEmpty} data-testid="profile-empty">
              <strong>No resume details on this profile yet.</strong>
              {a.hasResumeFile ? ' Their uploaded file is in the Resume tab.' : ''}
            </p>
          ) : null}
        </div>

        {/* ── Right Rail: Score Breakdown, Schedule, Insights, Credentials ── */}
        <aside className={styles.profileSideRight} aria-label="Score breakdown and interview schedule">
          <section className={styles.pSection} aria-label="Score breakdown" data-testid="profile-score">
            <div className={styles.pSectionHead}>
              <h3 className={styles.pH3}>Score</h3>
              {rank ? <span className={styles.pAside}>Rank #{rank.rank} of {rank.total}</span> : null}
            </div>

            {row.score !== null ? (
              <>
                <div className={styles.scoreSummaryBox}>
                  <span className={styles.scoreSummaryLabel}>Overall Score</span>
                  <div className={styles.scoreSummaryRow}>
                    <strong>{Math.round(row.score)}</strong>
                    <span className={styles.scoreSummaryUnit}>/100</span>
                    <span className={styles.scoreBandTag}>{bandFor100(row.score)}</span>
                  </div>
                  <div className={styles.scoreTrack} aria-hidden="true">
                    <span
                      className={`${styles.scoreFill} ${scoreToneClass(row.score)}`}
                      style={{ width: `${clamp100(row.score)}%` }}
                    />
                  </div>
                </div>

                {pillars.length ? (
                  <ul className={styles.pillarList}>
                    {pillars.map((p) => (
                      <li key={p.id} className={styles.pillarRow}>
                        <div className={styles.pillarTop}>
                          <span>{p.label}</span>
                          <strong>{p.score}/100</strong>
                        </div>
                        <div className={styles.scoreTrack} aria-hidden="true">
                          <span
                            className={`${styles.scoreFill} ${scoreToneClass(p.score)}`}
                            style={{ width: `${clamp100(p.score)}%` }}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : null}

                {resumeFit !== null ? (
                  <div className={styles.pillarRow}>
                    <div className={styles.pillarTop}>
                      <span>{fitLabel}</span>
                      <strong>{resumeFit}%</strong>
                    </div>
                    <div className={styles.scoreTrack} aria-hidden="true">
                      <span
                        className={`${styles.scoreFill} ${scoreToneClass(resumeFit)}`}
                        style={{ width: `${resumeFit}%` }}
                      />
                    </div>
                  </div>
                ) : null}

                <button type="button" className={styles.pGhostBtn} onClick={onOpenReport}>
                  View full report
                  <HrIcon name="arrow-right" size={14} />
                </button>
              </>
            ) : (
              <div className={styles.scoreEmptyState}>
                <p className={styles.muted}>No AI interview score yet.</p>
                {resumeFit !== null ? (
                  <div className={styles.pillarRow}>
                    <div className={styles.pillarTop}>
                      <span>{fitLabel}</span>
                      <strong>{resumeFit}%</strong>
                    </div>
                    <div className={styles.scoreTrack} aria-hidden="true">
                      <span
                        className={`${styles.scoreFill} ${scoreToneClass(resumeFit)}`}
                        style={{ width: `${resumeFit}%` }}
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </section>

          <section className={styles.pSection} aria-labelledby="profile-schedule-title" data-testid="profile-schedule">
            <h3 id="profile-schedule-title" className={styles.pH3}>
              {activeInvite ? 'Upcoming schedule' : hasInterview ? 'Latest interview' : 'Interview schedule'}
            </h3>
            {activeInvite ? (
              <div className={styles.scheduleCard}>
                <p className={styles.scheduleTitle}>{inviteStatusText(activeInvite)}</p>
                {scheduledSlot ? (
                  <dl className={styles.scheduleMeta}>
                    <div>
                      <dt>Date &amp; time</dt>
                      <dd>{scheduledSlot}</dd>
                    </div>
                  </dl>
                ) : null}
              </div>
            ) : hasInterview ? (
              <div className={styles.scheduleCard}>
                <p className={styles.scheduleTitle}>
                  {sessionStats?.interviewType || a.interviewResult?.role || 'AI Interview'}
                </p>
                <dl className={styles.scheduleMeta}>
                  {interviewDate ? (
                    <div>
                      <dt>Completed</dt>
                      <dd>{interviewDate}</dd>
                    </div>
                  ) : null}
                  {typeof durationMinutes === 'number' && durationMinutes > 0 ? (
                    <div>
                      <dt>Duration</dt>
                      <dd>{durationMinutes} min</dd>
                    </div>
                  ) : null}
                  {questionCount > 0 ? (
                    <div>
                      <dt>Questions</dt>
                      <dd>{questionCount} asked</dd>
                    </div>
                  ) : null}
                </dl>
                {onOpenTab ? (
                  <button type="button" className={styles.pGhostBtn} onClick={() => onOpenTab('details')}>
                    Questions &amp; video
                    <HrIcon name="arrow-right" size={14} />
                  </button>
                ) : null}
              </div>
            ) : (
              <div className={styles.scheduleEmpty}>
                <p className={styles.muted}>No interview scheduled yet.</p>
                {contactVisible && onInvite ? (
                  <button type="button" className={styles.pGhostBtn} onClick={onInvite} disabled={busy === 'invite'}>
                    <HrIcon name="calendar" size={14} />
                    {busy === 'invite' ? 'Sending…' : 'Schedule interview'}
                  </button>
                ) : null}
              </div>
            )}
          </section>

          {strengths.length || improvements.length ? (
            <Section id="insights" title="Interview highlights">
              {strengths.length ? (
                <div className={styles.insightGroup}>
                  <span className={`${styles.insightHead} ${styles.insightGood}`}>
                    <HrIcon name="check" size={13} /> Strengths
                  </span>
                  <ul className={styles.insightList}>
                    {strengths.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {improvements.length ? (
                <div className={styles.insightGroup}>
                  <span className={`${styles.insightHead} ${styles.insightWarn}`}>
                    <HrIcon name="trending" size={13} /> Areas to improve
                  </span>
                  <ul className={styles.insightList}>
                    {improvements.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </Section>
          ) : null}

          {certifications.length ? (
            <Section id="certifications" title="Certifications">
              <ul className={styles.eduList}>
                {certifications.map((c, i) => (
                  <li key={`${c.name}-${i}`}>
                    <HrIcon name="shield-check" size={15} />
                    <div className={styles.certBody}>
                      <strong>
                        <Highlighted text={c.name} terms={terms} />
                      </strong>
                      {c.organization || c.meta ? (
                        <span>{[c.organization, c.meta].filter(Boolean).join(' · ')}</span>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}

          {languages.length ? (
            <Section id="languages" title="Languages">
              <ul className={styles.panelSkills} aria-label="Languages">
                {languages.map((l) => (
                  <li key={l} className={styles.skillChip}>
                    {l}
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
        </aside>
      </div>
    </div>
  )
}
