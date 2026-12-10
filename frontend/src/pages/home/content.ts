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
    'Have a 15-minute interview with Ava. Speak or type anytime, and leave with a clear 360° Career Report.',
  reassuranceLine: 'First interview ₹0 · Employer invites always ₹0',
  preview: {
    avaName: 'Ava',
    avaRole: 'AI Interviewer',
    badge: 'Sample',
    userLine: 'We moved payment webhooks into a retry-safe queue and cut response time from 680 ms to 110 ms.',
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
    text: 'Upload a PDF, DOCX, or TXT (up to 2 MB), or type a quick summary.',
  },
  {
    num: '02',
    title: 'Talk or type with Ava',
    text: 'Answer 8 tailored questions in 15 minutes. Speak or type whenever you like.',
  },
  {
    num: '03',
    title: 'Get your 360° Report',
    text: 'See your Career Score (0–1000), best-fit roles, Q&A notes, and a PDF copy.',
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
    a: 'Yes. Your account, first 15-minute interview, and 360° Report are ₹0. Employer job invites are always ₹0, too. You only pay ₹89 if you choose to retake your career interview later.',
  },
  {
    id: 'voice-keyboard-parity',
    q: 'Can I type instead of speaking?',
    a: 'Yes. You can speak via Deepgram Nova-3 or click "Use keyboard" on any turn. Both use the exact same scoring rubric with zero penalty.',
  },
  {
    id: 'privacy-human-decisions',
    q: 'Does AI auto-reject people or use facial recognition?',
    a: 'Never. The camera only checks that one person is in frame—no facial recognition or biometrics. Real people always make every hiring decision.',
  },
]

export type DemoAnswer = { id: string; label: string; lead: string; follow: string }

export const DEMO_ANSWERS: readonly DemoAnswer[] = [
  {
    id: 'system-depth',
    label: 'Show real system depth beyond my CV',
    lead: 'Let’s look at a real decision.',
    follow:
      'Pick a workflow you owned from start to finish. What slowed down first under heavy load, and how did you prove the fix worked?',
  },
  {
    id: 'role-fit',
    label: 'Find out which roles fit me best',
    lead: 'Let’s match your strengths to real roles.',
    follow:
      'Think of a recent project where your team relied on you. Were you cleaning up data, designing the system, or keeping delivery on track?',
  },
  {
    id: 'jd-job-link',
    label: 'Open a company /apply link (20-min screen)',
    lead: 'Here’s how a job-specific screen starts.',
    follow:
      'Looking at the main responsibilities in this role, which past project best shows you’ve done that kind of work?',
  },
  {
    id: 'domain-switch',
    label: 'Switch fields without getting filtered out',
    lead: 'Let’s highlight skills that carry over.',
    follow:
      'What’s one problem-solving or communication habit from your past work that helps you most in this new role?',
  },
]
