import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { DEMO_ANSWERS } from './content'
import { FOCUSABLE, focusTrapTarget } from './focusTrap'
import { SECTION_ID } from './scrollToSection'
import { InterviewerPortrait } from '../../components/interview/InterviewerPortrait'
import { defaultInterviewer } from '../../lib/interviewerPersona'
import styles from '../HomePage.module.css'

type Props = {
  /** Close the dialog and return focus to the button that opened it. */
  onClose: () => void
  /** Close the dialog and jump to the sample report section. */
  onSeeSample: () => void
}

/**
 * "a taste of the conversation": pick a situation and see the kind of follow-up ava asks. Nothing is saved.
 * Modal while mounted: locks page scroll, traps Tab, closes on Escape or a backdrop click.
 */
export function ConversationPreviewDialog({ onClose, onSeeSample }: Props) {
  const dialogRef = useRef<HTMLElement>(null)
  const [choiceId, setChoiceId] = useState<string | null>(null)
  const choice = DEMO_ANSWERS.find((a) => a.id === choiceId) ?? null

  // Once per open: lock page scroll, close on Escape, keep Tab inside the dialog.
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
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [onClose])

  // On open and after each choice, read the new heading first.
  useEffect(() => {
    dialogRef.current?.querySelector<HTMLElement>('#home-dialog-title')?.focus({ preventScroll: true })
  }, [choiceId])

  return (
    <div
      className={styles.dialogBackdrop}
      role="presentation"
      onClick={(e) => {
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
          <svg
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>

        {choice ? (
          <>
            <p className={styles.eyebrow}>a preview · your next question</p>
            <h2 id="home-dialog-title" className={styles.dialogTitle} tabIndex={-1}>
              {choice.lead}
            </h2>
            <div className={styles.demoOutput}>
              <span className={styles.chatAvatar} aria-hidden="true">
                <InterviewerPortrait persona={defaultInterviewer()} px={32} alt="" name="ava" />
              </span>
              <div>
                <strong>ava asks</strong>
                <span>{choice.follow}</span>
              </div>
            </div>
            <p>
              in the real interview, ava keeps asking follow-ups based on your answers, then prepares your career
              report.
            </p>
            <div className={styles.demoBottom}>
              <button
                type="button"
                className={`${styles.button} ${styles.buttonSmall}`}
                onClick={() => setChoiceId(null)}
              >
                try another <span aria-hidden="true">↺</span>
              </button>
              <a
                className={`${styles.button} ${styles.buttonGhost} ${styles.buttonSmall}`}
                href={`#${SECTION_ID.report}`}
                onClick={(e) => {
                  e.preventDefault()
                  onSeeSample()
                }}
              >
                see the sample report
              </a>
            </div>
          </>
        ) : (
          <>
            <p className={styles.eyebrow}>a taste of the conversation</p>
            <h2 id="home-dialog-title" className={styles.dialogTitle} tabIndex={-1}>
              what would you like to work out?
            </h2>
            <p>pick one. we&apos;ll show you the kind of question ava would ask next. nothing is saved here.</p>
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
                    →
                  </span>
                </button>
              ))}
            </div>
          </>
        )}

        <p className={styles.dialogAccount}>
          ready for the real interview?{' '}
          <Link to="/signup" state={{ explicitSignup: true }} className={styles.dialogAccountLink} onClick={onClose}>
            create a free account
          </Link>
        </p>
      </section>
    </div>
  )
}
