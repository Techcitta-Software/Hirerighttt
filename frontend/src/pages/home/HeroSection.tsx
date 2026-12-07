import type { MouseEvent } from 'react'
import { Link } from 'react-router-dom'
import { InterviewerPortrait } from '../../components/interview/InterviewerPortrait'
import { defaultInterviewer } from '../../lib/interviewerPersona'
import { SECTION_ID, onSectionLinkClick } from './scrollToSection'
import styles from '../HomePage.module.css'

type Props = { onStart: (e: MouseEvent<HTMLButtonElement>) => void }

const HERO_ROLES = [
  { role: 'Product analyst', match: '82%' },
  { role: 'Business analyst', match: '76%' },
] as const

/** Unclipped 7:5 product-led split hero rendered immediately at full opacity. */
export function HeroSection({ onStart }: Props) {
  return (
    <section className={styles.hero} aria-labelledby="hero-title">
      <div className={styles.heroBackdrop} aria-hidden="true" />

      <div className={`${styles.mkContainer} ${styles.heroGrid}`}>
        <div className={styles.heroCopy}>
          <p className={styles.eyebrow}>AI career interviews</p>
          <h1 id="hero-title" className={styles.heroTitle}>
            There are plenty of jobs.
            <br />
            Which ones <em className={styles.serif}>fit you?</em>
          </h1>
          <p className={styles.heroLead}>
            Have a calm 15-minute conversation with Ava by voice or keyboard, then get an instant 360° Career Report.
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

        <figure className={styles.heroFigure} aria-labelledby="hero-showcase-caption">
          <div className={styles.heroShowcase}>
            <div className={styles.showcaseHead}>
              <div className={styles.showcaseIdentity}>
                <span className={styles.avaDot} aria-hidden="true">
                  <InterviewerPortrait persona={defaultInterviewer()} px={32} alt="" name="Ava" eager />
                </span>
                <span className={styles.showcaseTitle}>Ava · Career preview</span>
              </div>
              <span className={styles.showcasePill}>Illustrative sample</span>
            </div>

            <div className={styles.showcaseTop}>
              <div className={styles.showcaseRolesWrap}>
                <p className={styles.sampleLabel}>Roles that fit</p>
                <ul className={styles.showcaseRoles}>
                  {HERO_ROLES.map((item) => (
                    <li key={item.role} className={styles.showcaseRoleRow}>
                      <span className={styles.showcaseRoleName}>{item.role}</span>
                      <span className={styles.showcaseRoleMatch}>{item.match}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className={styles.scoreChip}>
                <span className={styles.scoreChipLabel}>Career Score</span>
                <span className={styles.scoreChipValue}>72</span>
              </div>
            </div>

            <div className={styles.showcaseDialogue}>
              <div className={styles.dialogueMeta}>
                <span className={styles.dialogueSpeaker}>Ava asks</span>
                <span className={styles.dialogueMode}>Voice or keyboard · 3:00 per question</span>
              </div>
              <p className={styles.dialogueQuote}>
                &ldquo;Tell me about one project you owned — and what you&apos;d change if you built it again.&rdquo;
              </p>
            </div>
          </div>

          <figcaption id="hero-showcase-caption" className={styles.caption}>
            Illustrative sample of matching roles, score snapshot, and AI follow-up.
          </figcaption>
        </figure>
      </div>
    </section>
  )
}
