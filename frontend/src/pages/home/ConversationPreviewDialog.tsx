import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { HrIcon } from '../../components/HrIcon'
import { InterviewerPortrait } from '../../components/interview/InterviewerPortrait'
import { defaultInterviewer } from '../../lib/interviewerPersona'
import { DEMO_ANSWERS } from './content'
import { FOCUSABLE, focusTrapTarget } from './focusTrap'
import styles from '../HomePage.module.css'

type Props = {
  /** Close the dialog and return focus to the button that opened it. */
  onClose: () => void
  /** Close the dialog and open a sample 360° Career Report. */
  onSeeSample: () => void
}

/**
 * Interactive sample-question modal: pick a topic and see how Ava follows up. Nothing is saved.
 * Traps Tab focus and closes cleanly on Escape or backdrop click.
 */
export function ConversationPreviewDialog({ onClose, onSeeSample }: Props) {
  const dialogRef = useRef<HTMLElement>(null)
  const [choiceId, setChoiceId] = useState<string | null>(null)
  const choice = DEMO_ANSWERS.find((a) => a.id === choiceId) ?? null
  const persona = defaultInterviewer()

  useEffect(() => {
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose()
        return
      }
      const dialog = dialogRef.current
      if (e.key !== 'Tab' || !dialog) return
      const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE))
      const active = document.activeElement
      const target = focusTrapTarget(items, active, e.shiftKey, dialog.contains(active))
      if (target) {
        e.preventDefault()
        target.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [onClose])

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      dialogRef.current?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(raf)
  }, [choiceId])

  return (
    <div
      className={styles.dialogBackdrop}
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <section
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="home-dialog-title"
      >
        <button type="button" className={styles.dialogClose} aria-label="Close dialog" onClick={onClose}>
          <HrIcon name="close" size={18} strokeWidth={2} />
        </button>

        {choice ? (
          <>
            <p className={styles.dialogEyebrow}>Preview · Sample follow-up</p>
            <h2 id="home-dialog-title" className={styles.dialogTitle} tabIndex={-1}>
              {choice.lead}
            </h2>
            <div className={styles.demoResult}>
              <div className={styles.demoOutput}>
                <span className={styles.demoAva} aria-hidden="true">
                  <InterviewerPortrait persona={persona} px={36} alt="" name="Ava" />
                </span>
                <div>
                  <strong className={styles.demoFollowLead}>Ava asks</strong>
                  <p className={styles.demoFollow}>{choice.follow}</p>
                </div>
              </div>
              <p className={styles.demoAfter}>
                In a real interview, Ava adapts follow-ups to your answers, then prepares your 360° Career Report.
              </p>
            </div>
            <div className={styles.dialogActions}>
              <button
                type="button"
                className={`${styles.btnPrimary} ${styles.btnCompact}`}
                onClick={() => setChoiceId(null)}
              >
                Try another <span aria-hidden="true">↺</span>
              </button>
              <a
                className={`${styles.btnSecondary} ${styles.btnCompact}`}
                href="/career-view"
                onClick={(e) => {
                  e.preventDefault()
                  onSeeSample()
                }}
              >
                Explore 360° Report
              </a>
            </div>
          </>
        ) : (
          <>
            <p className={styles.dialogEyebrow}>A quick preview</p>
            <h2 id="home-dialog-title" className={styles.dialogTitle} tabIndex={-1}>
              What would you like to try?
            </h2>
            <p className={styles.dialogLead}>
              Pick one option to see how Ava asks a follow-up question. Nothing is saved.
            </p>
            <div className={styles.demoOptions}>
              {DEMO_ANSWERS.map((answer) => (
                <button
                  key={answer.id}
                  type="button"
                  className={styles.demoOption}
                  onClick={() => setChoiceId(answer.id)}
                >
                  <span>{answer.label}</span>
                  <span aria-hidden="true" className={styles.arrow}>
                    <HrIcon name="arrow-right" size={16} strokeWidth={2} />
                  </span>
                </button>
              ))}
            </div>
          </>
        )}

        <p className={styles.dialogFoot}>
          Ready for the real interview?{' '}
          <Link to="/signup" state={{ explicitSignup: true }} className={styles.dialogTextLink} onClick={onClose}>
            Create a free account
          </Link>
        </p>
      </section>
    </div>
  )
}
