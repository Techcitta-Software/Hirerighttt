# HireRighttt Layout Exploration — 15 Distinct Architectural Proposals (AGENT 06)

**Prepared By:** Agent 06 — Layout Architect Agent  
**Design System Spec:** [design-system.md](file:///c:/Users/ADMIN/Desktop/testss/HireRighttt-backend/design-agents/design-system.md)  
**Target Reviewers:** Agent 09 (CRO), Agent 14 (Independent Critic), Agent 15 (Design Scorer), Agent 01 (Master Orchestrator)  
**Status:** COMPLETED (15 / 15 Concepts Across All 5 Pages)

---

## Cross-Page Structural Invariants (Shared Across All 15 Concepts)
1. **Container Rail:** `max-width: 1280px` with responsive inline gutters (`clamp(1rem, 3.5vw, 3rem)`) aligned strictly with `MarketingNavBar` and `MarketingFooter`. Full-bleed bands span `100vw` while content locks to `1280px`.
2. **Tokens & Typography:** Grounded in `--ds-*` / `--mk-*` (`#faf9ff`, `#ffffff`, `#f6f6fb`, `#eef2ff`, `#141638`, `#363b5c`, `#5f6686`, `#5046e5`, `#e5e5ef`, `Nunito` + `Georgia` italic focus highlights). **100% Sentence Case** across all pages.
3. **No Viewport Hero Clipping:** Zero `height: calc(100svh - 84px); overflow: hidden;` locks. Heroes breathe comfortably on `1280×720` and `1366×768` viewports.
4. **Accessibility & Ground Truth:** Skip links to `<main id="main-content" tabIndex={-1}>` on every page; native WAI-ARIA `tablist`/`tab`/`tabpanel` keyboard nav; `>= 44px` mobile hit targets; `prefers-reduced-motion` parity; **zero** fabricated claims, fake logos, stats, SLAs, or unimplemented tiers.

---

## 1. HOME PAGE (`/`) — 3 CONCEPTS

### Concept H1: Asymmetric Product-Led Split Showcase
**Archetype:** `7:5` Product-Led Hero + Hairline Step Rail + Sticky Report Split + `2×2` Crosshair Quadrants + Open Q&A Grid

```text
+-------------------------------------------------------------------------+
| [MarketingNavBar] + [Optional JobLinkNotice Banner]                     |
+-------------------------------------------------------------------------+
| S1 HERO (12 cols: 7fr Copy | 5fr Product UI Frame)                       |
|  Eyebrow: AI career interviews         +------------------------------+ |
|  H1: There are plenty of jobs.         | Ava · Career conversation    | |
|      Which ones fit you?               | [Avatar] "Tell me about one  | |
|  Lead: 15-min interview w/ Ava -> 360° |  project you owned..."       | |
|  [Start free interview ->] [Preview]   | [Voice] [Keyboard]           | |
|  Hiring for a team? -> /organizations  | | Career Score: 72 (Sample)| | |
+----------------------------------------+------------------------------+ |
| S2 HOW IT WORKS (3-col hairline-top rail: 4:4:4)                        |
|  [01] Add background     [Ava] 15-min talk        [03] 360° Report      |
+-------------------------------------------------------------------------+
| S3 360° REPORT SPLIT (5 cols Sticky Left | 7 cols ReportPreview Right)  |
+-------------------------------------------------------------------------+
| S4 PLATFORM CAPABILITIES (2x2 Crosshair Typographic Quadrants)          |
|  Resume-grounded follow-ups       |  Speak or type equality             |
|  Single-person camera check       |  Visibility on your terms           |
+-------------------------------------------------------------------------+
| S5 BEFORE YOU START (4 cols Sticky Intro | 8 cols Open 2-col Q&A Grid)  |
+-------------------------------------------------------------------------+
| S6 CLOSING BOOKEND (Dark #141638 full-bleed band + Ava 72px)            |
+-------------------------------------------------------------------------+
```

- **1. Hero structure:** Conditional `JobLinkNotice` above `<main>`, followed by unclipped `7:5` split (`min-height: 520px`). Left houses eyebrow, display H1, lead, primary CTA (`Start your free conversation`), interactive preview button / `#report` jump, and quiet hiring bridge (`/organizations`). Right frames **Live Conversation & Micro-Scorecard UI Preview** (`Ava` dialogue + `Voice/Keyboard` tags + `72` sample score badge, explicitly labeled *Illustrative sample*).
- **2. Section hierarchy:** `S0` JobLinkNotice → `S1` `7:5` Hero → `S2` How It Works (`#how`) → `S3` Sticky 360° Report Split (`#report`) → `S4` `2×2` Capability Crosshairs → `S5` Open 6-item Q&A (`/privacy`) → `S6` Dark Closing Bookend (`/signup` + `/organizations`).
- **3. Grid arrangement:** `12`-col (`1280px`): S1 `7:5`, S2 `4:4:4` hairline-top, S3 `5` sticky (`top: 108px`) + `7`, S4 `2×2` crosshair dividers (`1px solid #e5e5ef`), S5 `4` sticky + `8` (`2-col`), S6 centered `8-col`.
- **4. Visual / UI mockup placement:** Right column S1 (`InterviewerPortrait` + conversation card + mini score pill); Step 2 portrait; Right S3 (`ReportPreview`); S6 (`InterviewerPortrait` 72px). Decorative `<figure>`s stay non-focusable.
- **5. Content positioning:** Left-aligned `<= 56ch` prose rail aligned with navbar logo edge; S1 & S3 UI frames anchor right weight cleanly; S6 centers as decisive finale.
- **6. CTA placement:** Hero primary CTA + secondary preview + `/organizations` bridge; S3 `/career-view`; S6 dual candidate + organisation closing actions.
- **7. Background transitions:** `#faf9ff` (wash) → `#ffffff` → `#f6f6fb` → `#ffffff` → `#faf9ff` → `#141638` dark closing → Footer.
- **8. Navigation behavior:** `.ds-skip-link` to `#main-content`; smooth `#how`/`#report` focus jump; `ConversationPreviewDialog` focus trap & return focus.
- **9. Responsive behavior:** `<= 639px` stacks `1-col` copy-first, vertical step rail, un-stuck Q&A, `100%` `44px+` buttons; `640–899px` stacks S1 cleanly; `900–1920px` full asymmetric splits within `1280px`.

### Concept H2: Editorial Vertical Chapter Narrative
**Archetype:** Centered Literary Thesis + `1120px` Panoramic 3-View Interactive Stage + Alternating Zig-Zag Chapters + Twin Contrasting Doorways

```text
+-------------------------------------------------------------------------+
| S1 CENTERED MASTHEAD + PANORAMIC 3-VIEW STAGE (max-width: 1120px)       |
|  [Pill] H1 -> [Start free ->] [Try sample question]                     |
|  +-------------------------------------------------------------------+  |
|  | [01 Dialogue with Ava] | [02 Speak or Type] | [03 360° Scorecard] |  |
|  +-------------------------------------------------------------------+  |
+-------------------------------------------------------------------------+
| S2 CHAPTER 01 (5 UI Upload Crop | 7 Copy)                               |
| S3 CHAPTER 02 (7 Copy | 5 Ava Voice/Keyboard Crop)                      |
| S4 CHAPTER 03 (6 Full ReportPreview | 6 Checklist + /career-view)       |
| S5 HORIZONTAL Q&A LEDGER (960px, 4fr Q : 8fr A)                         |
| S6 TWIN PANELS (6 Candidate #eef2ff | 6 Hiring Teams #141638)           |
+-------------------------------------------------------------------------+
```

- **1. Hero structure:** Centered `760px` headline & CTAs above a framed `1120px` **Panoramic 3-View Stage** (`Dialogue with Ava` | `Speak or Type` | `360° Scorecard`).
- **2. Section hierarchy:** `S0` JobLinkNotice → `S1` Centered Masthead + 3-Tab Stage → `S2–S4` Alternating Chapters (`5:7`, `7:5`, `6:6`) → `S5` Horizontal `4:8` Q&A Ledger → `S6` Twin Candidate/Org Panels.
- **3. Grid arrangement:** `1280px` rail: S1 centered stack, S2–S4 zig-zag `5:7` / `7:5` / `6:6`, S5 centered `960px` (`4:8`), S6 `6:6`.
- **4. Visual / UI mockup placement:** Panoramic tabbed UI centerpiece at S1; framed micro-UIs (`2 MB dropzone`, `voice/type bar`, `ReportPreview`) in S2–S4; `64px` Ava portrait in Candidate closing slab.
- **5. Content positioning:** Centered thesis opening → deliberate alternating editorial zig-zag → clean horizontal table-like Q&A ledger → balanced twin closing split.
- **6. CTA placement:** S1 centered hero CTAs; S4 `/career-view`; S5 `/privacy`; S6 Twin Slab CTAs (`/signup` & `/organizations`).
- **7. Background transitions:** `#faf9ff` S1 → `#ffffff` S2–S4 (cutouts in `#f6f6fb`) → `#faf9ff` S5 → `#eef2ff` / `#141638` Twin Slabs.
- **8. Navigation behavior:** WAI-ARIA `tablist` on S1 panoramic stage; `.ds-skip-link`; dialog modal triggerable cleanly.
- **9. Responsive behavior:** Copy always precedes `aria-hidden` UI cutouts on `< 768px` (natural DOM order preserved safely); S5 ledger stacks vertically on phones; S6 stacks Candidate above Hiring Teams.

### Concept H3: Bento Modular Showcase
**Archetype:** Live 4-Option Prompt Sandbox Hero + Asymmetric 4-Column Bento Mosaic + Dual-Sided Conversion Bridge

```text
+-------------------------------------------------------------------------+
| S1 COMPACT HERO + INLINE 4-PROMPT SANDBOX (7 Copy | 5 Live Prompt Box) |
|  [Job Seekers | Hiring Teams ->]  | Pick a career situation:            |
|  H1: Structured AI interviews...  | (•) Not sure which career fits      |
|  [Start free ->] [Sample report]  | ( ) Applying, no interviews         |
|  Chips: ₹0 | Voice/Type | 15m     | -> Live Ava response right here!    |
+-------------------------------------------------------------------------+
| S2 ASYMMETRIC BENTO GRID (4 columns x variable spans)                   |
|  [Tile A (2x2) Dark Score 72] | [Tile B 2MB CV] | [Tile C Voice/Keybd]  |
|                               | [Tile D (2x1) Single-Person & Privacy]  |
|  [Tile E (4x1) Full 3-Step Workflow Ribbon]                             |
+-------------------------------------------------------------------------+
| S3 FULL 360° REPORT SPLIT -> S4 CANDIDATE/ORG BRIDGE -> S5 Q&A -> S6 CTA|
+-------------------------------------------------------------------------+
```

- **1. Hero structure:** `7:5` hero embedding all 4 `DEMO_ANSWERS` options right above the fold (`aria-live="polite"` output) so users interact immediately without modal friction, paired with audience indicator + 3 fact chips.
- **2. Section hierarchy:** `S0` Notice → `S1` Interactive Prompt Hero → `S2` 5-Tile Asymmetric Bento (`2×2`, `1×1`, `1×1`, `2×1`, `4×1`) → `S3` Report Split → `S4` Dual Candidate/Org Bridge (`/pricing`, `/organizations`) → `S5` Open Q&A → `S6` Inset Dark Banner.
- **3. Grid arrangement:** `1280px` (`12`-col); S2 Bento uses `repeat(4, 1fr)` with asymmetric spans to prevent repetitive grids.
- **4. Visual / UI mockup placement:** Live Prompt UI in Hero; Dark mini score gauge (`72`), `PDF/DOCX/TXT`, `Voice/Type`, Privacy switch inside Bento; Full `ReportPreview` in S3.
- **5. Content positioning:** Zero-scroll interactive sandbox right; priority-weighted Bento grid (`2×2` anchor); clear dual-audience bridge below report.
- **6. CTA placement:** Hero primary `/signup` + `#report`; Bento Tile A `/career-view`; S4 `/pricing` + `/organizations`; S6 Closing `/signup` + dialog option.
- **7. Background transitions:** `#faf9ff` → `#ffffff` (with dark `#141638` Tile A & soft `#eef2ff` Tile D) → `#f6f6fb` S3 → `#ffffff` S4–S5 → rounded dark `#141638` S6.
- **8. Navigation behavior:** Hero sandbox `aria-pressed` switches live prompt output instantly; modal dialog still works from Closing CTA.
- **9. Responsive behavior:** `< 640px` flattens Bento to 1-col; `640–1023px` uses crisp `2-col` Bento; `1024px+` full `4-col` mosaic.

---

## 2. WHY US PAGE (`/why`) — 3 CONCEPTS

### Concept W1: Sticky Split Comparison Matrix
**Archetype:** Tangible Evidence Hero + Sticky Audience Switcher & Comparison Matrix + Vertical 3-Tab Method Workbench + Governance Columns

```text
+-------------------------------------------------------------------------+
| S1 HERO (6 Copy + Hero CTA | 6 Static CV Bullet -> Ava Probe Card)      |
| S2 STICKY 4:8 AUDIENCE COMPARISON ([Looking for work | Hiring] + Matrix)|
| S3 INTERACTIVE 3-STEP WORKBENCH (5 Vertical Tabs | 7 Active UI Panel)   |
| S4 ETHICAL AI GOVERNANCE STRIP (Advisory AI | No Biometric ID | 730d)   |
| S5 DARK CLOSING BAND (#141638: /signup + /organizations)                |
+-------------------------------------------------------------------------+
```

- **1. Hero structure:** `6:6` unclipped split replacing legacy inline link with real primary CTA (`/signup`) + anchor jump (`#difference`) + `/organizations` bridge, paired right with **Flat CV Bullet vs. Contextual Ava Follow-Up** UI card (replacing the `?` orbital SVG).
- **2. Section hierarchy:** `S1` Evidence Hero → `S2` Sticky Audience Matrix (`4:8`) → `S3` Framed `5:7` 3-Step Workbench → `S4` 3-Col Privacy/Ethics Hairline Strip → `S5` Dark Closing Band (`/signup` + `/organizations`).
- **3. Grid arrangement:** `1280px` (`12`-col): S1 `6:6`; S2 `4` sticky (`top: 108px`) + `8` matrix; S3 `5:7`; S4 `4:4:4`; S5 `8:4`.
- **4. Visual / UI mockup placement:** Hero contrast card (`Muted CV` → `Indigo Ava Probe`); S3 quote / 360° chips / next-step cards + `InterviewerPortrait`; S4 `HrIcon` ethical symbols.
- **5. Content positioning:** Sticky selector rail holds context beside multi-row comparison; left-to-right vertical workbench progression.
- **6. CTA placement:** S1 `/signup`, `#difference`, `/organizations`; S2 `/pricing`; S4 `/privacy`; S5 `/signup` + `/organizations`.
- **7. Background transitions:** `#faf9ff` → `#ffffff` (`#eef2ff` HireRighttt col) → `#f6f6fb` → `#ffffff` → `#141638`.
- **8. Navigation behavior:** Full ARIA `tablist`/`tabpanel` on S2 (horizontal arrows) & S3 (vertical arrows `ArrowUp`/`ArrowDown`), skip link, smooth scroll respecting reduced motion.
- **9. Responsive behavior:** `< 680px` matrix transforms cleanly into stacked comparison cards; S3 collapses vertical tabs into horizontal strip above panel.

### Concept W2: Editorial Essay & Dual-Track Parallel Timeline
**Archetype:** `8:4` Editorial Thesis & Core Shifts Box + Center-Spine Opposing Journey Timeline + Dark Mid-Page Product Strip + `880px` Trust Spec Sheet

```text
+-------------------------------------------------------------------------+
| S1 8:4 EDITORIAL ESSAY + "AT A GLANCE" CORE SHIFTS INDEX                |
| S2 CENTER-SPINE OPPOSING TIMELINE (Usual Way < [01-04] > HireRighttt)   |
| S3 HIGH-CONTRAST DARK #141638 PRODUCT STRIP (Tabs Top | 6:6 Split)      |
| S4 880PX ETHICAL AI & PRIVACY SPECIFICATION SHEET + S5 LAVENDER CLOSING |
+-------------------------------------------------------------------------+
```

- **1. Hero structure:** `8:4` narrative thesis + 3-point index card (`min-height: 440px`), primary `/signup` + secondary `/organizations`.
- **2. Section hierarchy:** `S1` Essay Header → `S2` `5:2:5` Dual-Track Timeline (`Looking for work | Hiring`) → `S3` Dark `#141638` 3-Tab Strip → `S4` Centered `880px` Governance Ledger → `S5` Soft Lavender `#eef2ff` Closing Band.
- **3. Grid arrangement:** `1280px` rail: S1 `8:4`; S2 `1120px` `5fr : 120px : 5fr`; S3 `12`-col tabs over `6:6`; S4 `880px` (`3:7` hairline rows); S5 centered `8-col`.
- **4. Visual / UI mockup placement:** Numbered timeline nodes & connectors in S2; dark interactive UI mockups inside S3; `20px` `HrIcon` markers in S4.
- **5. Content positioning:** Essay thesis left → visual opposition across center spine → calm specification table.
- **6. CTA placement:** S1 `/signup` + `/organizations`; S3 `/career-view`; S4 `/privacy`; S5 `/signup` + `/organizations`.
- **7. Background transitions:** `#ffffff` → `#faf9ff` → `#141638` dark mid-anchor → `#ffffff` → `#eef2ff` → dark Footer.
- **8. Navigation behavior:** WAI-ARIA `tablist`/`tabpanel` on S2 toggle & S3 dark strip.
- **9. Responsive behavior:** `< 768px` center spine converts into single left-border vertical timeline pairing *Usual* over *HireRighttt* sequentially.

### Concept W3: Dual-Persona Split Hub
**Archetype:** Symmetrical Candidate vs. Organisation Entry Pillars + Converged `4:8` Product Showcase + Codebase Matching Ratio Transparency (`70/30` vs `80/20`)

```text
+-------------------------------------------------------------------------+
| S1 CENTERED HEADLINE + TWIN ENTRY PILLARS (6 Candidate | 6 Hiring Teams)|
| S2 CONVERGED 4:8 INTERACTIVE WORKBENCH (3 Steps + Preview)              |
| S3 CONTEXT BEYOND KEYWORDS (6 Career 70/30 Bar | 6 Org 80/20 Bar)       |
| S4 TABBED COMPARISON TABLE + S5 4-PILLAR TRUST RIBBON + S6 DARK CLOSING |
+-------------------------------------------------------------------------+
```

- **1. Hero structure:** Centered headline above twin full-height entry pillars (`For Job Seekers` white card vs `For Hiring Teams` `#eef2ff` card) exposing both audiences immediately.
- **2. Section hierarchy:** `S1` Twin Entry Pillars → `S2` `4:8` Workbench → `S3` `70/30` vs `80/20` Matching Mechanics Split → `S4` Comparison Matrix → `S5` `4-col` Trust Ribbon → `S6` Dark Closing Triad.
- **3. Grid arrangement:** `1280px`: S1 `6:6`; S2 `4:8`; S3 `6:6`; S4 `12-col`; S5 `3:3:3:3`; S6 `7:5`.
- **4. Visual / UI mockup placement:** Mini score chip & JD probe snippets inside S1 pillars; horizontal percentage bars (`70%/30%`, `80%/20%`) in S3.
- **5. Content positioning:** Consistent Left = Job Seekers / Right = Organisations parallel column grammar across hero & matching breakdown.
- **6. CTA placement:** Immediate twin CTAs inside S1 pillars (`/signup`, `/organizations`), S4 `/pricing`, S5 `/privacy`, S6 triad.
- **7. Background transitions:** `#faf9ff` → `#ffffff` → `#f6f6fb` → `#ffffff` → `#141638`.
- **8. Navigation behavior:** Full ARIA tablists on S2 & S4; skip link.
- **9. Responsive behavior:** `< 768px` stacks pillars vertically; `< 1024px` S5 trust ribbon arranges `2×2`.

---

## 3. ORGANISATIONS PAGE (`/organizations`) — 3 CONCEPTS

### Concept O1: B2B Editorial Split + Dark Role Console
**Archetype:** Unclipped `HeroFilm` Split + Editorial Gap + Deep `#141638` 3-Role Interactive Console + Connected 4-Stage Pipeline + Governance Split + Safeguarded Estimator

```text
+-------------------------------------------------------------------------+
| S1 UNCLIPPED 6:6 HERO (Dual CTAs /organizations/signup + /contact?demo=1|
|    & /pricing link  |  Pauseable HeroFilm 3-frame preview card)         |
| S2 5:7 GAP STATEMENT  |  S3 #141638 INTERACTIVE 3-ROLE x 3-STEP CONSOLE |
| S4 4-STAGE CONNECTED HIRING RAIL (01 JD -> 02 50/d -> 03 20m -> 04 Rev) |
| S5 5:7 COMPOSITE (65/35) & PROCTOR TIMELINE + TEAM CONTROLS             |
| S6 5:7 SAFEGUARDED TIME-SAVINGS ESTIMATOR  |  S7 DARK CLOSING CARD      |
+-------------------------------------------------------------------------+
```

- **1. Hero structure:** Removes `svh` height clip cleanly (`padding-block: var(--hero-y)`). Pairs Dual CTAs (`/organizations/signup` + `/contact?demo=1`) and `/pricing` link with the accessible, pauseable `HeroFilm`.
- **2. Section hierarchy:** `S1` Hero + `HeroFilm` → `S2` Gap (`5:7`) → `S3` Dark `#141638` Console (`4:8`) → `S4` 4-Stage Rail (`3:3:3:3`) → `S5` `65/35` + `VideoProctorTimeline` Split (`5:7`) → `S6` Estimator (`5:7`) → `S7` Dark Closing Card.
- **3. Grid arrangement:** Unified `1280px` rail (`12` cols). Fixes `#experience` aria wiring completely.
- **4. Visual / UI mockup placement:** `HeroFilm`, `Paper` conversation cards in S3, AND pure HTML/CSS **65/35 Composite + Mock `VideoProctorTimeline`** in S5 (`MULTI_FACE`, `TAB_OR_WINDOW_LEFT`, labeled *Employer review only*).
- **5. Content positioning:** Left-aligned editorial prose flowing into the deep indigo workbench mid-page, grounded by interactive estimator & dual closing CTAs.
- **6. CTA placement:** S1 `/organizations/signup`, `/contact?demo=1`, `/pricing`; S2 `#experience`; S6 `/pricing`; S7 Dual closing buttons.
- **7. Background transitions:** `#faf9ff` → `#ffffff` → `#141638` dark console → `#ffffff` → `#f6f6fb` → `#ffffff` → `#141638` closing card.
- **8. Navigation behavior:** Full `role="tablist"` ARIA (`id`, `aria-controls`, `aria-labelledby`, `tabIndex={0}`); `after <= before` guard + clear illustrative disclosure in estimator.
- **9. Responsive behavior:** `< 768px` HeroFilm stacks cleanly without clipping, 4-stage pipeline becomes vertical left-rail timeline; `640–1023px` pipeline arranges `2×2`; `1280–1920px` locks neatly to `1280px`.

### Concept O2: Dashboard-First Employer Command Preview
**Archetype:** `5:7` Employer Review UI Hero + Sticky-TOC 4-Stage Architecture (`4:8`) + Dark Before/After Comparison Switcher + Dedicated Full-Width Estimator Band

```text
+-------------------------------------------------------------------------+
| S1 5:7 WORKSPACE HERO (Pitch Left | Employer Candidate UI Mockup Right) |
| S2 4:8 STICKY-TOC 4-STAGE TECHNICAL SPEC (01 JD | 02 Invite | 03/04...) |
| S3 #141638 DARK BEFORE/AFTER ROLE SWITCHER (Static CV vs Ava + Probe)   |
| S4 #eef2ff 7:5 FULL-WIDTH ESTIMATOR  |  S5 GOVERNANCE  |  S6 CLOSING   |
+-------------------------------------------------------------------------+
```

- **1. Hero structure:** `5:7` wide-visual split showcasing an interactive/illustrative **Employer Candidate-Review UI Mockup** (`65% Interview / 35% ATS`, `Transcript | Proctor Timeline | Notes`, `Shortlist / CSV / 25-ZIP` toolbar) right above the fold.
- **2. Section hierarchy:** `S1` Workspace Hero → `S2` Sticky-TOC 4-Stage Spec (`4:8`) → `S3` Dark Before/After Role Switcher (`6:6`) → `S4` Full-Width `#eef2ff` Estimator → `S5` Governance Charter → `S6` Closing Triad.
- **3. Grid arrangement:** `1280px`: `5:7` hero, `4` sticky TOC + `8` stage blocks, `6:6` Before/After, `7:5` Estimator.
- **4. Visual / UI mockup placement:** Prominent candidate review dashboard hero right; stage-level mini-diagrams inside S2; Before/After cards in S3.
- **5. Content positioning:** Technical buyer orientation via Sticky TOC left in S2; direct visual opposition Before vs. After in S3.
- **6. CTA placement:** Hero dual CTAs + `/pricing`; Sticky TOC footer persistent `/organizations/signup`; Closing triad.
- **7. Background transitions:** `#ffffff` (hero soft accent box) → `#faf9ff` → `#141638` → `#eef2ff` → `#ffffff` → `#f6f6fb`.
- **8. Navigation behavior:** Sticky TOC anchor highlighting via `IntersectionObserver`; WAI-ARIA role tabs in S3.
- **9. Responsive behavior:** `< 960px` stacks `5:7` hero safely with simplified mobile dashboard cards (no micro overflow); `< 1024px` collapses sticky TOC to horizontal pill jump bar.

### Concept O3: Decision-First Bento & Guided Pipeline
**Archetype:** Centered B2B Thesis + Inline 3-Role Horizontal Transformation Strip + Asymmetric `4-col` B2B Capability Bento + Twin Onboarding Doorways

```text
+-------------------------------------------------------------------------+
| S1 CENTERED B2B HERO + 3-ROLE HORIZONTAL TRANSFORMATION STRIP           |
| S2 4-STEP HIRING TRACK (3:3:3:3 horizontal rail)                        |
| S3 ASYMMETRIC B2B BENTO (2x2 Dark 65/35 & Proctor | 2x1 20m | 1x1 x2)   |
| S4 ADVISORY CHARTER + ALWAYS-OPEN ESTIMATOR (6:6) | S5 TWIN DOORWAYS    |
+-------------------------------------------------------------------------+
```

- **1. Hero structure:** Centered thesis + dual CTAs directly atop an **Inline 3-Role Transformation Strip** showing `01 Résumé Claim → 02 Ava Follow-Up → 03 Evidence & Probe` simultaneously across 3 columns.
- **2. Section hierarchy:** `S1` Thesis + Horizontal Role Strip → `S2` 4-Step Track → `S3` `4-col` Asymmetric Employer Bento → `S4` Governance + Estimator (`6:6`) → `S5` Twin Onboarding Cards.
- **3. Grid arrangement:** `1280px`: `12`-col horizontal strips + `4-col` weighted Bento mosaic + `6:6` bottom split.
- **4. Visual / UI mockup placement:** Dark `2×2` Tile A highlights `65/35` composite & `VideoProctorTimeline` visually; Tiles B/C/D surface `80/20` meter, Boolean search, and `25`-ZIP export.
- **5. Content positioning:** Simultaneous 3-step horizontal scanning in hero; weighted Bento feature prioritization; equal-prominence Twin Onboarding endcap.
- **6. CTA placement:** Hero triad (`/organizations/signup`, `/contact?demo=1`, `/pricing`); S4 `/why`; S5 side-by-side self-serve vs walkthrough doorways.
- **7. Background transitions:** `#faf9ff` → `#ffffff` → `#f6f6fb` (dark Tile A `#141638`) → `#ffffff` → Twin `#eef2ff` / `#141638` cards.
- **8. Navigation behavior:** Role `role="tablist"` (`ArrowLeft`/`ArrowRight`, `aria-live="polite"`); guarded estimator.
- **9. Responsive behavior:** `< 640px` stacks 3-step strip + `1-col` Bento; `640–1023px` `2-col` Bento; `1024px+` full `4-col` mosaic.

---

## 4. PRICING PAGE (`/pricing`) — 3 CONCEPTS

### Concept P1: Precision SaaS Tier Grid + Sticky-Header Comparison Matrix
**Archetype:** Uncompressed 3-Column Equal-Baseline Tier Grid + Sticky-Header `<table>` Matrix + `3×2` Operational Limits Spec + Accordion FAQs

- **1. Hero structure:** Uncompressed centered masthead (`max-width: 780px`, NO `svh` crush) clarifying `₹0` first career + always-free employer invites, `₹89` optional retake only, plus quick-jump anchor chips directly above synchronized `4:4:4` Tier Cards.
- **2. Section hierarchy:** `S1` Uncompressed Header + 3-Tier Cards → `S2` Sticky-Header Feature Matrix (`<table>`) → `S3` `3×2` Verified Operational Limits Grid → `S4` Candid Payment & Support Strip (`support@hirerighttt.com`, Razorpay HMAC security — no fake refund/50-pack claims) → `S5` `880px` FAQ Accordion → `S6` Dark Enterprise Banner (`/contact?demo=1`).
- **3. Grid arrangement:** `1280px`: `4:4:4` synchronized tiers (CTAs aligned on exact bottom baseline), `12-col` table, `3×2` spec cells, `880px` FAQ stack.
- **4. Visual / UI mockup placement:** Crisp `HrIcon` utility glyphs, Razorpay payment channel pills (`UPI · Cards · NetBanking`), `tabular-nums` pricing & operational limits.
- **5. Content positioning:** Centered thesis → aligned vertical tier scanning → granular row-by-row matrix comparison.
- **6. CTA placement:** Tier 1: `/signup`; Tier 2: `/pricing/retake` (annotated cleanly); Tier 3: `/organizations/signup` + `/contact?demo=1`; S6: `/contact?demo=1`.
- **7. Background transitions:** `#faf9ff` → `#ffffff` → `#f6f6fb` → `#ffffff` → `#141638` banner.
- **8. Navigation behavior:** Smooth anchor jumps (`#compare-matrix`, `#limits`); accessible `<button aria-expanded>` FAQs; keyboard-scrollable (`tabIndex={0}`) mobile table wrapper.
- **9. Responsive behavior:** `< 640px` stacks 3 tiers + sticky first column table scroll with hint; `640–1023px` clean stacked/2+1 tiers; `1024px+` full 3-col precision grid.

### Concept P2: Audience-Segmented Tabbed Pricing Workbench
**Archetype:** `7:5` Split Hero + Primary Audience Switcher (`Job Seekers` | `Hiring Teams`) + Wide Dual-Panel Workspace + Combined Sticky-Ledger Matrix (`8:4`)

- **1. Hero structure:** `7:5` split header with prominent segmented `role="tablist"` (`For Job Seekers` | `For Hiring Teams`) eliminating dual-audience card crowding.
- **2. Section hierarchy:** `S1` Split Hero + Audience Switcher → `S2` Wide 2-Panel Workspace (`6:6` Candidate `₹0` vs `₹89`; `7:5` Org Free Workspace vs Custom Volume) → `S3` Combined Always-Visible Matrix (`8` cols) + Sticky Limits Ledger (`4` cols) → `S4` `4:8` Sticky FAQ Split → `S5` Dark Closing Band.
- **3. Grid arrangement:** `1280px`: `7:5` hero, `6:6` / `7:5` wide panels, `8:4` matrix + sticky limits, `4:8` FAQ split.
- **4. Visual / UI mockup placement:** Spacious inline mechanics (`Razorpay UPI/Card` pills, `/apply/:code` + `VideoProctorTimeline` tags, `tabular-nums` sticky ledger).
- **5. Content positioning:** Dedicated audience focus upfront + unified side-by-side matrix always accessible underneath.
- **6. CTA placement:** Inside spacious S2 panels (`/signup`, `/pricing/retake`, `/organizations/signup`, `/contact?demo=1`), S4 sticky FAQ sidebar `/contact`, S5 Dual closing.
- **7. Background transitions:** `#faf9ff` → `#eef2ff` workspace canvas holding `#ffffff` cards → `#ffffff` Matrix + `#f6f6fb` Ledger → `#f6f6fb` FAQ → `#141638` closing.
- **8. Navigation behavior:** WAI-ARIA `tablist` with optional `?tab=organizations` sync + `ArrowLeft`/`ArrowRight`.
- **9. Responsive behavior:** `< 768px` stacks segmented panels + un-sticks limits ledger cleanly.

### Concept P3: Horizontal Architectural Tier Ledger
**Archetype:** Minimalist `9:3` Banner + 3 Full-Width Horizontal Plan Bands (`3:2:5:2`) + `4×2` Pure Metric Limits Grid + Open 2-Col FAQs

- **1. Hero structure:** Clean `9:3` typographic masthead + right Truth Pledge Box (`No subscription traps`).
- **2. Section hierarchy:** `S1` Banner → `S2` 3 Full-Width Horizontal Bands (`Candidate Free ₹0`, `Career Retake ₹89`, `Organisations Free/Custom`) partitioned `3 : 2 : 5 : 2` → `S3` `4×2` Metric Limits Grid → `S4` Comparison Matrix → `S5` `6:6` Security/Support Strip → `S6` 2-Col FAQ + Enterprise Banner.
- **3. Grid arrangement:** `1280px`: `3:2:5:2` horizontal tier rows (`2-col` compact checklist inside col 5) + `4×2` metric cells + `6:6` trust & FAQs.
- **4. Visual / UI mockup placement:** Typographic hierarchy + bold `tabular-nums` prices & limits (`4×2`) + `4px` indigo left accent stripe on Retake row.
- **5. Content positioning:** Horizontal left-to-right scan per tier (Who → Cost → Scope → Action), completely breaking vertical 3-card SaaS predictability.
- **6. CTA placement:** Right `2-col` action stack of each horizontal row + dark banner `/contact?demo=1`.
- **7. Background transitions:** `#ffffff` → `#faf9ff` (alternating `#ffffff` / `#eef2ff` rows) → `#ffffff` → `#f6f6fb` → `#ffffff` → `#141638`.
- **8. Navigation behavior:** Scrollable matrix table wrapper + accessible FAQ disclosures.
- **9. Responsive behavior:** `< 1024px` folds `3:2:5:2` rows into header + checklist + CTA stack cleanly; `4×2` becomes `2×4` on phones.

---

## 5. CONTACT US PAGE (`/contact`) — 3 CONCEPTS

### Concept C1: Spacious Ergonomic Split Studio
**Archetype:** Uncompressed `5:7` Direct-Info & Self-Serve Rail + Comfortable Mode-Switched Form Studio + `3-Col` Bottom Quick Answers Band

- **1. Hero structure:** Uncompressed `5:7` workbench (`ZERO 84px textarea lock`!). Left holds H1, honest IST queue pill (`Mon – Fri, 9:00 AM – 7:00 PM IST`, ZERO fake `2-hour SLA` or infinite dot), `support@hirerighttt.com`, and `/organizations/signup` instant-workspace card (ZERO fake `20-interview pilot`). Right houses `Book a Demo | General Support` Form Card.
- **2. Section hierarchy:** `S1` `5:7` Studio (Info Left + Form Right) → `S2` `#f6f6fb` `4:4:4` Quick Answers Band (`/pricing`, `/career-view`).
- **3. Grid arrangement:** `1280px`: S1 `5:7` (`gap: 48px`), S2 `4:4:4`.
- **4. Visual / UI mockup placement:** Generous `min-height: 160px` vertically resizable `<textarea>`, inline `aria-invalid` validation, structured `role="status"` confirmation card.
- **5. Content positioning:** Balanced editorial concierge rail left + uncramped single-column vertical inputs right + clean horizontal bottom Quick Answers.
- **6. CTA placement:** Left shortcut `/organizations/signup`; Form primary submit; Bottom inline `/pricing` & `/signup`.
- **7. Background transitions:** `#faf9ff` → `#f6f6fb` Quick Answers → dark Footer.
- **8. Navigation behavior:** Full WAI-ARIA `tablist` (`Book a Demo | General Support`), `?demo=1` & `?message=` URL sync, fixes `switchMode('support')` stale-text bug, switches `Work email` ↔ `Email address` accurately, handles `>= 5` char validation + `429` recovery.
- **9. Responsive behavior:** Natural DOM stack keeps Form approachable; `16px` mobile inputs prevent zoom; `>= 44px` tap targets.

### Concept C2: Guided Intent Routing Workbench
**Archetype:** Centered Dual Intent Selector Cards (`role="tablist"`) + Centered `1040px` Unified `8:4` Adaptive Form/Guide Card + 4-Col Reference Bar

- **1. Hero structure:** Centered `880px` Header directly over **2 Large Interactive Intent Cards** (`Book a team walkthrough` vs `General & candidate help`) acting as accessible `tablist`.
- **2. Section hierarchy:** `S1` Centered Title + Twin Intent Selector Cards → `S2` Centered `1040px` `8:4` Card (Form left + Context-adaptive sidebar right) → `S3` `#eef2ff` 4-Col Reference Strip.
- **3. Grid arrangement:** `1280px`: `880px` `6:6` intent cards → `1040px` `8:4` unified panel → `3:3:3:3` reference bar.
- **4. Visual / UI mockup placement:** Clean selected-state ring cards (`2px solid #5046e5`), `min-height: 160px` editor + char hint (`5–4,000`), mode-adaptive sidebar (`Walkthrough guide` vs `Support & Retake pointers`).
- **5. Content positioning:** Top-down funnel (Intent → Focused Composer → Quick Channels) keeps ultrawide `1920px` displays centered and distraction-free.
- **6. CTA placement:** Contextual drawer `/organizations/signup` (Demo) or `/pricing` (Support); Submit primary CTA.
- **7. Background transitions:** `#faf9ff` → `#ffffff` framed card (`#f6f6fb` inner drawer) → `#eef2ff` reference strip → dark Footer.
- **8. Navigation behavior:** Arrow-key navigation between Twin Intent Selector Cards; `?demo=1` / `?message=` sync + bug-free mode reset.
- **9. Responsive behavior:** Compact card selectors on `< 640px` keep form inside first viewport; drawer stacks cleanly below form under `840px`.

### Concept C3: Support Desk & Wide Composer Portal
**Archetype:** `8:4` Compact Masthead Divider + Inverted `4:8` Left Directory / Right Wide Composer (`Name + Email` side-by-side row + `180px` message box)

- **1. Hero structure:** `8:4` horizontal masthead (`padding: 36px 0 24px`) separating headline left and `/organizations/signup` immediate shortcut right above a full `1px` hairline rule.
- **2. Section hierarchy:** `S1` `8:4` Masthead → `S2` `4:8` Directory & Collapsible Quick Answers Left + Wide `2-Col Top Row` Form Composer Right.
- **3. Grid arrangement:** `1280px`: S1 `8:4`; S2 `4:8` where Composer places `Full Name` + `Email` side-by-side (`6:6`) above full-width `180px` textarea — allowing effortless single-screen viewing even on `1280×720`! *(DOM order puts Composer before Directory with desktop CSS grid placement or clean stacking so Mobile Tab order reaches Form first with zero reverse-tab traps!)*
- **4. Visual / UI mockup placement:** Crisp directory rows, live `0 / 4,000` char counter, accordion Quick Answers left.
- **5. Content positioning:** Inverted left-directory + spacious horizontal-first form composer optimized for desktop productivity and rapid mobile form access.
- **6. CTA placement:** Masthead right `/organizations/signup`; Wide Composer Submit; Directory footer `/pricing`.
- **7. Background transitions:** `#ffffff` Masthead → `#faf9ff` Portal canvas (`#f6f6fb` Directory, `#ffffff` Composer) → dark Footer.
- **8. Navigation behavior:** Mode switcher tabs, disclosure toggles on Quick Answers, full validation & `429` handling.
- **9. Responsive behavior:** `< 640px` collapses `Name + Email` to `1-col` while maintaining Form-first natural DOM flow cleanly.
