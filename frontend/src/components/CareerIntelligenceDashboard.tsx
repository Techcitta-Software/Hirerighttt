import { useMemo, useState } from 'react'
import type { InterviewResult } from '../lib/store'
import { downloadScorecardPdf } from '../lib/printScorecard'
import { buildQaRowsFromInterview } from '../lib/scorecardQaRows'
import { isLegacyInternalRubricLabel, resolveReportDimensions } from '../lib/reportDimensions'
import { HrIcon, type HrIconName } from './HrIcon'
import { BrandLogo } from './BrandLogo'
import styles from './CareerIntelligenceDashboard.module.css'

const PILLAR_ICONS: HrIconName[] = ['cpu', 'target', 'trending', 'message']

const HIDDEN_EVALUATION_LINE_RE =
  /^(role skills on r[ée]sum[ée]|role skills fit|role fit|resume fit score)(?![a-z])|\b(answer correctness|situation fit|ownership\s*&\s*result|role skills fit|show depth in these role skills|communication is clear)\b/i

interface Props {
  result: InterviewResult
  candidateName: string
  candidateRole?: string
  candidateExperience?: string
  skills?: string[]
  onRetake?: () => void
  onContinue?: () => void
  /** When set, loads full interview video from S3 for candidate review. */
  interviewSessionId?: string | null
  /** Blob URL right after interview while cloud playback is prepared. */
  localPreviewUrl?: string | null
  /** Embedded under another page heading. The report keeps its own title. */
  embedded?: boolean
}

function hashString(str: string): number {
  let hash = 0
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i)
    hash |= 0
  }
  return hash
}

function clamp100(n: number): number {
  return Math.max(0, Math.min(100, Math.round(Number.isFinite(n) ? n : 0)))
}

function normalizeOverall100(overall: number, scorecardCareer?: number | null): number {
  if (typeof scorecardCareer === 'number' && Number.isFinite(scorecardCareer)) {
    return scorecardCareer > 100 ? clamp100(scorecardCareer / 10) : clamp100(scorecardCareer)
  }
  return clamp100(overall)
}

function bandLabelFor100(score: number): string {
  if (score >= 85) return 'Premium Market-Ready'
  if (score >= 70) return 'Industry Ready'
  if (score >= 55) return 'Growth Potential'
  return 'Skill Enhancement Recommended'
}

function cleanCandidateLine(line: string): string {
  return String(line || '')
    .replace(/\bCommunication is clear and well structured\.?/gi, 'Responses are clear, structured, and easy to follow.')
    .replace(/\bShow depth in these role skills:/gi, 'Build applied examples around:')
    .replace(/\b(Answer Correctness|Role Skills Fit|Situation fit|Ownership & result)\b/gi, 'Core proficiency')
    .trim()
}

function sanitizeInsightLines(lines: string[] = [], fallback: string[], limit: number): string[] {
  const clean: string[] = []
  const seen = new Set<string>()
  for (const raw of lines) {
    const trimmed = String(raw || '').trim()
    if (!trimmed || HIDDEN_EVALUATION_LINE_RE.test(trimmed)) continue
    const next = cleanCandidateLine(trimmed)
    if (!next || seen.has(next.toLowerCase())) continue
    seen.add(next.toLowerCase())
    clean.push(next)
    if (clean.length >= limit) break
  }
  if (clean.length > 0) return clean
  return fallback.slice(0, limit)
}

export function CareerIntelligenceDashboard({
  result,
  candidateName,
  candidateRole,
  candidateExperience,
  skills = [],
  onRetake,
  onContinue,
  embedded = false,
}: Props) {
  const [downloading, setDownloading] = useState(false)
  const [downloadError, setDownloadError] = useState('')

  const sc = result.scorecard
  const overall = clamp100(result.overall)
  const careerScore = normalizeOverall100(overall, sc?.careerScore)
  const industryAlignment = clamp100(sc?.industryAlignment ?? result.resumeFitScore ?? careerScore)

  const tagFor = (score: number) =>
    score >= 75 ? 'Strong' : score >= 50 ? 'Moderate' : score >= 25 ? 'Developing' : 'Needs work'
  const colorFor = (score: number) =>
    score >= 75 ? '#16a34a' : score >= 50 ? '#d97706' : '#dc2626'

  const roleKey = candidateRole || result.role || 'Candidate'
  const candidateId = useMemo(() => {
    const num = Math.abs(hashString(candidateName + roleKey) % 90000) + 10000
    return `HRT-AI-${num}`
  }, [candidateName, roleKey])

  const interviewDate = useMemo(() => {
    const d = result.date ? new Date(result.date) : new Date()
    return Number.isNaN(d.getTime())
      ? new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
      : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  }, [result.date])

  const displayRole = candidateRole || result.role || 'Candidate'
  const displayExperience = candidateExperience?.trim() || 'Experience on profile'

  const rawStatus = sc?.finalCareerStatus
  const statusLabel =
    rawStatus && !/1000|\b(720|850|700|550)\b/i.test(rawStatus)
      ? rawStatus
      : bandLabelFor100(careerScore)

  const bandInterpretation = useMemo(() => {
    const raw = sc?.bandInterpretation
    if (raw && !/\/\s*1000|\b(720|850|700|550)\b/i.test(raw)) {
      return raw.replace(/\s+/g, ' ').trim()
    }
    return `${candidateName} achieved ${careerScore}/100 in the ${displayRole} AI interview.`
  }, [sc?.bandInterpretation, candidateName, careerScore, displayRole])

  const skillPills = skills.length > 0 ? skills.slice(0, 8) : []

  // Freshly resolved 4 executive pillars (Domain Command, Analytical Thinking, Applied Execution, Narrative Poise).
  const pillars = useMemo(() => {
    return resolveReportDimensions(result).map((p, i) => ({
      id: p.id,
      label: p.label,
      caption: p.caption,
      score: p.score,
      tag: tagFor(p.score),
      color: colorFor(p.score),
      iconName: PILLAR_ICONS[i % PILLAR_ICONS.length] ?? 'target',
    }))
  }, [result])

  const qaRows = useMemo(
    () => (sc?.qaRows?.length ? sc.qaRows : buildQaRowsFromInterview(result)),
    [sc?.qaRows, result],
  )

  const starPatterns = useMemo(() => {
    if (qaRows.length > 0) {
      const groups = new Map<string, { filled: number; n: number }>()
      for (const q of qaRows) {
        const key = q.topic || 'Interview'
        const g = groups.get(key) ?? { filled: 0, n: 0 }
        g.filled += (q.stars?.match(/★/g) ?? []).length
        g.n += 1
        groups.set(key, g)
      }
      return [...groups.entries()].slice(0, 6).map(([name, g]) => {
        const filled = Math.max(0, Math.min(5, Math.round(g.filled / g.n)))
        return {
          name,
          stars: '★'.repeat(filled).padEnd(5, '☆'),
          level: filled >= 4 ? 'Strong' : filled >= 3 ? 'Moderate' : 'Needs work',
        }
      })
    }
    if (sc?.starPatterns?.length) return sc.starPatterns.slice(0, 6)
    return (result.answers ?? []).slice(0, 6).map((a, i) => ({
      name: `Topic ${i + 1}`,
      stars: '★★★☆☆',
      level: a.score >= 75 ? 'Strong' : 'Moderate',
    }))
  }, [qaRows, sc?.starPatterns, result.answers])

  const radarAxes = useMemo(
    () => pillars.map((p) => ({ label: p.label, val: p.score })),
    [pillars],
  )

  const strengthsList = useMemo(
    () =>
      sanitizeInsightLines(
        result.strengths ?? [],
        ['Demonstrated solid foundational grasp of target role workflows.'],
        3,
      ),
    [result.strengths],
  )

  const growthList = useMemo(
    () =>
      sanitizeInsightLines(
        result.improvements ?? [],
        ['Add concrete metrics and specific implementation trade-offs to complex answers.'],
        3,
      ),
    [result.improvements],
  )

  const scoreSubHint =
    sc?.scoreSubHint && !HIDDEN_EVALUATION_LINE_RE.test(sc.scoreSubHint)
      ? sc.scoreSubHint
      : growthList[0] || strengthsList[0] || statusLabel

  const rawCoachNotes =
    sc?.coachNotes && !/\/\s*1000/i.test(sc.coachNotes)
      ? sc.coachNotes.replace(/\s*\d+\s*\/\s*1000\b/g, `${careerScore}/100`)
      : `${candidateName}, your overall score is ${careerScore}/100 for ${displayRole}. Review your pillar highlights and focus areas below.`
  const coachNotes = cleanCandidateLine(rawCoachNotes)

  const sessionStats = sc?.sessionStats
  const sessionDuration = sessionStats?.durationMinutes ?? '—'
  const questionCount = sessionStats?.questionCount ?? qaRows.length
  const overallDisplayScore =
    sessionStats?.overallInterviewScore != null
      ? normalizeOverall100(overall, sessionStats.overallInterviewScore)
      : careerScore

  const careerPaths = useMemo(() => {
    const rawPaths = sc?.careerPaths
    if (rawPaths?.length) {
      return rawPaths.slice(0, 3).map((g) => ({
        role: g.role,
        match: clamp100(g.match > 100 ? g.match / 10 : g.match),
      }))
    }
    return [
      { role: displayRole, match: clamp100(careerScore) },
      { role: `${displayRole} · Senior`, match: clamp100(careerScore - 6) },
    ]
  }, [sc?.careerPaths, displayRole, careerScore])

  const recommendedRoles = useMemo(() => {
    const fromSc = (sc?.recommendedRoles || []).filter((r) => r && !isLegacyInternalRubricLabel(r))
    if (fromSc.length) return fromSc.slice(0, 3)
    const topPillar = [...pillars].sort((a, b) => b.score - a.score)[0]
    return [displayRole, topPillar ? `${topPillar.label} focus` : '']
      .filter(Boolean)
      .slice(0, 3)
  }, [sc?.recommendedRoles, pillars, displayRole])

  const nextRecommendedStep = cleanCandidateLine(
    sc?.nextRecommendedStep && !HIDDEN_EVALUATION_LINE_RE.test(sc.nextRecommendedStep)
      ? sc.nextRecommendedStep
      : growthList[0] ||
          'Practice structured examples tying recent projects to measurable outcomes.',
  )

  const radarPoints = useMemo(() => {
    const center = 95
    const maxR = 56
    return radarAxes
      .map((axis, i) => {
        const angle = (Math.PI * 2 * i) / radarAxes.length - Math.PI / 2
        const r = (axis.val / 100) * maxR
        const x = center + r * Math.cos(angle)
        const y = center + r * Math.sin(angle)
        return `${x.toFixed(1)},${y.toFixed(1)}`
      })
      .join(' ')
  }, [radarAxes])

  return (
    <div
      className={styles.dashboardContainer}
      id="career-intelligence-dashboard"
      data-testid="single-page-report"
    >
      {result.scoring && !result.scoring.reliable ? (
        <div className={styles.provisionalBanner} role="status">
          <strong>Provisional score.</strong>{' '}
          {result.scoring.notice ||
            'Automated evaluation used fallback checks for this report.'}
        </div>
      ) : null}

      {/* Header Band */}
      <header className={styles.headerCard}>
        <div className={styles.brandRow}>
          <div className={styles.logoTitle}>
            <BrandLogo size="sm" />
            <div className={styles.brandText}>
              <span className={styles.reportSubtitle}>AI-Powered Career Intelligence Dashboard</span>
            </div>
          </div>

          <div className={styles.headerActions} data-download-exclude>
            <button
              type="button"
              className={styles.printBtn}
              disabled={downloading}
              onClick={() => {
                setDownloadError('')
                setDownloading(true)
                void downloadScorecardPdf(candidateName)
                  .catch(() => {
                    setDownloadError('Could not download the report. Try again.')
                  })
                  .finally(() => setDownloading(false))
              }}
            >
              <HrIcon name="download" size={15} />
              {downloading ? 'Preparing PDF…' : 'Download Report'}
            </button>
            {downloadError ? <p className={styles.downloadError}>{downloadError}</p> : null}
          </div>
        </div>

        <div className={styles.candidateProfileRow}>
          <div className={styles.candidateLeftBlock}>
            <div className={styles.avatarBox}>{candidateName.charAt(0).toUpperCase()}</div>
            <div className={styles.candidateInfo}>
              <h1>{candidateName}</h1>
              <p className={styles.candidateSubtitle}>
                {displayRole} · {displayExperience}
              </p>
            </div>
          </div>

          <div className={styles.metaGridRight}>
            <div className={styles.metaItem}>
              <span className={styles.metaLabel}>Candidate ID</span>
              <span className={styles.metaValue}>{candidateId}</span>
            </div>
            <div className={styles.metaItem}>
              <span className={styles.metaLabel}>Interview Status</span>
              <span className={styles.metaStatusDone}>Completed</span>
            </div>
            <div className={styles.metaItem}>
              <span className={styles.metaLabel}>Interview Date</span>
              <span className={styles.metaValue}>{interviewDate}</span>
            </div>
            {!embedded && (
              <div className={styles.metaItem}>
                <span className={styles.metaLabel}>Resume Visibility</span>
                <span className={styles.metaValue}>Private · Not Shared</span>
              </div>
            )}
            <div className={styles.metaItem}>
              <span className={styles.metaLabel}>Career Track</span>
              <span className={styles.metaValue}>{displayRole}</span>
            </div>
          </div>
        </div>

        <div className={styles.skillsRibbon}>
          <div className={styles.skillsLeftGroup}>
            <span className={styles.skillsRibbonLabel}>PRIMARY SKILLS:</span>
            {skillPills.length > 0 ? (
              skillPills.map((sk, i) => (
                <span key={`${sk}-${i}`} className={styles.skillPill}>
                  {sk}
                </span>
              ))
            ) : (
              <span className={styles.skillPill}>Verified from candidate profile</span>
            )}
          </div>
          <div className={styles.industryStatusBadge}>INDUSTRY STATUS: {statusLabel}</div>
        </div>
      </header>

      {/* Band 1: 3-Column Core Assessment Row (Strictly out of 100) */}
      <section className={styles.rowGridThree}>
        {/* Column 1: Career Score Gauge (/ 100) */}
        <div className={`${styles.card} ${styles.speedometerCard}`}>
          <div id="report-summary-heading" className={styles.cardTitle}>
            HIRERIGHTTT CAREER SCORE™
          </div>
          <svg className={styles.speedometerSvg} viewBox="0 0 200 108" aria-hidden="true">
            <path
              d="M 20 96 A 80 80 0 0 1 180 96"
              fill="none"
              stroke="#e2e8f0"
              strokeWidth="15"
              strokeLinecap="round"
            />
            <path
              d="M 20 96 A 80 80 0 0 1 180 96"
              fill="none"
              stroke="url(#speedoGradient)"
              strokeWidth="15"
              strokeDasharray="251.2"
              strokeDashoffset={251.2 - 251.2 * (careerScore / 100)}
              strokeLinecap="round"
            />
            <defs>
              <linearGradient id="speedoGradient" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#ef4444" />
                <stop offset="45%" stopColor="#f59e0b" />
                <stop offset="75%" stopColor="#10b981" />
                <stop offset="100%" stopColor="#059669" />
              </linearGradient>
            </defs>
            {(() => {
              const angleDeg = -180 + (careerScore / 100) * 180
              const rad = (angleDeg * Math.PI) / 180
              const nx = 100 + 62 * Math.cos(rad)
              const ny = 96 + 62 * Math.sin(rad)
              return (
                <g>
                  <line x1="100" y1="96" x2={nx} y2={ny} stroke="#1e3a8a" strokeWidth="3" strokeLinecap="round" />
                  <circle cx="100" cy="96" r="4.5" fill="#1e3a8a" />
                </g>
              )
            })()}
            <text x="20" y="106" fill="#64748b" fontSize="9.5" fontWeight="bold">
              0
            </text>
            <text x="172" y="106" fill="#64748b" fontSize="9.5" fontWeight="bold">
              100
            </text>
          </svg>

          <div className={styles.scoreHeadline}>
            <span className={styles.scoreValue}>{careerScore}</span>
            <span className={styles.scoreOutOf}>/ 100</span>
          </div>
          <div className={styles.scoreBadgeText}>{statusLabel}</div>
          <div className={styles.scoreSubHint}>{scoreSubHint}</div>
        </div>

        {/* Column 2: Score Band Explanation (0–100) & Interpretation */}
        <div className={styles.card}>
          <div className={styles.cardTitle}>SCORE BAND EXPLANATION</div>
          <div className={styles.scoreBandList}>
            <div className={styles.bandItem}>
              <span className={styles.bandBadge} style={{ background: '#166534' }}>
                85 – 100
              </span>
              <span className={styles.bandLabel}>Premium Market-Ready</span>
            </div>
            <div className={styles.bandItem}>
              <span className={styles.bandBadge} style={{ background: '#15803d' }}>
                70 – 84
              </span>
              <span className={styles.bandLabel}>Industry Ready</span>
            </div>
            <div className={styles.bandItem}>
              <span className={styles.bandBadge} style={{ background: '#d97706' }}>
                55 – 69
              </span>
              <span className={styles.bandLabel}>Growth Potential</span>
            </div>
            <div className={styles.bandItem}>
              <span className={styles.bandBadge} style={{ background: '#dc2626' }}>
                Below 55
              </span>
              <span className={styles.bandLabel}>Skill Enhancement Needed</span>
            </div>
          </div>

          <div className={styles.bandInterpretation}>
            <strong>INTERPRETATION:</strong> {bandInterpretation}
          </div>
        </div>

        {/* Column 3: Career Health Distribution (4 Pillar Donut Rings) */}
        <div className={styles.card}>
          <div className={styles.cardTitle}>CAREER HEALTH DISTRIBUTION</div>
          <div className={styles.donutGrid}>
            {pillars.map((p) => {
              const r = 22
              const circ = 2 * Math.PI * r
              const offset = circ - (p.score / 100) * circ
              return (
                <div key={p.id} className={styles.donutItem}>
                  <svg className={styles.donutSvg} viewBox="0 0 56 56" aria-hidden="true">
                    <circle cx="28" cy="28" r={r} fill="none" stroke="#e2e8f0" strokeWidth="5.5" />
                    <circle
                      cx="28"
                      cy="28"
                      r={r}
                      fill="none"
                      stroke={p.color}
                      strokeWidth="5.5"
                      strokeDasharray={circ}
                      strokeDashoffset={offset}
                      strokeLinecap="round"
                      transform="rotate(-90 28 28)"
                    />
                    <text
                      x="28"
                      y="28"
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize="11"
                      fontWeight="800"
                      fill="#141638"
                    >
                      {p.score}%
                    </text>
                  </svg>
                  <div className={styles.donutLabel}>{p.label}</div>
                  <div className={styles.donutTag} style={{ color: p.color }}>
                    {p.tag}
                  </div>
                </div>
              )
            })}
          </div>
          <div className={styles.donutLegend}>
            <span>
              <i style={{ background: '#16a34a' }} /> Strong (75+)
            </span>
            <span>
              <i style={{ background: '#d97706' }} /> Moderate (50–74)
            </span>
            <span>
              <i style={{ background: '#dc2626' }} /> Needs Work (&lt;50)
            </span>
          </div>
        </div>
      </section>

      {/* Band 2: 2-Column Detailed Metrics & Interview Pattern Assessment */}
      <section className={styles.rowGridTwo}>
        {/* Left Card: Detailed Career Health Metrics */}
        <div className={styles.card}>
          <div className={styles.cardTitle}>DETAILED CAREER HEALTH METRICS</div>
          <div className={styles.pillarList}>
            {pillars.map((p) => (
              <div key={p.id} className={styles.pillarRow}>
                <div className={styles.pillarMeta}>
                  <span className={styles.pillarLabel}>
                    <span className={styles.pillarIcon} aria-hidden="true">
                      <HrIcon name={p.iconName} size={13} />
                    </span>
                    <span>{p.label}</span>
                  </span>
                  <span className={styles.pillarScoreGroup}>
                    <strong>{p.score}</strong>
                    <small>/100</small>
                    <span
                      className={styles.pillarTag}
                      style={{
                        color: p.color,
                        background: `${p.color}16`,
                      }}
                    >
                      {p.tag}
                    </span>
                  </span>
                </div>
                <div className={styles.barTrack}>
                  <div
                    className={styles.barFill}
                    style={{ width: `${p.score}%`, background: p.color }}
                  />
                </div>
              </div>
            ))}
          </div>
          <div className={styles.overallReadinessFoot}>
            <span>Overall Career Readiness</span>
            <strong>
              {careerScore}/100 · {statusLabel}
            </strong>
          </div>
        </div>

        {/* Right Card: Specialized Interview Pattern Assessment & Performance Summary */}
        <div className={styles.card}>
          <div className={styles.cardTitle}>SPECIALIZED INTERVIEW PATTERN ASSESSMENT™</div>
          <div className={styles.patternStatRow}>
            <div className={styles.patternStatBox}>
              <div className={styles.patternStatNumber}>{sessionDuration}</div>
              <div className={styles.patternStatLabel}>Minutes Duration</div>
            </div>
            <div className={styles.patternStatBox}>
              <div className={styles.patternStatNumber}>{questionCount}</div>
              <div className={styles.patternStatLabel}>Questions Covered</div>
            </div>
            <div className={styles.patternStatBox}>
              <div className={styles.patternStatNumber}>{overallDisplayScore} / 100</div>
              <div className={styles.patternStatLabel}>Overall Interview Score</div>
            </div>
          </div>

          <div className={styles.interviewTypePill}>
            Interview Type: <strong>{displayRole} AI Interview</strong>
          </div>

          <div className={styles.subHeading}>INTERVIEW PERFORMANCE SUMMARY</div>
          <div className={styles.starSummaryGrid}>
            {starPatterns.map((p, i) => (
              <div key={`${p.name}-${i}`} className={styles.starSummaryItem}>
                <span className={styles.starCategoryName}>{p.name}</span>
                <span className={styles.starString}>{p.stars}</span>
                <span className={styles.starLevel}>{p.level}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Band 3: 3-Column Radar, Growth Potential & Improvement Priorities */}
      <section className={styles.rowGridThree}>
        {/* Column 1: Skill Strength Radar */}
        <div className={styles.card}>
          <div className={styles.cardTitle}>SKILL STRENGTH RADAR</div>
          <div className={styles.radarWrap}>
            <svg className={styles.radarSvg} viewBox="-24 0 238 190" aria-hidden="true">
              {[0.25, 0.5, 0.75, 1].map((lvl) => {
                const r = 56 * lvl
                const pts = radarAxes
                  .map((_, i) => {
                    const angle = (Math.PI * 2 * i) / radarAxes.length - Math.PI / 2
                    return `${(95 + r * Math.cos(angle)).toFixed(1)},${(95 + r * Math.sin(angle)).toFixed(1)}`
                  })
                  .join(' ')
                return <polygon key={lvl} points={pts} fill="none" stroke="#e2e8f0" strokeWidth="1" />
              })}
              {radarAxes.map((axis, i) => {
                const angle = (Math.PI * 2 * i) / radarAxes.length - Math.PI / 2
                const x2 = 95 + 56 * Math.cos(angle)
                const y2 = 95 + 56 * Math.sin(angle)
                const lx = 95 + 74 * Math.cos(angle)
                const ly = 95 + 74 * Math.sin(angle)
                return (
                  <g key={`${axis.label}-${i}`}>
                    <line x1="95" y1="95" x2={x2} y2={y2} stroke="#cbd5e1" strokeWidth="1" />
                    <text x={lx} y={ly} textAnchor="middle" fontSize="6.6" fontWeight="700" fill="#334155">
                      {axis.label}
                    </text>
                    <text x={lx} y={ly + 8} textAnchor="middle" fontSize="6.4" fontWeight="800" fill="#4338ca">
                      {axis.val}%
                    </text>
                  </g>
                )
              })}
              <polygon
                points={radarPoints}
                fill="rgba(79, 70, 229, 0.18)"
                stroke="#4f46e5"
                strokeWidth="2"
              />
            </svg>
          </div>
        </div>

        {/* Column 2: Career Growth Potential */}
        <div className={styles.card}>
          <div className={styles.cardTitle}>CAREER GROWTH POTENTIAL</div>
          <div className={styles.growthStrip}>
            {careerPaths.map((g, i) => (
              <div key={`${g.role}-${i}`} className={styles.growthItem}>
                <div className={styles.growthItemHeader}>
                  <span>{g.role}</span>
                  <strong>{g.match}%</strong>
                </div>
                <div className={styles.barTrack}>
                  <div
                    className={styles.barFill}
                    style={{
                      width: `${g.match}%`,
                      background: g.match >= 75 ? '#16a34a' : g.match >= 55 ? '#d97706' : '#dc2626',
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Column 3: Market-Based Improvement Priorities */}
        <div className={styles.card}>
          <div className={styles.cardTitle}>MARKET-BASED IMPROVEMENT PRIORITIES</div>
          <ol className={styles.priorityList}>
            {growthList.map((item, i) => (
              <li key={`${i}-${item}`} className={styles.priorityItem}>
                <span className={styles.priorityNum}>{i + 1}</span>
                <span className={styles.priorityText}>{item}</span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Band 4: 3-Column Positioning, Industry Alignment & Coach Notes */}
      <section className={styles.rowGridThree}>
        {/* Column 1: Resume Positioning Intelligence */}
        <div className={styles.card}>
          <div className={styles.cardTitle}>RESUME POSITIONING INTELLIGENCE™</div>
          <p className={styles.positioningNote}>
            {!embedded && 'Your resume is kept private and not shared with recruiters. '}
            Strengthen visibility around:
          </p>
          <div className={styles.positioningChips}>
            {[
              { icon: 'file' as HrIconName, label: 'Project Storytelling' },
              { icon: 'cpu' as HrIconName, label: 'Architecture Clarity' },
              { icon: 'trending' as HrIconName, label: 'Business Impact' },
              { icon: 'shield' as HrIconName, label: 'Production Ownership' },
              { icon: 'target' as HrIconName, label: 'Technical Depth' },
            ].map((chip) => (
              <div key={chip.label} className={styles.positioningChip}>
                <HrIcon name={chip.icon} size={13} />
                <span>{chip.label}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Column 2: Industry Alignment + Strengths & Development Areas */}
        <div className={styles.card}>
          <div className={styles.cardTitle}>INDUSTRY ALIGNMENT</div>
          <div className={styles.alignmentRow}>
            <svg className={styles.alignSvg} viewBox="0 0 64 64" aria-hidden="true">
              <circle cx="32" cy="32" r="25" fill="none" stroke="#e2e8f0" strokeWidth="6" />
              <circle
                cx="32"
                cy="32"
                r="25"
                fill="none"
                stroke="#16a34a"
                strokeWidth="6"
                strokeDasharray={2 * Math.PI * 25}
                strokeDashoffset={2 * Math.PI * 25 * (1 - industryAlignment / 100)}
                strokeLinecap="round"
                transform="rotate(-90 32 32)"
              />
              <text
                x="32"
                y="32"
                textAnchor="middle"
                dominantBaseline="central"
                fontSize="13"
                fontWeight="800"
                fill="#141638"
              >
                {industryAlignment}%
              </text>
            </svg>
            <div className={styles.insightsTwoCol}>
              <div className={styles.insightColumn}>
                <div className={styles.strengthHead}>TOP STRENGTHS</div>
                <ul className={styles.strengthsList}>
                  {strengthsList.slice(0, 2).map((text, i) => (
                    <li key={`${i}-${text}`}>
                      <HrIcon name="check" size={11} />
                      <span>{text}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className={styles.insightColumn}>
                <div className={styles.growthHead}>DEVELOPMENT AREAS</div>
                <ul className={styles.growthAreasList}>
                  {growthList.slice(0, 2).map((text, i) => (
                    <li key={`${i}-${text}`}>
                      <span aria-hidden="true">•</span>
                      <span>{text}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>

        {/* Column 3: AI Career Coach Notes */}
        <div className={styles.card}>
          <div className={styles.cardTitle}>AI CAREER COACH NOTES™</div>
          <div className={styles.coachBubble}>
            <span className={styles.coachAvatar} aria-hidden="true">
              <HrIcon name="bot" size={18} />
            </span>
            <p className={styles.coachQuote}>{coachNotes}</p>
          </div>
          <div className={styles.coachAttribution}>— HireRighttt AI Career Coach</div>
        </div>
      </section>

      {/* Footer Band */}
      <footer className={styles.footerRibbon}>
        <div className={styles.footerTopRow}>
          <div className={styles.finalStatusGroup}>
            <span>FINAL CAREER STATUS:</span>
            <div className={styles.finalStatusPill}>
              <HrIcon name="check" size={13} /> {statusLabel} ({careerScore}/100)
            </div>
          </div>

          <div className={styles.recommendedRoles}>
            <span>RECOMMENDED FOR:</span>
            {recommendedRoles.map((role, i) => (
              <span key={`${role}-${i}`} className={styles.rolePill}>
                {role}
              </span>
            ))}
          </div>
        </div>

        <div className={styles.nextStepBox}>
          <strong>NEXT RECOMMENDED STEP:</strong>
          <span>{nextRecommendedStep}</span>
        </div>

        {(onRetake || onContinue) && (
          <div className={styles.actionButtonRow} data-download-exclude>
            {onRetake && (
              <button type="button" className={styles.secondaryBtn} onClick={onRetake}>
                Retake Interview with Ava
              </button>
            )}
            {onContinue && (
              <button type="button" className={styles.primaryBtn} onClick={onContinue}>
                Go to dashboard →
              </button>
            )}
          </div>
        )}
      </footer>
    </div>
  )
}
