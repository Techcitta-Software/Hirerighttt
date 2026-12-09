import { useEffect, useState } from 'react'
import { fetchMailStatus } from '../lib/api'
import { useNavigate } from 'react-router-dom'
import type { ProfileFormData } from '../data/wizard'
import { beginImmediateInterview } from '../lib/interviewTestMode'
import { evaluateInterviewReadiness } from '../lib/interviewReadiness'
import { getInterviewResult, getProfile, getUser } from '../lib/store'
import { chooseGeminiSttPath } from '../lib/geminiStt'
import { moonshineStt } from '../lib/moonshineStt'
import { interviewDurationMinutes } from '../lib/interviewDuration'
import { resolveInterviewJobContext } from '../lib/pendingJobApply'
import styles from './AiInterviewStep.module.css'

interface AiInterviewStepProps {
  data: ProfileFormData
  onChange: <K extends keyof ProfileFormData>(key: K, value: ProfileFormData[K]) => void
}

/** A booked slot has to be at least this far ahead, including later today. */
const MIN_LEAD_MS = 2 * 60 * 60 * 1000

const SLOT_GROUPS = [
  ['Morning', ['09:00 AM', '09:30 AM', '10:00 AM', '10:30 AM', '11:00 AM', '11:30 AM']],
  ['Afternoon', ['12:00 PM', '12:30 PM', '01:00 PM', '01:30 PM', '02:00 PM', '02:30 PM', '03:00 PM', '03:30 PM', '04:00 PM']],
  ['Evening', ['04:30 PM', '05:00 PM', '05:30 PM', '06:00 PM', '06:30 PM', '07:00 PM']],
] as const

function indiaDay(date: Date) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(date)
  const part = (type: string) => Number(parts.find(item => item.type === type)?.value)
  return new Date(part('year'), part('month') - 1, part('day'))
}
function appointment(date: Date, slot: string) {
  const [time, period] = slot.split(' ')
  const [hour, minute] = time.split(':').map(Number)
  const pad = (value: number) => String(value).padStart(2, '0')
  return new Date(`${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(hour % 12 + (period === 'PM' ? 12 : 0))}:${pad(minute)}:00+05:30`)
}
function Icon({ kind }: { kind: 'calendar' | 'clock' | 'brain' | 'lock' | 'shield' | 'refresh' | 'check' }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {kind === 'calendar' && <><rect x="4" y="5" width="16" height="16" rx="2" /><path d="M8 3v5m8-5v5M4 11h16" /></>}
    {kind === 'clock' && <><circle cx="12" cy="13" r="8" /><path d="M12 8v5l3 2M5 3 2 6m17-3 3 3M9 2h6" /></>}
    {kind === 'brain' && <><path d="M12 5c-2-4-7-1-6 2-4 0-4 6-1 7-2 4 2 8 5 6l2-2V5Zm0 0c2-4 7-1 6 2 4 0 4 6 1 7 2 4-2 8-5 6l-2-2M8 8l1 3-3 2m10-5-1 3 3 2M8 16l2 1m6-1-2 1" /></>}
    {kind === 'lock' && <><rect x="6" y="10" width="12" height="11" rx="2" /><path d="M9 10V6a3 3 0 0 1 6 0v4m-3 5v2" /></>}
    {kind === 'shield' && <><path d="m12 2 9 4v6c0 5-9 10-9 10S3 17 3 12V6l9-4Z" /><path d="m8 11 3 3 5-6" /></>}
    {kind === 'refresh' && <><path d="M20 8a8 8 0 0 0-14-3L3 8m0-5v5h5M4 16a8 8 0 0 0 14 3l3-3m0 5v-5h-5" /></>}
    {kind === 'check' && <path d="m5 12 4 4L19 6" strokeWidth="3" />}
  </svg>
}

export function AiInterviewStep({ data, onChange }: AiInterviewStepProps) {
  const navigate = useNavigate()
  // A job link carried through sign-up is a 20-minute JD interview; otherwise the 15-minute career interview.
  const [minutes] = useState(() => interviewDurationMinutes(resolveInterviewJobContext()))
  const [mailOk, setMailOk] = useState(false)
  const today = indiaDay(new Date())
  const [initial] = useState(() => {
    const saved = data.interviewNotes.startsWith('Scheduled: ') ? new Date(data.interviewNotes.slice(11)) : null
    if (saved && !Number.isNaN(saved.getTime()) && saved.getTime() >= Date.now() + MIN_LEAD_MS) {
      return { date: indiaDay(saved), slot: saved.toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true }) }
    }
    // Nothing is booked until the candidate picks a time.
    return { date: new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1), slot: null as string | null }
  })
  const [selectedDate, setSelectedDate] = useState(initial.date)
  const [selectedSlot, setSelectedSlot] = useState<string | null>(initial.slot)
  const [month, setMonth] = useState(new Date(initial.date.getFullYear(), initial.date.getMonth(), 1))
  // The candidate can start the interview from this step: check Gemini STT and only preload local WASM if unavailable.
  useEffect(() => {
    let active = true
    void chooseGeminiSttPath().then((path) => {
      if (active && path !== 'gemini') moonshineStt.preloadWhenIdle(1500)
    })
    return () => {
      active = false
    }
  }, [])
  useEffect(() => {
    let cancelled = false
    void fetchMailStatus().then((status) => {
      if (!cancelled) setMailOk(status.smtpConfigured === true)
    })
    return () => {
      cancelled = true
    }
  }, [])
  // A slot saved earlier that has since passed is not a booking any more.
  useEffect(() => {
    if (!initial.slot && data.interviewNotes.startsWith('Scheduled:')) onChange('interviewNotes', '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function book(date: Date, slot: string | null) {
    setSelectedSlot(slot)
    onChange('interviewNotes', slot ? `Scheduled: ${appointment(date, slot).toISOString()}` : '')
  }

  const firstDay = month.getDay()
  const totalDays = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  const cellCount = Math.ceil((firstDay + totalDays) / 7) * 7
  const dateLabel = selectedDate.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const shortLabel = selectedDate.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })

  function selectDate(date: Date) {
    setSelectedDate(date)
    if (!selectedSlot) return
    // Keep the chosen time on the new day when it is still in the future; otherwise ask for a new time.
    book(date, appointment(date, selectedSlot).getTime() >= Date.now() + MIN_LEAD_MS ? selectedSlot : null)
  }
  const readiness = evaluateInterviewReadiness({
    profile: { ...data, completedSteps: getProfile()?.completedSteps ?? 0 },
    user: getUser(),
  })
  const hasResume = readiness.ready || readiness.reason === 'incomplete_onboarding'
  const [blockMessage, setBlockMessage] = useState('')

  function launchLiveInterview() {
    if (!readiness.ready) {
      setBlockMessage(readiness.message)
      return
    }
    const existing = getInterviewResult()
    if (existing) sessionStorage.setItem('hireright.previousScore', String(existing.overall))
    beginImmediateInterview(navigate, { returnToWizard: false, replace: true })
  }

  return (
    <div className={styles.stack}>
      {!readiness.ready ? (
        <div className="ds-alert ds-alert--warning" role="alert">
          <p>{blockMessage || readiness.message}</p>
          <button
            type="button"
            className={styles.nowBtn}
            onClick={() => navigate('/onboarding?step=1')}
          >
            Upload resume &amp; complete onboarding
          </button>
        </div>
      ) : null}

      <div className={styles.intro}>
        <span className={styles.calendarIcon}><Icon kind="calendar" /></span>
        <div>
          <p className={styles.introTitle}>
            {hasResume ? 'Your resume is uploaded.' : 'Upload your resume in Step 1 first.'}
          </p>
          <p className={styles.introSub}>Book your {minutes}-minute AI interview. Choose a time that works best for you.</p>
        </div>
      </div>

      <section className={styles.immediateSection} aria-labelledby="ai-now-title">
        <div className={styles.immediateCopy}>
          <h2 id="ai-now-title" className={styles.immediateTitle}>Start your interview now</h2>
          <p className={styles.immediateDesc}>
            Ready right now? Skip scheduling and start your {minutes}-minute live AI interview immediately.
          </p>
        </div>
        <button type="button" className={styles.nowBtn} onClick={launchLiveInterview} disabled={!readiness.ready}>
          <span className={styles.nowBtnIcon} aria-hidden="true">
            <svg viewBox="0 0 16 16" fill="currentColor"><path d="M5 3.5v9l7-4.5-7-4.5Z" /></svg>
          </span>
          Take interview immediately
        </button>
      </section>

      <div className={styles.orDivider} aria-hidden="true">
        <span>or</span>
      </div>

      <section className={styles.bookingSection} aria-labelledby="ai-slot-title">
        <div className={styles.bookingHeading}>
          <h2 id="ai-slot-title">Choose a {minutes}-minute interview slot</h2>
          <p className={styles.timezone}>All times are in IST (Asia/Kolkata)</p>
        </div>
        <div className={styles.bookingGrid}>
          <div className={styles.calendarCol}>
            <div className={styles.calendarNav}>
              <h3>{month.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</h3>
              <div>
                <button type="button" aria-label="Previous month" disabled={month <= new Date(today.getFullYear(), today.getMonth(), 1)} onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>
                  <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M12.5 5L7.5 10L12.5 15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </button>
                <button type="button" aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>
                  <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M7.5 5L12.5 10L7.5 15" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </button>
              </div>
            </div>
            <div className={styles.weekdaysGrid} aria-hidden="true">
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => <span key={day}>{day}</span>)}
            </div>
            <div className={styles.daysGrid}>
              {Array.from({ length: cellCount }, (_, index) => {
                const date = new Date(month.getFullYear(), month.getMonth(), index - firstDay + 1)
                const outside = date.getMonth() !== month.getMonth()
                const disabled = outside || appointment(date, '07:00 PM').getTime() < Date.now() + MIN_LEAD_MS
                const selected = date.getTime() === selectedDate.getTime()
                return (
                  <button
                    key={index}
                    type="button"
                    disabled={disabled}
                    aria-label={date.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}
                    aria-pressed={selected}
                    className={`${styles.dayCell} ${selected ? styles.daySelected : ''} ${outside ? styles.outside : ''}`}
                    onClick={() => selectDate(date)}
                  >
                    <span>{date.getDate()}</span>
                    {!outside && <i className={disabled ? styles.unavailable : styles.available} />}
                  </button>
                )
              })}
            </div>
            <div className={styles.legend}>
              <span><i className={styles.available} />Available</span>
              <span><i className={styles.unavailable} />Unavailable</span>
            </div>
          </div>
          <div className={styles.slotsCol}>
            <h3>{dateLabel}</h3>
            {SLOT_GROUPS.map(([label, slots]) => (
              <div className={styles.slotGroup} key={label} role="group" aria-label={`${label} slots`}>
                <h4>{label}</h4>
                <div className={styles.slotGrid}>
                  {slots.map(slot => (
                    <button
                      type="button"
                      key={slot}
                      disabled={appointment(selectedDate, slot).getTime() < Date.now() + MIN_LEAD_MS}
                      aria-pressed={selectedSlot === slot}
                      className={`${styles.slotBtn} ${selectedSlot === slot ? styles.slotActive : ''}`}
                      onClick={() => book(selectedDate, slot)}
                    >
                      {slot}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {selectedSlot && (
        <section className={styles.selectedSummary} aria-live="polite" aria-label="Selected interview slot">
          <div className={styles.selection}>
            <span className={styles.checkCircle}><Icon kind="check" /></span>
            <div>
              <small>You’ve selected</small>
              <strong>{shortLabel}</strong>
              <p>{selectedSlot} IST</p>
            </div>
          </div>
          <ul className={styles.assuranceList}>
            {mailOk ? (
              <li className={styles.assurance}><Icon kind="clock" /><p>We’ll email you a confirmation and a reminder</p></li>
            ) : null}
            <li className={styles.assurance}><Icon kind="refresh" /><p>You can change the time later</p></li>
          </ul>
        </section>
      )}
    </div>
  )
}
