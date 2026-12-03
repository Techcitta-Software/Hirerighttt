import styles from '../HomePage.module.css'

/**
 * Static illustration of an interview with ava. Decorative: the card is hidden from assistive
 * tech and has no focusable controls; only the caption is read out.
 */
export function InterviewPreview() {
  return (
    <figure className={styles.chat} aria-labelledby="chat-caption">
      <div className={styles.chatCard}>
        <div className={styles.chatHead} aria-hidden="true">
          <span className={styles.chatAvatar}>a</span>
          <span className={styles.chatWho}>
            <strong>ava</strong>
            <span>ai interviewer</span>
          </span>
          <span className={styles.chatStatus}>
            <span className={styles.wave}>
              <i />
              <i />
              <i />
              <i />
            </span>
            listening
          </span>
        </div>
        <div className={styles.chatBody} aria-hidden="true">
          <p className={styles.bubbleAva}>you mentioned a student project you led. which part of it did you enjoy most?</p>
          <p className={styles.bubbleYou}>honestly, getting everyone to agree on a plan, then seeing it work.</p>
          <p className={styles.bubbleAva}>
            that sounds like coordination. tell me about a time a plan didn&apos;t go as expected.
          </p>
        </div>
        <div className={styles.chatFoot} aria-hidden="true">
          <span className={styles.chatMic}>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="9" y="3" width="6" height="11" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
            </svg>
          </span>
          <span className={styles.chatInput}>or type your answer…</span>
        </div>
      </div>
      <figcaption id="chat-caption" className={styles.caption}>
        illustration of an interview. your questions follow your background and answers.
      </figcaption>
    </figure>
  )
}
