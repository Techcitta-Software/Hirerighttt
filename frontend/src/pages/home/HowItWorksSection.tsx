import { STEPS } from './content'
import { SECTION_ID } from './scrollToSection'
import styles from '../HomePage.module.css'

/** Three steps on one hairline, with a short aside next to the heading. */
export function HowItWorksSection() {
  return (
    <section className={styles.section} id={SECTION_ID.how} tabIndex={-1} aria-labelledby="how-title">
      <div className={styles.container}>
        <div className={styles.sectionHead}>
          <div className={styles.sectionHeadMain}>
            <p className={styles.eyebrow}>how it works</p>
            <h2 id="how-title" className={styles.sectionTitle}>
              three steps. one conversation.
            </h2>
          </div>
          <p className={styles.sectionAside}>
            nothing to prepare. ava asks about what you&apos;ve already done, one question at a time, and waits for
            your answer.
          </p>
        </div>

        <ol className={styles.steps}>
          {STEPS.map((step, i) => (
            <li key={step.title} className={styles.step}>
              <span className={styles.stepNumber} aria-hidden="true">
                {i + 1}
              </span>
              <h3 className={styles.stepTitle}>{step.title}</h3>
              <p className={styles.stepText}>{step.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}
