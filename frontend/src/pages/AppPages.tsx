import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { fadeUp, staggerContainer } from '../motion/variants'
import {
  addNotification,

  getApplications,
  getInterviewResult,
  type Application,
  type InterviewResult,
  getProfile,
  getUser,
  accountDisplayName,
  resolveCandidateName,
  markNotificationsReadWhere,
  rankPostedJobs,
  resolveInterviewOverall,
  saveApplications,
  profileKey,
  interviewResultKey,
  getAccountPrefs,
  saveAccountPrefs,

} from '../lib/store'
import { pullInterviewFromApi, pullProfileFromApi, syncSessionFromApi } from '../lib/apiSync'
import { sanitizeSkillsList } from '../lib/interviewSessionPayload'
import { parseResumeFile } from '../lib/resumeParser'
import { replaceResumeViaApi } from '../lib/replaceResumeApi'
import { deriveCompanyTitle, deriveHighestEducation } from '../lib/profileDefaults'
import {
  missingProfileFields,
  profileCheckHref,
  profileCompletionPercent,
} from '../lib/profileCompletion'
import { CareerIntelligenceDashboard } from '../components/CareerIntelligenceDashboard'
import { downloadScorecardPdf } from '../lib/printScorecard'
import {
  goToCandidateDashboardAfterInterview,
  PENDING_REPORT_UPLOAD_KEY,
  type PostInterviewReportState,
} from '../lib/completeOnboardingAfterInterview'
import { uploadInterviewReportPdfToS3, waitForStoredReportPdf } from '../lib/interviewReportUpload'
import { apiListApplications, apiSaveProfile, apiWithdrawApplication } from '../lib/api'
import { ensureApiSession } from '../lib/apiSession'
import { applyToPublicJob, fetchOpenJobs, type VendorJob } from '../lib/vendorApi'
import { pruneStaleForYouNotifications, syncJobMatchNotifications } from '../lib/jobMatchNotifications'
import { buildApplyPath, slugifyCompany } from '../lib/jobLink'
import { resolvePublicJob } from '../lib/resolvePublicJob'
import { jobDescriptionBullets, parseJobDescriptionSections, pickSimilarJobs } from '../lib/jobText'
import {
  ANY,
  filterJobBoard,
  hasActiveJobFilters,
  isRemoteJob,
  jobLocationOptions,
  jobWorkMode,
  matchesDatePosted,
  readHiddenJobIds,
  readSavedJobIds,
  writeHiddenJobIds,
  writeSavedJobIds,
  type DatePostedFilter,
} from '../lib/jobBoardFilters'
import { HrIcon } from '../components/HrIcon'
import {
  accountDeletionRequestPath,
  downloadMyData,
  isVisibleToEmployers,
  profileVisibilityFor,
} from '../lib/candidatePrivacy'
import styles from './AppPages.module.css'
import { EXPERIENCE_RANGE_LABELS } from '../lib/resumeExperience'
import { formatPhoneForDisplay } from '../lib/phone'

export { DashboardPage } from './CandidateDashboard'

type ProfileWithExtras = {
  currentCompanyTitle?: string | null
  highestEducation?: string | null
  contactPhone?: string | null
  workExperiences?: Parameters<typeof deriveCompanyTitle>[0]
  education?: Parameters<typeof deriveHighestEducation>[0]
  currentLocation?: string | null
} | null | undefined

function shownCompanyTitle(profile: ProfileWithExtras): string {
  const saved = String(profile?.currentCompanyTitle || '').trim()
  return saved || deriveCompanyTitle(profile?.workExperiences)
}

function shownEducation(profile: ProfileWithExtras): string {
  const saved = String(profile?.highestEducation || '').trim()
  return saved || deriveHighestEducation(profile?.education)
}

function shownContact(profile: ProfileWithExtras, user: { phone?: string | null } | null | undefined) {
  return {
    city: profile?.currentLocation || '',
    companyTitle: shownCompanyTitle(profile),
    highestEducation: shownEducation(profile),
    phone: user?.phone || profile?.contactPhone || '',
  }
}

/** Dates use one format across candidate pages: "18 Nov 2026". */
function formatProfileDate(value?: string) {
  const date = value ? new Date(value) : null
  return date && Number.isFinite(date.getTime())
    ? date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : null
}

/** Full scorecard + PDF download (`/dashboard/report`). */
export function InterviewReportPage() {
  const user = getUser()
  const [interview, setInterview] = useState<InterviewResult | null>(() => getInterviewResult())
  const [profile, setProfile] = useState(() => getProfile())
  const [reportLoading, setReportLoading] = useState(true)
  // The candidate's name on the report always comes from the resume (signup name only without a resume name).
  const reportName = resolveCandidateName(profile, user)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      setReportLoading(true)
      await syncSessionFromApi()
      const [remoteInterview, remoteProfile] = await Promise.all([
        pullInterviewFromApi(),
        pullProfileFromApi(),
      ])
      if (cancelled) return
      setInterview(remoteInterview ?? getInterviewResult())
      setProfile(remoteProfile ?? getProfile())
      setReportLoading(false)
    })()
    return () => {
      cancelled = true
    }
  }, [user?.email])
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const reportState = (location.state as PostInterviewReportState | null) ?? null
  const fromInterview = Boolean(reportState?.fromInterview)
  const autoContinueDashboard = Boolean(reportState?.autoContinueDashboard)
  const [autoDownloadDone, setAutoDownloadDone] = useState(false)
  const [dashboardCountdown, setDashboardCountdown] = useState<number | null>(null)

  useEffect(() => {
    if (!interview || autoDownloadDone) return
    if (searchParams.get('download') !== '1') return
    setAutoDownloadDone(true)
    void downloadScorecardPdf(reportName).catch(() => {
      /* user can click Download report on the page */
    })
  }, [interview, autoDownloadDone, searchParams, reportName])

  useEffect(() => {
    if (sessionStorage.getItem(PENDING_REPORT_UPLOAD_KEY) !== '1') return
    const sessionId = sessionStorage.getItem('hireright.lastInterviewSessionId')
    if (!sessionId || !getInterviewResult()) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      void (async () => {
        const ready = await waitForStoredReportPdf(sessionId)
        if (!ready && !cancelled) {
          await uploadInterviewReportPdfToS3(sessionId)
        }
      })().finally(() => {
        if (!cancelled) sessionStorage.removeItem(PENDING_REPORT_UPLOAD_KEY)
      })
    }, 900)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [])

  useEffect(() => {
    if (!fromInterview || !autoContinueDashboard || !interview) return
    let seconds = 6
    setDashboardCountdown(seconds)
    const tick = window.setInterval(() => {
      seconds -= 1
      setDashboardCountdown(seconds)
      if (seconds <= 0) {
        window.clearInterval(tick)
        goToCandidateDashboardAfterInterview(navigate)
      }
    }, 1000)
    return () => window.clearInterval(tick)
  }, [fromInterview, autoContinueDashboard, interview, navigate])

  if (user?.role === 'employer') {
    return <Navigate to="/employer/dashboard" replace />
  }

  if (reportLoading) {
    return (
      <div className={styles.page}>
        <div className={styles.shell}>
          <main className={styles.main} aria-busy="true">
            <p className="ds-sr-only" role="status">
              Loading your interview report…
            </p>
            <div className={styles.skeletonStack} aria-hidden="true">
              <span className={`ds-skeleton ${styles.skeletonTitle}`} />
              <span className={`ds-skeleton ${styles.skeletonBlock}`} />
              <span className={`ds-skeleton ${styles.skeletonBlock}`} />
            </div>
          </main>
        </div>
      </div>
    )
  }

  if (!interview) {
    return (
      <div className={styles.page}>
        <div className={styles.shell}>
          <main className={styles.main}>
            <header className={styles.head}>
              <div>
                <h1>Interview report</h1>
              </div>
            </header>
            <div className="ds-empty">
              <span className="ds-empty__icon" aria-hidden="true">
                <HrIcon name="chart" size={20} />
              </span>
              <p className="ds-empty__title">No report yet</p>
              <p className="ds-empty__body">Complete your AI interview first to generate a career report.</p>
              <div className="ds-empty__actions">
                <Link to="/interview" className="ds-btn ds-btn--primary">
                  Start interview
                </Link>
              </div>
            </div>
          </main>
        </div>
      </div>
    )
  }

  return (
    <div className={styles.page}>
      <div className={styles.shell}>
        <main className={styles.main}>
          {fromInterview ? (
            <div className={`ds-alert ds-alert--info ${styles.reportNotice}`} role="status">
              <div className={styles.reportNoticeBody}>
                <p>
                  {autoContinueDashboard
                    ? 'Your interview is complete. Review your report. We’ll open your dashboard shortly.'
                    : 'Your interview is complete. Review your report below, then continue to your dashboard.'}
                </p>
                {autoContinueDashboard && dashboardCountdown != null && dashboardCountdown > 0 && (
                  <p className={styles.reportNoticeMeta}>
                    Opening your dashboard in {dashboardCountdown}s…
                  </p>
                )}
              </div>
              {autoContinueDashboard && dashboardCountdown != null && dashboardCountdown > 0 && (
                <button
                  type="button"
                  className="ds-btn ds-btn--secondary ds-btn--sm"
                  onClick={() => goToCandidateDashboardAfterInterview(navigate)}
                >
                  Go now
                </button>
              )}
            </div>
          ) : (
            <p className={styles.reportBack}>
              <Link to="/dashboard" className="ds-btn ds-btn--ghost ds-btn--sm">
                Back to dashboard
              </Link>
            </p>
          )}
          <CareerIntelligenceDashboard
            result={interview}
            candidateName={reportName}
            candidateRole={profile?.currentRole || interview.role}
            candidateExperience={profile?.totalExperience || interview.level}
            skills={profile?.skills ?? []}
            interviewSessionId={
              interview.sessionId ||
              (typeof sessionStorage !== 'undefined'
                ? sessionStorage.getItem('hireright.lastInterviewSessionId')
                : null)
            }
            onRetake={() => navigate('/interview')}
            onContinue={() => goToCandidateDashboardAfterInterview(navigate)}
          />
        </main>
      </div>
    </div>
  )
}

interface JobMatchRole {
  id: string
  logo: string
  logoColor: string
  logoBg: string
  title: string
  company: string
  location: string
  mode: string
  salary: string
  experience: string
  jobType: string
  badge: string
  badgeType: 'topPick' | 'new' | 'open'
  matchedSkills: string[]
  gapSkills: string[]
  posted: string
  applicants: string
  match: number
  minScore: number
  breakdown: {
    interviewFit: number
    resumeFit: number
    skillsFit: number
    experienceFit: number
  }
  youHave: string[]
  closeGap: string[]
  about: string
  bullets: string[]
  shareableCode?: string
  companySlug?: string
  postedAt?: string
  skillTags: string[]
}

function formatPostedAgo(iso?: string) {
  if (!iso) return 'Posted recently'
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return 'Posted recently'
  const sameYear = date.getFullYear() === new Date().getFullYear()
  return `Posted ${date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  })}`
}

function companyLogoStyle(name: string) {
  let hash = 0
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash)
  const hues = [245, 210, 165, 200, 280, 320]
  const hue = hues[Math.abs(hash) % hues.length]
  return {
    bg: `hsl(${hue} 55% 94%)`,
    color: `hsl(${hue} 45% 38%)`,
  }
}

export function JobsPage() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const highlightJobId = searchParams.get('job')
  const [toast, setToast] = useState('')
  const [searchTerm, setSearchTerm] = useState('')
  const [locationFilter, setLocationFilter] = useState('Any')
  const [workModeFilter, setWorkModeFilter] = useState('Any')
  const [datePostedFilter, setDatePostedFilter] = useState<DatePostedFilter>('all')
  const [experienceFilter, setExperienceFilter] = useState('Any')
  const [skillFilter, setSkillFilter] = useState('Any')
  const [sortBy, setSortBy] = useState('Best match')
  const [pageSize, setPageSize] = useState(10)
  const [currentPage, setCurrentPage] = useState(1)
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false)
  const [showAllSkillFilters, setShowAllSkillFilters] = useState(false)
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    date: true,
    mode: true,
    experience: true,
    skills: true,
  })
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null)
  const [fullJobsById, setFullJobsById] = useState<Record<string, VendorJob>>({})
  const [copiedJobLink, setCopiedJobLink] = useState(false)
  const [jobScope, setJobScope] = useState<'matched' | 'all'>('matched')
  const [jobsListMeta, setJobsListMeta] = useState<{
    totalOpen?: number
    candidateRoleHints?: string[]
    personalized?: boolean
    message?: string
  }>({})
  const candidateEmail = getUser()?.email
  const [savedJobIds, setSavedJobIds] = useState<Set<string>>(() => readSavedJobIds(candidateEmail))
  const [hiddenJobIds, setHiddenJobIds] = useState<Set<string>>(() => readHiddenJobIds(candidateEmail))
  const [applyingJobId, setApplyingJobId] = useState<string | null>(null)
  const applyInFlight = useRef(false)
  // Jobs already applied to (from the synced application list): the card shows "Applied" instead of a second apply.
  const [appliedJobIds, setAppliedJobIds] = useState<Set<string>>(
    () => new Set(getApplications().map((a) => a.jobId).filter((id): id is string => Boolean(id))),
  )
  const [interview, setInterview] = useState<InterviewResult | null>(() => getInterviewResult())

  const interviewOverall = resolveInterviewOverall(interview)
  const candidateScoreLabel =
    interviewOverall !== null ? String(interviewOverall) : 'not completed yet'
  const unlocked = interviewOverall !== null

  const [employerJobs, setEmployerJobs] = useState<JobMatchRole[]>([])
  const [jobsBoardState, setJobsBoardState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [jobsBoardError, setJobsBoardError] = useState('')

  useEffect(() => {
    let cancelled = false
    void (async () => {
      setJobsBoardState('loading')
      setJobsBoardError('')
      try {
        const pulled = await pullInterviewFromApi()
        if (!cancelled) setInterview(pulled ?? getInterviewResult())

        const sessionOk = await ensureApiSession()
        if (!sessionOk) {
          if (!cancelled) {
            setJobsBoardState('error')
            setJobsBoardError('Sign in as a candidate to see employer-posted roles.')
            setEmployerJobs([])
          }
          return
        }
        await pullProfileFromApi()
        void apiListApplications()
          .then((apps) => {
            if (cancelled) return
            saveApplications(apps)
            setAppliedJobIds(new Set(apps.map((a) => a.jobId).filter((id): id is string => Boolean(id))))
          })
          .catch(() => {
            /* the Applied badge falls back to the cached list */
          })
        const [listRes, forYouRes] = await Promise.all([
          fetchOpenJobs({ summary: true, scope: jobScope }),
          fetchOpenJobs({ summary: true, scope: 'matched', limit: 100, background: true }),
        ])
        if (cancelled) return
        setJobsListMeta({
          totalOpen: listRes.totalOpen ?? listRes.total,
          candidateRoleHints: listRes.candidateRoleHints,
          personalized: listRes.personalized,
          message: listRes.message,
        })
        const rawJobs = listRes.jobs ?? []
        const forYouJobs = forYouRes.jobs ?? []
        pruneStaleForYouNotifications(forYouJobs.map((j) => j.id))
        syncJobMatchNotifications(forYouJobs.map((j) => ({ id: j.id, title: j.title, company: j.company })))
        if (rawJobs.length === 0) {
          setEmployerJobs([])
          setJobsBoardState('ready')
          return
        }
        const ranked = rankPostedJobs(rawJobs)
        const mapped: JobMatchRole[] = ranked.map((j, idx) => {
          const raw = rawJobs.find((rj) => rj.id === j.id)
          const cleaned = sanitizeSkillsList(raw?.requiredSkills ?? [])
          const reqSkills = cleaned.length ? cleaned : ['Skills in job description']
          const logoStyle = companyLogoStyle(j.company)
          const jd = raw?.jobDescription || j.jobDescription || ''
          const aboutText = jd.slice(0, 600)
          const jdBullets = jobDescriptionBullets(jd, aboutText)
          return {
            id: j.id || `emp-${idx}`,
            logo: j.company.slice(0, 2).toUpperCase(),
            logoColor: logoStyle.color,
            logoBg: logoStyle.bg,
            title: j.title,
            company: j.company,
            location: j.location || 'Remote',
            mode: jobWorkMode(j.location),
            salary: 'Employer listed',
            experience: j.experienceLevel || raw?.experienceLevel || 'See job description',
            jobType: 'Full-time',
            badge: idx === 0 ? 'Top pick' : 'New',
            badgeType: idx === 0 ? 'topPick' : 'new',
            matchedSkills: reqSkills.slice(0, 2),
            gapSkills: reqSkills.slice(2, 4),
            posted: formatPostedAgo(raw?.createdAt),
            postedAt: raw?.createdAt,
            skillTags: reqSkills.slice(0, 10),
            applicants: 'Apply with your resume',
            match: j.match || 85,
            minScore: 70,
            breakdown: {
              interviewFit: Math.min(95, (j.match || 85) + 2),
              resumeFit: Math.min(95, (j.match || 85) - 1),
              skillsFit: Math.min(95, (j.match || 85) + 3),
              experienceFit: Math.min(95, (j.match || 85)),
            },
            youHave: reqSkills.slice(0, 3),
            closeGap: reqSkills.slice(3, 5),
            about: aboutText || 'Role posted by an employer on FynTalent.',
            bullets:
              jdBullets.length > 0 || aboutText
                ? jdBullets
                : ['Review the full description on the apply form.', 'Submit your resume to check how well it matches.'],
            shareableCode: j.shareableCode || raw?.shareableCode,
            companySlug: j.companySlug || raw?.companySlug,
          }
        })
        setEmployerJobs(mapped)
        setJobsBoardState('ready')
      } catch {
        if (!cancelled) {
          setJobsBoardState('error')
          setJobsBoardError('We could not load job openings. Please try again in a moment.')
          setEmployerJobs([])
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [jobScope])

  useEffect(() => {
    if (!highlightJobId) {
      setSelectedJobId(null)
      return
    }
    if (employerJobs.some((j) => j.id === highlightJobId)) {
      setSelectedJobId(highlightJobId)
    }
  }, [highlightJobId, employerJobs])

  const allRoles = useMemo(() => employerJobs, [employerJobs])

  // Filter and sort (the visible filters apply in both scopes; "For you" itself is decided by the server)
  const activeFilters = useMemo(
    () => ({
      search: searchTerm,
      location: locationFilter,
      mode: workModeFilter,
      datePosted: datePostedFilter,
      experience: experienceFilter,
      skill: skillFilter,
    }),
    [searchTerm, locationFilter, workModeFilter, datePostedFilter, experienceFilter, skillFilter],
  )
  const filtersActive = hasActiveJobFilters(activeFilters)
  const locationOptions = useMemo(() => jobLocationOptions(allRoles), [allRoles])
  const visiblePool = useMemo(() => allRoles.filter((j) => !hiddenJobIds.has(j.id)), [allRoles, hiddenJobIds])

  const dateFacetCounts = useMemo(() => {
    const counts: Record<DatePostedFilter, number> = { all: visiblePool.length, '24h': 0, '7d': 0, '14d': 0, '30d': 0 }
    const now = Date.now()
    for (const j of visiblePool) {
      if (matchesDatePosted(j.postedAt, '24h', now)) counts['24h'] += 1
      if (matchesDatePosted(j.postedAt, '7d', now)) counts['7d'] += 1
      if (matchesDatePosted(j.postedAt, '14d', now)) counts['14d'] += 1
      if (matchesDatePosted(j.postedAt, '30d', now)) counts['30d'] += 1
    }
    return counts
  }, [visiblePool])

  const modeFacetCounts = useMemo(() => {
    let remote = 0
    let onsite = 0
    for (const j of visiblePool) {
      if (isRemoteJob(j)) remote += 1
      else onsite += 1
    }
    return { all: visiblePool.length, remote, onsite }
  }, [visiblePool])

  const experienceFacets = useMemo(() => {
    const map = new Map<string, number>()
    for (const j of visiblePool) {
      const exp = String(j.experience || '').trim()
      if (!exp || exp === 'See job description') continue
      map.set(exp, (map.get(exp) || 0) + 1)
    }
    return [...map.entries()].map(([label, count]) => ({ label, count }))
  }, [visiblePool])

  const skillFacets = useMemo(() => {
    const map = new Map<string, { label: string; count: number }>()
    for (const j of visiblePool) {
      const seenInJob = new Set<string>()
      for (const s of j.skillTags) {
        const clean = s.trim()
        if (!clean || clean === 'Skills in job description') continue
        const key = clean.toLowerCase()
        if (seenInJob.has(key)) continue
        seenInJob.add(key)
        const prev = map.get(key)
        map.set(key, { label: prev?.label || clean, count: (prev?.count || 0) + 1 })
      }
    }
    return [...map.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
  }, [visiblePool])

  const filteredRoles = useMemo(
    () => filterJobBoard(allRoles, activeFilters, hiddenJobIds),
    [allRoles, activeFilters, hiddenJobIds],
  )

  const sortedRoles = useMemo(() => {
    const list = [...filteredRoles]
    if (sortBy === 'Most recent') {
      list.sort((a, b) => {
        const ta = new Date(a.postedAt || 0).getTime()
        const tb = new Date(b.postedAt || 0).getTime()
        return tb - ta
      })
    } else {
      list.sort((a, b) => b.match - a.match)
    }
    return list
  }, [filteredRoles, sortBy])

  const totalPages = Math.max(1, Math.ceil(sortedRoles.length / pageSize))
  const safePage = Math.min(currentPage, totalPages)
  const pageStart = (safePage - 1) * pageSize
  const visibleRoles = useMemo(
    () => sortedRoles.slice(pageStart, pageStart + pageSize),
    [sortedRoles, pageStart, pageSize],
  )

  useEffect(() => {
    setCurrentPage(1)
  }, [searchTerm, locationFilter, workModeFilter, datePostedFilter, experienceFilter, skillFilter, jobScope, sortBy, pageSize])

  function clearAllJobFilters() {
    setSearchTerm('')
    setLocationFilter(ANY)
    setWorkModeFilter(ANY)
    setDatePostedFilter('all')
    setExperienceFilter(ANY)
    setSkillFilter(ANY)
  }

  function toggleFilterGroup(key: string) {
    setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  const selectedJob = useMemo(() => {
    if (!selectedJobId) return null
    return sortedRoles.find((j) => j.id === selectedJobId) || null
  }, [sortedRoles, selectedJobId])

  useEffect(() => {
    if (selectedJobId && !sortedRoles.some((j) => j.id === selectedJobId)) {
      setSelectedJobId(null)
    }
  }, [sortedRoles, selectedJobId])

  function buildResumeTextForApply() {
      const user = getUser()
      const profile = getProfile()
    const fromResume = profile?.resumeText?.trim() || ''
    if (fromResume.length >= 30) return fromResume.slice(0, 100_000)
    const parts = [
      `Candidate: ${resolveCandidateName(profile, user)}`,
      profile?.currentRole ? `Role: ${profile.currentRole}` : '',
      profile?.totalExperience ? `Experience: ${profile.totalExperience}` : '',
      profile?.experienceSummary || profile?.whoAreYou || '',
      profile?.keyStrengths ? `Strengths: ${profile.keyStrengths}` : '',
      profile?.skills?.length ? `Skills: ${profile.skills.join(', ')}` : '',
      interviewOverall !== null
        ? `AI interview score: ${interviewOverall}% (${interview?.role || 'Interview'})`
        : '',
    ].filter(Boolean)
    return parts.join('\n').slice(0, 100_000)
  }

  async function handleApply(job: JobMatchRole) {
    if (applyInFlight.current || appliedJobIds.has(job.id)) return
    applyInFlight.current = true
    setApplyingJobId(job.id)
    try {
      await applyToJob(job)
    } finally {
      applyInFlight.current = false
      setApplyingJobId(null)
    }
  }

  async function applyToJob(job: JobMatchRole) {
    if (!job.shareableCode) {
      setToast('This role is missing an apply link. Ask the employer to re-share the job.')
      window.setTimeout(() => setToast(''), 6000)
      return
    }
    const sessionOk = await ensureApiSession()
    if (!sessionOk) {
      navigate('/login', { state: { from: '/jobs' } })
      return
    }
    const user = getUser()
    const profile = getProfile()
    const resumeText = buildResumeTextForApply()
    const latestInterview = (await pullInterviewFromApi()) ?? getInterviewResult()
    setInterview(latestInterview)
    const overall = resolveInterviewOverall(latestInterview)
    if (overall === null) {
      setToast('Complete an AI interview before applying with your report.')
      window.setTimeout(() => setToast(''), 6000)
      return
    }
    if (resumeText.trim().length < 30) {
      setToast('Complete your profile or upload a resume before applying with your report.')
      window.setTimeout(() => setToast(''), 6000)
      return
    }
    try {
        await applyToPublicJob(
          job.shareableCode,
          {
          candidateName: resolveCandidateName(profile, user),
            candidateEmail: user?.email || '',
          candidatePhone: user?.phone || '',
          candidateRole: profile?.currentRole || interview?.role || '',
          experienceYears: profile?.totalExperience || interview?.level || '',
          resumeText,
          resumeName: profile?.resumeName || 'FynTalent profile',
          attachInterviewReport: true,
          match: job.match,
          source: 'job_board',
        },
        job.companySlug || slugifyCompany(job.company),
      )
      const synced = await apiListApplications()
      saveApplications(synced)
      setAppliedJobIds((prev) => new Set([...prev, job.id, ...synced.map((a) => a.jobId).filter((id): id is string => Boolean(id))]))
      addNotification({
        kind: 'application',
        title: `Applied to ${job.title}`,
        body: `${job.company} received your application and AI score.`,
        href: '/applications',
      })
      setToast(`Applied to ${job.title}. Your report was sent to the employer.`)
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Could not submit your application.')
    } finally {
      window.setTimeout(() => setToast(''), 4000)
    }
  }

  function handleSave(job: JobMatchRole) {
    const next = new Set(savedJobIds)
    if (next.has(job.id)) {
      next.delete(job.id)
      setToast(`Removed ${job.title} from saved roles.`)
    } else {
      next.add(job.id)
      setToast(`Saved ${job.title} to your bookmarked roles.`)
    }
    setSavedJobIds(next)
    writeSavedJobIds(candidateEmail, next)
    window.setTimeout(() => setToast(''), 2500)
  }

  function handleNotForMe(job: JobMatchRole) {
    const next = new Set(hiddenJobIds)
    next.add(job.id)
    setHiddenJobIds(next)
    writeHiddenJobIds(candidateEmail, next)
    setSelectedJobId(null)
    setToast(`Hidden "${job.title}". It will not show in your list again.`)
    window.setTimeout(() => setToast(''), 2500)
  }

  function showHiddenJobs() {
    const next = new Set<string>()
    setHiddenJobIds(next)
    writeHiddenJobIds(candidateEmail, next)
  }

  const formatCount = (n: number) => (n > 0 && n < 10 ? `0${n}` : String(n))
  const rangeStart = sortedRoles.length ? pageStart + 1 : 0
  const rangeEnd = Math.min(pageStart + visibleRoles.length, sortedRoles.length)
  const jobsHeadline =
    jobsBoardState === 'loading'
      ? 'Loading roles…'
      : sortedRoles.length === 0
        ? 'No jobs found'
        : `Showing ${formatCount(rangeStart)} – ${formatCount(rangeEnd)} of ${sortedRoles.length} ${sortedRoles.length === 1 ? 'Job' : 'Jobs'}`

  const visibleSkillFacets = showAllSkillFilters ? skillFacets : skillFacets.slice(0, 6)
  const dateOptions: { key: DatePostedFilter; label: string }[] = [
    { key: '24h', label: 'Last 24 Hours' },
    { key: '7d', label: 'Last 7 Days' },
    { key: '14d', label: 'Last 14 Days' },
    { key: '30d', label: 'Last 30 Days' },
    { key: 'all', label: 'All' },
  ]
  useEffect(() => {
    if (!selectedJob?.shareableCode || fullJobsById[selectedJob.id]) return
    let cancelled = false
    void resolvePublicJob(selectedJob.shareableCode, selectedJob.companySlug).then(({ job }) => {
      if (!cancelled && job) {
        setFullJobsById((prev) => ({ ...prev, [selectedJob.id]: job }))
      }
    })
    return () => {
      cancelled = true
    }
  }, [selectedJob?.id, selectedJob?.shareableCode, selectedJob?.companySlug, fullJobsById])

  useEffect(() => {
    if (!copiedJobLink) return
    const t = window.setTimeout(() => setCopiedJobLink(false), 2000)
    return () => window.clearTimeout(t)
  }, [copiedJobLink])

  function openJobDetail(jobId: string) {
    setSelectedJobId(jobId)
    const next = new URLSearchParams(searchParams)
    next.set('job', jobId)
    setSearchParams(next)
    window.scrollTo?.({ top: 0, behavior: 'smooth' })
  }

  function closeJobDetail() {
    setSelectedJobId(null)
    if (searchParams.has('job')) {
      const next = new URLSearchParams(searchParams)
      next.delete('job')
      setSearchParams(next)
    }
    window.scrollTo?.({ top: 0, behavior: 'smooth' })
  }

  function primaryApplyAction(job: JobMatchRole) {
    if (unlocked) {
      void handleApply(job)
      return
    }
    if (job.shareableCode) {
      navigate(buildApplyPath(job.company, job.shareableCode))
      return
    }
    void handleApply(job)
  }

  async function copyJobShareUrl(job: JobMatchRole) {
    const path = job.shareableCode ? buildApplyPath(job.company, job.shareableCode) : `/jobs?job=${encodeURIComponent(job.id)}`
    const url = typeof window !== 'undefined' ? `${window.location.origin}${path}` : path
    try {
      await navigator.clipboard.writeText(url)
      setCopiedJobLink(true)
    } catch {
      setToast('Copy this job link from the address bar.')
      window.setTimeout(() => setToast(''), 2500)
    }
  }

  const pageNumbers = Array.from({ length: totalPages }, (_, i) => i + 1).filter(
    (p) => p === 1 || p === totalPages || Math.abs(p - safePage) <= 1,
  )

  if (selectedJob) {
    const fullRemote = fullJobsById[selectedJob.id]
    const fullJd = fullRemote?.jobDescription || selectedJob.about
    const fullSkills = sanitizeSkillsList(fullRemote?.requiredSkills ?? selectedJob.skillTags)
    const jdSections = parseJobDescriptionSections(fullJd, selectedJob.about)
    const detailLocation = selectedJob.mode ? `${selectedJob.mode} · ${selectedJob.location}` : selectedJob.location
    const detailApplied = appliedJobIds.has(selectedJob.id)
    const detailSaved = savedJobIds.has(selectedJob.id)
    const similarJobs = pickSimilarJobs(selectedJob, visiblePool, 4)
    const applyHref = selectedJob.shareableCode ? buildApplyPath(selectedJob.company, selectedJob.shareableCode) : ''

    return (
      <div className={styles.jobsBleed}>
        <div className={styles.jobDetailPage}>
          {/* ── Top warm header matching Job Detail reference ── */}
          <section className={styles.jobDetailHero}>
            <div className={styles.jobDetailHeroInner}>
              <div className={styles.jobDetailBackRow}>
                <button type="button" className={styles.jobDetailBackBtn} onClick={closeJobDetail}>
                  ← Back to Job List
                </button>
              </div>

              <div className={styles.jobDetailHeroCenter}>
                <p className={styles.jobDetailCompany}>{selectedJob.company}</p>
                <h1>{selectedJob.title}</h1>

                <div className={styles.jobDetailMetaRow}>
                  {selectedJob.salary && selectedJob.salary !== 'Employer listed' ? (
                    <span className={styles.jobMetaItem}>
                      <span className={styles.jobRupee} aria-hidden="true">
                        ₹
                      </span>
                      {selectedJob.salary}
                    </span>
                  ) : null}
                  <span className={styles.jobMetaItem}>
                    <HrIcon name="clock" size={15} />
                    {isRemoteJob(selectedJob) ? 'Remote · Full Time' : selectedJob.jobType}
                  </span>
                  <span className={styles.jobMetaItem}>
                    <HrIcon name="briefcase" size={15} />
                    {selectedJob.experience}
                  </span>
                  <span className={styles.jobMetaItem}>
                    <HrIcon name="map-pin" size={15} />
                    {selectedJob.location}
                  </span>
                  {unlocked ? (
                    <span className={styles.jobMetaItem}>
                      <HrIcon name="target" size={15} />
                      {`${selectedJob.match}% match`}
                    </span>
                  ) : null}
                </div>

                <div className={styles.jobDetailHeroCta}>
                  {detailApplied ? (
                    <Link to="/applications" className="ds-btn ds-btn--secondary">
                      Applied · View application
                    </Link>
                  ) : (
                    <button
                      type="button"
                      className={styles.jobDetailApplyBtn}
                      disabled={applyingJobId !== null}
                      aria-busy={applyingJobId === selectedJob.id}
                      onClick={() => primaryApplyAction(selectedJob)}
                    >
                      {applyingJobId === selectedJob.id ? (
                        <>
                          <span className="ds-spinner" aria-hidden="true" />
                          Applying…
                        </>
                      ) : unlocked ? (
                        <>
                          Apply Now <HrIcon name="arrow-up-right" size={15} />
                        </>
                      ) : (
                        <>
                          Take interview to apply <HrIcon name="arrow-up-right" size={15} />
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </section>

          <div className={styles.jobDetailContainer}>
            {toast ? (
              <div className="ds-toast" role="status">
                {toast}
              </div>
            ) : null}

            {/* ── Main 2-column Job Description + Sticky Company Card ── */}
            <div className={styles.jobDetailGrid}>
              <div className={styles.jobDetailMain}>
                <div className={styles.jobDetailHeadRow}>
                  <h2>Job descriptions</h2>
                  <button
                    type="button"
                    className={`${styles.jobDetailSaveBtn} ${detailSaved ? styles.jobSaveActive : ''}`}
                    aria-pressed={detailSaved}
                    onClick={() => handleSave(selectedJob)}
                  >
                    <HrIcon name="star" size={15} />
                    {detailSaved ? 'Saved job' : 'Save job'}
                  </button>
                </div>

                <div className={styles.jobDetailSections}>
                  {jdSections.map((sec, idx) => (
                    <section key={`${sec.title}-${idx}`} className={styles.jobDetailSec}>
                      <h3>{sec.title}</h3>
                      {sec.paragraphs.map((p, pIdx) => (
                        <p key={pIdx} className={styles.jobDetailPara}>
                          {p}
                        </p>
                      ))}
                      {sec.bullets.length > 0 ? (
                        <ul className={styles.jobDetailBullets}>
                          {sec.bullets.map((b, bIdx) => (
                            <li key={bIdx}>{b}</li>
                          ))}
                        </ul>
                      ) : null}
                    </section>
                  ))}

                  {fullSkills.length > 0 ? (
                    <section className={styles.jobDetailSec}>
                      <h3>Required skills</h3>
                      <div className={styles.jobTagRow}>
                        {fullSkills.map((tag) => (
                          <span key={tag} className={styles.jobSkillChip}>
                            {tag}
                          </span>
                        ))}
                      </div>
                    </section>
                  ) : null}
                </div>

                <div className={styles.jobDetailBottomBar}>
                  <div className={styles.jobDetailBottomActions}>
                    {detailApplied ? (
                      <Link to="/applications" className="ds-btn ds-btn--secondary">
                        Applied · View application
                      </Link>
                    ) : (
                      <button
                        type="button"
                        className={styles.jobDetailApplyBtn}
                        disabled={applyingJobId !== null}
                        aria-busy={applyingJobId === selectedJob.id}
                        onClick={() => primaryApplyAction(selectedJob)}
                      >
                        {applyingJobId === selectedJob.id ? (
                          <>
                            <span className="ds-spinner" aria-hidden="true" />
                            Applying…
                          </>
                        ) : unlocked ? (
                          <>
                            Apply Now <HrIcon name="arrow-up-right" size={15} />
                          </>
                        ) : (
                          <>
                            Take interview to apply <HrIcon name="arrow-up-right" size={15} />
                          </>
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      className="ds-btn ds-btn--secondary"
                      onClick={() => handleNotForMe(selectedJob)}
                    >
                      Not for me
                    </button>
                  </div>

                  <button
                    type="button"
                    className={styles.jobShareBtn}
                    onClick={() => void copyJobShareUrl(selectedJob)}
                    aria-label="Copy job link"
                  >
                    <HrIcon name={copiedJobLink ? 'check' : 'link'} size={15} />
                    <span>{copiedJobLink ? 'Link copied' : 'Copy link'}</span>
                  </button>
                </div>
              </div>

              <aside className={styles.jobDetailSide} aria-label="Company and job details">
                <div className={styles.jobSideCard}>
                  <span
                    className={styles.jobSideLogo}
                    style={{ background: selectedJob.logoBg, color: selectedJob.logoColor }}
                    aria-hidden="true"
                  >
                    {selectedJob.logo}
                  </span>
                  <h3 className={styles.jobSideCompany}>{selectedJob.company}</h3>

                  <dl className={styles.jobSideFacts}>
                    <div>
                      <dt>Location:</dt>
                      <dd>{detailLocation}</dd>
                    </div>
                    <div>
                      <dt>Experience:</dt>
                      <dd>{selectedJob.experience}</dd>
                    </div>
                    <div>
                      <dt>Job Posted:</dt>
                      <dd>{selectedJob.posted}</dd>
                    </div>
                    {unlocked ? (
                      <div>
                        <dt>Profile Match:</dt>
                        <dd>{selectedJob.match}%</dd>
                      </div>
                    ) : null}
                    {applyHref ? (
                      <div>
                        <dt>Direct Link:</dt>
                        <dd>
                          <Link to={applyHref}>Open application page</Link>
                        </dd>
                      </div>
                    ) : null}
                  </dl>
                </div>
              </aside>
            </div>

            {/* ── Similar Jobs stacked list matching reference ── */}
            {similarJobs.length > 0 ? (
              <section className={styles.similarJobsSection} aria-labelledby="similar-jobs-heading">
                <h2 id="similar-jobs-heading">Similar Jobs</h2>
                <div className={styles.similarJobsList}>
                  {similarJobs.map((sim) => {
                    const simApplied = appliedJobIds.has(sim.id)
                    const simLocation = sim.mode ? `${sim.mode} · ${sim.location}` : sim.location
                    return (
                      <article key={sim.id} className={styles.similarJobCard}>
                        <div className={styles.similarJobTop}>
                          <div className={styles.similarJobHead}>
                            <span className={styles.similarJobCompany}>{sim.company}</span>
                            <h3>{sim.title}</h3>
                            <div className={styles.jobRowMeta}>
                              <span className={styles.jobMetaItem}>
                                <HrIcon name="briefcase" size={14} />
                                {sim.experience}
                              </span>
                              <span className={styles.jobMetaItem}>
                                <HrIcon name="map-pin" size={14} />
                                {simLocation}
                              </span>
                              {unlocked ? (
                                <span className={styles.jobMetaItem}>
                                  <HrIcon name="target" size={14} />
                                  {`${sim.match}% match`}
                                </span>
                              ) : null}
                            </div>
                          </div>

                          <div className={styles.similarJobBrandCol}>
                            <span
                              className={styles.similarJobLogo}
                              style={{ background: sim.logoBg, color: sim.logoColor }}
                              aria-hidden="true"
                            >
                              {sim.logo}
                            </span>
                            <span className={styles.jobPostedSmall}>{sim.posted}</span>
                          </div>
                        </div>

                        <div className={styles.similarJobFoot}>
                          <div className={styles.similarJobBtns}>
                            <button
                              type="button"
                              className="ds-btn ds-btn--secondary ds-btn--sm"
                              onClick={() => openJobDetail(sim.id)}
                            >
                              View Job
                            </button>
                            {simApplied ? (
                              <Link to="/applications" className="ds-btn ds-btn--ghost ds-btn--sm">
                                Applied
                              </Link>
                            ) : (
                              <button
                                type="button"
                                className={styles.similarApplyBtn}
                                disabled={applyingJobId !== null}
                                onClick={() => primaryApplyAction(sim)}
                              >
                                {unlocked ? 'Apply Job' : 'Start Interview'}
                              </button>
                            )}
                          </div>
                          <span className={styles.similarJobMetaRight}>
                            {[isRemoteJob(sim) ? 'Remote' : sim.jobType, simApplied ? 'Applied' : '']
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </div>
                      </article>
                    )
                  })}
                </div>

                <div className={styles.similarViewMoreWrap}>
                  <button type="button" className="ds-btn ds-btn--secondary" onClick={closeJobDetail}>
                    View more jobs
                  </button>
                </div>
              </section>
            ) : null}
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className={styles.jobsBleed}>
      <div className={styles.jobsPage}>
        {/* ── Full-bleed hero banner matching Job Listing reference ── */}
        <section className={styles.jobsHero}>
          <div className={styles.jobsHeroInner}>
            <h1>Job Listings</h1>
            <p className={styles.jobsBreadcrumb}>
              <Link to="/dashboard">Home</Link>
              <span aria-hidden="true">·</span>
              <span>Jobs</span>
              <span aria-hidden="true">·</span>
              <strong>{jobScope === 'matched' ? 'For You' : 'All Open Roles'}</strong>
            </p>
          </div>
        </section>

        {/* ── Floating search bar overlapping hero bottom ── */}
        <div className={styles.jobsContainer}>
          <motion.form
            className={styles.jobsFloatSearch}
            variants={fadeUp}
            initial="hidden"
            animate="show"
            onSubmit={(e) => {
              e.preventDefault()
              document.getElementById('jobs-results-top')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }}
          >
            <div className={styles.jobsFloatField}>
              <HrIcon name="search" size={16} className={styles.jobsSearchIcon} />
              <input
                type="search"
                className={styles.jobsSearchInput}
                placeholder="Search keywords (title, company, skill)…"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                aria-label="Search jobs"
              />
            </div>

            <div className={styles.jobsFloatSelectWrap}>
              <select
                className={styles.select}
                value={jobScope}
                onChange={(e) => setJobScope(e.target.value as 'matched' | 'all')}
                aria-label="Which jobs to show"
              >
                <option value="matched">For you (Recommended)</option>
                <option value="all">
                  All jobs{jobsListMeta.totalOpen != null ? ` (${jobsListMeta.totalOpen})` : ''}
                </option>
              </select>
            </div>

            <div className={styles.jobsFloatLocWrap}>
              <HrIcon name="map-pin" size={15} className={styles.jobsLocIcon} />
              <select
                className={`${styles.select} ${styles.jobsLocSelect}`}
                value={locationFilter}
                onChange={(e) => setLocationFilter(e.target.value)}
                aria-label="Location"
              >
                <option value={ANY}>All locations</option>
                {locationOptions.map((loc) => (
                  <option key={loc} value={loc}>
                    {loc}
                  </option>
                ))}
              </select>
            </div>

            <button type="submit" className={styles.jobsFindBtn}>
              Find Job
            </button>
          </motion.form>

          {/* ── 2-column workspace: left filter cards + right job listings ── */}
          <div className={styles.jobsWorkspace}>
            <aside
              className={`${styles.jobsSidebar} ${mobileFiltersOpen ? styles.jobsSidebarOpen : ''}`}
              aria-label="Job filters"
            >
              <div className={styles.jobsSidebarTopMobile}>
                <strong>Filters</strong>
                <button
                  type="button"
                  className="ds-btn ds-btn--ghost ds-btn--sm"
                  onClick={() => setMobileFiltersOpen(false)}
                >
                  Done
                </button>
              </div>

              {filtersActive ? (
                <div className={styles.jobsClearRow}>
                  <span>Active filters</span>
                  <button type="button" className={styles.jobsTextBtn} onClick={clearAllJobFilters}>
                    Clear all
                  </button>
                </div>
              ) : null}

              {/* Date Posted */}
              <div className={styles.jobsFilterCard}>
                <button
                  type="button"
                  className={styles.jobsFilterHead}
                  aria-expanded={openGroups.date}
                  onClick={() => toggleFilterGroup('date')}
                >
                  <span>Date Posted</span>
                  <span aria-hidden="true">{openGroups.date ? '–' : '+'}</span>
                </button>
                {openGroups.date ? (
                  <ul className={styles.jobsRadioList}>
                    {dateOptions.map((opt) => (
                      <li key={opt.key}>
                        <label className={styles.jobsRadioRow}>
                          <input
                            type="radio"
                            name="date-posted"
                            checked={datePostedFilter === opt.key}
                            onChange={() => setDatePostedFilter(opt.key)}
                          />
                          <span className={styles.jobsRadioLabel}>{opt.label}</span>
                          <span className={styles.jobsFacetCount}>({formatCount(dateFacetCounts[opt.key])})</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>

              {/* Work Mode */}
              <div className={styles.jobsFilterCard}>
                <button
                  type="button"
                  className={styles.jobsFilterHead}
                  aria-expanded={openGroups.mode}
                  onClick={() => toggleFilterGroup('mode')}
                >
                  <span>Work Mode</span>
                  <span aria-hidden="true">{openGroups.mode ? '–' : '+'}</span>
                </button>
                {openGroups.mode ? (
                  <ul className={styles.jobsRadioList}>
                    {[
                      { value: ANY, label: 'All Modes', count: modeFacetCounts.all },
                      { value: 'Remote', label: 'Remote Only', count: modeFacetCounts.remote },
                      { value: 'onsite', label: 'On-site / Office', count: modeFacetCounts.onsite },
                    ].map((opt) => (
                      <li key={opt.value}>
                        <label className={styles.jobsRadioRow}>
                          <input
                            type="radio"
                            name="work-mode"
                            checked={workModeFilter === opt.value}
                            onChange={() => setWorkModeFilter(opt.value)}
                          />
                          <span className={styles.jobsRadioLabel}>{opt.label}</span>
                          <span className={styles.jobsFacetCount}>({formatCount(opt.count)})</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>

              {/* Experience Level */}
              {experienceFacets.length > 0 ? (
                <div className={styles.jobsFilterCard}>
                  <button
                    type="button"
                    className={styles.jobsFilterHead}
                    aria-expanded={openGroups.experience}
                    onClick={() => toggleFilterGroup('experience')}
                  >
                    <span>Experience</span>
                    <span aria-hidden="true">{openGroups.experience ? '–' : '+'}</span>
                  </button>
                  {openGroups.experience ? (
                    <ul className={styles.jobsRadioList}>
                      <li>
                        <label className={styles.jobsRadioRow}>
                          <input
                            type="radio"
                            name="job-experience"
                            checked={experienceFilter === ANY}
                            onChange={() => setExperienceFilter(ANY)}
                          />
                          <span className={styles.jobsRadioLabel}>Any Experience</span>
                          <span className={styles.jobsFacetCount}>({formatCount(visiblePool.length)})</span>
                        </label>
                      </li>
                      {experienceFacets.map((f) => (
                        <li key={f.label}>
                          <label className={styles.jobsRadioRow}>
                            <input
                              type="radio"
                              name="job-experience"
                              checked={experienceFilter === f.label}
                              onChange={() => setExperienceFilter(f.label)}
                            />
                            <span className={styles.jobsRadioLabel}>{f.label}</span>
                            <span className={styles.jobsFacetCount}>({formatCount(f.count)})</span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}

              {/* Top Skills */}
              {skillFacets.length > 0 ? (
                <div className={styles.jobsFilterCard}>
                  <button
                    type="button"
                    className={styles.jobsFilterHead}
                    aria-expanded={openGroups.skills}
                    onClick={() => toggleFilterGroup('skills')}
                  >
                    <span>Specialism &amp; Skills</span>
                    <span aria-hidden="true">{openGroups.skills ? '–' : '+'}</span>
                  </button>
                  {openGroups.skills ? (
                    <>
                      <ul className={styles.jobsRadioList}>
                        <li>
                          <label className={styles.jobsRadioRow}>
                            <input
                              type="radio"
                              name="job-skill"
                              checked={skillFilter === ANY}
                              onChange={() => setSkillFilter(ANY)}
                            />
                            <span className={styles.jobsRadioLabel}>All Skills</span>
                            <span className={styles.jobsFacetCount}>({formatCount(visiblePool.length)})</span>
                          </label>
                        </li>
                        {visibleSkillFacets.map((f) => (
                          <li key={f.label}>
                            <label className={styles.jobsRadioRow}>
                              <input
                                type="radio"
                                name="job-skill"
                                checked={skillFilter.toLowerCase() === f.label.toLowerCase()}
                                onChange={() => setSkillFilter(f.label)}
                              />
                              <span className={styles.jobsRadioLabel}>{f.label}</span>
                              <span className={styles.jobsFacetCount}>({formatCount(f.count)})</span>
                            </label>
                          </li>
                        ))}
                      </ul>
                      {skillFacets.length > 6 ? (
                        <button
                          type="button"
                          className={styles.jobsSeeMoreBtn}
                          onClick={() => setShowAllSkillFilters((v) => !v)}
                        >
                          {showAllSkillFilters ? '– See Less' : `+ See More (${skillFacets.length - 6})`}
                        </button>
                      ) : null}
                    </>
                  ) : null}
                </div>
              ) : null}
            </aside>

            {/* ── Main listings column ── */}
            <div className={styles.jobsMainCol} id="jobs-results-top">
              <div className={styles.jobsTopMetaBar}>
                <div className={styles.jobsTopMetaLeft}>
                  <h2 className={styles.jobsResultHeading} aria-live="polite">
                    {jobsHeadline}
                  </h2>
                  <div className={styles.segmented} role="group" aria-label="Which jobs to show">
                    <button
                      type="button"
                      className={styles.segmentedItem}
                      aria-pressed={jobScope === 'matched'}
                      onClick={() => setJobScope('matched')}
                    >
                      For you
                    </button>
                    <button
                      type="button"
                      className={styles.segmentedItem}
                      aria-pressed={jobScope === 'all'}
                      onClick={() => setJobScope('all')}
                    >
                      All jobs
                      {jobScope === 'all' && employerJobs.length > 0
                        ? ` (${employerJobs.length})`
                        : jobsListMeta.totalOpen != null
                          ? ` (${jobsListMeta.totalOpen})`
                          : ''}
                    </button>
                  </div>
                  {unlocked ? (
                    <span className="ds-pill ds-pill--brand">{`Interview score ${candidateScoreLabel}/100`}</span>
                  ) : null}
                </div>

                <div className={styles.jobsTopMetaRight}>
                  <button
                    type="button"
                    className={`ds-btn ds-btn--secondary ds-btn--sm ${styles.jobsMobileFilterBtn}`}
                    onClick={() => setMobileFiltersOpen((v) => !v)}
                    aria-expanded={mobileFiltersOpen}
                  >
                    <HrIcon name="settings" size={14} />
                    Filters
                  </button>
                  <select
                    className={styles.jobsPlainSelect}
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value)}
                    aria-label="Sort jobs"
                  >
                    <option value="Best match">Best Match</option>
                    <option value="Most recent">Most Recent</option>
                  </select>
                  <select
                    className={styles.jobsPlainSelect}
                    value={pageSize}
                    onChange={(e) => setPageSize(Number(e.target.value))}
                    aria-label="Jobs per page"
                  >
                    <option value={10}>10 Per Page</option>
                    <option value={20}>20 Per Page</option>
                    <option value={50}>50 Per Page</option>
                  </select>
                </div>
              </div>

              {jobsBoardError ? (
                <div className={`ds-alert ds-alert--error ${styles.pageAlert}`} role="alert">
                  {jobsBoardError}
                </div>
              ) : null}
              {!jobsBoardError && jobScope === 'matched' && jobsListMeta.message ? (
                <div className={`ds-alert ds-alert--info ${styles.pageAlert}`}>{jobsListMeta.message}</div>
              ) : null}

              {toast ? (
                <div className="ds-toast" role="status">
                  {toast}
                </div>
              ) : null}

              {!unlocked && jobsBoardState === 'ready' && visibleRoles.length > 0 ? (
                <div className={`ds-alert ds-alert--info ${styles.pageAlert}`} role="status">
                  <p>
                    Take your 15-minute AI interview to apply with your report.{' '}
                    <Link to="/interview" className={styles.jobsInlineCta}>
                      Start interview
                    </Link>
                  </p>
                </div>
              ) : null}

              <div className={styles.jobsFeedList} aria-busy={jobsBoardState === 'loading'}>
                {jobsBoardState === 'loading'
                  ? Array.from({ length: 4 }).map((_, i) => (
                      <div key={`sk-${i}`} className={`${styles.jobRowCard} ${styles.jobCardSkeleton}`} aria-hidden="true">
                        <span className={`ds-skeleton ${styles.skeletonTitle}`} />
                        <span className={`ds-skeleton ds-skeleton-line ${styles.skeletonShort}`} />
                        <span className="ds-skeleton ds-skeleton-line" />
                      </div>
                    ))
                  : null}

                {jobsBoardState === 'ready' && visibleRoles.length === 0 && !jobsBoardError ? (
                  employerJobs.length > 0 ? (
                    <div className="ds-empty">
                      <span className="ds-empty__icon" aria-hidden="true">
                        <HrIcon name="search" size={20} />
                      </span>
                      <p className="ds-empty__title">
                        {filtersActive ? 'No results match these filters' : 'You have hidden every role here'}
                      </p>
                      <p className="ds-empty__body">
                        {filtersActive
                          ? 'Clear your filters or switch to All jobs to see more openings.'
                          : 'Roles you marked “Not for me” are hidden. Show them again to review them.'}
                      </p>
                      <div className="ds-empty__actions">
                        {filtersActive ? (
                          <button type="button" className="ds-btn ds-btn--secondary" onClick={clearAllJobFilters}>
                            Clear filters
                          </button>
                        ) : null}
                        {hiddenJobIds.size > 0 ? (
                          <button type="button" className="ds-btn ds-btn--ghost" onClick={showHiddenJobs}>
                            Show hidden roles ({hiddenJobIds.size})
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ) : (
                    <div className="ds-empty">
                      <span className="ds-empty__icon" aria-hidden="true">
                        <HrIcon name="briefcase" size={20} />
                      </span>
                      <p className="ds-empty__title">No open roles yet</p>
                      <p className="ds-empty__body">
                        When employers post jobs on FynTalent, they appear here. Complete your profile and
                        interview to apply with your AI report.
                      </p>
                      {jobScope === 'matched' && (jobsListMeta.totalOpen ?? 0) > 0 ? (
                        <div className="ds-empty__actions">
                          <button
                            type="button"
                            className="ds-btn ds-btn--secondary"
                            onClick={() => setJobScope('all')}
                          >
                            Browse all {jobsListMeta.totalOpen} jobs
                          </button>
                        </div>
                      ) : null}
                    </div>
                  )
                ) : null}

                {visibleRoles.map((job) => {
                  const isSaved = savedJobIds.has(job.id)
                  const isApplied = appliedJobIds.has(job.id)
                  const locationLine = job.mode ? `${job.mode} · ${job.location}` : job.location
                  const badgeText = isApplied
                    ? 'Applied'
                    : unlocked
                      ? `${job.match}% Match`
                      : isRemoteJob(job)
                        ? 'Remote'
                        : job.badgeType === 'topPick'
                          ? 'Featured'
                          : 'Full Time'
                  const badgeTone = isApplied
                    ? styles.jobBadgeGreen
                    : unlocked && job.match >= 75
                      ? styles.jobBadgeGreen
                      : isRemoteJob(job)
                        ? styles.jobBadgeIndigo
                        : job.badgeType === 'topPick'
                          ? styles.jobBadgeAmber
                          : styles.jobBadgeIndigo
                  return (
                    <article key={job.id} className={styles.jobRowCard}>
                      <div className={styles.jobRowMain}>
                        <button
                          type="button"
                          className={styles.jobRowHit}
                          onClick={() => openJobDetail(job.id)}
                        >
                          <span
                            className={styles.jobSquareLogo}
                            style={{ background: job.logoBg, color: job.logoColor }}
                            aria-hidden="true"
                          >
                            {job.logo}
                          </span>

                          <span className={styles.jobRowCenter}>
                            <h3 className={styles.jobTitle}>{job.title}</h3>
                            <span className={styles.jobRowMeta}>
                              <span className={styles.jobMetaItem}>
                                <HrIcon name="building" size={14} />
                                {job.company}
                              </span>
                              <span className={styles.jobMetaItem}>
                                <HrIcon name="map-pin" size={14} />
                                {locationLine}
                              </span>
                              <span className={styles.jobMetaItem}>
                                <HrIcon name="briefcase" size={14} />
                                {job.experience}
                              </span>
                            </span>
                            {job.about ? <p className={styles.jobExcerpt}>{job.about}</p> : null}
                            {job.skillTags.length > 0 ? (
                              <span className={styles.jobTagRow}>
                                {job.skillTags.slice(0, 5).map((tag) => (
                                  <span key={tag} className={styles.jobSkillChip}>
                                    {tag}
                                  </span>
                                ))}
                                {job.skillTags.length > 5 ? (
                                  <span className={styles.jobSkillMore}>+{job.skillTags.length - 5}</span>
                                ) : null}
                              </span>
                            ) : null}
                          </span>

                          <span className={styles.jobRowAside}>
                            <span className={`${styles.jobTypeBadge} ${badgeTone}`}>{badgeText}</span>
                            <span className={styles.jobPostedSmall}>{job.posted}</span>
                          </span>
                        </button>

                        <div className={styles.jobRowFoot}>
                          <button
                            type="button"
                            className={`ds-btn ds-btn--ghost ds-btn--sm ${isSaved ? styles.jobSaveActive : styles.jobSave}`}
                            aria-pressed={isSaved}
                            aria-label={`${isSaved ? 'Saved' : 'Save'}: ${job.title} at ${job.company}`}
                            onClick={() => handleSave(job)}
                          >
                            <HrIcon name="star" size={14} />
                            {isSaved ? 'Saved' : 'Save'}
                          </button>
                          <button
                            type="button"
                            className="ds-btn ds-btn--ghost ds-btn--sm"
                            onClick={() => openJobDetail(job.id)}
                          >
                            View role
                          </button>
                        </div>
                      </div>
                    </article>
                  )
                })}
              </div>

              {totalPages > 1 && jobsBoardState === 'ready' ? (
                <nav className={styles.jobsPagination} aria-label="Job pages">
                  <button
                    type="button"
                    className={styles.jobsPageTextBtn}
                    disabled={safePage <= 1}
                    onClick={() => setCurrentPage(1)}
                  >
                    First
                  </button>
                  {pageNumbers.map((p, idx) => (
                    <span key={p} className={styles.jobsPageGroup}>
                      {idx > 0 && p - pageNumbers[idx - 1] > 1 ? (
                        <span className={styles.jobsPageEllipsis}>…</span>
                      ) : null}
                      <button
                        type="button"
                        className={`${styles.jobsPageNum} ${p === safePage ? styles.jobsPageNumActive : ''}`}
                        aria-current={p === safePage ? 'page' : undefined}
                        onClick={() => setCurrentPage(p)}
                      >
                        {formatCount(p)}
                      </button>
                    </span>
                  ))}
                  <button
                    type="button"
                    className={styles.jobsPageTextBtn}
                    disabled={safePage >= totalPages}
                    onClick={() => setCurrentPage(totalPages)}
                  >
                    Last
                  </button>
                </nav>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function profileSkillsToList(skills: string[] | undefined) {
  const names = (skills ?? []).map((s) => s.trim()).filter(Boolean)
  return names.map((name) => ({ name, level: 'Good' as const }))
}

type ProfileSectionHeaderProps = {
  title: string
  subtitle?: string
  editing: boolean
  saving: boolean
  editLabel: string
  editTestId: string
  doneTestId: string
  cancelTestId: string
  savingTestId: string
  onEdit: () => void
  onDone: () => void
  onCancel: () => void
}

function ProfileSectionHeader({
  title,
  subtitle,
  editing,
  saving,
  editLabel,
  editTestId,
  doneTestId,
  cancelTestId,
  savingTestId,
  onEdit,
  onDone,
  onCancel,
}: ProfileSectionHeaderProps) {
  return (
    <>
      <div className={styles.sectionHeader}>
        <div className={styles.sectionHeaderText}>
          <h2 className={styles.cardTitle}>{title}</h2>
          {subtitle ? <p className={styles.cardSub}>{subtitle}</p> : null}
        </div>
        <div className={styles.sectionHeaderActions}>
          {!editing ? (
            <button
              type="button"
              className="ds-btn ds-btn--secondary ds-btn--sm"
              data-testid={editTestId}
              onClick={onEdit}
              disabled={saving}
            >
              {editLabel}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="ds-btn ds-btn--ghost ds-btn--sm"
                data-testid={cancelTestId}
                onClick={onCancel}
                disabled={saving}
              >
                Cancel
              </button>
              <button
                type="button"
                className="ds-btn ds-btn--secondary ds-btn--sm"
                data-testid={doneTestId}
                onClick={() => void onDone()}
                disabled={saving}
                aria-busy={saving}
              >
                Done
              </button>
            </>
          )}
        </div>
      </div>
      {saving ? (
        <p className={`ds-alert ds-alert--info ${styles.savingNotice}`} data-testid={savingTestId} role="status">
          <span className="ds-spinner" aria-hidden="true" />
          Updating, please wait…
        </p>
      ) : null}
    </>
  )
}

export function ProfilePage() {
  const navigate = useNavigate()
  const profileLocation = useLocation()
  useEffect(() => {
    const section = profileLocation.hash.slice(1)
    if (section) document.getElementById(section)?.scrollIntoView({ block: 'start' })
  }, [profileLocation.hash])
  const user = getUser()
  const [liveProfile, setLiveProfile] = useState(() => getProfile())
  const profile = liveProfile
  const interview = getInterviewResult()
  const [profileLoading, setProfileLoading] = useState(true)

  const [toast, setToast] = useState('')
  const resumeFileInputRef = useRef<HTMLInputElement>(null)
  const [resumeReplaceStatus, setResumeReplaceStatus] = useState<
    'idle' | 'updating' | 'updated'
  >('idle')
  const [resumeReplaceError, setResumeReplaceError] = useState('')
  // Values last written from the saved profile or a resume extract. A difference means the user edited this session.
  const resumeFieldBaseline = useRef(shownContact(profile, user))

  useEffect(() => {
    if (resumeReplaceStatus !== 'updated') return
    const t = window.setTimeout(() => setResumeReplaceStatus('idle'), 2000)
    return () => window.clearTimeout(t)
  }, [resumeReplaceStatus])

  async function handleResumeFilePicked(file: File) {
    setResumeReplaceError('')
    setResumeReplaceStatus('updating')
    try {
      const extract = await parseResumeFile(file, { background: true })
      const outcome = await replaceResumeViaApi(file, extract, {
        background: true,
        fileHash: extract.fileHash,
      })
      if (!outcome.ok) {
        setResumeReplaceStatus('idle')
        setResumeReplaceError(outcome.error)
        return
      }
      const userEmail = getUser()?.email
      if (userEmail) {
        localStorage.setItem(profileKey(userEmail), JSON.stringify(outcome.profile))
        localStorage.removeItem(interviewResultKey(userEmail))
      }
      setLiveProfile(outcome.profile)
      setFullName(resolveCandidateName(outcome.profile, getUser()))  // the new resume's name
      window.dispatchEvent(new Event('hireright-auth'))  // nav / menus pick up the new name
      setSkillsList(profileSkillsToList(outcome.profile.skills))
      setTargetRole(outcome.profile.currentRole || targetRole)
      setExperience(outcome.profile.totalExperience || experience)
      const baseline = resumeFieldBaseline.current
      const nextCity = (extract.currentLocation || '').trim()
      if (city === baseline.city) {
        setCity(nextCity)
        baseline.city = nextCity
      }
      const nextCompany = deriveCompanyTitle(extract.workExperiences)
      if (companyTitle === baseline.companyTitle) {
        setCompanyTitle(nextCompany)
        baseline.companyTitle = nextCompany
      }
      const nextEducation = deriveHighestEducation(extract.education)
      if (highestEducation === baseline.highestEducation) {
        setHighestEducation(nextEducation)
        baseline.highestEducation = nextEducation
      }
      const nextPhone = (extract.phone || '').trim()
      if (!phone.trim() && nextPhone) {
        setPhone(nextPhone)
        baseline.phone = nextPhone
      }
      setResumeReplaceStatus('updated')
    } catch (err) {
      setResumeReplaceStatus('idle')
      setResumeReplaceError(
        err instanceof Error ? err.message : 'Could not update your résumé.',
      )
    } finally {
      if (resumeFileInputRef.current) resumeFileInputRef.current.value = ''
    }
  }

  // Form state initialized from the candidate profile
  const profileExtras = profile as
    | (typeof profile & { currentCompanyTitle?: string; highestEducation?: string; contactPhone?: string; linkedin?: string; github?: string; portfolio?: string; jobTypes?: { fullTime: boolean; contract: boolean; internship: boolean } })
    | null

  // The name is read from the resume (shown read-only); see lib/candidateName.ts.
  const [fullName, setFullName] = useState(() => resolveCandidateName(profile, user))
  const [email] = useState(user?.email || '')
  const [phone, setPhone] = useState(user?.phone || profileExtras?.contactPhone || '')
  const [city, setCity] = useState(profile?.currentLocation || '')

  const [targetRole, setTargetRole] = useState(profile?.currentRole || '')
  const [experience, setExperience] = useState(profile?.totalExperience || '')
  const [companyTitle, setCompanyTitle] = useState(() => shownCompanyTitle(profile))
  const [highestEducation, setHighestEducation] = useState(() => shownEducation(profile))

  const [basicsEditing, setBasicsEditing] = useState(false)
  const [basicsSaving, setBasicsSaving] = useState(false)
  const [basicsDraftBackup, setBasicsDraftBackup] = useState({
    fullName: resolveCandidateName(profile, user),
    phone: user?.phone || profileExtras?.contactPhone || '',
    city: profile?.currentLocation || '',
  })

  const [roleEditing, setRoleEditing] = useState(false)
  const [roleSaving, setRoleSaving] = useState(false)
  const [roleDraftBackup, setRoleDraftBackup] = useState({
    targetRole: profile?.currentRole || '',
    experience: profile?.totalExperience || '',
    companyTitle: profileExtras?.currentCompanyTitle || '',
    highestEducation: profileExtras?.highestEducation || '',
  })

  const [newSkillInput, setNewSkillInput] = useState('')
  const [skillsList, setSkillsList] = useState<Array<{ name: string; level: 'Strong' | 'Good' | 'Basic' }>>(
    () => profileSkillsToList(profile?.skills),
  )
  const [skillsEditing, setSkillsEditing] = useState(false)
  const [skillsSaving, setSkillsSaving] = useState(false)
  const [skillsDraftBackup, setSkillsDraftBackup] = useState<
    Array<{ name: string; level: 'Strong' | 'Good' | 'Basic' }>
  >([])

  const [expectedCtc, setExpectedCtc] = useState(profile?.salaryExpectation || '')
  const [noticePeriod, setNoticePeriod] = useState(profile?.noticePeriod || '')
  const [prefLocations, setPrefLocations] = useState(
    profile?.preferredLocations && profile.preferredLocations.length > 0
      ? profile.preferredLocations.join(', ')
      : ''
  )

  const [workModes, setWorkModes] = useState({ remote: profile?.workMode?.includes('Remote') ?? false, hybrid: profile?.workMode?.includes('Hybrid') ?? false, onsite: profile?.workMode?.includes('On-site') ?? false })
  const [jobTypes, setJobTypes] = useState(profileExtras?.jobTypes ?? { fullTime: false, contract: false, internship: false })

  const [linkedin, setLinkedin] = useState(profileExtras?.linkedin || '')
  const [github, setGithub] = useState(profileExtras?.github || '')
  const [portfolio, setPortfolio] = useState(profileExtras?.portfolio || '')

  const [visibleToEmployers, setVisibleToEmployers] = useState(() => isVisibleToEmployers(profile))
  const [emailAlerts, setEmailAlerts] = useState(() => getAccountPrefs().emailMatchAlerts)
  const [exportingData, setExportingData] = useState(false)

  /** Puts the saved profile back into every form field (initial load and the bottom "Cancel"). */
  function applyProfileToForm(next: ReturnType<typeof getProfile>) {
    setVisibleToEmployers(isVisibleToEmployers(next))
    setEmailAlerts(getAccountPrefs().emailMatchAlerts)
    if (next) {
      const extras = next as typeof next & {
        currentCompanyTitle?: string
        highestEducation?: string
        contactPhone?: string
        linkedin?: string
        github?: string
        portfolio?: string
        jobTypes?: { fullTime: boolean; contract: boolean; internship: boolean }
      }
      setFullName(accountDisplayName(getUser()) || resolveCandidateName(next, getUser()))
      const contact = shownContact(next, getUser())
      setPhone(contact.phone)
      setCity(contact.city)
      setTargetRole(next.currentRole || '')
      setExperience(next.totalExperience || '')
      setCompanyTitle(contact.companyTitle)
      setHighestEducation(contact.highestEducation)
      resumeFieldBaseline.current = contact
      setSkillsList(profileSkillsToList(next.skills))
      setExpectedCtc(next.salaryExpectation || '')
      setNoticePeriod(next.noticePeriod || '')
      setPrefLocations(
        next.preferredLocations?.length ? next.preferredLocations.join(', ') : '',
      )
      setWorkModes({
        remote: next.workMode?.includes('Remote') ?? false,
        hybrid: next.workMode?.includes('Hybrid') ?? false,
        onsite: next.workMode?.includes('On-site') ?? false,
      })
      setJobTypes(extras.jobTypes ?? { fullTime: false, contract: false, internship: false })
      setLinkedin(extras.linkedin || '')
      setGithub(extras.github || '')
      setPortfolio(extras.portfolio || '')
    }
  }

  useEffect(() => {
    let cancelled = false
    void (async () => {
      setProfileLoading(true)
      await syncSessionFromApi()
      const remote = await pullProfileFromApi()
      if (cancelled) return
      const next = remote ?? getProfile()
      setLiveProfile(next)
      applyProfileToForm(next)
      setProfileLoading(false)
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.email])

  const profileMissing = missingProfileFields(profile, user)
  const completionPct = profileCompletionPercent(profile, user)
  const profileUpdatedLabel = formatProfileDate(profile?.updatedAt)

  function handleAddSkill() {
    const trimmed = newSkillInput.trim()
    if (!trimmed || skillsSaving) return
    if (skillsList.some((s) => s.name.toLowerCase() === trimmed.toLowerCase())) {
      setToast('Skill already in your list')
      setTimeout(() => setToast(''), 2000)
      return
    }
    setSkillsList((prev) => prev.concat([{ name: trimmed, level: 'Good' }]))
    setNewSkillInput('')
    setToast(`Added skill "${trimmed}"`)
    setTimeout(() => setToast(''), 2000)
  }

  function handleRemoveSkill(name: string) {
    if (skillsSaving) return
    setSkillsList((prev) => prev.filter((s) => s.name !== name))
  }

  function startSkillsEdit() {
    setSkillsDraftBackup(skillsList)
    setSkillsEditing(true)
  }

  function cancelSkillsEdit() {
    setSkillsList(skillsDraftBackup)
    setSkillsEditing(false)
    setNewSkillInput('')
  }

  function currentSkillNames() {
    return skillsList
      .map((s) => s.name.trim())
      .filter(Boolean)
  }

  function buildMergedProfile(skillNames: string[]) {
    const trimmedName = resolveCandidateName(profile, user) || fullName.trim()
    return {
      ...(profile || {}),
      fullName: trimmedName,
      name: trimmedName,
      contactPhone: phone.trim(),
      whoAreYou: profile?.whoAreYou || '',
      whatDrivesYou: profile?.whatDrivesYou || '',
      keyStrengths: profile?.keyStrengths || '',
      currentRole: targetRole.trim(),
      totalExperience: experience,
      currentLocation: city.trim(),
      currentCompanyTitle: companyTitle.trim(),
      highestEducation: highestEducation.trim(),
      noticePeriod: noticePeriod,
      skills: skillNames,
      experienceSummary: profile?.experienceSummary || '',
      workExperiences: profile?.workExperiences || [],
      achievements: profile?.achievements || [],
      metrics: profile?.metrics || [],
      awards: profile?.awards || [],
      certifications: profile?.certifications || [],
      selfRating: profile?.selfRating || 4,
      preferredRoles: profile?.preferredRoles?.length ? profile.preferredRoles : [targetRole.trim()],
      preferredLocations: prefLocations
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      workMode: [workModes.remote && 'Remote', workModes.hybrid && 'Hybrid', workModes.onsite && 'On-site'].filter(Boolean).join(', '),
      linkedin: linkedin.trim(), github: github.trim(), portfolio: portfolio.trim(), jobTypes,
      salaryExpectation: expectedCtc,
      profileVisibility: profileVisibilityFor(visibleToEmployers),
      interviewNotes: profile?.interviewNotes || '',
      resumeFile: null,
      resumeText: profile?.resumeText || '',
      resumeName: profile?.resumeName ?? null,
      resumeUrl: profile?.resumeUrl ?? null,
      resumeStoragePath: profile?.resumeStoragePath ?? null,
    }
  }

  async function persistProfileToNeon(options: {
    setSaving: (value: boolean) => void
    skillNames: string[]
    successMessage: string
    errorMessage: string
    onSuccess: () => void
  }) {
    options.setSaving(true)
    try {
      const sessionOk = await ensureApiSession()
      if (!sessionOk) {
        throw new Error('Sign in again to save your profile.')
      }
      const mergedProfile = buildMergedProfile(options.skillNames)
      const saved = await apiSaveProfile({ ...mergedProfile, completedSteps: profile?.completedSteps ?? 5 })
      localStorage.setItem(profileKey(user?.email), JSON.stringify(saved.profile))
      setLiveProfile(saved.profile as ReturnType<typeof getProfile>)
      saveAccountPrefs({
        ...getAccountPrefs(),
        emailMatchAlerts: emailAlerts,
        profileVisibleToEmployers: visibleToEmployers,
      })
      options.onSuccess()
      setToast(options.successMessage)
      setTimeout(() => setToast(''), 3000)
    } catch (err) {
      setToast(err instanceof Error ? err.message : options.errorMessage)
      setTimeout(() => setToast(''), 4000)
    } finally {
      options.setSaving(false)
    }
  }

  function startBasicsEdit() {
    setBasicsDraftBackup({ fullName, phone, city })
    setBasicsEditing(true)
  }

  function cancelBasicsEdit() {
    setFullName(basicsDraftBackup.fullName)
    setPhone(basicsDraftBackup.phone)
    setCity(basicsDraftBackup.city)
    setBasicsEditing(false)
  }

  async function handleDoneBasicsEdit() {
    if (basicsSaving) return
    if (!fullName.trim() || !city.trim()) {
      setToast('Full name and city are required.')
      setTimeout(() => setToast(''), 2500)
      return
    }
    await persistProfileToNeon({
      setSaving: setBasicsSaving,
      skillNames: currentSkillNames(),
      successMessage: 'Basics updated successfully.',
      errorMessage: 'Could not update basics. Try again.',
      onSuccess: () => setBasicsEditing(false),
    })
  }

  function startRoleEdit() {
    setRoleDraftBackup({ targetRole, experience, companyTitle, highestEducation })
    setRoleEditing(true)
  }

  function cancelRoleEdit() {
    setTargetRole(roleDraftBackup.targetRole)
    setExperience(roleDraftBackup.experience)
    setCompanyTitle(roleDraftBackup.companyTitle)
    setHighestEducation(roleDraftBackup.highestEducation)
    setRoleEditing(false)
  }

  async function handleDoneRoleEdit() {
    if (roleSaving) return
    if (!targetRole.trim()) {
      setToast('Target role is required.')
      setTimeout(() => setToast(''), 2500)
      return
    }
    await persistProfileToNeon({
      setSaving: setRoleSaving,
      skillNames: currentSkillNames(),
      successMessage: 'Role and experience updated successfully.',
      errorMessage: 'Could not update role and experience. Try again.',
      onSuccess: () => setRoleEditing(false),
    })
  }

  async function handleDoneSkillsEdit() {
    if (skillsSaving) return
    const skillNames = currentSkillNames()
    if (!skillNames.length) {
      setToast('Add at least one skill before saving.')
      setTimeout(() => setToast(''), 2500)
      return
    }
    await persistProfileToNeon({
      setSaving: setSkillsSaving,
      skillNames,
      successMessage: 'Skills updated successfully.',
      errorMessage: 'Could not update skills. Try again.',
      onSuccess: () => {
        setSkillsList(skillNames.map((name) => ({ name, level: 'Good' as const })))
        setSkillsEditing(false)
        setNewSkillInput('')
      },
    })
  }

  async function handleSaveProfile() {
    if (basicsSaving) return
    await persistProfileToNeon({
      setSaving: setBasicsSaving,
      skillNames: currentSkillNames(),
      successMessage: 'Profile and preferences saved successfully.',
      errorMessage: 'Could not save your profile. Please try again.',
      onSuccess: () => {},
    })
  }
  return (
    <div className={styles.page}>
      <div className={styles.shell}>
        <motion.div
          className={styles.main}
          variants={staggerContainer}
          initial="hidden"
          animate="show"
        >
          <motion.header className={styles.head} variants={fadeUp}>
            <div>
              <h1>{fullName || 'Your profile'}</h1>
              <p>
                {profileLoading
                  ? 'Loading your saved profile…'
                  : profileUpdatedLabel
                    ? `Employers and job matches use this information. Last updated ${profileUpdatedLabel}.`
                    : 'Employers and job matches use this information from your account.'}
                {!profileLoading && completionPct < 100
                  ? ` ${completionPct}% complete. Finish only the sections marked below.`
                  : ''}
              </p>
            </div>
          </motion.header>

          {profileMissing.length > 0 && !profileLoading ? (
            <div className={`ds-alert ds-alert--info ${styles.pageAlert}`} role="status">
              <div>
                <p className={styles.alertTitle}>Still needed for better matches</p>
                <ul className={styles.missingList}>
                  {profileMissing.map((item) => (
                    <li key={item.label}>
                      <Link to={profileCheckHref(item)} className={styles.inlineLink}>
                        {item.label}
                      </Link>
                      {!item.required ? <span className={styles.optional}> (optional)</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ) : null}

          {toast ? (
            <div className="ds-toast" role="status">
              {toast}
            </div>
          ) : null}

          <section className={styles.profileRegion} aria-labelledby="profile-details-heading">
            <h2 id="profile-details-heading" className="ds-sr-only">
              Profile details
            </h2>
            <div className={styles.profileSectionStack}>
              {/* Card 1: Basics */}
              <section id="basics" className={styles.card} aria-busy={basicsSaving}>
                <ProfileSectionHeader
                  title="Basics"
                  editing={basicsEditing}
                  saving={basicsSaving}
                  editLabel="Edit basics"
                  editTestId="basics-edit-btn"
                  doneTestId="basics-done-btn"
                  cancelTestId="basics-cancel-btn"
                  savingTestId="basics-saving-notice"
                  onEdit={startBasicsEdit}
                  onDone={handleDoneBasicsEdit}
                  onCancel={cancelBasicsEdit}
                />
                <div className={`${styles.formGrid} ${basicsSaving ? styles.formBusy : ''}`}>
                  <div className={styles.field}>
                    <label htmlFor="pf-full-name">Full name</label>
                    <input
                      id="pf-full-name"
                      type="text"
                      className={styles.input}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      readOnly
                      title="Your name is taken from your resume. Upload an updated resume to change it."
                      aria-readonly="true"
                      disabled={basicsSaving}
                      autoComplete="name"
                      data-testid="basics-full-name"
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="pf-email">Email</label>
                    <input
                      id="pf-email"
                      type="email"
                      className={styles.input}
                      value={email}
                      readOnly
                      tabIndex={-1}
                      data-testid="basics-email"
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="pf-phone">Phone</label>
                    <input
                      id="pf-phone"
                      type="tel"
                      className={styles.input}
                      value={basicsEditing ? phone : formatPhoneForDisplay(phone)}
                      onChange={(e) => setPhone(e.target.value)}
                      readOnly={!basicsEditing}
                      disabled={basicsSaving}
                      autoComplete="tel"
                      data-testid="basics-phone"
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="pf-current-city">Current city</label>
                    <input
                      id="pf-current-city"
                      type="text"
                      className={styles.input}
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      readOnly={!basicsEditing}
                      disabled={basicsSaving}
                      data-testid="basics-city"
                    />
                  </div>
                </div>
              </section>

              {/* Card 2: Role and experience */}
              <section id="role" className={styles.card} aria-busy={roleSaving}>
                <ProfileSectionHeader
                  title="Role and experience"
                  editing={roleEditing}
                  saving={roleSaving}
                  editLabel="Edit role and experience"
                  editTestId="role-edit-btn"
                  doneTestId="role-done-btn"
                  cancelTestId="role-cancel-btn"
                  savingTestId="role-saving-notice"
                  onEdit={startRoleEdit}
                  onDone={handleDoneRoleEdit}
                  onCancel={cancelRoleEdit}
                />
                <div className={`${styles.formGrid} ${roleSaving ? styles.formBusy : ''}`}>
                  <div className={styles.field}>
                    <label htmlFor="pf-target-role">Target role</label>
                    <input
                      id="pf-target-role"
                      type="text"
                      className={styles.input}
                      value={targetRole}
                      onChange={(e) => setTargetRole(e.target.value)}
                      readOnly={!roleEditing}
                      disabled={roleSaving}
                      data-testid="role-target"
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="pf-total-experience">Total experience</label>
                    <select
                      id="pf-total-experience"
                      className={styles.select}
                      value={experience}
                      onChange={(e) => setExperience(e.target.value)}
                      disabled={!roleEditing || roleSaving}
                      data-testid="role-experience"
                    >
                      {/* Same ranges the resume parser writes, so a parsed "5 – 8 Years" is shown (and saved) as is. */}
                      {experience && !(EXPERIENCE_RANGE_LABELS as readonly string[]).includes(experience) ? (
                        <option value={experience}>{experience}</option>
                      ) : null}
                      {!experience ? <option value="">Select a range</option> : null}
                      {EXPERIENCE_RANGE_LABELS.map((label) => (
                        <option key={label} value={label}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="pf-current-company-and-title">Current company and title</label>
                    <input
                      id="pf-current-company-and-title"
                      type="text"
                      className={styles.input}
                      value={companyTitle}
                      onChange={(e) => setCompanyTitle(e.target.value)}
                      readOnly={!roleEditing}
                      disabled={roleSaving}
                      data-testid="role-company-title"
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="pf-highest-education">Highest education</label>
                    <input
                      id="pf-highest-education"
                      type="text"
                      className={styles.input}
                      value={highestEducation}
                      onChange={(e) => setHighestEducation(e.target.value)}
                      readOnly={!roleEditing}
                      disabled={roleSaving}
                      data-testid="role-education"
                    />
                  </div>
                </div>
              </section>

              {/* Card 3: Skills */}
              <section id="skills" className={styles.card} aria-busy={skillsSaving}>
                <ProfileSectionHeader
                  title="Skills"
                  subtitle={`${skillsList.length} on file`}
                  editing={skillsEditing}
                  saving={skillsSaving}
                  editLabel="Edit skills"
                  editTestId="skills-edit-btn"
                  doneTestId="skills-done-btn"
                  cancelTestId="skills-cancel-btn"
                  savingTestId="skills-saving-notice"
                  onEdit={startSkillsEdit}
                  onDone={handleDoneSkillsEdit}
                  onCancel={cancelSkillsEdit}
                />

                <div className={`${styles.cardBody} ${skillsSaving ? styles.formBusy : ''}`}>
                  {!skillsList.length && !skillsEditing ? (
                    <p className={styles.muted}>
                      No skills saved yet. Edit skills to add what matches your target roles.
                    </p>
                  ) : null}
                  {skillsList.length ? (
                    <ul className={styles.tagList}>
                      {skillsList.map((skill) => (
                        <li
                          key={skill.name}
                          className={styles.tag}
                          data-testid={`skill-pill-${skill.name.replace(/\s+/g, '-')}`}
                        >
                          {skill.name}
                          <span className={styles.tagLevel}>{skill.level}</span>
                          {skillsEditing && !skillsSaving && (
                            <button
                              type="button"
                              className={styles.tagRemove}
                              aria-label={`Remove ${skill.name}`}
                              onClick={() => handleRemoveSkill(skill.name)}
                            >
                              <HrIcon name="close" size={14} />
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  {skillsEditing && !skillsSaving && (
                    <div className={styles.field}>
                      <label htmlFor="pf-add-skill">Add a skill</label>
                      <div className={styles.inlineInputRow}>
                        <input
                          id="pf-add-skill"
                          type="text"
                          className={styles.input}
                          placeholder="For example: Docker"
                          value={newSkillInput}
                          onChange={(e) => setNewSkillInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              handleAddSkill()
                            }
                          }}
                          data-testid="skills-add-input"
                        />
                        <button
                          type="button"
                          className="ds-btn ds-btn--secondary"
                          onClick={handleAddSkill}
                          data-testid="skills-add-btn"
                        >
                          Add skill
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </section>

              {/* Card 4: Résumé */}
              <section id="resume" className={styles.card} aria-busy={resumeReplaceStatus === 'updating'}>
                <div className={styles.sectionHeader}>
                  <div className={styles.sectionHeaderText}>
                    <h2 className={styles.cardTitle}>Résumé</h2>
                  </div>
                </div>
                <input
                  ref={resumeFileInputRef}
                  type="file"
                  accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  className={styles.hiddenInput}
                  aria-label="Choose a résumé file"
                  tabIndex={-1}
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) void handleResumeFilePicked(file)
                  }}
                />

                <div className={styles.cardBody}>
                  {profile?.resumeName ? (
                    <div className={styles.resumeRow}>
                      <div className={styles.resumeFile}>
                        <span className={styles.fileBadge} aria-hidden="true">
                          <HrIcon name="document" size={16} />
                        </span>
                        <div className={styles.resumeFileDetails}>
                          <span className={styles.resumeFileName}>{profile.resumeName}</span>
                          <span className={styles.resumeFileMeta} role={resumeReplaceStatus === 'updating' ? 'status' : undefined}>
                            {resumeReplaceStatus === 'updating'
                              ? 'Updating your resume…'
                              : resumeReplaceStatus === 'updated'
                                ? 'Updated résumé'
                                : profileUpdatedLabel
                                  ? `Updated ${profileUpdatedLabel}`
                                  : 'On file in your account'}
                            {resumeReplaceStatus === 'idle' && profile.resumeText
                              ? ' · Text extracted for interviews'
                              : ''}
                          </span>
                        </div>
                      </div>
                      <div className={styles.resumeActions}>
                        {profile.resumeUrl ? (
                          <a
                            href={profile.resumeUrl}
                            className="ds-btn ds-btn--ghost ds-btn--sm"
                            target="_blank"
                            rel="noreferrer"
                          >
                            Download
                          </a>
                        ) : null}
                        <button
                          type="button"
                          className="ds-btn ds-btn--secondary ds-btn--sm"
                          disabled={resumeReplaceStatus === 'updating'}
                          aria-busy={resumeReplaceStatus === 'updating'}
                          onClick={() => {
                            // The server deletes the interview score, report and recordings when the résumé changes.
                            if (
                              interview &&
                              !window.confirm(
                                'Replacing your résumé resets your AI interview score and report. You will need to take the interview again. Continue?',
                              )
                            ) {
                              return
                            }
                            resumeFileInputRef.current?.click()
                          }}
                        >
                          {resumeReplaceStatus === 'updating' ? 'Updating…' : 'Replace'}
                        </button>
                      </div>
                      {resumeReplaceError ? (
                        <p className={styles.fieldError} role="alert">
                          {resumeReplaceError}
                        </p>
                      ) : null}
                    </div>
                  ) : (
                    <div className="ds-empty ds-empty--plain">
                      <span className="ds-empty__icon" aria-hidden="true">
                        <HrIcon name="upload" size={20} />
                      </span>
                      <p className="ds-empty__title">No résumé on file yet</p>
                      <p className="ds-empty__body">
                        Upload one so employers and AI interviews can use your background.
                      </p>
                      <div className="ds-empty__actions">
                        <button
                          type="button"
                          className="ds-btn ds-btn--secondary"
                          disabled={resumeReplaceStatus === 'updating'}
                          aria-busy={resumeReplaceStatus === 'updating'}
                          onClick={() => resumeFileInputRef.current?.click()}
                        >
                          {resumeReplaceStatus === 'updating' ? 'Uploading…' : 'Upload résumé'}
                        </button>
                      </div>
                      {resumeReplaceError ? (
                        <p className={styles.fieldError} role="alert">
                          {resumeReplaceError}
                        </p>
                      ) : null}
                    </div>
                  )}
                </div>
              </section>

              {/* Card 5: Job preferences */}
              <section id="preferences" className={styles.card}>
                <div className={styles.sectionHeader}>
                  <div className={styles.sectionHeaderText}>
                    <h2 className={styles.cardTitle}>Job preferences</h2>
                  </div>
                </div>

                <div className={styles.formGrid}>
                  <div className={styles.field}>
                    <label htmlFor="pf-expected-ctc-lpa">Expected CTC (LPA)</label>
                    <input
                      id="pf-expected-ctc-lpa"
                      type="text"
                      inputMode="decimal"
                      className={styles.input}
                      value={expectedCtc}
                      onChange={(e) => setExpectedCtc(e.target.value)}
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="pf-notice-period">Notice period</label>
                    <select
                      id="pf-notice-period"
                      className={styles.select}
                      value={noticePeriod}
                      onChange={(e) => setNoticePeriod(e.target.value)}
                    >
                      <option value="">Select notice period</option>
                      <option value="Immediate">Immediate</option>
                      <option value="15 days">15 days</option>
                      <option value="30 days">30 days</option>
                      <option value="60 days">60 days</option>
                      <option value="90 days">90 days</option>
                    </select>
                  </div>
                  <div className={`${styles.field} ${styles.fieldWide}`}>
                    <label htmlFor="pf-preferred-locations">Preferred locations</label>
                    <input
                      id="pf-preferred-locations"
                      type="text"
                      className={styles.input}
                      value={prefLocations}
                      onChange={(e) => setPrefLocations(e.target.value)}
                      aria-describedby="pf-preferred-locations-help"
                    />
                    <p id="pf-preferred-locations-help" className={styles.helpText}>
                      Separate cities with commas.
                    </p>
                  </div>
                </div>

                <div className={styles.fieldsetRow}>
                  <fieldset className={styles.fieldset}>
                    <legend>Work mode</legend>
                    <div className={styles.checkGroup}>
                      <label className={styles.checkboxRow}>
                        <input
                          type="checkbox"
                          checked={workModes.remote}
                          onChange={(e) => setWorkModes((prev) => ({ ...prev, remote: e.target.checked }))}
                        />
                        <span>Remote</span>
                      </label>
                      <label className={styles.checkboxRow}>
                        <input
                          type="checkbox"
                          checked={workModes.hybrid}
                          onChange={(e) => setWorkModes((prev) => ({ ...prev, hybrid: e.target.checked }))}
                        />
                        <span>Hybrid</span>
                      </label>
                      <label className={styles.checkboxRow}>
                        <input
                          type="checkbox"
                          checked={workModes.onsite}
                          onChange={(e) => setWorkModes((prev) => ({ ...prev, onsite: e.target.checked }))}
                        />
                        <span>On-site</span>
                      </label>
                    </div>
                  </fieldset>

                  <fieldset className={styles.fieldset}>
                    <legend>Job type</legend>
                    <div className={styles.checkGroup}>
                      <label className={styles.checkboxRow}>
                        <input
                          type="checkbox"
                          checked={jobTypes.fullTime}
                          onChange={(e) => setJobTypes((prev) => ({ ...prev, fullTime: e.target.checked }))}
                        />
                        <span>Full-time</span>
                      </label>
                      <label className={styles.checkboxRow}>
                        <input
                          type="checkbox"
                          checked={jobTypes.contract}
                          onChange={(e) => setJobTypes((prev) => ({ ...prev, contract: e.target.checked }))}
                        />
                        <span>Contract</span>
                      </label>
                      <label className={styles.checkboxRow}>
                        <input
                          type="checkbox"
                          checked={jobTypes.internship}
                          onChange={(e) => setJobTypes((prev) => ({ ...prev, internship: e.target.checked }))}
                        />
                        <span>Internship</span>
                      </label>
                    </div>
                  </fieldset>
                </div>
              </section>

              {/* Card 6: Links */}
              <section id="links" className={styles.card}>
                <div className={styles.sectionHeader}>
                  <div className={styles.sectionHeaderText}>
                    <h2 className={styles.cardTitle}>Links</h2>
                  </div>
                </div>
                <div className={styles.formGrid}>
                  <div className={styles.field}>
                    <label htmlFor="pf-linkedin">LinkedIn</label>
                    <input
                      id="pf-linkedin"
                      type="text"
                      inputMode="url"
                      className={styles.input}
                      value={linkedin}
                      onChange={(e) => setLinkedin(e.target.value)}
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="pf-github">GitHub</label>
                    <input
                      id="pf-github"
                      type="text"
                      inputMode="url"
                      className={styles.input}
                      value={github}
                      onChange={(e) => setGithub(e.target.value)}
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="pf-portfolio">Portfolio</label>
                    <input
                      id="pf-portfolio"
                      type="text"
                      inputMode="url"
                      className={styles.input}
                      value={portfolio}
                      onChange={(e) => setPortfolio(e.target.value)}
                    />
                  </div>
                </div>
              </section>

              {/* Card 7: Privacy and consent */}
              <section id="privacy" className={styles.card}>
                <div className={styles.sectionHeader}>
                  <div className={styles.sectionHeaderText}>
                    <h2 className={styles.cardTitle}>Privacy and consent</h2>
                  </div>
                </div>

                <div className={styles.cardBody}>
                  <label className={styles.checkboxRow}>
                    <input
                      type="checkbox"
                      checked={visibleToEmployers}
                      onChange={(e) => setVisibleToEmployers(e.target.checked)}
                    />
                    <span className={styles.checkText}>
                      <span className={styles.checkTitle}>Visible to employers</span>
                      <span className={styles.checkHelp}>
                        Employers can find your profile and score in search.
                      </span>
                    </span>
                  </label>

                  <label className={styles.checkboxRow}>
                    <input
                      type="checkbox"
                      checked={emailAlerts}
                      onChange={(e) => setEmailAlerts(e.target.checked)}
                    />
                    <span className={styles.checkText}>
                      <span className={styles.checkTitle}>Email me about new matches and updates</span>
                      <span className={styles.checkHelp}>At most one email a day.</span>
                    </span>
                  </label>

                  <div className={styles.dangerBtnRow}>
                    <button
                      type="button"
                      className="ds-btn ds-btn--secondary"
                      disabled={exportingData}
                      aria-busy={exportingData || undefined}
                      onClick={() => {
                        if (exportingData) return
                        setExportingData(true)
                        void downloadMyData()
                          .then(() => setToast('Your data was downloaded as a JSON file.'))
                          .catch((err: unknown) =>
                            setToast(err instanceof Error ? err.message : 'Could not export your data. Try again.'),
                          )
                          .finally(() => {
                            setExportingData(false)
                            setTimeout(() => setToast(''), 3000)
                          })
                      }}
                    >
                      {exportingData ? 'Preparing…' : 'Download my data'}
                    </button>
                    <button
                      type="button"
                      className="ds-btn ds-btn--danger-ghost"
                      onClick={() => {
                        if (
                          window.confirm(
                            'Account deletion is handled by our support team. Open the contact form with a deletion request?',
                          )
                        ) {
                          navigate(accountDeletionRequestPath(user?.email))
                        }
                      }}
                    >
                      Delete my account
                    </button>
                  </div>
                </div>
              </section>

              {/* Bottom actions */}
              <div className={styles.profileBottomBar}>
                <button
                  type="button"
                  className="ds-btn ds-btn--secondary"
                  onClick={() => {
                    applyProfileToForm(profile)
                    setBasicsEditing(false)
                    setRoleEditing(false)
                    if (skillsEditing) cancelSkillsEdit()
                    setToast('Unsaved changes discarded.')
                    setTimeout(() => setToast(''), 2000)
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="ds-btn ds-btn--primary"
                  onClick={() => void handleSaveProfile()}
                  disabled={basicsSaving}
                  aria-busy={basicsSaving}
                >
                  Save changes
                </button>
              </div>
            </div>
          </section>

          {/* Career report, shown once an interview is taken */}
          {interview && (
            <section className={styles.reportRegion} aria-labelledby="profile-report-heading">
              <header className={styles.reportRegionHead}>
                <div>
                  <h2 id="profile-report-heading" className={styles.sectionTitle}>
                    Your interview report
                  </h2>
                  <p className={styles.sectionSub}>
                    Your latest AI interview results. Employers see this report when you apply.
                  </p>
                </div>
              </header>
              <CareerIntelligenceDashboard
                embedded
                result={interview}
                candidateName={fullName || 'Candidate'}
                candidateRole={profile?.currentRole ?? interview.role}
                candidateExperience={profile?.totalExperience ?? interview.level}
                skills={profile?.skills ?? []}
                interviewSessionId={
                  interview.sessionId ||
                  (typeof sessionStorage !== 'undefined'
                    ? sessionStorage.getItem('hireright.lastInterviewSessionId')
                    : null)
                }
                onRetake={() => {
                  window.location.href = '/interview'
                }}
              />
            </section>
          )}
        </motion.div>
      </div>
    </div>
  )
}

export function ApplicationsPage() {
  const [apps, setApps] = useState<Application[]>([])
  const [appsLoading, setAppsLoading] = useState(true)
  const [appsError, setAppsError] = useState('')
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null)
  const interview = getInterviewResult()

  useEffect(() => {
    markNotificationsReadWhere((n) => n.kind === 'application' || n.kind === 'status' || n.href === '/applications')
    let cancelled = false
    void (async () => {
      setAppsLoading(true)
      setAppsError('')
      try {
        const sessionOk = await ensureApiSession()
        if (!sessionOk) {
          if (!cancelled) {
            setApps(getApplications())
            setAppsError('Sign in to load applications from your account.')
          }
          return
        }
        const remote = await apiListApplications()
        if (!cancelled) {
          setApps(remote)
          saveApplications(remote)
        }
      } catch (err) {
        if (!cancelled) {
          setApps(getApplications())
          setAppsError(err instanceof Error ? err.message : 'Could not load applications.')
        }
      } finally {
        if (!cancelled) setAppsLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  async function handleWithdraw(id: string) {
    const target = apps.find((a) => a.id === id)
    const label = target ? `${target.title} at ${target.company}` : 'this application'
    if (!window.confirm(`Withdraw ${label}? You can apply again later if the role is still open.`)) return
    setWithdrawingId(id)
    try {
      await ensureApiSession()
      const next = await apiWithdrawApplication(id)
      setApps(next)
      saveApplications(next)
    } catch {
      const next = getApplications().filter((a) => a.id !== id)
      saveApplications(next)
      setApps(next)
    } finally {
      setWithdrawingId(null)
    }
  }

  return (
    <div className={styles.page}>
      <div className={styles.shell}>
        <motion.div
          className={styles.main}
          variants={staggerContainer}
          initial="hidden"
          animate="show"
        >
          <motion.header className={styles.head} variants={fadeUp}>
            <div>
              <h1>My applications</h1>
              <p>Track every role you applied to. Status updates from employers show up here automatically.</p>
            </div>
            <Link to="/jobs" className="ds-btn ds-btn--secondary">
              Find more roles
            </Link>
          </motion.header>

          {appsError ? (
            <div className={`ds-alert ds-alert--error ${styles.pageAlert}`} role="alert">
              {appsError}
            </div>
          ) : null}

          {appsLoading ? (
            <div className={styles.listCard} aria-busy="true">
              <p className="ds-sr-only" role="status">
                Loading your applications…
              </p>
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={`sk-${i}`} className={styles.appRow} aria-hidden="true">
                  <div className={styles.appRowMain}>
                    <span className={`ds-skeleton ds-skeleton-line ${styles.skeletonMid}`} />
                    <span className={`ds-skeleton ds-skeleton-line ${styles.skeletonShort}`} />
                  </div>
                </div>
              ))}
            </div>
          ) : apps.length === 0 ? (
            <motion.div className="ds-empty" variants={fadeUp}>
              <span className="ds-empty__icon" aria-hidden="true">
                <HrIcon name="briefcase" size={20} />
              </span>
              <p className="ds-empty__title">No applications yet</p>
              <p className="ds-empty__body">
                {interview
                  ? 'Browse ranked matches and apply with your AI score.'
                  : 'Complete your AI interview first, then apply to unlocked roles.'}
              </p>
              <div className="ds-empty__actions">
                <Link to={interview ? '/jobs' : '/interview'} className="ds-btn ds-btn--primary">
                  {interview ? 'Browse jobs' : 'Start interview'}
                </Link>
              </div>
            </motion.div>
          ) : (
            <motion.ul className={styles.listCard} variants={fadeUp} aria-label="Your applications">
              {apps.map((app) => {
                const jobRemoved = app.jobStatus === 'deleted'
                const status = jobRemoved
                  ? { label: 'Job removed', tone: 'neutral' }
                  : app.status === 'Offer'
                    ? { label: 'Offer', tone: 'success' }
                    : app.status === 'Selected'
                      ? { label: 'Selected', tone: 'success' }
                      : app.status === 'Interview'
                        ? { label: 'Interview', tone: 'brand' }
                        : app.status === 'In Review'
                          ? { label: 'In review', tone: 'warning' }
                          : app.status === 'Not selected'
                            ? { label: 'Not selected', tone: 'neutral' }
                            : { label: app.status, tone: 'neutral' }
                return (
                  <li key={app.id} className={styles.appRow}>
                    <div className={styles.appRowMain}>
                      <h2 className={styles.appRowTitle}>
                        <Link
                          to={`/applications/${encodeURIComponent(app.id)}`}
                          className={styles.appRowTitleLink}
                        >
                          {app.title}
                        </Link>
                      </h2>
                      <p className={styles.appRowSub}>
                        {app.company} · {app.location}
                        {app.roleTrack ? ` · ${app.roleTrack}` : ''}
                        {app.experienceLevel ? ` · ${app.experienceLevel}` : ''}
                      </p>
                      {jobRemoved ? (
                        <p className={styles.appRowNote} role="status">
                          {app.jobDeletedMessage ||
                            'This job was removed by the employer. You can withdraw this application.'}
                        </p>
                      ) : null}
                    </div>
                    <span className={`ds-pill ds-pill--dot ds-pill--${status.tone} ${styles.appStatus}`}>
                      {status.label}
                    </span>
                    <span className={styles.appDate}>
                      <span className={styles.appCellLabel}>Applied </span>
                      {formatProfileDate(app.appliedAt) ?? '—'}
                    </span>
                    <span className={styles.appScore}>
                      {app.interviewScore != null ? (
                        <>
                          <strong>{app.interviewScore}</strong>
                          <span className={styles.appScoreUnit}>/100</span>
                          <span className={styles.appScoreLabel}>interview</span>
                        </>
                      ) : (
                        <>
                          <strong>{app.match}%</strong>
                          <span className={styles.appScoreLabel}>match</span>
                        </>
                      )}
                    </span>
                    <button
                      type="button"
                      className={`ds-btn ds-btn--secondary ds-btn--sm ${styles.appAction}`}
                      disabled={withdrawingId === app.id}
                      aria-busy={withdrawingId === app.id}
                      aria-label={`Withdraw application for ${app.title} at ${app.company}`}
                      onClick={() => void handleWithdraw(app.id)}
                    >
                      {withdrawingId === app.id ? 'Withdrawing…' : 'Withdraw'}
                    </button>
                  </li>
                )
              })}
            </motion.ul>
          )}
        </motion.div>
      </div>
    </div>
  )
}
