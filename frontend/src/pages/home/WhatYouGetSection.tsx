import { Link } from 'react-router-dom'
import { REPORT_INCLUDES } from './content'
import { ReportPreview } from './ReportPreview'
import { SECTION_ID } from './scrollToSection'
import styles from '../HomePage.module.css'

/** What the career report contains, next to a static sample of it. Target of "See sample 360° Report". */
export function WhatYouGetSection() {
  return (
    <section
      className={`${styles.section} ${styles.sectionTinted}`}
      id={SECTION_ID.report}
      tabIndex={-1}
      aria-labelledby="report-title"
    >
      <div className={`${styles.mkContainer} ${styles.split}`}>
        <div className={styles.reportCopy}>
          <p className={styles.eyebrow}>What you get</p>
          <h2 id="report-title" className={styles.sectionTitle}>
            A clear report, not a pass or fail.
          </h2>
          <p className={styles.sectionLead}>
            Every interview ends with a 360° Career Report you can come back to — a starting point for your next move,
            not a final verdict.
          </p>
          <ul className={styles.checkList}>
            {REPORT_INCLUDES.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <Link to="/career-view" className={styles.textLink}>
            Explore full 360° Report{' '}
            <span aria-hidden="true" className={styles.arrow}>
              →
            </span>
          </Link>
        </div>

        <ReportPreview />
      </div>
    </section>
  )
}
