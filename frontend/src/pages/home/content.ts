import type { HrIconName } from '../../components/HrIcon'

/** Home page copy rendered from structured lists. One-off headlines stay inline in each section. */

export type Step = { num: string; title: string; text: string }

export const STEPS: readonly Step[] = [
  {
    num: '01',
    title: 'Add your background',
    text: 'Create a free account and upload your résumé (PDF, DOCX, or TXT up to 2 MB), or fill in your details in a few minutes.',
  },
  {
    num: '02',
    title: 'Talk it through with Ava',
    text: 'A 15-minute interview now or at a time you book. Ava follows what you have done, and you can speak or switch to keyboard anytime.',
  },
  {
    num: '03',
    title: 'Get your 360° Report',
    text: 'Finish with a Career Score, the roles that fit you, top strengths, growth areas, and clear coach notes you can revisit.',
  },
]

export type FairnessPoint = { icon: HrIconName; title: string; text: string }

export const FAIRNESS_POINTS: readonly FairnessPoint[] = [
  {
    icon: 'shield-check',
    title: 'Résumé-grounded follow-ups',
    text: 'Ava asks follow-ups shaped by your real projects rather than generic trivia. AI signals are advisory — people always make hiring decisions.',
  },
  {
    icon: 'message',
    title: 'Speak or type equality',
    text: 'Answer aloud through your microphone, or switch to the keyboard and type anytime without penalty.',
  },
  {
    icon: 'eye',
    title: 'Single-person camera check',
    text: 'Presence checks confirm one person is in view and facing the screen during the session — never biometric facial recognition.',
  },
  {
    icon: 'lock',
    title: 'Visibility on your terms',
    text: 'Choose whether your profile appears in the employer talent marketplace or stays private to you. Switch or export your data anytime.',
  },
]

/** Short answers to what candidates ask before they start. Each item matches how the product works today. */
export type Question = { q: string; a: string }

export const QUESTIONS: readonly Question[] = [
  {
    q: 'Is it free to start?',
    a: 'Creating an account is ₹0, and your first 15-minute career interview and 360° Report are included free. Employer-invited job interviews are always ₹0. If you want a fresh career report later, an optional retake is ₹89.',
  },
  {
    q: 'What do I need to take the interview?',
    a: 'A device with a camera and microphone, a quiet spot for about 15 minutes, and optionally a résumé (PDF, DOCX, or TXT up to 2 MB). Nothing to study beforehand.',
  },
  {
    q: 'Who is Ava, and what if I’d rather type?',
    a: 'Ava is HireRighttt’s AI interviewer, guided by one of two consistent session voices and portraits — Ananya or Arjun. Speaking is quickest, or you can switch to the keyboard and type any answer instead.',
  },
  {
    q: 'Why does the interview need my camera?',
    a: 'To keep sessions fair. A single-person camera check confirms one person is in view and facing the screen — it does not run facial recognition or identify who you are.',
  },
  {
    q: 'What is recorded?',
    a: 'Nothing starts until you give consent. Audio and video are recorded during your session so AI can transcribe and score your answers into your 360° Career Report.',
  },
  {
    q: 'Who can see my profile?',
    a: 'You control visibility anytime: share your profile in the employer talent marketplace or keep it private to you. Switch your setting or download your data whenever you like.',
  },
]

export const REPORT_INCLUDES: readonly string[] = [
  'A Career Score, plus a score for each skill area',
  'Roles that fit you, with a match percentage for each',
  'Your top strengths and clear growth areas',
  'What to work on next, with Ava’s coach notes',
  'Résumé suggestions, if you added a résumé',
]

/** One option in the conversation preview dialog and the follow-up Ava would ask. */
export type DemoAnswer = { id: string; label: string; lead: string; follow: string }

export const DEMO_ANSWERS: readonly DemoAnswer[] = [
  {
    id: 'direction',
    label: "I'm not sure which career is right for me",
    lead: 'Let’s look at what you enjoy doing.',
    follow:
      'What’s one thing you’ve done — at college, at work, or on your own — that you genuinely enjoyed?',
  },
  {
    id: 'interviews',
    label: "I'm applying but not getting interviews",
    lead: 'Let’s look at the roles you want.',
    follow:
      'What sort of jobs have you been applying for, and is there one part of your experience you wish stood out more?',
  },
  {
    id: 'growth',
    label: "I'm ready for a bigger opportunity",
    lead: 'What would you like to change?',
    follow:
      'More responsibility, a new kind of work, or a different pace? What’s the change you’re hoping for?',
  },
  {
    id: 'change',
    label: 'I want to switch careers',
    lead: 'Let’s look at the skills you could bring with you.',
    follow:
      'Which parts of your work would you happily keep doing, even in a completely different job?',
  },
]
