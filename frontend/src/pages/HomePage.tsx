import { useCallback, useRef, useState, type MouseEvent } from 'react'
import { MarketingNavBar } from '../components/MarketingNavBar'
import { MarketingFooter } from '../components/MarketingFooter'
import { JobLinkNotice } from '../components/JobLinkNotice'
import { HeroSection } from './home/HeroSection'
import { HowItWorksSection } from './home/HowItWorksSection'
import { WhatYouGetSection } from './home/WhatYouGetSection'
import { FairnessSection } from './home/FairnessSection'
import { QuestionsSection } from './home/QuestionsSection'
import { ClosingSection } from './home/ClosingSection'
import { ConversationPreviewDialog } from './home/ConversationPreviewDialog'
import { SECTION_ID, scrollToSection } from './home/scrollToSection'
import styles from './HomePage.module.css'

/**
 * Public home page:
 * Hero (7:5 split) → How it works (#how) → What you get (#report) → Built for fairness → Before you start → Dark closing CTA.
 * Primary CTA routes directly to candidate signup; secondary CTA opens an in-page sample question preview.
 */
export function HomePage() {
  const [previewOpen, setPreviewOpen] = useState(false)
  const previewTriggerRef = useRef<HTMLButtonElement | null>(null)

  function openPreview(e: MouseEvent<HTMLButtonElement>) {
    previewTriggerRef.current = e.currentTarget
    setPreviewOpen(true)
  }

  // Stable so the dialog's key/scroll-lock effect runs once per open.
  const closePreview = useCallback(() => {
    setPreviewOpen(false)
    previewTriggerRef.current?.focus({ preventScroll: true })
  }, [])

  function closePreviewAndShowSample() {
    setPreviewOpen(false)
    // After the dialog unmounts (and page scroll is unlocked), jump to the report and focus it.
    requestAnimationFrame(() => scrollToSection(SECTION_ID.report))
  }

  return (
    <div className={styles.page}>
      <a className={styles.skipLink} href="#top">
        Skip to content
      </a>
      <MarketingNavBar />

      <main id="top" tabIndex={-1} className={styles.main}>
        <JobLinkNotice />
        <HeroSection onStart={openPreview} />
        <HowItWorksSection />
        <WhatYouGetSection />
        <FairnessSection />
        <QuestionsSection />
        <ClosingSection onStart={openPreview} />
      </main>

      <MarketingFooter />

      {previewOpen && <ConversationPreviewDialog onClose={closePreview} onSeeSample={closePreviewAndShowSample} />}
    </div>
  )
}
