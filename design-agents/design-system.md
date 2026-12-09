# HireRighttt Unified UI Design System (AGENT 07)

**Prepared By:** Agent 07 — UI Design System Agent  
**Motion Foundation:** Agent 11 — Animation & Interaction Agent  
**Verified Against:** `system.css`, `typography.css`, `hire-theme.css`, `index.css`, `MarketingNavBar.module.css`, `MarketingFooter.module.css`  
**Scope:** Shared marketing navigation/footer (`MarketingNavBar`, `MarketingFooter`) alignment & all 5 target pages (`/`, `/why`, `/organizations`, `/pricing`, `/contact`).  
**Status:** COMPLETED  

---

## 1. Architectural Alignment & Global CSS Safeguards

Currently, [main.tsx](file:///c:/Users/ADMIN/Desktop/testss/HireRighttt-backend/frontend/src/main.tsx) imports `index.css` → `styles/hire-theme.css` → `styles/hr-marketing-ui.css` → `styles/system.css`. Three cascade rules are respected and harmonized:
1. **Container Trap (`index.css` L308–317):** Global selectors `.shell, .container, .siteContainer, .pageContainer, .hr-page-shell` force `width: var(--hr-layout-width, 85%) !important` where `--hr-layout-width: min(1200px, calc(100% - 2rem))`.
   - **Rule:** Marketing pages use scoped CSS Module container classes (e.g., `.mkContainer`) aligned with `MarketingNavBar` and `MarketingFooter` at `max-width: var(--content-max)` (`1280px`) and `padding-inline: var(--layout-gutter)` (`clamp(1rem, 3.5vw, 3rem)`). *(Remember: keep `MarketingNavBar.tsx` / `MarketingFooter.tsx` structural behavior intact; check edge alignment during CSS styling!)*
2. **Bare Heading Trap (`index.css` L141–192):** Global `h1..h4` rules set fixed sizes/colors. Every marketing heading applies an explicit CSS Module class so light & dark bands maintain exact visual hierarchy.
3. **Zero Tailwind Slate Leakage:** Replace hardcoded `#0f172a`, `#334155`, `#475569`, `#64748b`, `#cbd5e1`, `#f1f5f9`, `#e2e8f0`, `#f8fafc`, `#1e1b4b`, `#6366f1`, and local `--ink: #0f1130` overrides with canonical `--ds-*` / `--mk-*` tokens.

---

## 2. Canonical Design System Tokens (`system.css` / Marketing Layer)

```css
:root {
  /* ── 1. Ink & Neutral Hierarchy (aligned with system.css) ── */
  --ds-text: #141638;                 /* Primary ink / headings (20 22 56) */
  --ds-text-rgb: 20 22 56;
  --ds-text-secondary: #363b5c;       /* Body paragraphs & labels */
  --ds-text-muted: #5f6686;           /* Supporting copy, captions, muted cells */
  --ds-text-subtle: #8a8fa8;          /* Placeholders, decorative icons ONLY */

  /* ── 2. Brand Indigo → Blue Spectrum ── */
  --ds-brand: #5046e5;                /* Primary brand indigo */
  --ds-brand-rgb: 80 70 229;
  --ds-brand-hover: #4338ca;          /* Hover / high-contrast text link */
  --ds-brand-active: #3b3bb8;         /* Pressed state */
  --ds-brand-soft: #eef2ff;           /* Soft indigo surface fill */
  --ds-brand-border: #c7d2fe;         /* Indigo hairline border & focus accent */
  --ds-brand-accent: #4f95ff;         /* Gradient endpoint blue (--hr-brand-gradient-end) */
  --hr-brand-gradient: linear-gradient(90deg, #5046e5 0%, #4f95ff 100%);

  /* ── 3. Light Surfaces & Borders ── */
  --ds-bg: #faf9ff;                   /* Canonical page ground */
  --ds-surface: #ffffff;              /* Primary elevated card / navbar ground */
  --ds-surface-wash: #f5f4ff;         /* Hero & closing soft indigo wash */
  --ds-surface-subtle: #f6f6fb;       /* Tinted alternate section band */
  --ds-neutral-soft: #f1f1f7;         /* Segmented control track / neutral pill bg */
  --ds-border: #e5e5ef;               /* Standard 1px hairline border */
  --ds-border-strong: #d6d7e5;        /* Interactive input & secondary button border */

  /* ── 4. Deep Ink Dark Surfaces (Footer & Workbench Contrast Bands) ── */
  --ds-ink-surface: #0e0b24;          /* Deep showcase & closing ground */
  --ds-ink-panel: #141638;            /* Dark CTA band & workbench card ground */
  --ds-ink-panel-elevated: #1c1f4d;   /* Workbench nested module surface */
  --ds-ink-border: rgb(199 210 254 / 0.22);
  --ds-on-dark: #ffffff;
  --ds-on-dark-secondary: #e2e4f3;    /* >= 12:1 contrast on #141638 */
  --ds-on-dark-muted: #c7d2fe;        /* >= 9:1 contrast on #141638 */
  --ds-on-dark-subtle: #9aa0b8;       /* >= 4.8:1 contrast on #0e0b24 */

  /* ── 5. Semantic Feedback Tokens (WCAG AA Verified) ── */
  --ds-success: #047857;
  --ds-success-soft: #ecfdf5;
  --ds-success-border: #a7f3d0;
  --ds-warning: #b45309;
  --ds-warning-soft: #fffbeb;
  --ds-warning-border: #fde68a;
  --ds-danger: #be123c;
  --ds-danger-solid: #e11d48;
  --ds-danger-soft: #fff1f2;
  --ds-danger-border: #fecdd3;

  /* ── 6. Unified Container & Tighter Rhythm Tokens (Revision v2) ── */
  --content-max: 1280px;
  --layout-gutter: clamp(1rem, 3.5vw, 3rem);
  --nav-offset: 84px;
  --section-y: clamp(2rem, 3.2vw, 2.85rem);        /* 32px -> 45.6px (tightened v2) */
  --section-y-compact: clamp(1.65rem, 2.5vw, 2.25rem); /* 26.4px -> 36px */
  --hero-y: clamp(2rem, 3vw, 2.75rem);             /* 32px -> 44px */
  --grid-gap: clamp(1rem, 2.2vw, 2rem);            /* 16px -> 32px */

  /* ── 7. Unified Radius Grammar ── */
  --radius-badge: 6px;                /* Inline transcript/evidence tags */
  --radius-control: 10px;             /* Inputs, small secondary buttons, icon tiles */
  --radius-inner: 12px;               /* Nested panels, dialogue bubbles, detail tiles */
  --radius-card: 16px;                /* Standard cards, matrices, form panels */
  --radius-showcase: 20px;            /* Flagship hero preview, workbench frame, modals */
  --radius-pill: 9999px;              /* Primary/secondary CTAs, segmented switches, status pills */

  /* ── 8. Restrained Shadows & Focus ── */
  --shadow-xs: 0 1px 2px rgb(20 22 56 / 0.05);
  --shadow-card: 0 1px 2px rgb(20 22 56 / 0.04), 0 10px 24px -16px rgb(20 22 56 / 0.12);
  --shadow-showcase: 0 1px 2px rgb(20 22 56 / 0.04), 0 24px 48px -24px rgb(20 22 56 / 0.18);
  --shadow-brand: 0 8px 24px -8px rgb(80 70 229 / 0.34);
  --shadow-focus: 0 0 0 3px rgb(80 70 229 / 16%);

  /* ── 9. Typography Tokens ── */
  --font-sans: 'Nunito', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  --font-editorial-serif: Georgia, 'Times New Roman', serif;

  --mk-text-display: clamp(2.35rem, 4.6vw, 3.85rem);
  --mk-text-h1: clamp(2.15rem, 4vw, 3.25rem);
  --mk-text-h2: clamp(1.75rem, 3.1vw, 2.5rem);
  --mk-text-h3: clamp(1.2rem, 1.9vw, 1.45rem);
  --mk-text-h4: clamp(1.0625rem, 1.3vw, 1.15rem);
  --mk-text-lead: clamp(1.0625rem, 1.25vw, 1.1875rem);
  --mk-text-body: 1rem;
  --mk-text-sm: 0.875rem;
  --mk-text-xs: 0.75rem;

  /* ── 10. GPU-Safe Motion Tokens ── */
  --mk-ease-out: cubic-bezier(0.16, 1, 0.3, 1);
  --mk-ease-snappy: cubic-bezier(0.2, 0, 0, 1);
  --mk-dur-fast: 140ms;
  --mk-dur-base: 220ms;
  --mk-dur-reveal: 420ms;
}
```

---

## 3. Typography & Editorial Grammar

| Role | Token | Size | Weight | Line Height | Letter Spacing | Usage |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Home Hero H1** | `--mk-text-display` | `clamp(2.35rem, 4.6vw, 3.85rem)` | `800` | `1.06` | `-0.032em` | `/` main hero headline |
| **Page H1** | `--mk-text-h1` | `clamp(2.15rem, 4vw, 3.25rem)` | `800` | `1.10` | `-0.03em` | `/why`, `/organizations`, `/pricing`, `/contact` |
| **Section H2** | `--mk-text-h2` | `clamp(1.75rem, 3.1vw, 2.5rem)` | `800` | `1.15` | `-0.025em` | Section titles & closing bands |
| **Card / Step H3** | `--mk-text-h3` | `clamp(1.2rem, 1.9vw, 1.45rem)` | `700` | `1.30` | `-0.015em` | Step headings, plan names, workbench titles |
| **Subhead / FAQ H4** | `--mk-text-h4` | `clamp(1.0625rem, 1.3vw, 1.15rem)` | `700` | `1.40` | `-0.01em` | FAQ questions, detail titles |
| **Serif Accent** | `--font-editorial-serif` | `1em` | `400` italic | inherit | `-0.02em` | Highlight focus words (`--ds-brand` light / `#c7d2fe` dark) |
| **Eyebrow / Kicker** | `--mk-text-xs` | `0.75rem` | `800` | `1.35` | `0.10em` | Uppercase `--ds-brand` (+ optional `18px × 1.5px` rule prefix) |
| **Lead Copy** | `--mk-text-lead` | `clamp(1.0625rem, 1.25vw, 1.1875rem)` | `400–500` | `1.60` | `0` | Max `58ch`, `--ds-text-secondary` |
| **Body Copy** | `--mk-text-body` | `1rem` | `400–500` | `1.625` | `0` | Max `62ch`, `--ds-text-secondary` |

**Mandatory Consistency Rules:**
1. **Strict Sentence Case** across all 5 pages.
2. **One Unified Kicker Treatment** (uppercase `12px` weight `800` with optional left hairline rule—zero boxed pill kickers).
3. **One Italic Serif Accent Treatment** (retire gradient-clipped headline `<em>` text on `/pricing` and `/contact`; keep gradient text only in `BrandLogo`).
4. **Tabular Numbers** (`font-variant-numeric: tabular-nums`) on prices, scores, percentages, timers, and table cells.

---

## 4. Shared Components, Container Rail & Responsive Matrix

### 4.1 Container Rail & Unclamped Heroes
- `.mkContainer`: `width: 100%; max-width: 1280px; margin-inline: auto; padding-inline: clamp(1rem, 3.5vw, 3rem); box-sizing: border-box;`
- **Hero Safety:** Remove all `height: 100svh - 84px` / `overflow: hidden` hero locks across `/why`, `/organizations`, `/pricing`, and `/contact`. Use spacious vertical padding (`var(--hero-y)`), eliminating short-viewport clipping (`1280x720`) and desktop textarea compression (`84px` bug).

### 4.2 Controls & Surfaces
- **Buttons:** Unified Pill geometry (`border-radius: 9999px; min-height: 48px` primary/secondary, `min-height: 44px` compact):
  - `.mkBtnPrimary`: Solid `--ds-brand` (`#5046e5`), `#ffffff` ink, hover `--ds-brand-hover` + `--shadow-brand`.
  - `.mkBtnSecondary`: `#ffffff` fill, `1px solid var(--ds-border-strong)`, `--ds-text` ink; hover `--ds-brand-soft` + `--ds-brand-border`.
  - `.mkBtnInverse` / `.mkBtnGhostDark`: High-contrast dark-surface equivalents.
- **Segmented Controls & Tablists:** Pill track `--ds-neutral-soft`, `min-height: 44px` buttons, full ARIA keyboard roving `tabIndex` + Arrow keys.
- **Tables & Matrices:** Clean bordered white container, `--ds-surface-subtle` header, highlighted comparison column (`rgb(238 242 255 / 0.45)` + `--ds-brand-border`), mobile card stack or sticky horizontal scroll.
- **Accordions:** `56px` min-height trigger buttons, `90deg` smooth rotated chevron, clean CSS Grid panel expansion.
- **Forms:** `46px+` text inputs (`15px–16px` font preventing iOS zoom), `>= 150px` vertically resizable textarea, inline `aria-invalid` + `aria-describedby` field error messaging.
- **Anti-Card-Wall Composition:** Alternate structural geometry on every page using hairline step dividers, bordered comparison matrices, dark interactive workbenches, interactive tabbed panels, and UI product mockups.

### 4.3 Motion & Reduced-Motion Grammar (Agent 11 Spec)
- **GPU Properties Only:** Animate strictly `transform`, `opacity`, `clip-path`, and bounded accordion transitions—never `width`/`height`/`top`/`left`/`margin`.
- **Hero Above-the-Fold Guarantee:** Hero `<h1>`, lead, CTAs, and primary visual preview render at `opacity: 1` immediately (0 delay / never gated on scroll observer).
- **Below-the-Fold Scroll Reveal:** Lightweight CSS transition + one-shot `IntersectionObserver` (`threshold: 0.12`) translating `14px → 0` over `420ms cubic-bezier(0.16, 1, 0.3, 1)` (degrades to visible immediately if observer unsupported or reduced motion set).
- **Reduced Motion Parity:** Global `@media (prefers-reduced-motion: reduce)` rule + JS `matchMedia` checks in all smooth scroll and timer animation hooks (`HeroFilm`, `scrollToSection`).

### 4.4 Canonical Breakpoints (`360px` to `1920px`)
| Breakpoint | Viewports | Container Gutter | Primary Layout Rules |
| :--- | :--- | :--- | :--- |
| `<= 480px` | `360px`, `390px`, `430px` | `16px` | 1-col stacks, full-width CTAs, `44px` min targets, stacked comparison cards |
| `<= 768px` | `768px` | `24px–28px` | Hero splits stack vertically (copy first, UI preview below); drawer nav active (`<= 980px`) |
| `<= 1024px` | `1024px` | `32px–36px` | Compact 2-col splits; 3-col plan grid responsive spacing; workbench sidebar wraps `<= 860px` |
| `1280px – 1920px` | `1280px`, `1440px`, `1920px` | `48px` (`1280px` max) | Content locked strictly on `--content-max: 1280px` vertical rail; zero horizontal overflow |
