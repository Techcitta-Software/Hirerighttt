import type { MouseEvent } from 'react'
import { Link } from 'react-router-dom'
import { SECTION_ID, onSectionLinkClick } from './scrollToSection'
import styles from '../HomePage.module.css'

type Props = { onStart: (e: MouseEvent<HTMLButtonElement>) => void }

/** Single-column centered editorial hero rendered immediately at full opacity. */
export function HeroSection({ onStart }: Props) {
  return (
    <section className={styles.hero} aria-labelledby="hero-title">
      <div className={styles.heroBackdrop} aria-hidden="true" />

      <div className={styles.mkContainer}>
        <div className={styles.heroInner}>
          <h1 id="hero-title" className={styles.heroTitle}>
            There are plenty of jobs.
            <br />
            Which ones <em className={styles.serif}>fit you?</em>
          </h1>
          <p className={styles.heroLead}>
            Have a calm 15-minute conversation with Ava by voice or keyboard, then get your 360° Career Report.
          </p>

          <div className={styles.heroActions}>
            <Link to="/signup" state={{ explicitSignup: true }} className={styles.btnPrimary}>
              Start free interview{' '}
              <span aria-hidden="true" className={styles.arrow}>
                →
              </span>
            </Link>
            <button type="button" className={styles.btnSecondary} onClick={onStart}>
              Try a sample question
            </button>
          </div>

          <p className={styles.heroReassurance}>₹0 first interview &amp; job invites · Speak or type · ~15 minutes</p>

          <p className={styles.heroBridges}>
            <a
              className={styles.inlineLink}
              href={`#${SECTION_ID.report}`}
              onClick={(e) => onSectionLinkClick(e, SECTION_ID.report)}
            >
              See sample 360° Report
            </a>
            <span aria-hidden="true" className={styles.bridgeSep}>
              ·
            </span>
            <span>
              Hiring for a team?{' '}
              <Link to="/organizations" className={styles.inlineLink}>
                Explore Organisations <span aria-hidden="true">→</span>
              </Link>
            </span>
          </p>
        </div>
      </div>
    </section>
  )
}
