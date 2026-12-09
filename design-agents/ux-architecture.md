# HireRighttt UX Architecture & Research Report (AGENT 04)

**Prepared By:** Agent 04 — UX Research Agent  
**Audited By:** Agent 01 — Master Orchestrator  
**Status:** COMPLETED  

---

## 1. Core Visitor Personas & Intent Map

| Persona | Primary Questions Upon Arrival | Ideal Next Action |
| :--- | :--- | :--- |
| **Fresh Graduate / Job Seeker** | *"What does an AI interview feel like? Do I have to pay? Can I type if my room is noisy?"* | Preview a live conversation turn → inspect sample 360° Report → click `Start free interview` (`/signup`) |
| **Invited Job Applicant** | *"Why did I receive this company link? Is this legitimate and private? Do I pay?"* | Confirm `₹0` free policy + see camera privacy notice (`/why` / `/pricing`) → return via `JobLinkNotice` or `/apply/:code` |
| **Recruiter / Talent Sourcer** | *"Does it probe our exact JD? What evidence do I see besides a score?"* | Test the role/step explorer (`/organizations`) → review workspace features & limits → sign up (`/organizations/signup`) |
| **Hiring Manager / HR Lead** | *"Does AI auto-reject anyone? Can my team inspect transcripts and anti-cheat context?"* | Verify *"Human decides, AI assists"* model (`/why` / `/organizations`) → inspect `/pricing` → book walkthrough (`/contact?demo=1`) |

---

## 2. Critical UX Friction Points Diagnosed in Current Website

1. **Multi-Personality Visual Shock:** Navigating across `/`, `/why`, `/organizations`, `/pricing`, and `/contact` feels like visiting 4 unrelated startups—lowercase indie hero (`/`), geometric orbital SVG (`/why`), high-contrast editorial (`/organizations`), generic Tailwind gradient SaaS cards (`/pricing`), and cramped contact pane (`/contact`).
2. **Container Margin Dislocation:** `MarketingNavBar` uses `100%` fluid width with `48px` wide gutters, while page `.container`/`.shell` wrappers shift arbitrarily across `1440px`, `1320px`, `1260px`, and `1200px`—making content edges jump horizontally on every page switch.
3. **Hero Above-the-Fold Dryness (`/` & `/why`):** `HomePage` renders pure centered text with no tangible preview of what an interview dialogue or 360° report actually looks like above the fold. `WhyPage` uses an abstract dotted SVG circle (`?`) instead of concrete product clarity.
4. **Desktop Viewport Cramping (`ContactPage` & `PricingPage`):**
   - `ContactPage.module.css` compresses desktop `.textareaField` to `height: 84px` (~3 text lines) to squeeze everything into `100svh - 84px`.
   - `PricingPage.module.css` crushes card spacing and leaves zero room for a feature comparison matrix or operational limits.
   - `RecruiterPage.module.css` hard-locks `height: var(--recruiter-hero-vh)` with `overflow: hidden` without a viewport-height guard, clipping hero text/CTAs on shorter laptop viewports (`1280x720`).
5. **Broken Navigation & Conversion Bridges:**
   - `/pricing` sends retakers (`₹89`) to `/signup` instead of `/pricing/retake`, and enterprise enquiries to `/contact` without `?demo=1`.
   - `/organizations` has zero link to `/pricing` and lacks a `/contact?demo=1` walkthrough option in its closing band.
   - `/contact` `switchMode('support')` bug fails to clear `?demo=1` preset text (`'I would like to book a demo of HireRighttt.'` vs `'...for our organization.'`).
6. **Accessibility Gaps:** Missing skip links on 4 pages (`/why`, `/organizations`, `/pricing`, `/contact`); missing `aria-controls`/`tabpanel`/arrow navigation on `/organizations` (`#experience`) and `/contact` (`modeSwitcher`); infinite animations on `/contact` (`.pulseDot`) and `/why` without reduced-motion controls/fallbacks; hardcoded `"Work Email"` in candidate support forms.

---

## 3. Target Page Hierarchies (Cross-Page UX Blueprint)

### Home (`/`) — Progressive Product Discovery
1. **Top Utility:** Skip link + Sticky `MarketingNavBar` + conditional `JobLinkNotice`
2. **Hero Showcase:** Clear sentence-case value proposition + Primary CTA (`Start free interview` `/signup`) + Interactive preview trigger (`Try a sample question` modal) + Hiring bridge (`For organisations →`) paired with a **real product preview composition** (Live Ava dialogue exchange + condensed 360° Scorecard snapshot).
3. **How It Works (Hairline Rhythm):** 3 crisp steps (Upload 2 MB résumé → 15-min voice/keyboard conversation → Instant 360° Report).
4. **360° Report Interactive Split:** Feature checklist + detailed illustrative scorecard (`Roles that fit`, `Career Score`, `Area Bars`, `Strengths & Coach Note`) + link to full explorer at `/career-view`.
5. **Platform Capabilities & Trust Strip:** Grounded highlights (Resume-tailored follow-ups, Voice or Keyboard parity, Privacy-preserving single-person check, Controlled visibility) without turning into bloated card walls.
6. **Before You Start (Open Q&A):** 6 scannable answers with `/privacy` link + `₹0` vs `₹89` retake clarity.
7. **Dual-Doorway Closing Band:** Awa portrait + closing candidate CTA (`/signup`) alongside secondary employer doorway (`/organizations`).

### Why Us (`/why`) — Narrative Contrast & Evidence
1. **Hero Editorial Split:** Problem statement (*Why flat résumés and rushed phone screens miss strong talent*) + Primary action anchor + crisp contrast snapshot (Static Bullet vs. Contextual Follow-Up).
2. **Audience Comparison Explorer:** Interactive tabs (`Looking for work` vs `Hiring for a team`) driving a crisp comparison matrix (`Where it starts`, `Signal captured`, `Flexibility & fairness`, `Who decides`).
3. **Method Walkthrough (3 Interactive Tabs):** *01 / Listening behind the CV*, *02 / Balanced 360° insights*, *03 / Human-guided next steps*.
4. **Privacy & Human-in-the-Loop Architecture:** Advisory AI disclaimer, no biometric facial ID, essential cookies only, data ownership & audit governance (`730`-day audit logs).
5. **Closing Dual Path:** `/signup` + `/organizations`.

### Organisations (`/organizations`, `/for-recruiters`) — Buyer Evaluation & Control
1. **Unclipped Split Hero:** Clear B2B headline (*Look beyond résumé keywords on your first screen*), Dual CTAs (`/organizations/signup` + `/contact?demo=1`), paired with the `HeroFilm` cycling preview (paused cleanly under reduced motion).
2. **The Evidence Gap + Interactive 3-Role Sandbox:** Switch between `Software Engineer`, `Business Analyst`, and `Marketing Lead` across `01 / Résumé Claim` → `02 / Ava Follow-Up` → `03 / Evaluation Evidence & Probe`.
3. **Structured 4-Step Workflow:** Post JD (`30–20,000` chars) → Invite (`/apply/:code` or `/interview/invite/:token`, `50`/day) → 20-min JD-First Interview (`80%` JD / `20%` career) → Composite Scoring & `VideoProctorTimeline`.
4. **Team Governance & Controls Grid:** ATS Composite breakdown (`65%` interview / `35%` ATS), Boolean applicant search, bulk shortlist w/ undo, CSV & `25`-resume ZIP export, explicit *"Human decides, AI assists"* banner.
5. **Time-Savings Self-Estimator:** Interactive range sliders (`before >= after` safeguarded UX!) + clear illustrative math note + link to `/pricing`.
6. **Closing Enterprise Conversion:** Dual actions (`/organizations/signup` + `/contact?demo=1`).

### Pricing (`/pricing`) — Radical Clarity & Zero Traps
1. **Pricing Hero (Uncompressed):** Candid summary: *Free to start for candidates and teams. `₹89` only when retaking a career interview.*
2. **3 Plan Tier Grid:** `Candidate Free (₹0)` | `Career Retake Credit (₹89)` (`/pricing/retake`) | `Hiring Teams & Organisations` (`/organizations/signup` + `/contact?demo=1`).
3. **Full Feature Comparison Matrix:** Clean sticky/scrollable table across all capabilities.
4. **Operational & Usage Limits Spec:** Transparent 6-tile operational summary (interview lengths, `2 MB` resume limit, `50`/day invites, `3` reschedules, `25` ZIP limit, `730`-day audit log retention).
5. **Trust & Payment Mechanics + Pricing FAQ Accordion + Sales Enquiry Banner.**

### Contact Us (`/contact`) — Spacious Conversion & Support Ergonomics
1. **Hero Intro + Mode Switcher (`?demo=1`):** Arrow-key accessible segmented control (`Book a Demo` | `General Support`) resetting default messages reliably.
2. **Ergonomic Split Workspace:**
   - **Form Column:** Generous spacing, `min-height: 150px` vertically resizable textarea, context-aware email label (`Work Email` vs `Email Address`), inline `aria-invalid` + `aria-describedby` field validation, consent link to `/privacy`, clear `429` & error states, and focus-managed success state.
   - **Support & Immediate Start Column:** `support@hirerighttt.com`, `Mon – Fri, 9 AM – 7 PM IST`, honest business-hours reply cadence, direct `/organizations/signup` card for instant workspace setup, and focused 3-item Quick Answers.

---

## 4. Accessibility Standards Applied Across All 5 Pages
- Add keyboard `.skipLink` to `<main id="main-content" tabIndex={-1}>` on **every** page.
- Single `<h1>` per page, sequential `<h2>` → `<h3>` hierarchy without skipping levels.
- Native `role="tablist"` / `role="tab"` / `role="tabpanel"` with `aria-selected`, `aria-controls`, `aria-labelledby`, and `ArrowLeft`/`ArrowRight`/`Home`/`End` keyboard navigation on every interactive switcher (`WhyPage`, `RecruiterPage`, `ContactPage`).
- Minimum `44px` tap targets (`min-height: 44px`) on mobile links, accordion triggers, tabs, and buttons.
- High-contrast focus rings (`2px solid #5046e5`, `3px` offset) preserved everywhere.
- Full `@media (prefers-reduced-motion: reduce)` parity shutting down ambient motion, transitions, and auto-advancing visuals safely.


---

## Revision v2 — Layout Simplification & Section Spacing Reduction

1. **Home Hero Declutter:** Remove the right-side hero preview card (`.heroFigure`) from `HeroSection.tsx`; render a single-column editorial hero (`max-width: 760px` inside `.mkContainer`), keeping `ReportPreview` in `#report` immediately below `How it works`.
2. **Restored Classic 4-Band `Why Us` (`/why`):** Reconstruct the 4-band `e7f094e` hierarchy (Hero + animated orbital `? / POSSIBILITY / OPPORTUNITY` SVG honoring `prefers-reduced-motion: reduce`, 3-row Audience Comparison with fixed `.compareRow.tableHead { display: none; }` mobile collapse, 3-tab Listening Workbench, and `#141638` Dark Closing Band pointing to `/signup` and `/organizations`). Drop the v1 extra Band 4 Governance wall while preserving key privacy/advisory assurances within Bands 2–3.
3. **Global Section Spacing Compression:** Update `system.css` tokens (`--section-y: clamp(2rem, 3.2vw, 2.85rem)`, `--section-y-compact: clamp(1.65rem, 2.5vw, 2.25rem)`, `--hero-y: clamp(2rem, 3vw, 2.75rem)`, `--grid-gap: clamp(1rem, 2.2vw, 2rem)`) and trim excessive internal top/bottom margins across all 5 page stylesheets.
4. **Concise Scanability Across Pricing, Organisations & Contact:** Condense bullets to 1 short line (`<= 14` words), trim redundant sub-badges and duplicate checklists, and preserve >= 44px mobile hit targets and zero horizontal overflow across all 8 breakpoints (`360–1920px`).
