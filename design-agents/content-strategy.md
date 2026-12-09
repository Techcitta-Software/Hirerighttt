# HireRighttt Content Strategy Documents (AGENT 03)

**Prepared By:** Agent 03 — Content Strategy Agent  
**Audited & Harmonized By:** Agent 01 — Master Orchestrator  
**Status:** COMPLETED  

> [!IMPORTANT]
> **Anti-Fabrication Mandate:** Every price, duration, feature, file limit, and workflow documented below is verified directly against the HireRighttt frontend and backend codebase (`retake_payments.py`, `api_dispatch.py`, `interview_agent.py`, `interview_jd_plan.py`, `interview_llm_questions.py`, `strip_proctoring.py`, `resume_storage.py`, `avaBrand.ts`, `LegalPages.tsx`). No fabricated statistics, logos, SLAs, certifications, or unimplemented tiers are permitted.

---

## Global Terminology & Orchestrator Decisions

1. **Tone & Casing Standardization:** Use clean, calm, human **Sentence Case** across all 5 target pages (`HomePage` aligned with `WhyPage`, `RecruiterPage`, `PricingPage`, `ContactPage`, `MarketingNavBar`).
2. **Interviewer Naming Continuity:** Use **Ava** as the unified public brand name for the AI interviewer (matching [avaBrand.ts](file:///c:/Users/ADMIN/Desktop/testss/HireRighttt-backend/frontend/src/lib/avaBrand.ts) `'Ava · Your HireRighttt AI interviewer'`), noting truthfully where relevant that interviews run with warm conversational voice/visual guides (including Ananya and Arjun personas).
3. **Claims Stripped / Corrected Across Legacy Pages:**
   - Remove `50-pack at ₹4,450 · Credits never expire` and `Instant ATS webhook integration` from `/pricing` (unimplemented).
   - Remove `30-60-90 day action plan` from Candidate `/pricing` scorecard list (`interview_agent.py` generates strengths, improvements, priorities, and coach notes).
   - Remove `Verified anti-cheat proctoring report` from Candidate `/pricing` tier (`strip_proctoring.py` exposes proctoring timelines strictly to employers/admins, not candidates).
   - Remove `100% Money-Back Guarantee` automatic refund wording (replace with support-assisted billing & session-issue resolution at `support@hirerighttt.com`).
   - Remove `We reply within 2 hours during business hours` and `employers can pilot 20 candidate interviews` from `/contact` (unverified SLA & quota).
   - Fix resume upload copy to verified server enforcement: **PDF, DOCX, or TXT up to 2 MB**.

---

## 1. HOME PAGE (`/`) — Content Strategy

- **Primary Audience:** Candidates / Job Seekers, with an unmistakable secondary doorway for Hiring Teams (`/organizations`).
- **Product Positioning:** Structured AI interviews that turn a flat résumé into clear career signal—giving candidates an instant 360° Career Report (`₹0` for first interview) and helping organisations review applicants with context.
- **Core Value Proposition:**
  - Finish one calm **15-minute structured interview with Ava** (by voice or keyboard).
  - Receive an immediate **360° Career Report**: Career Score, area breakdown, matching roles, strengths, areas to develop, and coach notes.
  - Decide when your profile is shared with verified employers (`marketplace` vs `private` toggle) — and always interview free (`₹0`) when applying to a company's role link.
- **Product Introduction & UI Demonstration (Above the Fold / Showcase):**
  - Show real conversational product UI in the hero: a compact dialogue exchange showing Ava asking a role-grounded follow-up, plus a crisp career snapshot preview (Roles that fit + Career Score + Strengths) — explicitly labelled illustrative/sample (`illustrative sample`, zero fake testimonials or live telemetry claims).
- **How HireRight Works (3 Steps):**
  1. **Add your background**: Create a free account and upload your résumé (`PDF`, `DOCX`, or `TXT`, up to `2 MB`), or enter your experience directly.
  2. **Have a 15-minute conversation with Ava**: Tailored follow-up questions built around your actual projects (7–8 structured turns). Answer naturally by voice or switch to the keyboard anytime (`3:00` per question).
  3. **Review your 360° Career Report**: See your Career Score, competency breakdown, recommended roles, strengths, growth priorities, and downloadable scorecard PDF.
- **Key Capabilities & Benefits Grid:**
  - *Resume-grounded questions* (follow-ups adapt to what you built)
  - *Speak or type equality* (on-device voice transcription + full keyboard mode)
  - *Single-person fairness check* (camera checks one person is present without facial identification)
  - *Employer visibility on your terms* (opt-in employer discovery or keep private; export data anytime)
- **Before You Start (Open Q&A):** Cover cost (`₹0` first career interview & employer job invites; `₹89` optional career retake), hardware/quiet room needs, keyboard option, camera check explanation, recording transparency, and privacy policy link (`/privacy`).
- **Trust & Conversion CTAs:**
  - Hero Primary CTA: `Start your free conversation` (`/signup` or trigger `ConversationPreviewDialog` to try a preview first — decide in Phase 3 layout review!)
  - Hero Secondary CTA: `Try interactive preview` / `See sample report` (`#report` / `ConversationPreviewDialog`) + Audience Bridge link: `Hiring for a team? → /organizations`
  - Preserve conditional `JobLinkNotice` banner above `<main>` hero when coming from `/apply/:code` or `/jobs/...`.

---

## 2. WHY US PAGE (`/why`) — Content Strategy

- **Primary Audience:** Both hesitant Candidates and skeptical Hiring Leads evaluating AI fairness & signal quality.
- **Why Choose HireRighttt:** Résumés list titles and tools, not how someone reasons under real trade-offs. Traditional first-round screening repeats generic phone scripts on slow calendars. HireRighttt bridges the gap with calm, structured conversational evidence—without black-box rejections.
- **Differentiating Capabilities:**
  1. **Context Beyond Keywords:** Pairs deterministic skill + JD matching (`70%` skills / `30%` JD overlap) with live follow-up probing tailored to a candidate's experience or a hiring team's job description.
  2. **Designed Around Calm Accessibility:** No trick countdown interrogations; voice or keyboard typing supported seamlessly so noise, hardware, or speech comfort never block a candidate.
  3. **Respects Candidate Agency:** Candidates keep their first career interview free (`₹0`), see their own feedback immediately, pay nothing (`₹0`) when applying to employers, and manage their own profile visibility.
  4. **Advisory AI, Human Decision-Making:** AI scores, transcripts, and employer integrity markers inform human reviewers—HireRighttt does not auto-reject candidates.
- **Traditional vs. HireRighttt Comparison (Audience-Tabbed Matrix: *Looking for work* vs *Hiring for a team*):**
  - Compare across *Where it starts*, *Signal captured*, *Feedback & visibility*, and *Who holds control*.
- **Recruitment Challenges & Reliability/Trust Block:**
  - Honest legal & engineering grounding (`LegalPages.tsx`): Essential session/functional cookies only (no advertising trackers), data never sold, retention governance (`AUDIT_RETENTION_DAYS = 730` default audit log retention), and plain-English consent/camera rules.
- **CTAs:** `Start free interview` (`/signup`) and `Explore for organisations` (`/organizations`).

---

## 3. ORGANISATIONS PAGE (`/organizations`, `/for-recruiters`) — Content Strategy

- **Primary Audience:** Recruiters, Talent Leads, Hiring Managers, and Startup Founders.
- **Enterprise & Team Positioning:** Go past static bullet points on your very first screen. Create a workspace, publish a role, share one link, and review AI-conducted 20-minute interviews with transcripts, recordings, and verified integrity markers—while your team makes every hiring call.
- **Verified Hiring Workflows (4 Stages):**
  1. **Post JD & Generate Apply Link:** Author descriptions (`30–20,000` chars) or upload JD PDF/DOCX; get a branded `/apply/:companySlug/:code` URL immediately.
  2. **Invite at Scale or via Open Link:** Send individual or bulk email invites (`50` recipients/day bulk limit, `100` `invite-app` org limit), choose open-window invites (`1–30` days) or scheduled slots with `24h` & `2h` reminders and candidate self-rescheduling (`3` changes max, `>= 2h` notice). Candidates never pay (`₹0`).
  3. **20-Minute JD-First AI Interview:** Requires `>= 40` char JD (`9` scored questions + `1` closing = `10` turns: `80%` JD technical/role depth + `20%` career alignment, guaranteed behavioural coverage).
  4. **Review Evidence & Manage Shortlist:** Evaluate combined ATS + interview composites (`65%` interview / `35%` ATS composite) alongside full video playback, clickable `VideoProctorTimeline` events (`MULTI_FACE`, `NO_FACE`, `LOOKING_AWAY`, `PHONE_DETECTED`, `TAB_OR_WINDOW_LEFT`, `FULLSCREEN_EXITED`), Boolean candidate search, bulk shortlist (with undo), CSV exports, and ZIP resume packs (`25` max).
- **Organisational Use Cases:** High-volume inbound screening, distributed/async role evaluation, and structured first-round consistency across technical and non-technical tracks.
- **Governance & Estimator Guardrails:** Explicitly state *"AI insights are advisory only; hiring decisions remain human"* and label the time-savings range slider tool as an *illustrative self-estimated calculation (`applicants × (before − after) ÷ 60`)*.
- **CTAs:**
  - Primary CTA: `Create organisation account` (`/organizations/signup`)
  - Secondary CTA: `Book a walkthrough` (`/contact?demo=1`) + contextual link `See pricing & limits →` (`/pricing`)

---

## 4. PRICING PAGE (`/pricing`) — Content Strategy

- **Truth-Aligned Plan Tiers (3 Columns):**
  1. **Candidate Free — `₹0` (Always free to start)**
     - Free account & résumé parsing (`PDF`, `DOCX`, `TXT`, up to `2 MB`)
     - **First 15-minute full AI career interview included**
     - Instant 360° Career Scorecard, strengths, priorities & downloadable PDF
     - **Employer-invited job interviews are always ₹0**
     - Privacy visibility toggle (`marketplace` or `private`) & data export
     - CTA: `Start for free →` (`/signup`)
  2. **Career Retake Credit — `₹89` (`/ retake credit · optional`)**
     - Badge: `Optional Retake`
     - One additional full 15-minute AI interview with Ava after using your free interview
     - Generates a refreshed 360° Career Scorecard & role match profile
     - Pay per retake via Razorpay Checkout (UPI, Cards, NetBanking — India INR)
     - Credit is only consumed when the retake session begins (`RETAKE_PRICE_INR = 89`)
     - CTA: `See retake pricing →` (`/pricing/retake` or sign-up prompt clearly noting retakes live inside dashboard/retake page!)
  3. **Organisations & Teams — `Free Workspace · Custom Volume`**
     - Create an organisation workspace free (`/organizations/signup`)
     - Post jobs (`30–20,000` chars), share `/apply/:code` links, send invites (`50`/day)
     - 20-minute JD-first AI interviews (always `₹0` for your applicants)
     - Composite ATS + interview scoring, transcripts, recordings & employer `VideoProctorTimeline`
     - Boolean filtering, bulk shortlist w/ undo, CSV & ZIP export (`25` resumes/ZIP)
     - Custom high-volume rollout or tailored support via sales enquiry
     - Dual CTAs: `Open free workspace →` (`/organizations/signup`) & `Talk to our team` (`/contact?demo=1`)
- **Feature Comparison Matrix (Required New Section):**
  - Clean structured table across `[Candidate Free | Career Retake (₹89) | Organisation Workspace]` comparing Résumé/JD Upload, Career Interview, Employer Job Interview, 360° Scorecard & PDF, Integrity Review (`Employer-only Proctoring Timeline`), Input Flexibility (Voice + Keyboard), Privacy Control, and Payment Mechanics.
- **Usage Limits & Policies (Required New Section):**
  - Transparent operational limits: `1` free career interview per email (`free_used`), `₹89` per optional career retake, unlimited free job-application interviews for candidates, `2 MB` `PDF/DOCX/TXT` résumé max, `15`-min career (`7–8` turns) vs `20`-min JD interview (`10` turns), `50` org invites/day, `25` resumes/ZIP export, `5`/hr contact rate limit, `730`-day audit log retention (`AUDIT_RETENTION_DAYS`).
- **Honest Trust & Payment Strip:** No subscriptions or hidden candidate renewals; Razorpay HMAC-verified payment security; billing/session support via `/contact` or `support@hirerighttt.com` (no fabricated automated refund or 2-hour SLA claims).
- **Pricing FAQs (5–6 Accordion Items)** + **Sales / Enterprise Enquiry Banner (`/contact?demo=1`)**.

---

## 5. CONTACT US PAGE (`/contact`) — Content Strategy

- **Segmented Inquiry Switcher (`?demo=1` synchronized):**
  - **Tab 1 — Book a Demo (`demo`):** For recruiters and hiring leads seeking a walkthrough of JD creation, invite links, proctor timelines, and organisation workflows.
  - **Tab 2 — General Support (`support`):** For candidates or teams asking about interviews, ₹89 Razorpay retake payments, privacy, or account deletion requests (handles pre-filled `?message=` queries).
- **Verified Contact Details & Next Steps Panel:**
  - Support email: `support@hirerighttt.com` (`mailto:support@hirerighttt.com`)
  - Business hours: `Mon – Fri, 9:00 AM – 7:00 PM IST`
  - Honest response framing: *"Messages are saved directly to our support queue and reviewed during business hours (Mon – Fri, 9 AM – 7 PM IST)."* (Zero fake `2-hour` SLA!)
  - Self-serve organisation shortcut: *"Want to explore immediately? Create a free workspace at `/organizations/signup` without waiting for a call."* (Zero fake `20-interview pilot` quota!)
- **Accessible Form Contract (`POST /api/contact`):**
  - Fields: `Full Name` (max 120), `Email Address` (mode-aware placeholder/label — NOT `"Work Email"` in General Support mode!), `Organisation / Context` hint inside `Message` (5–4,000 chars, comfortable generous `>=140px` height!), `Privacy Consent` checkbox linking `/privacy`.
  - Complete client validation + `429` rate-limit recovery copy + accessible confirmation screen with reset focus restoration.


---

## Revision v2 — Compact & Non-Wordy Copy Matrix + Old Why Us Restoration

> **User Feedback Rules:** Keep copy crisp and non-wordy across all 5 pages, drop repetitive implementation jargon (`30–20,000 chars`, `HMAC-verified`, `S3`, `VideoProctorTimeline`, `730-day audit`, `24h/2h reminders`), remove the Home Hero preview card (`Ava · Career preview`), restore the old 4-band `Why Us` experience cleanly, and cut vertical spacing between sections.

### 1. Home (`/`)
- **Hero (Single-Column, NO Hero Preview Card):** Eyebrow `AI career interviews`; H1 `There are plenty of jobs. Which ones fit you?`; 1-sentence subtitle; `Start free interview →` (`/signup`) + `Try a sample question`; `₹0 first interview & job invites · Speak or type · ~15 minutes`; `#report` & `/organizations` links.
- **How It Works (3 concise steps):** `01 Add your background` · `02 Talk with Ava` · `03 Get your 360° Report`.
- **What You Get (`#report`):** Preserves the interactive-free `ReportPreview` `<figure>` beside 5 crisp checklines and `/career-view` link.
- **Built for Fairness (4 one-line points):** Résumé-grounded questions (people always decide) · Speak or type anytime · Single-person camera check (no facial recognition) · Private until you share.
- **Before You Start (6 concise Q&As):** Short 1–2 sentence answers covering ₹0/₹89 pricing, camera/mic need, voice/type equality with Ava (Ananya/Arjun), non-biometric camera check, consent-first recording, and visibility control.

### 2. Why Us (`/why`) — Old 4-Band Structure Restored & Polished
- **Band 1 — Hero:** `Good people are easy to miss.` + restored orbital `? / POSSIBILITY / OPPORTUNITY` SVG + crisp `Start free interview →` (`/signup`) & `Compare the journey ↓` (`#difference`) actions + `For hiring teams →` (`/organizations`).
- **Band 2 — Audience Comparison (`#difference`, 3 concise rows):** `Where it starts`, `What you get`, `What comes next` for `"I'm looking for work"` | `"I'm hiring"`, plus concise adaptive action row & human-decision footnote.
- **Band 3 — Listening Showcase (`#product`, 3 tabs):** `01 The conversation` (`Tell us the parts a CV leaves out.`), `02 Your 360° view` (`See a little more of the picture.` + `/career-view` link), `03 What comes next` (`Take one useful step.` + `/privacy` link).
- **Band 4 — Dark Closing:** `The next opportunity deserves a better conversation.` + `Start my conversation →` (`/signup`) & `I'm hiring →` (`/organizations`).

### 3. Organisations (`/organizations`)
- Streamline hero bullets, 4-step workflow (`01 Post your JD` -> `04 Review & shortlist`), composite/proctor evidence descriptions, and `HeroFilm` (remove duplicate inner badge pills) to plain, direct language preserving truthful claims (`20-min` role interviews, `₹0` for candidates, `50`/day invites, `65/35` ranking, integrity markers, shortlist undo, CSV/`25`-ZIP export, guarded `after <= before` estimator, humans decide).

### 4. Pricing (`/pricing`)
- Keep crisp Hero + `?tab=organizations` tabs (`For job seekers` | `For hiring teams`), concise 4-line feature lists on cards (`Candidate Free ₹0` vs `Career Retake ₹89`, `Organisation Workspace ₹0` vs `Guided Onboarding Custom`), compact comparison table, clean `4`-tile limits ledger (`₹0`, `₹89`, `2 MB`, `50 / day` — or concise scannable grid without bloat), 5 concise 1–2 line FAQs, and dark closing band.

### 5. Contact Us (`/contact`)
- Simple Natural-DOM `7:5` Studio: Form Left (`Full name`, `Work email` / `Email address`, `Message` `>= 160px`, `0 / 4,000` counter, `/privacy` consent, `429` email fallback, focus-managed `role="status"` success) + concise Info Rail Right (`Mon – Fri, 9:00 AM – 7:00 PM IST`, `support@hirerighttt.com`, concise walkthrough bullets / support links) + compact 3-col Quick Answers strip.
