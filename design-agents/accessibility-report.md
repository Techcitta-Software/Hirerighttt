# Phase 5 — Accessibility Audit Report (Revision v2 · AGENT 13)

**Agent:** Agent 13 — Accessibility Agent  
**Audit Scope (Revision v2):** `Home` (`/`), `Why Us` (`/why`), `Organisations` (`/organizations`, `/for-recruiters`), `Pricing` (`/pricing`, `/pricing?tab=organizations`), and `Contact Us` (`/contact`, `/contact?demo=1`)  
**Target Standard:** WCAG 2.1 Level AA & WAI-ARIA Authoring Practices Guide  
**Observed Verification Sources:**
- Live Chromium Playwright DOM, keyboard & reduced-motion telemetry (`design-agents/_qa/v2_telemetry.json`, captured via `design-agents/_qa/v2_playwright_audit.py` across `8` routes × `8` viewports = `64` runs)
- Direct source & CSS inspection (`HomePage.tsx`, `HomePage.module.css`, `home/HeroSection.tsx`, `home/ConversationPreviewDialog.tsx`, `home/focusTrap.ts`, `home/scrollToSection.ts`, `WhyPage.tsx`, `WhyPage.module.css`, `RecruiterPage.tsx`, `RecruiterPage.module.css`, `PricingPage.tsx`, `PricingPage.module.css`, `ContactPage.tsx`, `ContactPage.module.css`, `lib/useMarketingReveal.ts`, `styles/system.css`, `components/MarketingNavBar.tsx`, `components/MarketingFooter.tsx`)
- Relative-luminance contrast math computed from `frontend/src/styles/system.css` tokens
- Vitest regression suite (`npx vitest run src/pages/marketingPages.test.tsx`: `44 / 44` tests passed)

---

## 1. Landmarks, Skip Link & Heading Hierarchy

- **Skip-to-Content Mechanism:** All 5 redesigned pages (`HomePage.tsx`, `WhyPage.tsx`, `RecruiterPage.tsx`, `PricingPage.tsx`, `ContactPage.tsx`) render `<a className={styles.skipLink} href="#top">Skip to content</a>` as the first focusable control before `<MarketingNavBar />`, targeting `<main id="top" tabIndex={-1} className={styles.main}>` (with `scroll-margin-top: var(--nav-offset)`).
  - *Observed `v2_telemetry.json` (`64 / 64` matrix checks):* `hasSkipLink: true` and `mainHasIdTop: true` across all `64` viewport × route runs.
  - *Observed keyboard `Tab` test on `/` (`1280×900`, `interactiveQA.home.skip_link`):* Pressing `Tab` focuses `<a href="#top">Skip to content</a>` with computed visible box **`134 × 42 px`** (`{"tag": "A", "href": "#top", "w": 134, "h": 42}`), styled in `--ds-ink-panel` (`#141638`) with `--ds-on-dark` (`#ffffff`, `17.48 : 1`).
- **Semantic Landmarks:**
  - Every page renders `<header>` (`MarketingNavBar.tsx`) containing `<nav aria-label="Main Navigation">` (plus mobile `<nav id="marketing-mobile-menu" aria-label="Mobile Navigation">` controlled via `aria-expanded` / `aria-controls` with `Escape` and outside-pointer dismissal).
  - `<main id="top" tabIndex={-1}>` wraps named `<section>` landmarks (`aria-labelledby` or `aria-label`), `<aside aria-label="Direct contact channels and helpful guides">` on `/contact`, `role="region"` on `RecruiterPage` `HeroFilm` and `PricingPage` scrollable table wrapper.
  - `<footer>` (`MarketingFooter.tsx`) contains `<nav aria-label="Footer">`.
- **Heading Integrity (`64 / 64` Matrix Checks):**
  - `h1Count === 1` on every route and viewport (`0` failures across all `64` runs).
  - `skippedHeadingLevels === []` on every route and viewport (`0` skipped levels; monotonic `h1 -> h2 -> h3` hierarchy verified across all 5 pages).
- **Media, Overflow & Touch Targets (`64 / 64` Matrix Checks):**
  - `brokenImages: []` (`3` images on `/`, `0` on `/why`, `/organizations`, `/pricing`, `/contact`), `consoleErrors: []`, `pageErrors: []`, `failedRequests: []`.
  - `smallInteractiveControls: []` across mobile viewports (`360px`, `390px`, `430px`) and `hasHorizontalOverflow: false` (`horizontalOverflowPx: 0`) across all `64 / 64` runs.

---

## 2. Calculated WCAG 2.1 Contrast Ratios (`frontend/src/styles/system.css`) & Focus Rings

Exact relative-luminance calculations from production CSS tokens in `frontend/src/styles/system.css`:

| Color Pair | Hex Values | Measured Contrast Ratio | WCAG 2.1 AA Gate (`>= 4.5:1`) |
| :--- | :--- | :---: | :---: |
| Primary text on white (`--ds-text / --ds-surface`) | `#141638` on `#ffffff` | **17.48 : 1** | Pass (AAA) |
| Primary text on subtle surface (`--ds-text / --ds-surface-subtle`) | `#141638` on `#f6f6fb` | **16.22 : 1** | Pass (AAA) |
| Secondary body text on white (`--ds-text-secondary / --ds-surface`) | `#363b5c` on `#ffffff` | **10.84 : 1** | Pass (AAA) |
| Secondary body text on subtle (`--ds-text-secondary / --ds-surface-subtle`) | `#363b5c` on `#f6f6fb` | **10.06 : 1** | Pass (AAA) |
| Muted metadata on white (`--ds-text-muted / --ds-surface`) | `#5f6686` on `#ffffff` | **5.63 : 1** | Pass (AA) |
| Muted metadata on subtle (`--ds-text-muted / --ds-surface-subtle`) | `#5f6686` on `#f6f6fb` | **5.22 : 1** | Pass (AA) |
| Brand primary CTA fill (`#ffffff` on `--ds-brand`) | `#ffffff` on `#5046e5` | **6.27 : 1** | Pass (AA+) |
| Brand link/eyebrow on white (`--ds-brand / --ds-surface`) | `#5046e5` on `#ffffff` | **6.27 : 1** | Pass (AA+) |
| Brand text on wash (`--ds-brand / --ds-brand-soft`) | `#5046e5` on `#eef2ff` | **5.61 : 1** | Pass (AA) |
| Brand hover state (`--ds-brand-hover / --ds-surface`) | `#4338ca` on `#ffffff` | **7.90 : 1** | Pass (AAA) |
| Dark band primary text (`--ds-on-dark / --ds-ink-panel`) | `#ffffff` on `#141638` | **17.48 : 1** | Pass (AAA) |
| Dark band secondary accent (`--ds-on-dark-muted / --ds-ink-panel`) | `#c7d2fe` on `#141638` | **11.72 : 1** | Pass (AAA) |
| Form validation error text (`--ds-danger / --ds-surface`) | `#be123c` on `#ffffff` | **6.29 : 1** | Pass (AA+) |
| Success queue badge (`--ds-success / --ds-success-soft`) | `#047857` on `#ecfdf5` | **5.21 : 1** | Pass (AA) |

### Focus-Visible Ring Verification (Light vs. Dark `#141638` Surfaces)

- **Light Surfaces (`#ffffff`, `#faf9ff`, `#f6f6fb`, `#eef2ff`):** All 5 page CSS modules apply `outline: var(--ds-focus-outline, 2px solid var(--ds-brand))` (`#5046e5`) with `2px`–`3px` offset (`5.61 : 1` on `#eef2ff`, `5.99 : 1` on `#faf9ff`, `6.27 : 1` on `#ffffff` — passes WCAG 2.1 SC 1.4.11 Non-text Contrast `>= 3.0 : 1`).
- **Dark `#141638` / `#1c1f4d` Bands:**
  - **Why Us (`/why`) — PASS:** `WhyPage.module.css` lines 742–746 explicitly override `.closing a:focus-visible, .closing button:focus-visible { outline: 2px solid var(--ds-on-dark); outline-offset: 3px; }` (`#ffffff` on `#141638` = **`17.48 : 1`**).
  - **Home (`/`), Organisations (`/organizations`), Pricing (`/pricing`) — OBSERVED SC 1.4.11 GAP:**
    - `HomePage.module.css` Band 6 `.closing` (`#141638`), `RecruiterPage.module.css` (`HeroFilm`, Band 2 `.story` `#141638` / `#1c1f4d` / `#0e0b24`, Band 6 `.closing` `#141638`), and `PricingPage.module.css` Band 6 `.closing` (`#141638`) inherit `2px solid var(--ds-brand)` (`#5046e5`) without a dark-band `:focus-visible` override.
    - Measured contrast of `#5046e5` focus ring against `#141638` is **`2.79 : 1`** and against `#1c1f4d` is **`2.48 : 1`** (below `3.0 : 1` WCAG 2.1 SC 1.4.11). Adding `outline: 2px solid var(--ds-on-dark)` (`17.48 : 1` on `#141638`, `15.53 : 1` on `#1c1f4d`) inside those dark containers will match `WhyPage.module.css`.
  - **Shared Footer (`MarketingFooter.module.css`, `#0e0b24`):** Inherits `system.css` `:focus-visible` (`#5046e5` on `#0e0b24` = **`3.07 : 1`**, borderline pass).

---

## 3. WAI-ARIA Interactive Patterns & Keyboard Operability

1. **Home (`/`) — `HeroSection` & `ConversationPreviewDialog`:**
   - `HeroSection.tsx`: Single-column centered hero (`h1#hero-title`) with native `<Link>` primary CTA (`/signup`), native `<button type="button" onClick={onStart}>Try a sample question</button>`, and `#report` anchor calling `scrollToSection` (`tabIndex={-1}` on `<section id="report">` with `scroll-margin-top: var(--nav-offset)`).
   - `ConversationPreviewDialog.tsx` + `focusTrap.ts`: Exposes `role="dialog"`, `aria-modal="true"`, `aria-labelledby="home-dialog-title"`; focuses `#home-dialog-title` (`tabIndex={-1}`) on open and step change; traps `Tab`/`Shift+Tab` inside modal controls (`focusTrapTarget`); closes on `Escape`, backdrop click, or `44×44px` close button (`aria-label="Close dialog"`); restores focus to `previewTriggerRef.current` via `closePreview`.
   - *Observed `v2_telemetry.json` (`interactiveQA.home`):* `dialog_opened: true`, `dialog_closed_escape: true`, `figures_in_main: 1` (static non-interactive `<figure>`).

2. **Why Us (`/why`) — Dual Tablists & Comparison Matrix:**
   - **Audience Switcher (`#difference`):** `role="tablist"` (`aria-label="Compare experiences"`) with 2 `role="tab"` buttons (`why-aud-candidate`, `why-aud-organization`), `aria-controls="compare-panel"`, `aria-selected`, roving `tabIndex`, and `ArrowLeft`/`ArrowRight`/`Home`/`End` navigation (`handleTabKeyDown`). `#compare-panel` exposes `role="tabpanel"`, `tabIndex={0}`, `aria-labelledby`, and `aria-live="polite"`.
   - **3-Step Listening Workbench (`#product`):** `role="tablist"` (`aria-label="See how HireRighttt works"`) with 3 `role="tab"` buttons (`why-step-0..2`), `aria-controls="demo-panel"`, roving `tabIndex`, and `ArrowLeft`/`ArrowRight`/`ArrowUp`/`ArrowDown`/`Home`/`End` (`allowVertical = true`). `#demo-panel` exposes `role="tabpanel"`, `tabIndex={0}`, `aria-labelledby`, and `aria-live="polite"`.
   - *Observed `v2_telemetry.json` (`interactiveQA.why`):* `audience_arrow_switched: true`, `comparison_rows: 3`, `listening_step2_career_link: true`.

3. **Organisations (`/organizations`, `/for-recruiters`) — `HeroFilm`, Role Console & Estimator:**
   - **`HeroFilm` (`RecruiterPage.tsx`):** `role="region"` (`aria-label="Preview of how a structured conversation adds context to a résumé"`), `aria-live="off"` on cycling quote, `44×44px` minimum toggle control. *(Minor WAI-ARIA advisory: lines 171–179 combine a changing `aria-label={playing ? 'Pause motion' : 'Play motion'}` with `aria-pressed={!playing}`; keeping a static label with `aria-pressed`, or omitting `aria-pressed` when the label toggles, avoids mixed toggle announcements.)*
   - **Band 2 Console (`#experience`):** `role="group"` role buttons (`aria-pressed={role === r}`) paired with `role="tablist"` (`3` tabs: `org-step-resume`, `org-step-conversation`, `org-step-review`), `aria-controls="org-demo-panel"`, roving `tabIndex`, `ArrowRight`/`ArrowLeft`/`Home`/`End` (`handleStepKeys`), and `role="tabpanel"` (`tabIndex={0}`, `aria-live="polite"`).
   - **Estimator (`#calculator`):** `3` `<input type="range">` sliders (`est-count`, `est-before`, `est-after`), each paired with `<label htmlFor>` + `aria-label`, `min-height: 36px` hit height, and `clampReviewMinutes` (`after <= before`).
   - *Observed `v2_telemetry.json` (`interactiveQA.organizations`):* `tabs: 3`, `range_inputs: 3`.

4. **Pricing (`/pricing`, `/pricing?tab=organizations`) — Switcher, Scrollable Matrix & `+`/`×` FAQ Accordion:**
   - **Audience Switcher:** `role="tablist"` (`aria-label="Choose pricing view"`) with 2 `role="tab"` buttons (`pricing-tab-candidates`, `pricing-tab-organizations`), `aria-controls="pricing-workspace"`, roving `tabIndex`, `ArrowRight`/`ArrowLeft`/`Home`/`End`, and URL query sync (`interactiveQA.pricing.url_synced_orgs: true`).
   - **Comparison Matrix:** Semantic `<table>` (`<th scope="col">` and `<th scope="row">`) wrapped in `<div className={styles.tableRegion} role="region" aria-label="Full pricing comparison table" tabIndex={0}>` for keyboard horizontal scrolling at `360–430px` (`TABLE` right `737px` scrolls inside `.tableRegion` with `horizontalOverflowPx: 0`).
   - **FAQ Accordion (`5` items):** Each item renders `<button type="button" aria-expanded={isOpen} aria-controls="faq-answer-${index}">` with rotating `+` icon (`aria-hidden="true"`, `.chevronRotated` `rotate(45deg)` -> `×`) controlling `<div id="faq-answer-${index}">`.
   - *Observed `v2_telemetry.json` (`interactiveQA.pricing`):* `faq_toggle: "true->false"`.

5. **Contact Us (`/contact`, `/contact?demo=1`) — Mode Tabs, Natural DOM Order, Validation & Confirmation Focus:**
   - **Mode Switcher:** `role="tablist"` (`aria-label="Enquiry type"`) with `contact-tab-demo` and `contact-tab-support` tabs, `aria-controls="contact-form-panel"`, roving `tabIndex`, `ArrowRight`/`ArrowLeft`/`Home`/`End`, and `?demo=1` sync (`demo_work_lbl: true`, `support_cleared: true`, `support_url_clean: true`).
   - **Natural DOM `7:5` Grid:** `#contact-form-panel` (`role="tabpanel"`, `tabIndex={0}`) precedes `<aside className={styles.infoRail}>` in both DOM and visual order.
   - **Programmatic Label & Error Association:** `<label htmlFor>` binds `contact-name`, `contact-email`, `contact-message`, and `contact-consent`; invalid fields set `aria-invalid` and `aria-describedby` pointing to inline `<span role="alert">` error messages (plus `#contact-message-hint` on the textarea); rate-limit/server errors render `<div className={styles.errorBanner} role="alert">` (`short_err_present: true`, `err429_fallback: true`). *(Minor UX/a11y note: on failed client-side submit, `handleSubmit` relies on `role="alert"` inline spans without moving focus to the first invalid field.)*
   - **Focus-Managed Confirmation:** On successful submission (`sent === true`), `useEffect` calls `successRef.current?.focus({ preventScroll: true })` on `<div ref={successRef} className={styles.successBox} role="status" tabIndex={-1}>`.
   - *Observed `v2_telemetry.json` (`interactiveQA.contact`):* `mock_200_focus: true`.

---

## 4. Orbital SVG (`/why`) & `prefers-reduced-motion: reduce` Compliance

- **Decorative Orbital SVG on `/why` (`WhyPage.tsx` lines 177–204 & `WhyPage.module.css` lines 776–794):**
  - Wrapped in `<div className={styles.heroVisual} aria-hidden="true">` with `<svg viewBox="0 0 520 490" role="img" aria-hidden="true">` so the decorative orbital arcs and SVG `<text>` (`POSSIBILITY`, `OPPORTUNITY`, `?`) are excluded from the accessibility tree (`interactiveQA.why.orbital_svg_present: true`, `has_possibility_opportunity: true`). *(Note: `role="img"` is redundant on an `aria-hidden="true"` `<svg>`, though `aria-hidden="true"` takes precedence.)*
  - Inside `@media (prefers-reduced-motion: reduce)`, `WhyPage.module.css` explicitly disables `.pathTravel`, `.pulse`, and `.panelBody` (`animation: none !important`), zeroes all `.page *`, `.page *::before`, and `.page *::after` animations/transitions, and pins `.reveal[data-reveal]` to `opacity: 1 !important; transform: none !important`.
- **Cross-Site Reduced Motion Compliance:**
  - All 5 page CSS modules (`HomePage.module.css`, `WhyPage.module.css`, `RecruiterPage.module.css`, `PricingPage.module.css`, `ContactPage.module.css`) define `@media (prefers-reduced-motion: reduce)` halting animations/transitions and locking `.reveal[data-reveal]` at `opacity: 1; transform: none;`.
  - `useMarketingReveal.ts` short-circuits immediately to `'visible'` when `prefers-reduced-motion: reduce` matches; `HeroFilm` in `RecruiterPage.tsx` initializes `playing` to `false`; `scrollToSection.ts` and `WhyPage.tsx` (`scrollToCompare`) use `behavior: 'auto'`; `App.tsx` sets `MotionGlobalConfig.skipAnimations = query.matches`.
- **Observed Chromium `reducedMotionCheck` Telemetry (`v2_telemetry.json`):**
  - `home`: `total: 5`, `hidden: 0`
  - `why`: `total: 2`, `hidden: 0`
  - `organizations`: `total: 4`, `hidden: 0`
  - `pricing`: `total: 2`, `hidden: 0`
  - `contact`: `total: 1`, `hidden: 0`
  - **Result:** **`0` hidden reveal sections (`hiddenUnderReducedMotion: 0`) across all 5 routes (`14 / 14` visible)**, and `invisibleRevealsCount: 0` across all `64 / 64` standard matrix runs.
