import type { CSSProperties } from 'react'
import { InterviewerPortrait } from '../../components/interview/InterviewerPortrait'
import { defaultInterviewer } from '../../lib/interviewerPersona'
import styles from '../HomePage.module.css'

/** Illustrative numbers for the static sample card. Not real results. */
const SAMPLE_SCORE = 72

const SAMPLE_AREAS: { label: string; value: number }[] = [
  { label: 'communication', value: 78 },
  { label: 'problem solving', value: 71 },
  { label: 'role knowledge', value: 64 },
]

const SAMPLE_ROLES: { role: string; match: number }[] = [
  { role: 'product analyst', match: 82 },
  { role: 'business analyst', match: 76 },
  { role: 'customer success lead', match: 68 },
]

/** Static sample of the career report: roles first, then the score, strengths and ava's note. Not interactive. */
export function ReportPreview() {
  return (
    <figure className={styles.sample} aria-labelledby="sample-caption">
      <div className={styles.sampleCard}>
        <div className={styles.sampleHead}>
          <span className={styles.sampleBrand}>career report</span>
          <span className={styles.sampleBadge}>sample</span>
        </div>

        <div className={styles.sampleBlock}>
          <p className={styles.sampleLabel}>roles that fit</p>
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
              aria-label={`Sample career score ${SAMPLE_SCORE} out of 100`}
            >
              <span aria-hidden="true">{SAMPLE_SCORE}</span>
            </div>
            <p className={styles.sampleRingLabel}>career score</p>
          </div>
          <div>
            <p className={styles.sampleLabel}>score by area</p>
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
            <p className={styles.sampleLabel}>strength</p>
            <p className={styles.sampleNote}>explains ideas simply</p>
          </div>
          <div>
            <p className={styles.sampleLabel}>work on next</p>
            <p className={styles.sampleNote}>back answers with results</p>
          </div>
        </div>

        <div className={styles.sampleAva}>
          <span className={styles.avaDot}>
            <InterviewerPortrait persona={defaultInterviewer()} px={32} alt="" name="ava" />
          </span>
          <div>
            <p className={styles.sampleAvaLabel}>ava&apos;s note</p>
            <p className={styles.sampleAvaText}>
              your examples are strong and you explain ideas clearly. next time, add a number that shows the impact.
            </p>
          </div>
        </div>
      </div>

      <figcaption id="sample-caption" className={styles.caption}>
        illustrative sample. not a real person&apos;s results.
      </figcaption>
    </figure>
  )
}
