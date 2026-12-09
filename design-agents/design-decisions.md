# HireRighttt Approved Design Decisions & Phase 4 Build Spec

**Signed Off By:** Agent 01 (Master Orchestrator)  
**Inputs Integrated:** Agent 08 (Creative Design), Agent 09 (Conversion Optimization), Agent 11 (Interaction & Motion), Agent 14 (Independent Critic), Agent 15 (Design Scorer)  
**Implementation Owner:** Agent 10 (Frontend Development Agent — exclusive writer during Phase 4)  
**Target Acceptance Bar:** Every implemented page scores **`>= 85/100`** across live Chromium screenshots (`360px` to `1920px`), `0` console/functional defects, `0` accessibility blockers.

---

## 1. Master Orchestrator Selections & Architectural Resolutions

| Page | Route(s) | Selected Architecture | Verified Baseline -> Target |
| :--- | :--- | :--- | :--- |
| **1. Home** | `/` | **H1** (*Asymmetric Product-Led Split Showcase*) + CRO & Critic Upgrades | `84` → `92+` |
| **2. Why Us** | `/why` | **W1** (*Comparison Matrix + Method Workbench + Ethical Trust Strip*, de-stuck S2) | `84` → `92+` |
| **3. Organisations** | `/organizations`, `/for-recruiters` | **O1** (*B2B Editorial + Upgraded Employer Evidence Hero + `#141638` Role Console*) | `84` → `92+` |
| **4. Pricing** | `/pricing` | **P2** (*Audience-Segmented Workbench + Un-Squeezed Full-Width `12`-Col Matrix & `3×2` Limits*) | `85` → `93+` |
| **5. Contact Us** | `/contact` | **C1** (*Natural-DOM `7:5` Form Left / Adaptive Info Rail Right Studio*) | `86` → `93+` |

### Cross-Page Technical & Brand Mandates Locked for Agent 10
1. **Container Rail Edge Alignment:** Align `MarketingNavBar.module.css` (`.navInner`) and `MarketingFooter.module.css` (`.inner` — fixing the `<= 480px` width double-inset bug) to `max-width: var(--content-max, 1280px); margin-inline: auto;` with `padding-inline: var(--layout-gutter, clamp(1rem, 3.5vw, 3rem))` so Header, Page Content, and Footer lock onto one clean vertical rail up through `1920px` without modifying navbar items, height, or routes.
2. **Design System Tokens (`system.css` + Scoped CSS Modules):** Zero hardcoded Tailwind slate hexes (`#0f172a`, `#475569`, `#64748b`, `#e2e8f0`, etc.). Use `--ds-text` (`#141638`), `--ds-text-secondary` (`#363b5c`), `--ds-text-muted` (`#5f6686`), `--ds-brand` (`#5046e5`), `--ds-brand-hover` (`#4338ca`), `--ds-brand-soft` (`#eef2ff`), `--ds-brand-border` (`#c7d2fe`), `--ds-bg` (`#faf9ff`), `--ds-surface` (`#ffffff`), `--ds-surface-subtle` (`#f6f6fb`), `--ds-border` (`#e5e5ef`), `--ds-ink-panel` (`#141638`), `Nunito`, and `Georgia` italic focus highlights (`<em>`).
3. **100% Sentence Case & Unified Eyebrows:** Sentence case everywhere (updating lowercase `HomePage` copy cleanly). All kickers use unified uppercase `0.75rem` weight `800` tracking `0.1em` typography (no bordered pill kickers).
4. **Honest Interviewer Persona Continuity:** Refer to **Ava** (`avaBrand.ts`) cleanly paired with truth notes citing session voice/portrait guides (**Ananya** and **Arjun**, `interviewerPersona.ts`) where portraits or technical guides are described (keeping `alt="Ava, our AI interviewer — guided by Ananya / Arjun"` clear and accurate).
5. **Strict Ground-Truth Facts (Zero Fabrication):**
   - **Verified Candidates:** `₹0` Free account + `PDF/DOCX/TXT` résumé up to `2 MB` + **first 15-min career interview (`7–8` turns) + 360° Report + PDF export**; **`₹0` always for employer-invited interviews**; **`₹89` Razorpay INR** optional career retake only (consumed when interview starts; proctoring timelines are employer-only review tools per `strip_proctoring.py`).
   - **Verified Organisations:** Free workspace signup (`/organizations/signup`); JDs `30–20,000` chars (`>= 40` chars for JD-first planning) + `/apply/:companySlug/:code`; `50` email invites/day; `1–30` day open windows / `3` max self-reschedules (`>= 2h` notice); **20-min JD-first interview** (`9` scored + `1` closing = `10` turns; `80%` JD depth / `20%` career alignment); `65%` interview + `35%` ATS composite (`70%` skill match / `30%` JD overlap); `VideoProctorTimeline` + transcripts + S3 recordings (`Employer review only · Advisory AI`); Boolean search, undo shortlist, CSV & `25`-resume ZIP export; `730`-day audit log retention (`AUDIT_RETENTION_DAYS`).
   - **Verified Contact & Support:** `POST /api/contact` (`5` requests/hour IP rate limit, message `5–4,000` chars), `support@hirerighttt.com`, `Mon – Fri, 9:00 AM – 7:00 PM IST`. ZERO `2-hour reply` guarantees or `20-interview pilot` quotas.
6. **Accessible Motion & Reduced-Motion Guarantee:** Animate strictly `transform` & `opacity`. Render hero elements immediately at `opacity: 1`. Add lightweight reveal helper respecting `@media (prefers-reduced-motion: reduce)`.
7. **Automated Test Updates:** Update `frontend/src/pages/marketingPages.test.tsx` + `index.html` cleanly (preserving skip-link `#top`, `aria-modal`, `focusTrapTarget`, non-interactive `<figure>`, `roles that fit` before `career score`, `JobLinkNotice`, `/privacy` link) and add full SSR & accessibility test assertions covering **Why Us**, **Organisations**, **Pricing**, and **Contact Us**.

---

## 2. Final Implementation Blueprint (Per Page)

### Page 1 — Home (`/`) — Approved `H1+` Spec
- **Skip Target:** Preserve `<a className={styles.skipLink} href="#top">Skip to content</a>` → `<main id="top" tabIndex={-1}>` (zero breaking change to skip landmark).
- **Band 0:** `<JobLinkNotice />` cleanly anchored at top of `<main>`.
- **Band 1 — Hero Showcase (`7:5` Split on `--ds-surface-wash` → `--ds-surface`):**
  - Left: Sentence-case kicker (`AI career interviews`), H1 (`There are plenty of jobs. Which ones *fit you?*`), crisp lead (`Have a calm 15-minute conversation with Ava by voice or keyboard, then get an instant 360° Career Report.`), Primary pill CTA (`<Link to="/signup" state={{ explicitSignup: true }}>Start free interview →</Link>`), Secondary pill button (`Try a sample question` opening `ConversationPreviewDialog` — zero modal gate blocking signup!), quiet reassurance strip (`₹0 first interview & job invites · Speak or type · ~15 minutes`), and clean hiring bridge (`Hiring for a team? Explore Organisations → /organizations`).
  - Right (`<figure>` with 0 interactive buttons): **Career Report & Dialogue Showcase Card** ordered strictly to match `ReportPreview`:
    1. Header: `Ava · Career preview` (`InterviewerPortrait`) + neutral pill `Illustrative sample`.
    2. Top preview block (**Roles that fit FIRST!**): `Product Analyst · 82%`, `Business Analyst · 76%` beside compact `Career Score 72` chip.
    3. Conversation turn preview: *"Tell me about one project you owned—and what you'd change if you built it again."* + `Voice or keyboard · 3:00 per question`.
- **Band 2 — How It Works (`#how`, `#ffffff`):** `sectionHead` + 3-column hairline-top steps (`01 Add your background` [`PDF, DOCX, or TXT up to 2 MB`], `Ava · 15-minute interview` [`Speak or switch to keyboard anytime`], `03 Get your 360° Report` [`Scorecard, matching roles & next steps`]).
- **Band 3 — What You Get (`#report`, `#f6f6fb`):** ONLY sticky column on page (`sectionCopy` `top: 96px`), verified 5-bullet checklist, `Explore full 360° Report →` (`/career-view`), paired with `ReportPreview` (`<figure>`, non-interactive, `Roles that fit` before `Career Score 72`, `Ava's note`, `Illustrative sample` caption).
- **Band 4 — Built for Fairness (`#ffffff`):** Clean `2×2` hairline crosshair quadrant (`HrIcon` markers + short copy) highlighting *Résumé-grounded follow-ups*, *Speak or type equality*, *Single-person camera check (no facial ID)*, and *Visibility on your terms (`marketplace` or `private`)*. Border seams reset cleanly on `<= 639px` single-column mobile!
- **Band 5 — Before You Start (`#questions-title`, `#faf9ff`):** Static `4`-col intro linking `/privacy` and `/pricing` beside crisp `720px` 1-col / balanced 2-row Q&A grid (zero sticky clip, max `62ch` readability).
- **Band 6 — Dark `#141638` Closing Bookend:** `72px` Ava portrait, H2 (`Fifteen minutes. *A clearer next step.*`), `/signup` primary inverse pill + `Try a sample question` secondary pill + `For organisations →` link.

### Page 2 — Why Us (`/why`) — Approved `W1+` Spec
- **Header & Skip:** Skip link to `#top` (`<main id="top" tabIndex={-1}>`).
- **Band 1 — Evidence Hero (`6:6` Split on `--ds-surface-wash`):**
  - Left: Eyebrow (`Why HireRighttt`), H1 (`Good people are *easy to miss.*`), lead, Primary CTA (`Start free interview →` `/signup`), Secondary scroll button (`Compare the journey ↓` `#difference`), quiet link (`For hiring teams → /organizations`).
  - Right: Non-interactive **From Bullet to Evidence Contrast Mockup**: muted CV card (`“Worked on reporting dashboards and internal tools.”`) → indigo connector badge (`Ava asks “How?”`) → highlighted evidence card (`“I met both teams separately, aligned on one KPI rule, and shipped dual views.”` + chips `Problem solving`, `Ownership`, `Advisory only`).
- **Band 2 — Audience Comparison Matrix (`#difference`, `#ffffff`):** Un-stuck clean `sectionHead` + accessible segmented `role="tablist"` (`I'm looking for work` | `I'm hiring`) driving a `12`-col 4-row matrix (`Where it starts`, `Signal captured`, `Flexibility & fairness`, `Who holds control`). Responsive `< 680px` stacked cards print explicit cell headers (*The usual way* / *With HireRighttt*). Matrix footer adapts dynamically: `/signup` + `/pricing` for candidates OR `/organizations/signup` + `/contact?demo=1` + `/pricing?tab=organizations` for hiring teams!
- **Band 3 — Interactive Method Workbench (`#product`, `#eef2ff` / `#f6f6fb`):** Vertical tablist (`ArrowUp`/`ArrowDown`/`ArrowLeft`/`ArrowRight`/`Home`/`End` bound cleanly, wrapping safely at `360px`) pairing 3 discovery moments with `demoPanel` + link to `/career-view`.
- **Band 4 — Ethical AI & Governance Strip (`#ffffff`):** 3 hairline-top columns (`Advisory AI, human decisions`, `No biometric facial recognition`, `Essential cookies & 730-day audit logs` + `/privacy` link).
- **Band 5 — Dark `#141638` Closing Band:** Dual CTAs (`/signup` + `/organizations`).

### Page 3 — Organisations (`/organizations`, `/for-recruiters`) — Approved `O1+` Spec (6 Crisp Sections)
- **Header & Skip:** Skip link to `#top` (`<main id="top" tabIndex={-1}>`).
- **Band 1 — Unclipped Split Hero (`6:6` on `--ds-surface-wash`):**
  - Left: Eyebrow (`For hiring teams`), H1 (`A résumé can't answer your *follow-up question.*`), lead, Dual CTAs (`/organizations/signup` + `/contact?demo=1`), inline `/pricing?tab=organizations` link, factual strip (`20-min JD interviews · Always ₹0 for applicants · Human decisions`).
  - Right (`HeroFilm` Upgraded — `aria-hidden` visual mockup + interactive Pause/Play button above/outside figure or cleanly accessible standalone widget): `4s` interval (paused under reduced motion, hidden tab, or off-screen), explicit `Pause motion ‖ / Play motion ▶` (`44px` tap target), displaying the 3 cycling dialogue frames **alongside** a compact illustrative **Composite & Proctor Header Strip** (`65% Interview · 35% ATS` | `Employer review only · AI never auto-rejects`).
- **Band 2 — Dark `#141638` 3-Role × 3-Step Interactive Console (`#experience`):** Unified editorial header (*The résumé tells you what. Not always how.*) + `4:8` Role Switcher (`aria-label="Choose an example role"`) & 3-Step `role="tablist"` (`aria-label="Inspect stage of the candidate review"`) revealing annotated dialogue & recommended human probes (`Illustrative sample`).
- **Band 3 — 4-Stage Verified Workflow Rail (`#ffffff`):** `01 Author JD (30–20k chars) & get /apply/:code link` → `02 Invite up to 50/day (1–30d window or scheduled)` → `03 20-min JD-first interview (80% JD / 20% career, ₹0 candidate)` → `04 Review evidence, shortlist & export`. Desktop horizontal connector rail hides/replaces cleanly with per-item step dividers on `< 1024px`.
- **Band 4 — Composite Scoring, Proctor Timeline & Controls (`#f6f6fb`, `5:7` Split):**
  - Left Visual (`<figure>`, non-interactive): Stacked `65% Interview / 35% ATS` composite gauge + mock horizontal `VideoProctorTimeline` strip (`04:12 · Looking away`, `11:05 · Tab left`, `16:40 · No face`) badged *Employer-only review events · Requires human context*.
  - Right Capabilities: 3 hairline capability blocks covering Boolean search, bulk shortlisting with undo, and CSV / `25`-resume ZIP export + *Human Reviewers Decide* pledge.
- **Band 5 — Safeguarded Time-Savings Self-Estimator (`#eef2ff` Band):** Expanded interactive 3-slider estimator (`after <= before` guard so setting current time lower automatically caps review time cleanly!), formula footnote, and side conversion CTAs (`/organizations/signup`, `/contact?demo=1`, `/pricing?tab=organizations`).
- **Band 6 — Dark `#141638` Twin Closing Card:** Side-by-side self-serve (`Create organisation account → /organizations/signup`) and guided walkthrough (`Book a team walkthrough → /contact?demo=1`).

### Page 4 — Pricing (`/pricing`) — Approved `P2+` Spec
- **Header & Skip:** Skip link to `#top` (`<main id="top" tabIndex={-1}>`).
- **Band 1 — Uncompressed Hero & Audience Switcher (`#faf9ff`):** Centered header (*Free to start for candidates and teams. `₹89` only for optional career retakes.*), followed by `?tab=organizations`-synced `role="tablist"` (`For Job Seekers` | `For Hiring Teams`).
- **Band 2 — Spacious Segmented Workspace (`#eef2ff`):**
  - `For Job Seekers` (`6:6`): Highlighted **`Candidate Free — ₹0`** card (`Start here · Included free` — verified `2 MB` `PDF/DOCX/TXT`, 1st full 15-min career interview, 360° Scorecard & PDF, **employer-invited job interviews always ₹0**, privacy toggle + `/signup`) alongside neutral **`Career Retake Credit — ₹89`** card (`Optional retake` — 1 fresh 15-min interview after free session, Razorpay INR, consumed on start, auth-aware CTA linking `/pricing/retake` for signed-in jobseekers OR `"Sign in to purchase retake (₹89)"` → `/login` + `"First time here? Start ₹0 → /signup"`). Plus crisp Razorpay HMAC + `"No subscriptions · Email support@hirerighttt.com"` strip underneath.
  - `For Hiring Teams` (`7:5`): Highlighted **`Organisation Workspace — Free to start`** (JD creation, `/apply/:code`, `50`/day invites, 20-min JD interviews `₹0` for applicants, `65/35` composite, employer `VideoProctorTimeline`, Boolean search, CSV & `25`-ZIP) → `/organizations/signup` + **`Custom Volume & Walkthroughs`** → `/contact?demo=1`.
- **Band 3 — Full `12`-Col Side-by-Side Feature Matrix (`#ffffff`):** Clean bordered `<table>` inside keyboard-focusable horizontal scroll container on mobile (`< 720px`) comparing `[Candidate Free ₹0 | Career Retake ₹89 | Organisation Workspace]` without `sticky` `<thead>` scroll bugs.
- **Band 4 — Dedicated `3×2` Operational & Usage Limits Grid (`#f6f6fb`):** 6 `tabular-nums` cells (`1 free career interview/email`, `₹89 optional retake`, `₹0 employer-invited interviews`, `2 MB PDF/DOCX/TXT limit`, `50 invites/day · 25 resumes/ZIP`, `730-day audit retention`).
- **Band 5 — Grouped FAQ Accordion (`#ffffff`, `4:8` Split):** Static intro left with **split actions** (`/contact?demo=1` Sales Enquiry vs `/contact` General/Billing Support) + 6 verified accordion items right.
- **Band 6 — Dark `#141638` Enterprise Closing Banner (`/contact?demo=1` + `/organizations/signup`).

### Page 5 — Contact Us (`/contact`) — Approved `C1+` Natural-DOM Studio Spec
- **Header & Skip:** Skip link to `#top` (`<main id="top" tabIndex={-1}>`), compact editorial page header.
- **Band 1 — Natural-DOM `7:5` Form Left | Mode-Adaptive Directory Right (`#faf9ff`):**
  - **Left Column (`7` cols, First in DOM & Visual):**
    - Elevated Form Card (`--radius-showcase`): Accessible `role="tablist"` (`Book a Demo` | `General Support`) synced with `?demo=1` and `?message=`, cleanly fixing the `switchMode('support')` stale-text bug.
    - Inputs (`16px` mobile font-size, zero `84px` height cramp): `Full name` (`max 120`), mode-aware `Work email` (Demo) ↔ `Email address` (Support), generous **`min-height: 160px` vertically resizable `<textarea>`** + live **`0 / 4,000` char counter** (`Minimum 5 characters` client + server match), Privacy consent linking `/privacy`, clear `aria-invalid`/`aria-describedby` field validation + explicit HTTP `429` `mailto:support@hirerighttt.com` recovery banner, and focus-managed `role="status"` confirmation (with `/organizations/signup` secondary button in Demo mode, ZERO fake `2-hour` claim).
  - **Right Column (`5` cols, Mode-Adaptive Rail):**
    - Static green IST queue pill (`Mon – Fri, 9:00 AM – 7:00 PM IST · Saved to support queue`, ZERO infinite dot).
    - Direct Contact Tile (`support@hirerighttt.com`).
    - Mode-Adaptive Card:
      - In **Demo mode**: 3-step Walkthrough Agenda + direct `Open free organisation workspace →` (`/organizations/signup`) shortcut.
      - In **Support mode**: Quick Candidate & Billing Pointers (`₹0` first interview / `₹89` retake guide → `/pricing`, `360° Report` → `/career-view`, `Privacy Policy` → `/privacy`).
- **Band 2 — Crisp `3-Column` Quick Answers Band (`#f6f6fb`):** 3 hairline-top answers (Previewing Ava, How `₹89` retakes & `₹0` job invites work, Instant organisation workspaces).


---

## Revision v2 — Streamlined Layout, Old Why Us Restored & Section Spacing Spec

**Resolved Decision (Agent 01 + 07/08/11 + 09):** Honor every user directive cleanly:
1. **Home Hero (`/`)**: Remove the right-side hero preview card (`.heroFigure` / `Ava · Career preview`) shown in the user's screenshot; convert Hero to a clean single-column editorial layout (`max-width: 760px` inside `.mkContainer`) preserving `Start free interview →` (`/signup`), `Try a sample question` (`ConversationPreviewDialog`), `See sample 360° Report` (`#report`), and `Explore Organisations →` (`/organizations`). Keep `ReportPreview` in Band 3 (`#report`).
2. **Why Us (`/why`)**: Restore the **old 4-band structure (`e7f094e`)** polished onto `--ds-*` tokens, `1280px` `.mkContainer`, Sentence Case, `Georgia` italic focus words, tight section padding, restored animated orbital `? / POSSIBILITY / OPPORTUNITY` SVG (`aria-hidden="true"`, paused cleanly under `@media (prefers-reduced-motion: reduce)`), compact 3-row Audience Comparison (`Where it starts`, `What you get`, `What comes next` + `.compareRow.tableHead { display: none; }` mobile fix + concise dynamic CTAs), 3-tab `"We start by listening."`, and Dark `#141638` Closing Band linking `/signup` and `/organizations` (removing the extra Band 4 Governance grid while retaining concise privacy/human-led pledges in Bands 2–3).
3. **Global Tight Spacing (`system.css` & CSS Modules)**: Update `--section-y` (`clamp(2rem, 3.2vw, 2.85rem)`), `--section-y-compact` (`clamp(1.65rem, 2.5vw, 2.25rem)`), `--hero-y` (`clamp(2rem, 3vw, 2.75rem)`), and `--grid-gap` (`clamp(1rem, 2.2vw, 2rem)`), cutting dead vertical margins across Home, Why Us, Organisations, Pricing, and Contact Us.
4. **Non-Wordy Essential Copy Across All 5 Pages**: Remove redundant implementation jargon (`30–20,000 chars`, `HMAC-verified`, `S3`, `VideoProctorTimeline` code symbol, `730-day audit`, `24h/2h reminders`, `3 self-reschedules`, `(70% skill match / 30% JD overlap)`), drop duplicate `HeroFilm` chips inside `RecruiterPage`, simplify Pricing cards/matrix/limits/FAQs to short scannable lines, and streamline Contact Info Rail & Quick Answers while preserving all interactive behavior, `?tab=organizations`, `?demo=1`, `POST /api/contact`, `after <= before` estimator clamp, and auth-aware retake routing.
