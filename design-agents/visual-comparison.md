# Phase 5 — Visual Comparison & Pixel Audit Report

**Agent:** Agent 16 — Visual Comparison Agent  
**Inspected Viewports:** Desktop `1440×900` (fold + full page) & Mobile `390×844` (fold + full page) across all 5 redesigned public pages (`24` captured Chromium screenshots inspected directly via `read_file`)  
**Build Verified:** Production `vite build` served over `http://127.0.0.1:4176`

---

## 1. Visual System & Structural Fidelity Check

| Page | Layout Concept | Rail Alignment (`1440px`) | Desktop Fold Balance | Full-Page Cadence & Surface Contrast | Mobile `390×844` Fidelity |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Home (`/`)** | `H1+` Product-Led Editorial Split | `1280px` Nav/Main/Footer exact | `7:5` Hero + Ava preview card fit above fold cleanly; Sentence Case H1 (`fit you?` in Georgia indigo) | Wash Hero → `#fff` 3-Step Pipeline → `#f6f6fb` 360° Career Report mock → `#fff` 2×2 Fairness → `#f6f6fb` 4:8 Q&A → `#141638` Closing | Fixed `.heroBridges` vertical stack (no orphan `·`); all 5 reveal bands including 360° Report mock confirmed `opacity: 1` |
| **Why Us (`/why`)** | `W1+` Editorial Evidence Contrast | `1280px` Nav/Main/Footer exact | `6:6` Hero + Static Résumé vs Conversational Evidence card crisp above fold | Wash Hero → `#fff` Audience Switcher + Matrix → `#f6f6fb` 3-Step Listening Workbench → `#fff` 3-Col Governance → `#141638` Closing | Fixed `.compareRow.tableHead` specificity bug; redundant white header box eliminated above stacked comparison cards |
| **Organisations (`/organizations`)** | `O1+` Enterprise Showcase | `1280px` Nav/Main/Footer exact | `6:6` Hero + Dark Employer Preview card (`65/35` & `Proctor timeline` badges) unclipped above fold | Wash Hero → `#141638` Interactive Role Console → `#fff` 4-Step Workflow → `#f6f6fb` Composite & Video Proctor Timeline → `#fff` Estimator → `#141638` Closing | Steps `01–04` pipeline confirmed `opacity: 1`; `36px` tall range touch tracks with crisp centered `22px` thumbs; estimator outputs `22 hours / month` cleanly |
| **Pricing (`/pricing`)** | `P2+` Dual-Audience Ledger | `1280px` Nav/Main/Footer exact | Hero + `For job seekers / For hiring teams` switcher + top half of `Candidate Free` (`₹0`) & `Career Retake Credit` (`₹89`) cards visible immediately | Wash Hero → `#eef2ff` Cards (`Candidate Free ₹0` vs `Career Retake ₹89`, or `Organisation Workspace ₹0` vs `Custom`) → `#fff` 12-Col Comparison Matrix → `#f6f6fb` 3×2 Operational Limits → `#fff` 4:8 FAQ Accordion → `#141638` Closing | All 6 Limits cells (`1`, `₹89`, `₹0`, `2 MB`, `50 / 25`, `730 days`) confirmed `opacity: 1`; horizontal comparison table scrolls cleanly inside `.matrixScroll` with zero page overflow; FAQ `+` / `×` toggle clear |
| **Contact Us (`/contact`)** | `C1+` Natural-DOM `7:5` Studio | `1280px` Nav/Main/Footer exact | Hero + `Book a team demo / Candidate & general support` switcher + top of Form Card (`7`) & IST Queue / Direct Support Rail (`5`) inside fold | Wash Hero & Form Workspace (`7:5` natural DOM) → `#fff` 3-Col Self-Service Quick Answers → `#0b0d24` Footer | Form precedes Info Rail naturally (`390px` fold clean); 2-column symmetric mobile switcher grid (`50/50`) prevents awkward uneven button wrapping |

---

## 2. Visual Defects Caught in First Pass & Verified Fixed in Re-Capture

1. **CRITICAL — Mobile & Rapid-Scroll Invisible Sections (Home, Organisations, Pricing)**:
   - *First-pass screenshots* (`home_mobile_full.png`, `organizations_mobile_full.png`, `pricing_mobile_full.png`) exposed blank white sections on the Home 360° Career Report mock, Organisations 4-step workflow (`01–04`), and Pricing 6-cell Operational & Usage Limits grid (`invisibleReveals: 5` on `home@1440`).
   - *Fix applied by Agent 10*: Lowered `useMarketingReveal` threshold from `0.12` to `0.01`, triggered visibility whenever `top <= window.innerHeight + 32`, and added passive scroll/resize fallback checks (`top <= window.innerHeight + 48`).
   - *Post-fix screenshot & DOM check*: **`INVISIBLE_REVEALS: []` across all 64 viewport × route checks**, visually confirmed across re-captured `home_mobile_full.png`, `organizations_mobile_full.png`, and `pricing_mobile_full.png`.
2. **MAJOR — Redundant Blank Header Box on Mobile Why Us Matrix (`why_mobile_full.png`)**:
   - *First-pass screenshot*: `.tableHead` (`Stage | The usual journey | With HireRighttt`) rendered as an empty white card above the stacked mobile comparison cards due to equal `(0,1,0)` specificity with `.compareRow` later in the stylesheet.
   - *Fix applied by Agent 10*: `.compareRow.tableHead { display: none; }` (`0,2,0`) inside `@media (max-width: 680px)`.
   - *Post-fix screenshot*: Confirmed cleanly removed in `why_mobile_full.png`.
3. **MINOR — Pricing FAQ Accordion Icon Affordance (`pricing_desktop_full.png` & `pricing_mobile_full.png`)**:
   - *First-pass screenshots*: Used `arrow-right` (`→` rotated 90° to `↓`), visually resembling navigation.
   - *Fix applied by Agent 10*: Replaced with `<HrIcon name="plus" size={16} />` rotating `45deg` to `×` on open.
   - *Post-fix screenshot*: Confirmed crisp `+` / `×` accordion cues on both desktop (`1440px`) and mobile (`390px`).
4. **MINOR — Home Mobile Hero Bridge Middot & Contact Mobile Switcher Symmetry**:
   - *First-pass screenshots*: Orphan `·` on `home_mobile_fold.png` and uneven wrapping between `"Book a team demo"` and `"Candidate & general support"` on `contact_mobile_fold.png`.
   - *Fix & post-fix screenshots*: Clean vertical stacking without middot on `home_mobile_fold.png` and balanced 2-column pill switcher on `contact_mobile_fold.png`.

---

## 3. Visual Audit Verdict

**APPROVED FOR PHASE 6 SCORING.** Every desktop (`1440×900`) and mobile (`390×844`) capture matches the approved design system (`--ds-*` tokens, `Nunito` + `Georgia` italic serif accent, `#141638` high-contrast anchors, hairline structural borders) with zero occluded sections, zero overlapping text, and zero visual regressions.
