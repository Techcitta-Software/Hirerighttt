# Phase 5 & 6 — Responsive Design Audit Report (Revision v2 + Cycle 3 Fixes · AGENT 12)

**Agent:** Agent 12 — Responsive Design Agent  
**Scope:** `8` routes (`/`, `/why`, `/organizations`, `/for-recruiters`, `/pricing`, `/pricing?tab=organizations`, `/contact`, `/contact?demo=1`) across `8` mandatory viewports (`360×800`, `390×844`, `430×932`, `768×1024`, `1024×900`, `1280×900`, `1440×900`, `1920×1080`) = **`64` rendered Chromium checks**.  
**Primary Sources Verified:**
- `design-agents/_qa/v2_telemetry.json` & `design-agents/_qa/v2_playwright_audit.py`
- `frontend/src/styles/system.css`, `frontend/src/components/MarketingNavBar.module.css`, `frontend/src/components/MarketingFooter.module.css`
- `frontend/src/pages/HomePage.module.css`, `WhyPage.module.css`, `RecruiterPage.module.css`, `PricingPage.module.css`, `ContactPage.module.css` (and corresponding `.tsx` files)
- Inspected desktop (`1440×900`) and mobile (`390×844`) Chromium PNG captures

---

## 1. Executive Matrix Summary (`64 / 64` Pass)

- **Horizontal Overflow (`overflow: []`):** `scrollWidth === clientWidth === viewportWidth` (`horizontalOverflowPx: 0`, `hasHorizontalOverflow: false`) on all **`64 / 64`** checks.
- **Scroll-Reveal Visibility (`invis: []`):** `invisibleRevealsCount: 0` across all **`64 / 64`** checks; `reducedMotionCheck` reports `hidden: 0` across all `5` pages (`home: 0/0`, `why: 2/2`, `organizations: 4/4`, `pricing: 2/2`, `contact: 1/1`).
- **Clipped Elements & Media Health:** `clippedElements: []` on all **`64 / 64`** checks (including mobile `Pricing` after Cycle 3 `<= 680px` card stacking); `brokenImages: []` on all `64` checks (`totalImages: 2` on `/`, `0` on all other routes).
- **Mobile Touch Controls (`<= 430px`):** `smallInteractiveControls: []` across all **`24 / 24`** mobile checks (`360px`, `390px`, `430px`) inside `<main>`.
- **Accessibility & Runtime Health:** `h1Count: 1`, `skippedHeadingLevels: []`, `hasSkipLink: true`, `mainHasIdTop: true`, `foundForbidden: []`, `consoleErrorsCount: 0`, `pageErrorsCount: 0`, and `failedRequestsCount: 0` across all **`64 / 64`** runs.

---

## 2. Breakpoint Rail Alignment, Typography & Hero Vertical Clearance

### 2.1 Unified `1280px` Rail Alignment (`navContainerWidth === mainContainerWidth === footerContainerWidth`)
All 5 public pages (`Home`, `Why`, `Recruiter`, `Pricing`, `Contact`) share `.mkContainer` (`max-width: var(--content-max, 1280px); padding-inline: var(--layout-gutter, clamp(1rem, 3.5vw, 3rem))`), matching `MarketingNavBar.module.css` (`.navInner`) and `MarketingFooter.module.css` (`.inner`) to exact pixel parity across all `8` viewports and `8` routes (`64 / 64`):
- `360px` – `1024px`: full fluid viewport parity (`nav = main = footer = viewportWidth`)
- `1280px` – `1920px`: locked container parity (`nav = 1280px`, `main = 1280px`, `footer = 1280px`)

### 2.2 Fluid `<h1>` Scale & Navbar Vertical Clearance (`h1Top` below `84px` Sticky Header)
`MarketingNavBar.module.css` locks `.navbar` at `min-height: 84px`. All 5 pages consume `--mk-text-h1: clamp(2.15rem, 4vw, 3.25rem)` from `system.css`:
- **`h1FontSize`:** `34.4px` (`360–768px`) → `40.96px` (`1024px`) → `51.2px` (`1280px`) → `52px` (`1440–1920px`).
- **Observed `h1Top`:** `144px–176px` across all viewports (minimum `60px` clearance below the `84px` sticky header).

### 2.3 Exact `scrollHeight` (px) & `scrollWidth === clientWidth` Across All `64` Checks

| Route Key | Path | `360×800` | `390×844` | `430×932` | `768×1024` | `1024×900` | `1280×900` | `1440×900` | `1920×1080` | Overflow (`64/64`) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `home` | `/` | `3171` | `3103` | `3079` | `2496` | `1706` | `1807` | `1829` | `1829` | `0px` (`360..1920`) |
| `why` | `/why` | `3511` | `3486` | `3406` | `2530` | `1891` | `1906` | `1951` | `1958` | `0px` (`360..1920`) |
| `organizations` | `/organizations` | `6118` | `5919` | `5671` | `4888` | `3347` | `3393` | `3472` | `3479` | `0px` (`360..1920`) |
| `for_recruiters` | `/for-recruiters` | `6118` | `5919` | `5671` | `4888` | `3347` | `3393` | `3472` | `3479` | `0px` (`360..1920`) |
| `pricing` | `/pricing` | `7335` | `6963` | `6668` | `4243` | `3178` | `3289` | `3363` | `3367` | `0px` (`360..1920`) |
| `pricing_orgs` | `/pricing?tab=organizations` | `7204` | `6898` | `6692` | `4132` | `3154` | `3242` | `3316` | `3320` | `0px` (`360..1920`) |
| `contact` | `/contact` | `3139` | `3057` | `3057` | `2748` | `1749` | `1789` | `1845` | `1849` | `0px` (`360..1920`) |
| `contact_demo` | `/contact?demo=1` | `3139` | `3057` | `3057` | `2748` | `1749` | `1813` | `1845` | `1849` | `0px` (`360..1920`) |

---

## 3. Shared Shell, Navbar, Footer & Touch-Target Audit

- **Navbar Collapse (`MarketingNavBar.module.css`):** At `<= 1100px`, `.navLinks` tightens spacing (`1.75rem -> 1.1rem`); at `<= 980px`, `.mobileMenuDrawer` provides scrollable `44px`-min-height links.
- **Footer (`MarketingFooter.module.css`):** At `<= 860px`, links maintain `min-height: 44px` across clean wrap rows; at `<= 480px`, `.brandBlock` stacks vertically.
- **Control Hit Targets (`system.css`):** `@media (max-width: 640px)` scales `--control-h-md` to `44px` and enables `touch-action: manipulation`. Primary CTAs maintain `>= 46px–48px` height.

---

## 4. Per-Page Breakpoint Behavior & Verified Cycle 3 Fixes

| Page | Mobile (`360–430px`) | Tablet (`768px`) | Laptop / Desktop (`1024–1920px`) |
| :--- | :--- | :--- | :--- |
| **Home (`/`)** | `<= 639px`: CTAs stack full-width; `<= 560px`: `.heroBridges` stacks vertically with `.bridgeSep { display: none; }` (zero orphan `·`); `.previewFrame` flows cleanly beneath Hero links. | `.heroGrid` and `.faqSplit` collapse at `<= 960px`; `.sectionHead` and `.steps` stack at `<= 860px`. | `.heroGrid` (`1.08fr : 0.92fr`) pairs Hero copy with `.previewFrame`; 3-col hairline steps, `0.8fr : 1.2fr` Q&A band, centered `#141638` `.closing`. |
| **Why Us (`/why`)** | `<= 680px`: `.compareRow.tableHead { display: none; }` removes empty desktop header row; stacked comparison cards display inline `.mobileColLabel`. Orbital SVG (`250px` tall, `viewBox="-16 -16 552 522"`) renders unclipped. | `<= 860px`: `.heroGrid` and `.experienceGrid` collapse to `1` col; `.heroVisual` uses flex centering (`max-width: 265px; height: 250px; aspect-ratio: 552 / 522`). | `<= 1024px`: `.compareRow` widens dimension col (`3 : 4 : 5`). Desktop: `1.11fr : 0.89fr` Hero + `360px` orbital SVG, `0.93fr : 1.07fr` listening workbench. |
| **Organisations (`/organizations`, `/for-recruiters`)** | `<= 639px`: `.filmQuote` reserves `min-height: 3.9em` (`3` lines) preventing frame jump; `.process` shifts to `1` col with vertical left rail; sliders expose `36px` tall touch hit boxes. | `<= 960px`: grids collapse to `1` col; `.roleGroup` wraps cleanly; `640–1023px` `.process` uses `2×2` cards without broken cross-row connector lines. | `>= 1024px`: `.process` expands to `4` cols with horizontal connector rail; `6:6` Hero + `HeroFilm`, `4:8` dark role console, `5:7` composite + proctor timeline, `6:6` estimator. |
| **Pricing (`/pricing`, `?tab=organizations`)** | `<= 680px`: `.scrollCue` hides, `thead` hides, and `.matrixTable` stacks each row into full-width `data-tier` cards (`clippedElements: []`). `<= 639px`: `.limitsGrid` stacks to `1` col and CTAs expand to `100%`. | `<= 960px`: plan cards & FAQ stack; `.limitsGrid` steps `3 -> 2` cols (`2×3`); `681–720px` retains keyboard-scrollable `.tableRegion`. | `2-col` candidate / `7:5` org cards, `min-width: 720px` 4-column semantic table, `3×2` tabular-nums limits ledger, `4:8` FAQ split. |
| **Contact Us (`/contact`, `?demo=1`)** | `<= 639px`: `.modeSwitcher` lays out `2` cols (`repeat(2, minmax(0, 1fr))`) with `.modeBtn:last-child:nth-child(odd) { grid-column: 1 / -1; }` spanning the 3rd tab evenly across Row 2 (`contact_v2_mobile_fold.png`). | `<= 960px`: `.studioGrid` & `.quickGrid` collapse to `1` col, keeping Form Card before Info Rail in natural DOM order. | `7fr : 5fr` Form-left / Info-Rail-right Studio Grid, inline-flex `.modeSwitcher`, `3-col` Quick Answers strip. |

### Verified Cycle 3 Fixes Summary
1. **WhyPage Unclipped Orbital SVG:** `viewBox="-16 -16 552 522"` (`aspect-ratio: 552 / 522`) verified unclipped in `why_v2_mobile_full.png`.
2. **PricingPage Mobile Comparison Cards:** `<= 680px` stacked `data-tier` cards reduced `clippedElements` from `6` to `0` across all `64` runs (`pricing_v2_mobile_full.png`).
3. **ContactPage Mobile 3-Tab Symmetry:** `.modeBtn:last-child:nth-child(odd) { grid-column: 1 / -1; }` eliminated the blank half-row slot (`contact_v2_mobile_fold.png`).
4. **Cross-Page `>= 44px` `.skipLink`:** Standardized to `min-height: 44px` (`138 × 44px` verified on Home via `Tab`).
5. **`HeroFilm` Mobile Quote Stability:** `min-height: 3.9em` at `<= 639px` prevents layout shift during 4s quote transitions.

---

## 5. Non-Blocking Observations

- **Blockers:** `0` · **Major Defects:** `0`
- **Minor Notes:**
  1. `MarketingNavBar.module.css:166-173` (`.mobileMenuBtn`) uses padding around a `26×26px` SVG without explicit `min-width/height: 44px`.
  2. `ContactPage.module.css:730-744` retains `9999px` pill border-radius when wrapping to 2 rows on mobile (cosmetic only).
  3. `PricingPage.module.css:789-793` hides `.scrollCue` above `720px`, while `768px` leaves ~`8px` internal horizontal scroll on the `720px` table (`0px` page overflow).
