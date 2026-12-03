import type { MouseEvent } from 'react'
import { InterviewPreview } from './InterviewPreview'
import { SECTION_ID, onSectionLinkClick } from './scrollToSection'
import styles from '../HomePage.module.css'

type Props = { onStart: (e: MouseEvent<HTMLButtonElement>) => void }

/** Static hero: headline, one sentence, the primary CTA and the interview illustration. No motion. */
export function HeroSection({ onStart }: Props) {
  return (
    <section className={styles.hero} aria-labelledby="hero-title">
      <div className={styles.heroBackdrop} aria-hidden="true" />

      <div className={`${styles.container} ${styles.heroInner}`}>
        <h1 id="hero-title" className={styles.heroTitle}>
          there are plenty of jobs.
          <br />
          which ones <span className={styles.serif}>fit you?</span>
        </h1>
        <p className={styles.heroDesc}>
          talk with ava, our ai interviewer, for about 15 minutes. then get a career report that shows the roles that
          fit you and what to work on next.
        </p>
        <div className={styles.heroActions}>
          <button type="button" className={styles.button} onClick={onStart}>
            start the conversation{' '}
            <span aria-hidden="true" className={styles.arrow}>
              →
            </span>
          </button>
          <a
            className={styles.heroLink}
            href={`#${SECTION_ID.report}`}
            onClick={(e) => onSectionLinkClick(e, SECTION_ID.report)}
          >
            see a sample report
          </a>
        </div>

        <div className={styles.heroStage}>
          <InterviewPreview />
        </div>
      </div>
    </section>
  )
}
