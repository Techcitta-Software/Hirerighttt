import { Link } from 'react-router-dom'
import { REPORT_INCLUDES } from './content'
import { ReportPreview } from './ReportPreview'
import { SECTION_ID } from './scrollToSection'
import styles from '../HomePage.module.css'

/** What the career report contains, next to a static sample of it. Target of "see a sample report". */
export function WhatYouGetSection() {
  return (
    <section
      className={`${styles.section} ${styles.sectionTinted}`}
      id={SECTION_ID.report}
      tabIndex={-1}
      aria-labelledby="report-title"
    >
      <div className={`${styles.container} ${styles.split}`}>
        <div className={styles.reportCopy}>
          <p className={styles.eyebrow}>what you get</p>
          <h2 id="report-title" className={styles.sectionTitle}>
            a clear report, not a pass or fail.
          </h2>
          <p className={styles.sectionLead}>
            every interview ends with a career report you can come back to. a starting point for your next move, not a
            final verdict.
          </p>
          <ul className={styles.checkList}>
            {REPORT_INCLUDES.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <Link to="/career-view" className={styles.textLink}>
            more about the 360° report{' '}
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
