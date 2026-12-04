/** Home page copy that is rendered from lists. One-off headlines stay inline in each section. */

export type Step = { title: string; text: string }

export const STEPS: readonly Step[] = [
  {
    title: 'tell us about you',
    text: 'sign up and add your resume. we fill in the details for you, or you can add them yourself in a few minutes.',
  },
  {
    title: 'talk it through with ava',
    text: 'a 15-minute interview, now or at a time you book. her questions follow your background, and you can speak or type.',
  },
  {
    title: 'get your career report',
    text: 'when you finish: a career score, the roles that fit you, your strengths, and what to work on next.',
  },
]

/** Short answers to what candidates ask before they start. Each one matches how the product works today. */
export type Question = { q: string; a: string }

export const QUESTIONS: readonly Question[] = [
  {
    q: 'is it free?',
    a: 'creating an account is free, and your first interview is included. if you want a fresh report later, a retake is ₹89.',
  },
  {
    q: 'what do i need?',
    a: 'a device with a camera and microphone, and a quiet spot where you can talk on your own for about 15 minutes. nothing to study.',
  },
  {
    q: 'what if i’d rather not speak?',
    a: 'speaking is easiest, but you can switch to the keyboard and type any answer instead.',
  },
  {
    q: 'why does it need my camera?',
    a: 'to keep it fair. face tracking checks that one person is in view and facing the screen. it doesn’t identify who you are.',
  },
  {
    q: 'what is recorded?',
    a: 'nothing starts until you agree. video and audio are recorded, and ai scores your answers to build your report.',
  },
  {
    q: 'who can see my profile?',
    a: 'companies hiring on hirerighttt can find your profile unless you make it private. you can switch that any time, and download your data whenever you like.',
  },
]

export const REPORT_INCLUDES: readonly string[] = [
  'a career score, plus a score for each area',
  'roles that fit you, with a match for each',
  'your top strengths and growth areas',
  'what to work on next, with coach notes',
  'resume suggestions, if you added a resume',
]

/** One option in the conversation preview dialog and the follow-up ava would ask. */
export type DemoAnswer = { id: string; label: string; lead: string; follow: string }

export const DEMO_ANSWERS: readonly DemoAnswer[] = [
  {
    id: 'direction',
    label: "i'm not sure which career is right for me",
    lead: 'let’s look at what you enjoy doing.',
    follow: 'what’s one thing you’ve done, at college, at work or just for yourself, that you genuinely enjoyed?',
  },
  {
    id: 'interviews',
    label: "i'm applying but not getting interviews",
    lead: 'let’s look at the roles you want.',
    follow:
      'what sort of jobs have you been applying for? and is there one part of your experience you wish stood out more?',
  },
  {
    id: 'growth',
    label: "i'm ready for a bigger opportunity",
    lead: 'what would you like to change?',
    follow: 'more responsibility, a new kind of work, a different pace? what’s the change you’re hoping for?',
  },
  {
    id: 'change',
    label: 'i want to switch careers',
    lead: 'let’s look at the skills you could bring with you.',
    follow: 'which parts of your work would you happily keep doing, even in a completely different job?',
  },
]
