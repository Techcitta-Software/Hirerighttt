# HireRighttt Independent Design Critique (AGENT 14)

**Prepared By:** Agent 14 — Independent Design Critic  
**Reviewed Phase:** Phase 3 (Pre-Build Audit of All 15 Layout Proposals) + Prepared for Phase 6 (Rendered Implementation Audit)  
**Status:** PHASE 3 COMPLETE  

---

## Systemic Cross-Proposal Blind Spots Identified in Phase 3

1. **False Navbar/Footer Rail Alignment:** `MarketingNavBar.module.css` (`.navInner`) and `MarketingFooter.module.css` (`.inner`) set `max-width: 100%` (plus Footer `<= 480px` applies `width: min(100% - 32px, 1200px)` over inline padding). Locking page containers to `1280px` without aligning `.navInner`/`.inner` leaves a visible `320px` left-edge offset at `1920px`.
2. **Interviewer Naming Continuity (`Ava` vs `Ananya & Arjun`):** `avaBrand.ts` establishes **Ava** as the public interviewer brand while `interviewerPersona.ts` (`Ananya` / `Arjun`) provides the session voices & portraits. Copy must bridge both honestly rather than claiming Ava is single-voiced or ignoring `Ananya`/`Arjun`.
3. **Skip-Link ID & Home Test Migration:** `HomePage.tsx` uses `<main id="top" tabIndex={-1}>` tested by `marketingPages.test.tsx`, whereas drafts introduced `#main-content`. Phase 4 must standardize skip links cleanly AND update `marketingPages.test.tsx` + add test coverage for all 5 pages.
4. **Sticky & Card-Wall Restraint:** Avoid back-to-back sticky columns (`H1`, `P2`), unnecessary sticky rails beside short matrices (`W1`), or overlapping Bento/card grids (`H3`, `W3`, `O3`).

---

## Per-Page Proposal Critiques (15 Proposals)

### 1. Home (`/`) — `H1` (84) | `H2` (77) | `H3` (73)
- **`H1` (Winner):** Strongest fold clarity (`7:5` split with real visual proof beside pitch). Weaknesses to fix: eliminate back-to-back sticky (`S5`), move **`Roles that fit`** ahead of numeric `Career Score: 72` inside the hero visual (matching `ReportPreview`), trim hero competing links, fix `< 640px` crosshair border seams on `S4`, and switch `S5` Q&A to crisp `720px` single-column measure beside static header.
- **`H2`:** Centered masthead + `1120px` panoramic stage pushes UI preview to the bottom of `1280x720`; repeats the same 3-step explanation across both S1 tabs and S2–S4 zig-zag chapters; `S6` dark B2B slab visually dominates pale Candidate slab.
- **`H3`:** Embeds all 4 `DEMO_ANSWERS` inline in S1 (bloat + redundant S6 modal), duplicates `Score 72` in Hero/Bento/Report, creates card-wall fatigue, and breaks tablet Bento grid spans (`2x2`/`4x1` inside `2-col`).

### 2. Why Us (`/why`) — `W1` (84) | `W2` (79) | `W3` (74)
- **`W1` (Winner):** Instantly solves old abstract `?` SVG via concrete *Static Résumé Bullet → Contextual Ava Probe* comparison. Weaknesses to fix: remove pointless sticky left col in `S2` over short 4-row matrix, bind `S2` matrix footer CTA dynamically to selected tab (`candidate` vs `organization`), inject visible mobile cell column labels (`The usual way` vs `With HireRighttt`), bind all 4 arrow keys on `S3` workbench tabs, and deepen mid-section background contrast.
- **`W2`:** Keeps a dry text-only `8:4` hero; center-spine timeline creates uneven vertical alignment and crushes `< 950px` tablets; `S3` remains candidate-centric when `"Hiring"` is active.
- **`W3`:** Forces premature Candidate vs Hiring Team split in hero before explaining *why*; leaked unverified `70/30` career weighting claim.

### 3. Organisations (`/organizations`) — `O1` (84) | `O2` (79) | `O3` (79)
- **`O1` (Winner):** Unclipped hero + clear `#141638` 3-Role × 3-Step console + guarded estimator + `65/35` & `VideoProctorTimeline` evidence. Weaknesses to fix: upgrade `HeroFilm` text cycler with an accompanying non-interactive Employer Evidence snippet (`65/35` + proctor cue) so B2B buyers see scorecard depth above the fold; merge filler `S2` Gap section into `S3` header (tightening 7 -> 6 sections); remove broken horizontal rail connector on `640–1023px` `2x2` tablet layout; slow tick to `4s` (and default paused for reduced motion).
- **`O2`:** Overloaded interactive-looking hero dashboard tabs/toolbars create a dead-click trap or clutter hero focus, while `< 960px` collapse was underspecified; `S2` Sticky-TOC adds double sticky bars on phones.
- **`O3`:** Hero exceeds `1280x720` fold; consecutive 4-col tracks cause grid fatigue; compresses `VideoProctorTimeline` into unreadable narrow mobile Bento tiles.

### 4. Pricing (`/pricing`) — `P2` (85) | `P1` (81) | `P3` (78)
- **`P2` (Winner):** Eliminates single-ladder `₹0 → ₹89 → Custom` confusion via clear `For Job Seekers | For Hiring Teams` segmented switcher (`?tab=organizations` synced). Critical fix before implementation: **un-squeeze the comparison `<table>`!** Moving it out of `8` cols into a full `12`-col band (with `3x2` Limits Spec below on contrasting `#f6f6fb`) eliminates table wrapping on `1024–1280px` and removes back-to-back sticky columns (`S3`/`S4`). Also highlight ONLY `Candidate Free (₹0)` and clarify auth requirement on `/pricing/retake`.
- **`P1`:** 3-col equal tier grid visually centers `₹89` as the "Popular/Pro" option; broken `position: sticky` `<thead>` inside `overflow-x: auto`.
- **`P3`:** `4px` indigo highlight bar misleads visitors onto `₹89` Retake; `170px` right CTA column wraps B2B buttons onto 2 lines; collapses its signature horizontal identity under `1024px`.

### 5. Contact Us (`/contact`) — `C1` (86) | `C3` (80) | `C2` (79)
- **`C1` (Winner):** Spacious, honest (`Mon–Fri 9 AM–7 PM IST`), bug-free mode reset & `>= 5` char validation. Critical improvement to hit `93+`: **swap layout to Form Left (`7` cols) | Info Rail Right (`5` cols)** in matching DOM + visual order so mobile `360px` lands directly on the Form at top without any WCAG 2.4.3 desktop reverse-tab trap; add live `0 / 4,000` char counter and make the right-rail card mode-adaptive (`Open free workspace` in Demo mode vs candidate `Pricing / 360° Report / Privacy` help in Support mode).
- **`C3`:** Severe **WCAG 2.4.3 / 1.3.2 desktop Tab-order inversion** from flipping DOM order via CSS Grid; squeezes `Name + Email` inside `8` cols on `768–960px` tablets.
- **`C2`:** Uses `role="tab"` WAI-ARIA anti-pattern on rich multi-paragraph cards; pushes form below `720px` & `360px` fold; hides direct email/hours at the bottom of the page.

---

## Phase 6 — Live Rendered Implementation Audits (Chromium `1440×900` & `390×844`)

### Cycle 1 Audit (Initial Built Preview Inspection)
- **What Worked Immediately:** Desktop `1440×900` typography hierarchy (`Nunito` + `Georgia` italic accent), `1280px` rail alignment (`Nav` / `Main` / `Footer` parity), tonal contrast across white / `#f6f6fb` / `#eef2ff` / `#141638`, unclipped hero silhouettes, Pricing 12-column matrix legibility, and Contact Natural-DOM `7:5` form-first hierarchy all rendered crisp on initial inspection.
- **Defects Flagged by Cycle 1 Inspection (`FAIL -> REMEDIATE`):**
  1. **Scroll-Reveal Occlusion (`BLOCKER` on Home, Organisations, Pricing mobile):** `useMarketingReveal` (`threshold: 0.12`) left below-the-fold tall mobile stacks (Home 360° Report card, Organisations 4-step workflow, Pricing 6-cell Operational Limits ledger) invisible (`opacity: 0`) under fast scrolls (`home@1440`: 5 hidden sections).
  2. **Why Us Mobile Matrix Empty Header (`MAJOR`):** `.compareRow` overrode `.tableHead { display: none; }` at `<= 680px` equal specificity `(0,1,0)`, rendering an empty card above stacked rows.
  3. **Pricing FAQ Icon Affordance (`MINOR`):** Rotated `arrow-right` suggested navigation rather than expand/collapse (`+`/`×`).
  4. **Mobile Hero Bridge Middot & Contact Switcher Wrap (`MINOR`):** Floating `·` on `home_mobile_fold` (`390px`) and uneven 2-line button wrapping in Contact switcher (`<= 639px`).
  5. **Mobile Estimator Range Touch Box (`MINOR`):** `8px` native range input height on Organisations slider.

### Cycle 2 Audit (Post-Fix Production Build & Re-Captured Screenshots)
- **Verified Fixes:** `useMarketingReveal` (`0.01` threshold + passive scroll/resize fallback), `.compareRow.tableHead` (`0,2,0`), `<HrIcon name="plus" />` (`45deg` open), `.heroBridges` stack (`<= 560px`), `2-col` `.modeSwitcher` (`<= 639px`), and `36px` range hit boxes (`22px` thumbs).
- **Rendered Verdict:** Zero critical, major, or minor visual/responsive/accessibility blockers remain across all 5 pages (`>= 92 / 100` gate passed across every page). **APPROVED FOR PHASE 7 RELEASE.**
