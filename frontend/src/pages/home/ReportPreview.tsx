import type { CSSProperties } from 'react'
import { InterviewerPortrait } from '../../components/interview/InterviewerPortrait'
import { defaultInterviewer } from '../../lib/interviewerPersona'
import { useMarketingReveal } from '../../lib/useMarketingReveal'
import styles from '../HomePage.module.css'

/** Illustrative numbers for the static sample card. Not real results. */
const SAMPLE_SCORE = 72

const SAMPLE_AREAS: { label: string; value: number }[] = [
  { label: 'Communication', value: 78 },
  { label: 'Problem solving', value: 71 },
  { label: 'Role knowledge', value: 64 },
]

const SAMPLE_ROLES: { role: string; match: number }[] = [
  { role: 'Product analyst', match: 82 },
  { role: 'Business analyst', match: 76 },
  { role: 'Customer success lead', match: 68 },
]

/** Static sample of the career report: roles first, then the score, strengths and Ava's note. Not interactive. */
export function ReportPreview() {
  const { ref, revealProps } = useMarketingReveal<HTMLElement>()

  return (
    <figure ref={ref} {...revealProps} className={`${styles.sample} ${styles.reveal}`} aria-labelledby="sample-caption">
      <div className={styles.sampleCard}>
        <div className={styles.sampleHead}>
          <span className={styles.sampleBrand}>360° Career Report</span>
          <span className={styles.sampleBadge}>Illustrative sample</span>
        </div>

        <div className={styles.sampleBlock}>
          <p className={styles.sampleLabel}>Roles that fit</p>
          <ul className={styles.sampleRoles}>
            {SAMPLE_ROLES.map((r) => (
              <li key={r.role}>
                <span className={styles.sampleRole}>{r.role}</span>
                <span className={styles.sampleMatch}>{r.match}% match</span>
              </li>
            ))}
          </ul>
        </div>

        <div className={`${styles.sampleBlock} ${styles.sampleScore}`}>
          <div className={styles.sampleScoreMain}>
            <div
              className={styles.sampleRing}
              style={{ '--score': SAMPLE_SCORE } as CSSProperties}
              role="img"
              aria-label={`Sample Career Score ${SAMPLE_SCORE} out of 100`}
            >
              <span aria-hidden="true">{SAMPLE_SCORE}</span>
            </div>
            <p className={styles.sampleRingLabel}>Career Score</p>
          </div>
          <div>
            <p className={styles.sampleLabel}>Score by area</p>
            <ul className={styles.sampleBars}>
              {SAMPLE_AREAS.map((a) => (
                <li key={a.label}>
                  <span className={styles.sampleBarLabel}>{a.label}</span>
                  <span className={styles.sampleValue}>{a.value}</span>
                  <span className={styles.sampleTrack} aria-hidden="true">
                    <span className={styles.sampleFill} style={{ width: `${a.value}%` }} />
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className={`${styles.sampleBlock} ${styles.samplePair}`}>
          <div>
            <p className={styles.sampleLabel}>Strength</p>
            <p className={styles.sampleNote}>Explains ideas simply</p>
          </div>
          <div>
            <p className={styles.sampleLabel}>Work on next</p>
            <p className={styles.sampleNote}>Back answers with results</p>
          </div>
        </div>

        <div className={styles.sampleAva}>
          <span className={styles.avaDot} aria-hidden="true">
            <InterviewerPortrait persona={defaultInterviewer()} px={32} alt="" name="Ava" />
          </span>
          <div>
            <p className={styles.sampleAvaLabel}>Ava&apos;s note</p>
            <p className={styles.sampleAvaText}>
              Your examples are strong and you explain ideas clearly. Next time, add a metric that shows the impact.
            </p>
          </div>
        </div>
      </div>

      <figcaption id="sample-caption" className={styles.caption}>
        Illustrative sample. Not a real person&apos;s results.
      </figcaption>
    </figure>
  )
}
