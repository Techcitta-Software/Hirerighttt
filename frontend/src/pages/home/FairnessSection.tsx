import { Link } from 'react-router-dom'
import { HrIcon } from '../../components/HrIcon'
import { useMarketingReveal } from '../../lib/useMarketingReveal'
import { FAIRNESS_POINTS } from './content'
import styles from '../HomePage.module.css'

/** Four fairness commitments arranged in a clean 2×2 hairline crosshair grid. */
export function FairnessSection() {
  const { ref, revealProps } = useMarketingReveal<HTMLUListElement>()

  return (
    <section className={styles.section} id="fairness" tabIndex={-1} aria-labelledby="fairness-title">
      <div className={styles.mkContainer}>
        <div className={styles.sectionHead}>
          <div className={styles.sectionHeadMain}>
            <p className={styles.eyebrow}>Built for fairness</p>
            <h2 id="fairness-title" className={styles.sectionTitle}>
              Grounded in your work. Guided on your terms.
            </h2>
          </div>
          <p className={styles.sectionAside}>
            Structured around real signals instead of keyword filtering.{' '}
            <Link to="/why" className={styles.inlineLink}>
              Why HireRighttt <span aria-hidden="true">→</span>
            </Link>
          </p>
        </div>

        <ul ref={ref} {...revealProps} className={`${styles.fairnessGrid} ${styles.reveal}`}>
          {FAIRNESS_POINTS.map((item) => (
            <li key={item.title} className={styles.fairnessCell}>
              <span className={styles.fairnessIcon} aria-hidden="true">
                <HrIcon name={item.icon} size={20} strokeWidth={1.85} />
              </span>
              <h3 className={styles.fairnessTitle}>{item.title}</h3>
              <p className={styles.fairnessText}>{item.text}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
