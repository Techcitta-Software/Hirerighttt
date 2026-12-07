import { Link } from 'react-router-dom'
import { useMarketingReveal } from '../../lib/useMarketingReveal'
import { QUESTIONS } from './content'
import styles from '../HomePage.module.css'

/** Before you start: short, open answers about cost, preparation, camera, recording, and privacy. No accordion. */
export function QuestionsSection() {
  const { ref, revealProps } = useMarketingReveal<HTMLUListElement>()

  return (
    <section className={`${styles.section} ${styles.sectionWash}`} aria-labelledby="questions-title">
      <div className={`${styles.mkContainer} ${styles.faq}`}>
        <div className={styles.faqHead}>
          <p className={styles.eyebrow}>Before you start</p>
          <h2 id="questions-title" className={styles.sectionTitle}>
            Fair, private, and up to you.
          </h2>
          <p className={styles.faqLead}>
            The things candidates ask before their first interview. Read our{' '}
            <Link to="/privacy" className={styles.inlineLink}>
              Privacy Policy
            </Link>{' '}
            or check{' '}
            <Link to="/pricing" className={styles.inlineLink}>
              Pricing
            </Link>
            .
          </p>
        </div>

        <ul ref={ref} {...revealProps} className={`${styles.faqList} ${styles.reveal}`}>
          {QUESTIONS.map((item) => (
            <li key={item.q} className={styles.faqItem}>
              <h3 className={styles.faqQ}>{item.q}</h3>
              <p className={styles.faqA}>{item.a}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
