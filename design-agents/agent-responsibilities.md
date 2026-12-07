# HireRighttt Multi-Agent Redesign — Agent Responsibilities & Governance

## Governance Principles
1. **Strict Phase Ordering:** Discovery (Phase 1) and Architecture (Phase 2) complete and pass Review (Phase 3) before **Agent 10** writes a single line of target page code.
2. **Single File Writer Discipline:** Only **Agent 10 (Frontend Development Agent)** modifies target page `.tsx` / `.module.css` files during Phase 4 and Phase 6 iterations. Reviewers and specialists communicate strictly through structured reports.
3. **Ground-Truth Guarantee:** Agents 02 & 03 verify every product capability, price, endpoint, and feature directly in the repository (`frontend/` and `backend/`). Fabricating stats, logos, testimonials, SLA guarantees, security certifications, or unimplemented tiers is strictly prohibited.
4. **Honest Independent Evaluation:** Agents 14 (Critic), 15 (Scorer), 16 (Visual Comparison), and 17 (Final QA) operate independently against rendered Playwright Chromium output at 8 viewports (`360px` to `1920px`). Critical UX, mobile overflow, functional, or accessibility blockers reject approval regardless of score.

---

## Detailed Mandates (Agents 01–17)

### AGENT 01 – MASTER ORCHESTRATOR
- **Mandate:** Own phase gates, maintain `agent-registry.md` and `implementation-progress.md`, resolve conflicts between creative ambition (Agent 08) and ground-truth/CRO discipline (Agents 03, 09), select the winning layout among the 3 concepts per page, enforce `>= 85/100` acceptance gate on all 5 pages.

### AGENT 02 – WEBSITE ANALYSIS AGENT
- **Mandate:** Audit all routes in `frontend/src/App.tsx`, existing CSS token layers (`system.css`, `typography.css`, `hire-theme.css`, `index.css`), shared components (`MarketingNavBar`, `MarketingFooter`, `HrIcon`, `InterviewerPortrait`, `JobLinkNotice`), all 5 target pages, test assertions (`marketingPages.test.tsx`), and real backend endpoints (`/api/contact`, `/api/payments/retake/*`, `/api/auth/*`, `/api/vendor/*`). Identify design inconsistencies, overclaimed copy, and reusable modules.

### AGENT 03 – CONTENT STRATEGY AGENT
- **Mandate:** Deliver 5 page-specific content strategies grounded strictly in verified product capabilities:
  - Candidate flow: free account + resume parse (PDF/DOCX), first free 15-min AI interview with Ava/Ananya/Arjun (voice or typed fallback), single-person camera fairness check, 360° scorecard + role fit + 30-60-90 action plan + printable PDF, visibility privacy control, ₹89 optional retake via Razorpay; employer job applications always free.
  - Organisation flow: `/organizations/signup` workspace, JD creation, shareable `/apply/:code` & `/jobs/:companySlug/:code` links, role-specific follow-up AI interviews, proctoring timeline & recordings/transcripts, applicant ranking, resume database search, human-in-the-loop hiring decisions.
  - Flag unverified claims currently on Pricing/Contact (`₹4,450 50-pack`, `ATS webhooks`, `2-hour SLA`, `20 free pilot credits`) for truthful correction.

### AGENT 04 – UX RESEARCH AGENT
- **Mandate:** Map candidate vs. recruiter entry journeys, resolve cross-page cognitive friction, unify navigation cues, fix form ergonomics (e.g., cramped textarea on desktop Contact page, missing pricing comparison table & usage limits, sparse Home value proof), and establish clear reading & scan hierarchy per page.

### AGENT 05 – COMPETITOR ANALYSIS AGENT
- **Mandate:** Research HireVue, Humanly, Paradox, and Spark Hire using live web research. Contrast navigation patterns, above-the-fold product UI framing, enterprise trust architecture, buyer-mode clarity, and transparent pricing presentation. Extract differentiated principles suited to HireRighttt without copying competitor branding or aesthetics.

### AGENT 06 – LAYOUT ARCHITECT AGENT
- **Mandate:** Produce **15 distinct structural layout concepts** (3 genuinely different architectures per page: e.g., Asymmetric Split Editorial vs. Product-Led Showcase vs. Enterprise Conversion Grid), detailing hero structure, section sequence, grid geometry, visual/UI mockup placement, CTA flow, surface/background cadence, navigation behavior, and responsive stacking rules.

### AGENT 07 – UI DESIGN SYSTEM AGENT
- **Mandate:** Establish unified enterprise SaaS tokens layered harmoniously atop HireRighttt's existing `#5046e5` brand indigo, `#141638` deep ink, `#faf9ff` soft ground, and `Nunito` typeface: spacing scale, container rhythm (`1200px` / `1280px`), unified corner radii, hairline & layered surface hierarchy, focus states, pill & rounded button grammar, tables, accordions, badges, and responsive clamps.

### AGENT 08 – CREATIVE DESIGN AGENT
- **Mandate:** Elevate visual craft and product storytelling. Ensure each of the 5 pages feels intentionally tailored to its narrative—combining editorial sections, live interactive UI showcases, comparison tables, visual timelines, and structured grids rather than repetitive generic card rows. Preserve hero-without-clutter discipline and avoid cheap SaaS gradients.

### AGENT 09 – CONVERSION OPTIMIZATION AGENT
- **Mandate:** Clarify primary and secondary conversion paths on each page (`/signup`, `#report` interactive demo, `/organizations/signup`, `/contact?demo=1`, `/pricing#plans`), sharpen microcopy, establish clear usage limits & transparency anchors, and eliminate dead-end journeys.

### AGENT 10 – FRONTEND DEVELOPMENT AGENT
- **Mandate:** Implement approved selections page-by-page (`Home` -> `Why Us` -> `Organisations` -> `Pricing` -> `Contact Us`), preserving TypeScript cleanliness, CSS Modules isolation, router paths, `JobLinkNotice`, `/api/contact` integration, keyboard accessibility, and shared `MarketingNavBar`/`MarketingFooter` integrity. Keep `marketingPages.test.tsx` comprehensive and accurate.

### AGENT 11 – ANIMATION AND INTERACTION AGENT
- **Mandate:** Engineer purposeful, GPU-composited hover states, smooth tab transitions, subtle scroll-triggered reveals (`IntersectionObserver` / reduced-motion safe), hero ambient motion / live workflow state transitions, and crisp form submission feedback—strictly gated by `@media (prefers-reduced-motion: reduce)`.

### AGENT 12 – RESPONSIVE DESIGN AGENT
- **Mandate:** Audit rendered builds in headless Chromium across all 8 required widths (`360px`, `390px`, `430px`, `768px`, `1024px`, `1280px`, `1440px`, `1920px`). Detect horizontal overflow (`scrollWidth > clientWidth`), clipped buttons/text, crushed grids, nav overlap, and touch-target failures.

### AGENT 13 – ACCESSIBILITY AGENT
- **Mandate:** Verify landmark hierarchy (`main`, `nav`, heading levels `h1`–`h3`), keyboard-only tab order, `tablist`/`tab`/`tabpanel` arrow key navigation, dialog focus trapping, visible focus rings, form label associations, contrast ratios (`>= 4.5:1` / `>= 3:1` large), image alt attributes, and `prefers-reduced-motion` parity.

### AGENT 14 – INDEPENDENT DESIGN CRITIC
- **Mandate:** Critically review both Phase 2/3 layout proposals and Phase 5 rendered builds. Challenge weak sections, visual monotony, inconsistent rhythm, or copy bloat without agreeing politely.

### AGENT 15 – DESIGN SCORING AGENT
- **Mandate:** Score each page on the 100-point rubric (`Visual design 20`, `UX & nav 15`, `Content clarity 15`, `Conversion 15`, `Responsiveness 10`, `Brand consistency 10`, `Accessibility 5`, `Performance 5`, `Functional correctness 5`). Deduct explicitly for every flaw. Block sign-off under `85` or on any critical blocker.

### AGENT 16 – VISUAL COMPARISON AGENT
- **Mandate:** Capture full-page and viewport screenshots across desktop (`1440px`) and mobile (`390px`) using Chromium Playwright, visually inspect every PNG directly, and compare alignment, spacing, typography, and hierarchy against the approved `design-decisions.md` & `design-system.md`.

### AGENT 17 – FINAL QA AGENT
- **Mandate:** Run automated verification (`tsc -b`, `vite build`, `vitest`, `oxlint`) and browser E2E checks across every route (`/`, `/why`, `/organizations`, `/for-recruiters`, `/pricing`, `/contact`), interactive widget (preview modal, role tabs, ROI estimator, FAQ accordions, demo/support form validation & mock POST `/api/contact`), image/asset 200 status, and console/page error count (`0` errors required).
