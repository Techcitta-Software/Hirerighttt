import { useState } from 'react'
import { Link } from 'react-router-dom'
import { HrIcon } from '../../components/HrIcon'
import { QUESTIONS } from './content'
import { SECTION_ID } from './scrollToSection'
import styles from '../HomePage.module.css'

/** Concise 3-item hairline FAQ alongside direct links to full pricing and Why HireRighttt details. */
export function QuestionsSection() {
  const [openId, setOpenId] = useState<string | null>(QUESTIONS[0]?.id ?? null)

  return (
    <section
      className={styles.section}
      id={SECTION_ID.questions}
      tabIndex={-1}
      aria-labelledby="questions-title"
    >
      <div className={`${styles.mkContainer} ${styles.faqSplit}`}>
        <div className={styles.faqHead}>
          <p className={styles.eyebrow}>Common questions</p>
          <h2 id="questions-title" className={styles.sectionTitle}>
            Simple and transparent.
          </h2>
          <p className={styles.sectionLead}>
            Free first career interview, keyboard parity, and privacy basics at a glance.
          </p>
          <div className={styles.faqLinks}>
            <Link to="/pricing" className={styles.inlineLink}>
              Pricing <span aria-hidden="true">→</span>
            </Link>
            <Link to="/why" className={styles.inlineLink}>
              Why HireRighttt <span aria-hidden="true">→</span>
            </Link>
            <Link to="/privacy" className={styles.inlineLink}>
              Privacy <span aria-hidden="true">→</span>
            </Link>
          </div>
        </div>

        <ul className={styles.faqAccordion}>
          {QUESTIONS.map((item) => {
            const isOpen = openId === item.id
            const btnId = `${item.id}-btn`
            const panelId = `${item.id}-panel`
            return (
              <li key={item.id} className={styles.faqRow}>
                <h3 className={styles.faqHeading}>
                  <button
                    type="button"
                    className={styles.faqTrigger}
                    id={btnId}
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => setOpenId((prev) => (prev === item.id ? null : item.id))}
                  >
                    <span>{item.q}</span>
                    <span className={styles.faqChevron} aria-hidden="true">
                      <HrIcon name="plus" size={16} strokeWidth={2} />
                    </span>
                  </button>
                </h3>
                <div id={panelId} role="region" aria-labelledby={btnId} hidden={!isOpen} className={styles.faqPanel}>
                  <p className={styles.faqA}>{item.a}</p>
                </div>
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}
