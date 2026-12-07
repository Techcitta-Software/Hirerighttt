import { InterviewerPortrait } from '../../components/interview/InterviewerPortrait'
import { defaultInterviewer } from '../../lib/interviewerPersona'
import { useMarketingReveal } from '../../lib/useMarketingReveal'
import { STEPS } from './content'
import { SECTION_ID } from './scrollToSection'
import styles from '../HomePage.module.css'

/** Three steps on one hairline, with a short aside next to the heading. */
export function HowItWorksSection() {
  const { ref, revealProps } = useMarketingReveal<HTMLOListElement>()

  return (
    <section className={styles.section} id={SECTION_ID.how} tabIndex={-1} aria-labelledby="how-title">
      <div className={styles.mkContainer}>
        <div className={styles.sectionHead}>
          <div className={styles.sectionHeadMain}>
            <p className={styles.eyebrow}>How it works</p>
            <h2 id="how-title" className={styles.sectionTitle}>
              Three steps. One conversation.
            </h2>
          </div>
          <p className={styles.sectionAside}>
            Nothing to prepare. Ava asks about what you&apos;ve already done, one question at a time, and waits for
            your answer.
          </p>
        </div>

        <ol ref={ref} {...revealProps} className={`${styles.steps} ${styles.reveal}`}>
          {STEPS.map((step, i) => (
            <li key={step.title} className={styles.step}>
              {i === 1 ? (
                <span className={`${styles.stepNumber} ${styles.stepAva}`} aria-hidden="true">
                  <InterviewerPortrait persona={defaultInterviewer()} px={36} alt="" name="Ava" fallback={step.num} />
                </span>
              ) : (
                <span className={styles.stepNumber} aria-hidden="true">
                  {step.num}
                </span>
              )}
              <h3 className={styles.stepTitle}>{step.title}</h3>
              <p className={styles.stepText}>{step.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}
