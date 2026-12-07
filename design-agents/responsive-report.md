# Phase 5 — Responsive Design Audit Report (AGENT 12)

**Agent:** Agent 12 — Responsive Design Agent  
**Scope:** 8 routes (`/`, `/why`, `/organizations`, `/for-recruiters`, `/pricing`, `/pricing?tab=organizations`, `/contact`, `/contact?demo=1`) across 8 mandatory breakpoints (`360×800`, `390×844`, `430×932`, `768×1024`, `1024×900`, `1280×900`, `1440×900`, `1920×1080`) = **64 rendered Chromium checks**.

---

## 1. Container Rail & Overflow Telemetry (`64 / 64` Pass)

- **Horizontal Overflow (`scrollWidth > clientWidth + 1`):** `0` failures across all `64` viewport × route checks (`Overflow failures: []`).
- **Unified `1280px` Architectural Rail Alignment (`navContainerWidth === mainContainerWidth === footerContainerWidth`):**
  - `1280px`: `navW = 1280`, `mainW = 1280`, `footW = 1280` across all 8 routes.
  - `1440px`: `navW = 1280`, `mainW = 1280`, `footW = 1280` across all 8 routes.
  - `1920px`: `navW = 1280`, `mainW = 1280`, `footW = 1280` across all 8 routes.
  - `360px` – `1024px`: full fluid viewport parity (`navW === mainW === footW === viewportWidth`).
- **Fluid Typography (`h1FontSize` scaling cleanly):**
  - Home `/`: `37.6px` (`360px`) → `47.104px` (`1024px`) → `58.88px` (`1280px`) → `61.6px` (`1440px` / `1920px`).
  - Why Us / Organisations / Pricing / Contact: `34.4px` (`360px`) → `40.96px` (`1024px`) → `51.2px` (`1280px`) → `52px` (`1440px` / `1920px`).

---

## 2. Per-Page Breakpoint Behavior

| Page | Mobile (`360–430px`) | Tablet (`768px`) | Laptop / Desktop (`1024–1920px`) |
| :--- | :--- | :--- | :--- |
| **Home (`/`)** | Single-col unclipped Hero (`h1Top = 168px`), primary/secondary CTAs full-width, `.heroBridges` stacked cleanly without middot separator (`<= 560px`), steps `01–03` and 2×2 fairness grid collapse cleanly to 1 col | Balanced fluid type ramp and un-crushed margins; single-col fairness grid & Q&A stack | `7:5` split Hero (`HeroSection`), 3-col hairline steps, `5:7` 360° Report showcase, 2×2 fairness grid, `4:8` non-sticky Q&A band |
| **Why Us (`/why`)** | Evidence Contrast figure stacks below CTA; Matrix switches cleanly into single stacked cards (`<= 680px`) with inline `"THE USUAL JOURNEY"` / `"WITH HIRERIGHTTT"` labels; `.compareRow.tableHead { display: none; }` suppresses empty desktop header row | 2-col experience layout transitions cleanly to 1 col; governance cards stack with generous gap | `6:6` Evidence Contrast Hero, 3-col comparison matrix with dynamic audience footer CTAs, 3-step listening workbench, 3-col governance strip |
| **Organisations (`/organizations`, `/for-recruiters`)** | 6-band single-col flow; role chips wrap neatly inside dark console; estimator `<input type="range">` renders `36px`-tall touch targets with `22px` centered thumbs | Removed horizontal timeline rail connectors below `1024px` (`2×2` grid avoids broken cross-row connectors) | `6:6` unclipped Hero + `HeroFilm`, `#141638` 3-Role × 3-Step console, 4-stage pipeline, `5:7` `VideoProctorTimeline` + `65/35` split, always-open clamped estimator |
| **Pricing (`/pricing`, `?tab=organizations`)** | Tier cards stack full-width; `.matrixScroll` scrolls 4 comparison columns cleanly (`table` right `737px` inside `360–430px` viewport) with explicit swipe cue and `0` page horizontal overflow; 3×2 limits stack `1 → 2 → 3` cols | Comparison table expands comfortably without text crush; FAQ intro actions stack cleanly above accordion | Hero + segmented switcher, wide `#eef2ff` 2-card workspace (`6:6` / `7:5`), full `12`-col comparison table, `3×2` tabular-nums limits ledger, `4:8` FAQ accordion |
| **Contact Us (`/contact`, `?demo=1`)** | Natural DOM `7:5` grid puts Form Card immediately below `2-col` (`50/50`) symmetric mode switcher; IST badge, Direct Email card, and 3 Quick Answers stack cleanly below | `STUDIO GRID` + `QUICK ANSWERS` transition cleanly to `1` col at `<= 960px` | Natural-DOM `7:5` Studio Grid (Form Left `7`, Info Rail Right `5`), `160px` min-height resizable textarea, `3-col` hairline Quick Answers strip |

---

## 3. Defects Caught & Verified Resolved

1. **Tall Mobile Reveal Sections Stuck Invisible (`useMarketingReveal.ts`)**: Fixed threshold (`0.12 -> 0.01`) + passive scroll/resize viewport-top checks -> verified `INVISIBLE_REVEALS: []` across all `64` runs.
2. **Duplicate Blank Header Card on Mobile Why Matrix (`WhyPage.module.css`)**: Fixed specificity clash (`.compareRow.tableHead { display: none; }` at `<= 680px`).
3. **Hero Bridge Orphan Middot (`HomePage.module.css`)**: Stacked `.heroBridges` and hid `.bridgeSep` at `<= 560px`.
4. **Uneven Mobile Mode Switcher (`ContactPage.module.css`)**: Applied symmetric 2-column grid in `@media (max-width: 639px)`.
5. **Mobile Slider Hit Height (`RecruiterPage.module.css`)**: Elevated `.calcs input[type="range"]` height from `8px` to `36px` transparent hit target around the `8px` track and `22px` thumb.
