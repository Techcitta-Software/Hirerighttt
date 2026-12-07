import type { HrIconName } from '../../components/HrIcon'

/** Home page copy rendered from structured lists. One-off headlines stay inline in each section. */

export type Step = { num: string; title: string; text: string }

export const STEPS: readonly Step[] = [
  {
    num: '01',
    title: 'Add your background',
    text: 'Create a free account and upload a résumé (PDF, DOCX, or TXT up to 2 MB) or fill in your details.',
  },
  {
    num: '02',
    title: 'Talk it through with Ava',
    text: 'Take a 15-minute interview now or book a slot. Speak aloud or switch to keyboard anytime.',
  },
  {
    num: '03',
    title: 'Get your 360° Report',
    text: 'Get your Career Score, matching roles, top strengths, growth areas, and coach notes.',
  },
]

export type FairnessPoint = { icon: HrIconName; title: string; text: string }

export const FAIRNESS_POINTS: readonly FairnessPoint[] = [
  {
    icon: 'shield-check',
    title: 'Résumé-grounded follow-ups',
    text: 'Follow-ups reflect your real projects rather than trivia. AI signals are advisory — people always decide.',
  },
  {
    icon: 'message',
    title: 'Speak or type equality',
    text: 'Answer aloud by microphone, or switch to keyboard typing anytime without penalty.',
  },
  {
    icon: 'eye',
    title: 'Single-person camera check',
    text: 'Confirms one person is facing the screen during the session — never biometric facial recognition.',
  },
  {
    icon: 'lock',
    title: 'Visibility on your terms',
    text: 'Keep your profile private or share it in the talent marketplace. Switch or export anytime.',
  },
]

/** Short answers to what candidates ask before they start. Each item matches how the product works today. */
export type Question = { q: string; a: string }

export const QUESTIONS: readonly Question[] = [
  {
    q: 'Is it free to start?',
    a: 'Yes — ₹0 for your account, first 15-minute career interview, 360° Report, and all employer job invites. Optional retakes are ₹89.',
  },
  {
    q: 'What do I need to take the interview?',
    a: 'A device with a camera and microphone, ~15 quiet minutes, and an optional résumé (PDF, DOCX, or TXT up to 2 MB).',
  },
  {
    q: 'Who is Ava, and what if I’d rather type?',
    a: 'Ava is our AI interviewer, guided by Ananya or Arjun. Speak aloud, or switch to the keyboard and type anytime.',
  },
  {
    q: 'Why does the interview need my camera?',
    a: 'A single-person camera check confirms one person is facing the screen — with no facial recognition.',
  },
  {
    q: 'What is recorded?',
    a: 'Nothing records until you consent. Session audio and video are transcribed and scored to build your 360° Career Report.',
  },
  {
    q: 'Who can see my profile?',
    a: 'You choose anytime: share your profile in the talent marketplace or keep it private to you, and export your data whenever you want.',
  },
]

export const REPORT_INCLUDES: readonly string[] = [
  'Overall Career Score and skill-area scores',
  'Roles that fit you with match percentages',
  'Top strengths and clear growth areas',
  'Practical next steps with Ava’s coach notes',
  'Résumé suggestions when a résumé is added',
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
