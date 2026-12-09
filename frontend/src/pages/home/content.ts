/**
 * Minimalist, truthful content for the HireRighttt Home Page.
 * Kept short and simple so visitors understand the product in seconds;
 * full report, comparison, and pricing details live on dedicated routes.
 */

export const HERO_CONTENT = {
  eyebrow: 'AI voice & keyboard interviews',
  headlinePlain: 'Prove real skill,',
  serifItalicAccent: 'beyond the résumé.',
  subheadline:
    'A 15-minute structured interview with Ava. Speak or type anytime, and leave with a clear 360° Career Report.',
  reassuranceLine: 'First interview ₹0 · Employer invites always ₹0',
  preview: {
    avaName: 'Ava',
    avaRole: 'AI Interviewer',
    badge: 'Sample',
    userLine: 'We moved webhooks to an idempotent queue and cut p95 latency from 680 ms to 110 ms.',
    avaLine: 'How did you prevent duplicate charges when the payment gateway timed out?',
    footnote: 'Speak via Deepgram Nova-3 or use your keyboard · 8–10 turns',
  },
} as const

export type Step = {
  num: string
  title: string
  text: string
}

export const STEPS: readonly Step[] = [
  {
    num: '01',
    title: 'Share your résumé',
    text: 'Upload PDF, DOCX, or TXT (up to 2 MB), or write a short summary.',
  },
  {
    num: '02',
    title: 'Talk or type with Ava',
    text: 'Answer 8 adaptive questions in 15 minutes — speak or use your keyboard anytime.',
  },
  {
    num: '03',
    title: 'Get your 360° Report',
    text: 'Receive your Career Score (0–1000), role fit matches, Q&A notes, and PDF.',
  },
]

export type Question = {
  id: string
  q: string
  a: string
}

export const QUESTIONS: readonly Question[] = [
  {
    id: 'pricing-free-retake',
    q: 'Is my first interview really free?',
    a: 'Yes. Your account, first 15-minute career interview, and 360° Report are ₹0, and employer job invites are always ₹0. Only an optional later career retake costs ₹89.',
  },
  {
    id: 'voice-keyboard-parity',
    q: 'Can I type instead of speaking?',
    a: 'Yes. You can speak in real time via Deepgram Nova-3 or click "Use keyboard" on any turn with the exact same scoring rubric and zero penalty.',
  },
  {
    id: 'privacy-human-decisions',
    q: 'Does AI auto-reject people or use facial recognition?',
    a: 'Never. Camera checks only confirm a single person is present without biometrics, and human reviewers always make every hiring decision.',
  },
]

export type DemoAnswer = { id: string; label: string; lead: string; follow: string }

export const DEMO_ANSWERS: readonly DemoAnswer[] = [
  {
    id: 'system-depth',
    label: 'Prove system depth beyond my CV',
    lead: 'Let’s unpack a real decision.',
    follow:
      'Pick one workflow you owned end-to-end — what bottleneck broke first under load, and how did you verify the fix?',
  },
  {
    id: 'role-fit',
    label: 'Discover which roles fit me best',
    lead: 'Let’s map strengths to real roles.',
    follow:
      'Think of a recent project where teammates leaned on you — were you untangling data, shaping architecture, or aligning delivery?',
  },
  {
    id: 'jd-job-link',
    label: 'Open a company /apply link (20-min screen)',
    lead: 'Here’s how a JD-first screen opens.',
    follow:
      'Looking at the core ownership in this job description, which past project best shows you’ve delivered that scope?',
  },
  {
    id: 'domain-switch',
    label: 'Switch domains past keyword filters',
    lead: 'Let’s surface transferable problem-solving.',
    follow:
      'What’s one debugging, analytical, or stakeholder habit from your previous field that translates directly to this role?',
  },
]
