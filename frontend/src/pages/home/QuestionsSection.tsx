import { Link } from 'react-router-dom'
import { QUESTIONS } from './content'
import styles from '../HomePage.module.css'

/** Before you start: short, open answers about cost, preparation, the camera, recording and privacy. No accordion. */
export function QuestionsSection() {
  return (
    <section className={styles.section} aria-labelledby="questions-title">
      <div className={`${styles.container} ${styles.faq}`}>
        <div className={styles.faqHead}>
          <p className={styles.eyebrow}>before you start</p>
          <h2 id="questions-title" className={styles.sectionTitle}>
            fair, private and up to you.
          </h2>
          <p className={styles.faqLead}>
            the things people ask before their first interview. the full detail is in our{' '}
            <Link to="/privacy" className={styles.inlineLink}>
              privacy policy
            </Link>
            .
          </p>
        </div>

        <ul className={styles.faqList}>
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
