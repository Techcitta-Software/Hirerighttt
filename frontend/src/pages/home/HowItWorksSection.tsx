import { Link } from 'react-router-dom'
import { STEPS } from './content'
import { SECTION_ID } from './scrollToSection'
import styles from '../HomePage.module.css'

/** Compact three-step workflow row on open hairline dividers (zero card boxes). */
export function HowItWorksSection() {
  return (
    <section
      className={`${styles.section} ${styles.sectionTinted}`}
      id={SECTION_ID.how}
      tabIndex={-1}
      aria-labelledby="how-title"
    >
      <div className={styles.mkContainer}>
        <div className={styles.sectionHead}>
          <div>
            <p className={styles.eyebrow}>How it works</p>
            <h2 id="how-title" className={styles.sectionTitle}>
              Three simple steps.
            </h2>
          </div>
          <p className={styles.sectionAside}>
            Whether you are proving your skills or shortlisting applicants, every session stays structured and calm.
          </p>
        </div>

        <ol className={styles.steps}>
          {STEPS.map((step) => (
            <li key={step.num} className={styles.stepItem}>
              <span className={styles.stepNumber}>{step.num}</span>
              <h3 className={styles.stepTitle}>{step.title}</h3>
              <p className={styles.stepText}>{step.text}</p>
            </li>
          ))}
        </ol>

        <div className={styles.howLinks}>
          <Link to="/career-view" className={styles.inlineLink}>
            Explore sample 360° Report <span aria-hidden="true">→</span>
          </Link>
          <Link to="/organizations" className={styles.inlineLink}>
            Hiring with Ava <span aria-hidden="true">→</span>
          </Link>
        </div>
      </div>
    </section>
  )
}
