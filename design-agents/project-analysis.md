# HireRighttt Existing Website Audit Report (AGENT 02)

**Prepared By:** Agent 02 — Website Analysis Agent  
**Reviewed By:** Agent 01 — Master Orchestrator  
**Status:** COMPLETED  
**Constraint Check:** 0 repository source files modified during Phase 1 discovery.

---

## 1. Exact Route Map & Component Inventory

Verified against [App.tsx](file:///c:/Users/ADMIN/Desktop/testss/HireRighttt-backend/frontend/src/App.tsx) and [routeImports.ts](file:///c:/Users/ADMIN/Desktop/testss/HireRighttt-backend/frontend/src/routeImports.ts):

| Path | Behaviour / Component | Chunk Key | `ROUTE_TITLES` Title | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `/` | `HomePage` | `home` | `HireRighttt — AI interviews that prove skills` | Matches [index.html](file:///c:/Users/ADMIN/Desktop/testss/HireRighttt-backend/frontend/index.html) `<title>` |
| `/how-it-works`, `/job-seekers`, `/who-its-for`, `/resources`, `/faqs`, `/faq` | `<Navigate to="/" replace />` | — | — | Legacy explainer aliases collapsed into `/` |
| `/why` (alias `/about` → `/why`) | `WhyPage` | `why` | `Why HireRighttt?` | Linked in `MarketingNavBar` & `MarketingFooter` |
| `/organizations`, `/for-recruiters` | `RecruiterPage` | `recruiter` | `For organisations` | Navbar points to `/organizations`; Footer & `WhyPage` link `/for-recruiters` |
| `/solutions` | `SolutionsPage` | `solutions` | `Solutions` | Unredirected legacy dark-neon page with unverified stats & company testimonials |
| `/organizations/signup` | `OrganizationSignupPage` | `orgSignup` | `Organisation sign up` | Self-serve employer onboarding |
| `/pricing` | `PricingPage` | `pricing` | `Pricing` | Public pricing overview (does not link to `/pricing/retake`) |
| `/pricing/retake` | `InterviewRetakePricingPage` | `retakePricing` | `Retake your interview` | Authenticated jobseeker Razorpay `₹89` retake flow |
| `/contact` | `ContactPage` | `contact` | `Contact us` | Supports `?demo=1` and `?message=...` |
| `/career-view`, `/360-career-view`, `/career` | `CareerViewPage` | `careerView` | `360° Report` | Shared nav sibling demonstrating 6-aspect career report |

### Page-by-Page Component Breakdown
1. **Home (`/`)**: [HomePage.tsx](file:///c:/Users/ADMIN/Desktop/testss/HireRighttt-backend/frontend/src/pages/HomePage.tsx), [HomePage.module.css](file:///c:/Users/ADMIN/Desktop/testss/HireRighttt-backend/frontend/src/pages/HomePage.module.css), `pages/home/{content.ts,HeroSection.tsx,HowItWorksSection.tsx,WhatYouGetSection.tsx,ReportPreview.tsx,QuestionsSection.tsx,ClosingSection.tsx,ConversationPreviewDialog.tsx,focusTrap.ts,scrollToSection.ts}`, plus [JobLinkNotice.tsx](file:///c:/Users/ADMIN/Desktop/testss/HireRighttt-backend/frontend/src/components/JobLinkNotice.tsx) and [InterviewerPortrait.tsx](file:///c:/Users/ADMIN/Desktop/testss/HireRighttt-backend/frontend/src/components/interview/InterviewerPortrait.tsx).
2. **Why Us (`/why`)**: [WhyPage.tsx](file:///c:/Users/ADMIN/Desktop/testss/HireRighttt-backend/frontend/src/pages/WhyPage.tsx) + [WhyPage.module.css](file:///c:/Users/ADMIN/Desktop/testss/HireRighttt-backend/frontend/src/pages/WhyPage.module.css). Inline SVG orbital diagram, audience tablist (`candidate`/`organization`), interactive 3-tab product preview, closing dark CTA band.
3. **Organisations (`/organizations`, `/for-recruiters`)**: [RecruiterPage.tsx](file:///c:/Users/ADMIN/Desktop/testss/HireRighttt-backend/frontend/src/pages/RecruiterPage.tsx) + [RecruiterPage.module.css](file:///c:/Users/ADMIN/Desktop/testss/HireRighttt-backend/frontend/src/pages/RecruiterPage.module.css). Inline `HeroFilm` cycling card with pause/play, editorial gap statement, dark interactive 3-role × 3-step showcase (`CASES`), 3-step `PROCESS` rail, 3 `VALUES` cards, collapsible 3-slider time-savings estimator, dark closing card.
4. **Pricing (`/pricing`)**: [PricingPage.tsx](file:///c:/Users/ADMIN/Desktop/testss/HireRighttt-backend/frontend/src/pages/PricingPage.tsx) + [PricingPage.module.css](file:///c:/Users/ADMIN/Desktop/testss/HireRighttt-backend/frontend/src/pages/PricingPage.module.css). `PRICING_PLANS` 3-card grid, `GUARANTEES` 3-card row, 6-item `FAQS` accordion, dark `helpBanner`.
5. **Contact Us (`/contact`)**: [ContactPage.tsx](file:///c:/Users/ADMIN/Desktop/testss/HireRighttt-backend/frontend/src/pages/ContactPage.tsx) + [ContactPage.module.css](file:///c:/Users/ADMIN/Desktop/testss/HireRighttt-backend/frontend/src/pages/ContactPage.module.css). Left info column (kicker, headline, lead, emerald SLA pill, 4 detail tiles, quick FAQ box) + Right form card (`Book a Demo` / `General Support` tabs, `POST /api/contact`).

---

## 2. Shared Design Tokens, Reusable Components & Global CSS Mechanics

### Global Stylesheet Cascade ([main.tsx](file:///c:/Users/ADMIN/Desktop/testss/HireRighttt-backend/frontend/src/main.tsx) L3–6)
1. `index.css` (imports `styles/fonts.css` — self-hosted variable `Nunito` WOFF2 — and `styles/typography.css`)
2. `styles/hire-theme.css`
3. `styles/hr-marketing-ui.css`
4. `styles/system.css` *(canonical token layer loaded last)*

### Canonical Palette & Typography Tokens (`system.css`, `typography.css`, `index.css`)
- **Ink:** `--ds-text: #141638`, `--ds-text-secondary: #363b5c`, `--ds-text-muted: #5f6686`, `--ds-text-subtle: #8a8fa8`
- **Surfaces & Borders:** `--ds-bg: #faf9ff`, `--ds-surface: #ffffff`, `--ds-surface-subtle: #f6f6fb`, `--ds-surface-accent: #eef2ff`, `--ds-border: #e5e5ef`, `--ds-border-strong: #d6d7e5`
- **Brand Indigo → Blue:** `--ds-brand: #5046e5`, `--ds-brand-hover: #4338ca`, `--ds-brand-active: #3b3bb8`, `--ds-brand-soft: #eef2ff`, `--ds-brand-border: #c7d2fe`, `--hr-brand-gradient: linear-gradient(90deg, #5046e5 0%, #4f95ff 100%)`
- **Semantic:** `--ds-success: #047857`, `--ds-warning: #b45309`, `--ds-danger: #be123c`
- **Type:** `--font-sans` (`Nunito`), `--text-h1` (`clamp(2.35rem, 4.8vw, 3.15rem)`), `--text-h2` (`clamp(1.75rem, 3.2vw, 2.25rem)`), `--text-h3` (`clamp(1.25rem, 2.2vw, 1.45rem)`), `--text-h4` (`clamp(1rem, 1.6vw, 1.15rem)`).
- **Reusable Building Blocks:** `MarketingNavBar`, `MarketingFooter`, `BrandLogo`, `HrIcon` (50 clean SVG icons eliminating inline duplicates), `JobLinkNotice`, `InterviewerPortrait`.
- **Global Selector Traps:** `index.css` L141–192 sets defaults on bare `h1..h4`; `index.css` L308–317 overrides global `.shell`/`.container` (avoid using `.container`/`.shell` in non-module global CSS without CSS Module scoping).

---

## 3. Concrete Weaknesses & Discrepancies Found

### Cross-Page Fragmentation
1. **Four Unrelated Visual Systems:** Each page reinvents local colors (Tailwind slates `#0f172a`, `#475569`, `#6366f1`, `#1e1b4b` on `PricingPage`/`ContactPage`/`WhyPage` vs custom `--ink: #0f1130` on `HomePage`), kickers (plain text, uppercase tracked, horizontal bar, bordered pill badge), button corners (`999px` pill vs `12px` vs `10px`), and highlight treatments (Georgia italic `#5046e5` vs gradient-clipped Nunito).
2. **Container Alignment Jumps:** Navbar/Footer align to `100%` with `var(--layout-gutter-wide)` (`48px`), while `HomePage` caps at `1440px`, `RecruiterPage` uses `1260px` (`1320px` in hero), and `PricingPage`/`ContactPage` cap at `1200px` with `0` inline padding (`calc(100% - 2rem)`).
3. **Typography & Casing Conflict:** `HomePage` enforces 100% lowercase prose (`"there are plenty of jobs."`), creating jarring tone whiplash against sentence/title-case `MarketingNavBar`, `WhyPage`, `RecruiterPage`, `PricingPage`, and `ContactPage`.
4. **Viewport-Locked Hero Clipping:** `WhyPage`, `RecruiterPage`, `PricingPage`, and `ContactPage` force `--marketing-frame-h` (`100svh - 84px`) at tablet/desktop widths; `RecruiterPage` lacks a `min-height` guard and uses `overflow: hidden`, risking clipped hero CTAs on shorter laptop viewports (`1280x720` / `1366x768`).
5. **Missing Skip Links:** Only `HomePage` renders a `.skipLink`; the other 4 pages omit keyboard skip links to `#main`.

### Per-Page Technical & UX Bugs
- **Home (`/`):** Text-only hero lacks any product preview visual above the fold; `HeroDesc` hardcodes `margin-top: 60px`; interviewer uses Ananya's portrait with alt `"ava, our ai interviewer"`; zero navigation bridge from hero/page body for hiring teams.
- **Why Us (`/why`):** Hero uses a quiet underlined text link (`inlineLink`) instead of a primary CTA button; right visual is an abstract decorative orbital SVG without pause toggle; duplicate mobile rules at `@media (max-width: 680px)` and `@media (max-width: 640px)`; closing CTA points to `/for-recruiters` instead of canonical `/organizations`; `.cta` text shrinks to `0.8rem`.
- **Organisations (`/organizations`):** No link to `/pricing`; `#experience` tablist buttons miss `id` / `aria-controls` and `tabpanel` lacks `aria-labelledby` / `tabIndex={0}`; time calculator accordion defaults collapsed and silently displays `0` when `after > before`; orphaned `/solutions` route still serves a conflicting dark-cyan page under the same nav highlight.
- **Pricing (`/pricing`):** Lacks a **feature comparison table** and **usage limits summary**; both candidate cards route to `/signup` instead of `/pricing/retake`; copy obscures that first career interviews AND all employer-job interviews are free while only additional career retakes cost ₹89; bottom CTA omits `?demo=1`.
- **Contact (`/contact`):**
  - `switchMode('support')` bug (`ContactPage.tsx` L21 vs L34): `?demo=1` presets `'I would like to book a demo of HireRighttt.'` while reset checks `'...for our organization.'`, leaving demo text behind when switching to General Support.
  - Hardcodes `"Work Email"` even for job seekers requesting support or account deletion.
  - Desktop CSS L491 locks `.textareaField` at `height: 84px`, cramping message writing.
  - Tablist lacks `ArrowLeft`/`ArrowRight` keyboard navigation and `tabpanel` ARIA wiring; misses inline validation for the backend `>= 5` char requirement (`api_dispatch.py` L1890); `.pulseDot` animates infinitely without local `prefers-reduced-motion` disablement.

---

## 4. Ground-Truth Audit: Overclaimed Copy vs. Backend Reality

Verified against `backend/app/services/retake_payments.py`, `backend/app/dispatch/api_dispatch.py`, `backend/db/sql/schema.sql`, `backend/app/auth_register.py`, `backend/app/services/interview_agent.py`, `backend/app/proctoring/strip_proctoring.py`, and `backend/app/services/storage/resume_storage.py`:

| Location | Unverified / Contradicted Claim | Verified Repository Reality | Action Needed |
| :--- | :--- | :--- | :--- |
| Marketing pages | Interviewer named **"Ava"** (shown with Ananya's photo) | Real personas in code/TTS are **Ananya** (`Erinome`, female default) & **Arjun** (`Charon`, male). | Reconcile consistently with product truth |
| `PricingPage.tsx` | `"50-pack at ₹4,450 · Credits never expire"`, `"Pay-As-You-Go ₹89 / interview credit"` | Razorpay flow handles **candidate career retakes (`₹89`) only**. Schema seeds USD tiers (`Free`, `Starter $99/mo` w/ 14-day trial on signup, `Pro $299/mo`, `Enterprise`), though billing gateway for orgs is sales/custom today. | Remove unimplemented `50-pack`/`₹4,450`; reflect true candidate (`₹0` first + `₹89` retake) vs org model |
| `PricingPage.tsx` | Candidate ₹89 tier includes `"30-60-90 day action plan"` & `"Verified anti-cheat proctoring report"` | Scorecard engine outputs strengths/improvements/priorities (no 30-60-90 generator); `strip_proctoring.py` hides proctoring data from candidates (employer/admin only). | Keep candidate features accurate to candidate dashboard |
| `PricingPage.tsx` | `"Instant ATS webhook integration"`, `"Multi-seat team invite"`, `"Side-by-side comparison"`, `"100% Money-Back Guarantee"` | Zero ATS webhooks exist; `organization_members` exists in SQL but no self-serve team invite UI exists; no automated refund endpoint exists. | Replace with verified capabilities (ranking + ATS composite `65/35`, proctor timeline for employers, support-assisted glitch resolution) |
| `ContactPage.tsx` | `"We reply within 2 hours"`, `"pilot 20 candidate interviews"` | `POST /api/contact` persists request & triggers optional SMTP email; no SLA engine or 20-interview pilot counter exists. | Replace with honest inquiry handling & realistic team onboarding details |
| `SolutionsPage.tsx` | `"40% Faster Time-to-Hire"`, `"60% Better Quality"`, Infosys/TCS/Wipro testimonials | Legacy fabricated social proof/stats on live `/solutions` route. | Ensure `/organizations` never repeats these; recommend aligning or redirecting `/solutions` cleanly |
| `home/content.ts` vs `InterviewPage.tsx` | `"nothing starts until you agree"`, unspecified upload limits | Server enforces `MAX_RESUME_BYTES = 2_000_000` (2 MB) `pdf|docx|txt`; `InterviewPage` L524 checks readiness/quiet-room/fullscreen (consent notice was simplified to `'no-prompt'`). | Keep FAQ wording completely factual regarding recording, face check, and readiness |

---

## 5. Existing Automated Test Inventory (`frontend/src/pages/marketingPages.test.tsx`)

Currently, `marketingPages.test.tsx` (26 passing tests) asserts strict rules on `HomePage.tsx` / `HomePage.module.css` (and 3 tests on `SolutionsPage`):
- **Asserts old constraints:** exact 5 `<section>`s, static hero (no `<video>`, no `infinite`, only `fade`/`pop` animations), `.heroDesc { margin: 60px 0 0 }`, lowercase copy (`start the conversation`, `see a sample report`, `illustrative sample`, `roles that fit` before `career score`), `alt="ava, our ai interviewer"`, zero org/recruiter keywords in `<main>`, and exact `index.html` title/meta parity.
- **Coverage gaps:** `WhyPage`, `RecruiterPage`, `PricingPage`, and `ContactPage` have **0 automated tests**.
- **Orchestrator action required:** When redesigning `HomePage` under User Mandate (visual product UI demo in hero, unified sentence case, modern interaction/reveal motion, honest interviewer naming, clean org bridge), coordinate updates to `marketingPages.test.tsx` + `index.html` while keeping **every accessibility/functional invariant** (skip link, aria-modal, focus trap, accessible figure non-interactivity, JobLinkNotice, privacy policy link) 100% intact and adding test coverage for all 5 pages.
