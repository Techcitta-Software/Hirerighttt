import type { MouseEvent } from 'react'
import { Link } from 'react-router-dom'
import { InterviewerPortrait } from '../../components/interview/InterviewerPortrait'
import { defaultInterviewer } from '../../lib/interviewerPersona'
import { useMarketingReveal } from '../../lib/useMarketingReveal'
import styles from '../HomePage.module.css'

type Props = { onStart: (e: MouseEvent<HTMLButtonElement>) => void }

/** Dark #141638 closing CTA band with 72px Ava portrait and dual candidate actions. */
export function ClosingSection({ onStart }: Props) {
  const persona = defaultInterviewer()
  const { ref, revealProps } = useMarketingReveal<HTMLDivElement>()

  return (
    <section className={styles.closing} aria-labelledby="closing-title">
      <div ref={ref} {...revealProps} className={`${styles.mkContainer} ${styles.closingInner} ${styles.reveal}`}>
        <span className={styles.closingAva}>
          <InterviewerPortrait
            persona={persona}
            px={72}
            alt={`Ava, our AI interviewer — guided by ${persona.name}`}
            name="Ava"
          />
        </span>
        <h2 id="closing-title" className={styles.closingTitle}>
          Fifteen minutes. <em className={styles.closingAccent}>A clearer next step.</em>
        </h2>
        <p className={styles.closingText}>
          No long forms. Upload your résumé up to 2 MB or start straight away — speak or type, and get your 360° Career
          Report.
        </p>

        <div className={styles.closingActions}>
          <Link to="/signup" state={{ explicitSignup: true }} className={styles.btnInverse}>
            Start free interview{' '}
            <span aria-hidden="true" className={styles.arrow}>
              →
            </span>
          </Link>
          <button type="button" className={styles.btnGhostDark} onClick={onStart}>
            Try a sample question
          </button>
        </div>

        <p className={styles.closingMeta}>
          <span>₹0 first interview</span>
          <span aria-hidden="true">·</span>
          <span>Speak or type</span>
          <span aria-hidden="true">·</span>
          <Link to="/organizations" className={styles.closingOrgLink}>
            For organisations <span aria-hidden="true">→</span>
          </Link>
        </p>
      </div>
    </section>
  )
}
