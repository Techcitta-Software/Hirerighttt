import { useCallback, useRef, useState, type MouseEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { MarketingNavBar } from '../components/MarketingNavBar'
import { MarketingFooter } from '../components/MarketingFooter'
import { JobLinkNotice } from '../components/JobLinkNotice'
import { HeroSection } from './home/HeroSection'
import { HowItWorksSection } from './home/HowItWorksSection'
import { QuestionsSection } from './home/QuestionsSection'
import { ClosingSection } from './home/ClosingSection'
import { ConversationPreviewDialog } from './home/ConversationPreviewDialog'
import styles from './HomePage.module.css'

/**
 * Clean, compact public Home Page:
 * Hero -> 3 Simple Steps -> Common Questions -> Compact Dark Closing CTA.
 */
export function HomePage() {
  const navigate = useNavigate()
  const [previewOpen, setPreviewOpen] = useState(false)
  const previewTriggerRef = useRef<HTMLButtonElement | null>(null)

  function openPreview(e: MouseEvent<HTMLButtonElement>) {
    previewTriggerRef.current = e.currentTarget
    setPreviewOpen(true)
  }

  const closePreview = useCallback(() => {
    setPreviewOpen(false)
    previewTriggerRef.current?.focus({ preventScroll: true })
  }, [])

  function closePreviewAndShowSample() {
    setPreviewOpen(false)
    navigate('/career-view')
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
        <QuestionsSection />
        <ClosingSection onStart={openPreview} />
      </main>

      <MarketingFooter />

      {previewOpen && <ConversationPreviewDialog onClose={closePreview} onSeeSample={closePreviewAndShowSample} />}
    </div>
  )
}
