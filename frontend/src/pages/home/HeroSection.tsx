import type { MouseEvent } from 'react'
import { Link } from 'react-router-dom'
import { HrIcon } from '../../components/HrIcon'
import { InterviewerPortrait } from '../../components/interview/InterviewerPortrait'
import { defaultInterviewer } from '../../lib/interviewerPersona'
import { HERO_CONTENT } from './content'
import { SECTION_ID, scrollToSection } from './scrollToSection'
import styles from '../HomePage.module.css'

type Props = { onStart: (e: MouseEvent<HTMLButtonElement>) => void }

/** Simple two-column hero with clear actions and a lightweight Ava sample conversation. */
export function HeroSection({ onStart }: Props) {
  const persona = defaultInterviewer()
  const { preview } = HERO_CONTENT

  return (
    <section className={styles.hero} id={SECTION_ID.hero} tabIndex={-1} aria-labelledby="hero-title">
      <div className={`${styles.mkContainer} ${styles.heroGrid}`}>
        <div className={styles.heroCopy}>
          <p className={styles.eyebrow}>{HERO_CONTENT.eyebrow}</p>

          <h1 id="hero-title" className={styles.heroTitle}>
            {HERO_CONTENT.headlinePlain}{' '}
            <em className={styles.serif}>{HERO_CONTENT.serifItalicAccent}</em>
          </h1>

          <p className={styles.heroLead}>{HERO_CONTENT.subheadline}</p>

          <div className={styles.heroActions}>
            <Link to="/signup" state={{ explicitSignup: true }} className={styles.btnPrimary}>
              Start free interview <HrIcon name="arrow-right" size={17} />
            </Link>
            <button type="button" className={styles.btnSecondary} onClick={onStart}>
              Try a sample question
            </button>
          </div>

          <p className={styles.heroReassurance}>{HERO_CONTENT.reassuranceLine}</p>

          <nav className={styles.heroBridges} aria-label="Quick links">
            <a
              href={`#${SECTION_ID.how}`}
              className={styles.inlineLink}
              onClick={(e) => {
                e.preventDefault()
                scrollToSection(SECTION_ID.how)
              }}
            >
              How it works
            </a>
            <span className={styles.bridgeSep} aria-hidden="true">
              ·
            </span>
            <Link to="/career-view" className={styles.inlineLink}>
              Sample 360° Report
            </Link>
            <span className={styles.bridgeSep} aria-hidden="true">
              ·
            </span>
            <Link to="/organizations" className={styles.inlineLink}>
              For hiring teams <span aria-hidden="true">→</span>
            </Link>
          </nav>
        </div>

        <div className={styles.previewFrame} aria-label="Illustrative conversation with Ava">
          <div className={styles.previewHead}>
            <span className={styles.avaAvatar}>
              <InterviewerPortrait persona={persona} px={40} alt="" name={preview.avaName} eager />
            </span>
            <div className={styles.avaMeta}>
              <strong className={styles.avaName}>{preview.avaName}</strong>
              <span className={styles.avaRole}>{preview.avaRole}</span>
            </div>
            <span className={styles.previewTag}>{preview.badge}</span>
          </div>

          <div className={styles.previewTurn}>
            <span className={styles.turnSpeaker}>Candidate</span>
            <p className={styles.turnQuote}>“{preview.userLine}”</p>
          </div>

          <div className={`${styles.previewTurn} ${styles.previewTurnAva}`}>
            <span className={styles.turnSpeakerBrand}>{preview.avaName}</span>
            <p className={styles.turnQuote}>“{preview.avaLine}”</p>
          </div>

          <p className={styles.previewFoot}>{preview.footnote}</p>
        </div>
      </div>
    </section>
  )
}
