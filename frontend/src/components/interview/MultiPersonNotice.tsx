/**
 * Live, non-blocking notice in the interview room while another person is visible on the candidate's camera
 * (a debounced MultiPersonMonitor incident). The live region is always mounted (visually hidden when idle) so screen
 * readers announce the notice politely when it appears; it clears itself when the incident ends.
 */

export const MULTI_PERSON_NOTICE_TITLE = 'Another person is visible'
export const MULTI_PERSON_NOTICE_TEXT =
  'Another person is visible on your camera. Please make sure you’re alone for the interview.'

type Props = {
  active: boolean
  /** Banner classes when shown (the room's warning banner style). */
  className?: string
}

export function MultiPersonNotice({ active, className }: Props) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={active ? className : 'ds-sr-only'}
      data-testid="multi-person-notice"
    >
      {active ? (
        <>
          <strong>{MULTI_PERSON_NOTICE_TITLE}</strong>
          <span>{MULTI_PERSON_NOTICE_TEXT}</span>
        </>
      ) : null}
    </div>
  )
}
