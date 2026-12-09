import type { MouseEvent } from 'react'
import { Link } from 'react-router-dom'
import { HrIcon } from '../../components/HrIcon'
import { InterviewerPortrait } from '../../components/interview/InterviewerPortrait'
import { defaultInterviewer } from '../../lib/interviewerPersona'
import { SECTION_ID } from './scrollToSection'
import styles from '../HomePage.module.css'

type Props = { onStart: (e: MouseEvent<HTMLButtonElement>) => void }

/** Compact dark #141638 closing band with Ava portrait and direct start/sample actions. */
export function ClosingSection({ onStart }: Props) {
  const persona = defaultInterviewer()

  return (
    <section
      className={styles.closing}
      id={SECTION_ID.closing}
      tabIndex={-1}
      aria-labelledby="closing-title"
    >
      <div className={`${styles.mkContainer} ${styles.closingInner}`}>
        <span className={styles.closingAva}>
          <InterviewerPortrait
            persona={persona}
            px={64}
            alt="Ava, our AI interviewer"
            name="Ava"
          />
        </span>

        <h2 id="closing-title" className={styles.closingTitle}>
          Ready in 15 minutes.
        </h2>

        <p className={styles.closingText}>
          Speak or type anytime — no formatted résumé required.
        </p>

        <div className={styles.closingActions}>
          <Link to="/signup" state={{ explicitSignup: true }} className={styles.btnInverse}>
            Start free interview <HrIcon name="arrow-right" size={17} />
          </Link>
          <button type="button" className={styles.btnGhostDark} onClick={onStart}>
            Try a sample question
          </button>
        </div>

        <p className={styles.closingMeta}>
          <span>First interview ₹0</span>
          <span aria-hidden="true">·</span>
          <span>Employer invites always ₹0</span>
          <span aria-hidden="true">·</span>
          <Link to="/organizations" className={styles.closingOrgLink}>
            For hiring teams <span aria-hidden="true">→</span>
          </Link>
        </p>
      </div>
    </section>
  )
}
