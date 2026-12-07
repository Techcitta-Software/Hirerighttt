# Phase 5 — Accessibility Audit Report (AGENT 13)

**Agent:** Agent 13 — Accessibility Agent  
**Target Standard:** WCAG 2.1 Level AA & WAI-ARIA Authoring Practices Guide  
**Verification Sources:** Chromium Playwright DOM & keyboard audit (`task-1660`), computed token luminance ratios (`system.css`), Vitest accessibility unit assertions (`marketingPages.test.tsx`).

---

## 1. Landmarks, Skip Link & Heading Hierarchy

- **Skip-to-Content Mechanism:** All 5 pages include `<a className={styles.skipLink} href="#top">Skip to content</a>` targeting `<main id="top" tabIndex={-1}>`.
  - *Observed keyboard Tab test (`/`, `1280×900`):* Pressing `Tab` focuses `<a href="#top">Skip to content</a>` at visible computed box `134 × 42 px`.
- **Semantic Landmarks:** Every page renders `<header>`, `<nav>` (`MarketingNavBar`), `<main id="top" tabIndex={-1}>`, and `<footer>` (`MarketingFooter`).
- **Heading Integrity (`64 / 64` Matrix Runs):**
  - `h1Count === 1` on every route and viewport.
  - `skippedHeadingLevels === []` (strict monotonic `h1 -> h2 -> h3` progression with zero skipped heading levels).
- **Empty / Broken Media:** `0` broken `<img>` tags (`alt` attributes verified) and `0` unexpected non-responsive SVGs across `<main>`.

---

## 2. Calculated WCAG 2.1 Contrast Ratios (`frontend/src/styles/system.css`)

Exact relative-luminance calculations from production CSS tokens:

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

---

## 3. WAI-ARIA Interactive Patterns & Keyboard Operability

1. **Home (`/`) — `ConversationPreviewDialog`:**
   - `role="dialog"`, `aria-modal="true"`, `aria-labelledby="home-dialog-title"`.
   - Programs initial focus to `#home-dialog-title`, traps `Tab`/`Shift+Tab` inside modal controls (`focusTrap.ts`), closes cleanly on `Escape` (verified `closed_on_escape: true` in `task-1660`), and restores focus to triggering button (`previewTriggerRef`).
2. **Why Us (`/why`) — Audience Matrix & 3-Step Listening Workbench:**
   - Dual `role="tablist"` controls with roving `tabIndex`, `aria-selected`, `aria-controls`, and 4-key (`ArrowRight`/`ArrowLeft`/`Home`/`End` and vertical workbench arrows) keyboard switching (verified `keyboard_arrow_right_switched: true`).
3. **Organisations (`/organizations`) — Role-to-Review Console & Estimator:**
   - 3-role × 3-step `role="tablist"` / `role="tabpanel"` architecture, paused-by-default or explicit `aria-pressed` pause button on `HeroFilm`, and explicitly `<label>`-bound `<input type="range">` controls.
4. **Pricing (`/pricing`) — Audience Switcher, Scrollable Matrix & FAQ Accordion:**
   - Segmented `role="tablist"` (`For job seekers` / `For hiring teams`) with arrow keys and `?tab=organizations` state restoration.
   - Comparison matrix wrapped in focusable scroll container (`role="region"`, `tabIndex={0}`, accessible label) for keyboard horizontal panning on mobile.
   - FAQ items expose `aria-expanded` + `aria-controls="faq-answer-*"` (verified `true -> false` toggle).
5. **Contact Us (`/contact`) — Natural DOM Order, Validation & Confirmation Focus:**
   - **Natural DOM `7:5` Grid:** Form precedes Info Rail in both DOM and desktop/mobile visual order (zero WCAG 2.4.3 / 1.3.2 tab-order inversions).
   - **Error Association:** Every field links `aria-invalid` + `aria-describedby` to its `<span role="alert">` error or character hint (`#contact-message-hint`).
   - **Confirmation Focus:** Verified in Chromium (`mock_200_focus_managed: true`) that `role="status"` (`tabIndex={-1}`) receives focus automatically upon successful submission.

---

## 4. Motion Sensitivity (`prefers-reduced-motion: reduce`)

- All 5 page CSS modules define `@media (prefers-reduced-motion: reduce)` disabling transitions/animations and pinning `.reveal[data-reveal]` at `opacity: 1; transform: none;`.
- `useMarketingReveal.ts` short-circuits immediately to `'visible'` when `prefers-reduced-motion: reduce` matches.
- **Verified in Chromium:** `reducedMotionCheck` across `/`, `/why`, `/organizations`, `/pricing`, and `/contact` returned **`0` hidden reveal sections** on every route (`hiddenUnderReducedMotion: 0`).
