import { useState, type CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import s from './RecruitersSection.module.css'

interface Candidate {
  initials: string
  name: string
  role: string
  score: number
  tags: string[]
  tint: string
  ink: string
  metrics: [number, number, number]
  insight: string
}

const CANDIDATES: Candidate[] = [
  {
    initials: 'AR',
    name: 'A. Rivera',
    role: 'Senior Backend',
    score: 88,
    tags: ['Go', 'Payments', 'Lead'],
    tint: '#E3EAFD',
    ink: '#1B3FB8',
    metrics: [88, 92, 80],
    insight:
      'Consistently strong reasoning on distributed-systems questions, with clear trade-offs. Recommend a deeper technical round.',
  },
  {
    initials: 'JC',
    name: 'J. Chen',
    role: 'Full-stack',
    score: 81,
    tags: ['React', 'Node', 'Mentor'],
    tint: '#DDF4F8',
    ink: '#0B6676',
    metrics: [82, 80, 86],
    insight: 'Collaborates well and explains ideas simply. Probe backend depth in the next round.',
  },
  {
    initials: 'MO',
    name: 'M. Okafor',
    role: 'Platform',
    score: 79,
    tags: ['K8s', 'SRE', 'Cloud'],
    tint: '#EEE8FD',
    ink: '#5B34B5',
    metrics: [76, 84, 74],
    insight: 'Solid on reliability and incident handling. Worth testing payments domain knowledge.',
  },
  {
    initials: 'SP',
    name: 'S. Patel',
    role: 'Data Eng.',
    score: 76,
    tags: ['Spark', 'SQL', 'ML'],
    tint: '#E9EDF6',
    ink: '#3D4866',
    metrics: [74, 82, 72],
    insight: 'Capable with data pipelines. Ask about experience with transactional services.',
  },
]

const METRIC_LABELS = ['Communication', 'Technical', 'Collaboration'] as const

const AXES: ReadonlyArray<readonly [number, number]> = [
  [0, -95],
  [82, 47],
  [-82, 47],
]

function radarPoints(values: readonly [number, number, number]): string {
  return AXES.map(
    (axis, idx) =>
      `${(130 + (axis[0] * values[idx]) / 100).toFixed(1)},${(120 + (axis[1] * values[idx]) / 100).toFixed(1)}`,
  ).join(' ')
}

const AVERAGE_METRICS: [number, number, number] = [
  CANDIDATES.reduce((sum, c) => sum + c.metrics[0], 0) / CANDIDATES.length,
  CANDIDATES.reduce((sum, c) => sum + c.metrics[1], 0) / CANDIDATES.length,
  CANDIDATES.reduce((sum, c) => sum + c.metrics[2], 0) / CANDIDATES.length,
]

const AVERAGE_POINTS = radarPoints(AVERAGE_METRICS)

export function RecruitersSection() {
  const [picked, setPicked] = useState(0)
  const selected = CANDIDATES[picked]
  const swapClass = picked % 2 === 1 ? s.swapB : s.swapA
  const ringDash = `${(selected.score * 3.267).toFixed(1)} 326.7`
  const radarPath = `M${radarPoints(selected.metrics).split(' ').join(' L')} Z`

  return (
    <section id="recruiters" tabIndex={-1} className={s.recSec} aria-labelledby="recruiters-title">
      <div className={s.inner}>
        <header className={`${s.header} ${s.rise}`}>
          <div className={s.titleWrap}>
            <div className={s.eyebrow}>FOR RECRUITERS</div>
            <h2 id="recruiters-title" className={s.heading}>
              Find the right talent.
              <br />
              <span className={s.serif}>With intelligence.</span>
            </h2>
          </div>

          <div className={s.leadCol}>
            <p className={s.leadCopy}>
              A command center for modern hiring: every interview scored, every candidate explained,
              every decision backed by evidence.
            </p>
            <Link to="/organizations" className={s.cta}>
              Explore Recruiter Platform →
            </Link>
          </div>
        </header>

        <div className={s.deck} aria-label="Interactive product preview with sample data">
          <div className={`${s.searchBar} ${s.rise} ${s.d1}`}>
            <svg
              aria-hidden="true"
              width={18}
              height={18}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
            >
              <circle cx={11} cy={11} r={7} />
              <path d="M20 20l-4-4" />
            </svg>
            <span className={s.searchQuery}>Senior backend engineer · payments · 5+ yrs</span>
            <span className={s.sampleTag}>Sample data</span>
            <span className={s.filtersPill}>Filters</span>
          </div>

          <div className={s.grid}>
            <div className={`${s.shortlistCard} ${s.rise} ${s.d2}`}>
              <h3 className={s.cardTitle}>Shortlist</h3>
              {CANDIDATES.map((person, index) => {
                const isSelected = index === picked
                return (
                  <button
                    key={person.initials}
                    type="button"
                    className={`${s.candidateBtn} ${s.lift}`}
                    aria-pressed={isSelected}
                    onClick={() => setPicked(index)}
                    style={{
                      borderColor: isSelected ? '#2250E0' : 'transparent',
                      backgroundColor: isSelected ? '#EEF3FF' : '#F8FAFD',
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className={s.avatarBadge}
                      style={{ backgroundColor: person.tint, color: person.ink }}
                    >
                      {person.initials}
                    </span>
                    <span className={s.candidateMeta}>
                      <span className={s.candidateName}>{person.name}</span>
                      <span className={s.candidateRole}>{person.role}</span>
                    </span>
                    <span className={s.candidateScore}>{person.score}</span>
                  </button>
                )
              })}
            </div>

            <div className={`${s.spotlightCard} ${s.rise} ${s.d3}`}>
              <div className={s.glow} aria-hidden="true" />
              <div className={`${s.spotlightHead} ${swapClass}`}>
                <svg
                  role="img"
                  aria-label={`Fit score ${selected.score} out of 100`}
                  width={128}
                  height={128}
                  viewBox="0 0 128 128"
                >
                  <circle cx={64} cy={64} r={52} fill="none" stroke="#2A3D80" strokeWidth={12} />
                  <circle
                    className={s.ring}
                    cx={64}
                    cy={64}
                    r={52}
                    fill="none"
                    stroke="#7FE6F5"
                    strokeWidth={12}
                    strokeLinecap="round"
                    strokeDasharray={ringDash}
                    transform="rotate(-90 64 64)"
                  />
                  <text
                    x={64}
                    y={70}
                    textAnchor="middle"
                    fill="#FFFFFF"
                    fontSize={34}
                    fontWeight={800}
                  >
                    {selected.score}
                  </text>
                  <text x={64} y={90} textAnchor="middle" fill="#C9D4F5" fontSize={12}>
                    fit score
                  </text>
                </svg>

                <div className={s.spotlightTitleWrap}>
                  <div className={s.spotlightName}>{selected.name}</div>
                  <div className={s.spotlightRole}>{selected.role}</div>
                </div>
              </div>

              <div className={`${s.tagsRow} ${swapClass}`}>
                {selected.tags.map((tag) => (
                  <span key={tag} className={s.tagChip}>
                    {tag}
                  </span>
                ))}
              </div>

              <div className={`${s.insightBox} ${swapClass}`}>
                <h3 className={s.insightTitle}>AI insight</h3>
                <p className={s.insightCopy}>{selected.insight}</p>
              </div>
            </div>

            <div className={`${s.shapeCard} ${s.rise} ${s.d4}`}>
              <h3 className={s.cardTitle}>Skill shape</h3>
              <div className={s.legend}>
                <span className={s.legendItem}>
                  <span aria-hidden="true" className={s.legendBar} />
                  Selected
                </span>
                <span className={s.legendItem}>
                  <span aria-hidden="true" className={s.legendDashed} />
                  Shortlist average
                </span>
              </div>

              <svg
                role="img"
                aria-label="Triangle chart of communication, technical and collaboration scores; values listed below"
                viewBox="0 0 260 210"
                className={s.radarSvg}
              >
                <polygon points="130,25 212,167 48,167" fill="none" stroke="#DCE3F2" />
                <polygon points="130,72 171,144 89,144" fill="none" stroke="#DCE3F2" />
                <path d="M130 120V25M130 120L212 167M130 120L48 167" stroke="#DCE3F2" />
                <polygon
                  points={AVERAGE_POINTS}
                  fill="none"
                  stroke="#6B7591"
                  strokeWidth={2}
                  strokeDasharray="5 4"
                />
                <path
                  className={s.shape}
                  d={radarPath}
                  style={{ d: `path('${radarPath}')` } as CSSProperties}
                  fill="rgba(34, 80, 224, 0.18)"
                  stroke="#2250E0"
                  strokeWidth={3}
                  strokeLinejoin="round"
                />
                <text
                  x={130}
                  y={15}
                  textAnchor="middle"
                  fontSize={12}
                  fontWeight={700}
                  fill="#0F1B3D"
                >
                  Communication
                </text>
                <text
                  x={212}
                  y={188}
                  textAnchor="middle"
                  fontSize={12}
                  fontWeight={700}
                  fill="#0F1B3D"
                >
                  Technical
                </text>
                <text
                  x={48}
                  y={188}
                  textAnchor="middle"
                  fontSize={12}
                  fontWeight={700}
                  fill="#0F1B3D"
                >
                  Collaboration
                </text>
              </svg>

              <div className={s.metricsList}>
                {METRIC_LABELS.map((label, idx) => (
                  <div key={label} className={s.metricRow}>
                    <span className={s.metricLabel}>{label}</span>
                    <span className={s.metricValue}>{selected.metrics[idx]}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
