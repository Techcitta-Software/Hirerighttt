import type { MouseEvent } from 'react'
import { InterviewerPortrait } from '../../components/interview/InterviewerPortrait'
import { defaultInterviewer } from '../../lib/interviewerPersona'
import styles from '../HomePage.module.css'

type Props = { onStart: (e: MouseEvent<HTMLButtonElement>) => void }

/** Closing CTA: a quiet bookend to the hero wash, with ava's face above the headline. */
export function ClosingSection({ onStart }: Props) {
  return (
    <section className={styles.closing} aria-labelledby="closing-title">
      <div className={`${styles.container} ${styles.closingInner}`}>
        <span className={styles.closingAva}>
          <InterviewerPortrait persona={defaultInterviewer()} px={72} alt="ava, our ai interviewer" name="ava" />
        </span>
        <h2 id="closing-title" className={styles.closingTitle}>
          fifteen minutes. <span className={styles.closingSoft}>a clearer next step.</span>
        </h2>
        <p className={styles.closingText}>
          no long forms. just a conversation about what you&apos;ve done and what you want next.
        </p>
        <button type="button" className={styles.button} onClick={onStart}>
          start my conversation{' '}
          <span aria-hidden="true" className={styles.arrow}>
            →
          </span>
        </button>
        <p className={styles.closingMeta}>
          <span>free account</span>
          <span aria-hidden="true">·</span>
          <span>first interview included</span>
          <span aria-hidden="true">·</span>
          <span>speak or type</span>
        </p>
      </div>
    </section>
  )
}
