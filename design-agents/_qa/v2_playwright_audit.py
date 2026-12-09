"""Revision v2 8-viewport Chromium Playwright audit, interactive E2E QA, and screenshot capture."""
from __future__ import annotations

import json
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

REPO_ROOT = Path(r"c:\Users\ADMIN\Desktop\testss\HireRighttt-backend")
FRONTEND_DIR = REPO_ROOT / "frontend"
VITE_BIN = REPO_ROOT / "node_modules" / "vite" / "bin" / "vite.js"
QA_DIR = REPO_ROOT / "design-agents" / "_qa"
SCREENSHOT_DIR = QA_DIR / "screenshots"
TELEMETRY_PATH = QA_DIR / "v2_telemetry.json"
BASE_URL = "http://127.0.0.1:4181"

VIEWPORTS = [
    (360, 800),
    (390, 844),
    (430, 932),
    (768, 1024),
    (1024, 900),
    (1280, 900),
    (1440, 900),
    (1920, 1080),
]

ROUTES = [
    ("home", "/"),
    ("why", "/why"),
    ("organizations", "/organizations"),
    ("for_recruiters", "/for-recruiters"),
    ("pricing", "/pricing"),
    ("pricing_orgs", "/pricing?tab=organizations"),
    ("contact", "/contact"),
    ("contact_demo", "/contact?demo=1"),
]

FORBIDDEN_STRINGS = [
    "within 2 hours",
    "pilot 20 candidate",
    "50-pack",
    "4,450",
    "Money-Back Guarantee",
    "SOC2",
    "ISO27001",
    "Infosys",
    "40% Faster",
    "Ava · Career preview",
]


def wait_for_server(url: str, proc: subprocess.Popen, timeout: float = 20.0) -> None:
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    deadline = time.time() + timeout
    while time.time() < deadline:
        if proc.poll() is not None:
            raise RuntimeError(f"Preview exited early ({proc.returncode})")
        try:
            with opener.open(url, timeout=2.0) as resp:
                if resp.status == 200:
                    return
        except Exception:
            time.sleep(0.25)
    raise RuntimeError("Preview timed out")


def dismiss_cookie_banner(page) -> None:
    btn = page.locator("button", has_text="OK").last
    try:
        if btn.is_visible(timeout=350):
            btn.click(timeout=500)
            page.wait_for_timeout(100)
    except Exception:
        pass


def scroll_and_settle(page) -> None:
    total_h = page.evaluate("() => document.body.scrollHeight")
    y = 0
    while y <= total_h:
        page.evaluate(f"window.scrollTo(0, {y})")
        page.wait_for_timeout(50)
        y += 420
    page.evaluate("window.scrollTo(0, document.body.scrollHeight)")
    page.wait_for_timeout(100)
    page.evaluate("window.scrollTo(0, 0)")
    page.wait_for_timeout(160)


def collect_dom_metrics(page, route_key: str, width: int, height: int) -> dict:
    return page.evaluate(
        """({ routeKey, width, height, forbidden }) => {
        const doc = document.documentElement;
        const body = document.body;
        const scrollW = doc.scrollWidth;
        const clientW = doc.clientWidth;
        const innerW = window.innerWidth;

        const header = document.querySelector('header');
        const navInner = header ? (header.querySelector('[class*="navInner"]') || header.firstElementChild) : null;
        const main = document.querySelector('main');
        const mainContainers = main ? Array.from(main.querySelectorAll('[class*="mkContainer"], [class*="container"]')) : [];
        const footer = document.querySelector('footer');
        const footerInner = footer ? (footer.querySelector('[class*="inner"]') || footer.firstElementChild) : null;

        const h1s = Array.from(document.querySelectorAll('h1'));
        const h1El = h1s[0] || null;
        const h1Rect = h1El ? h1El.getBoundingClientRect() : null;
        const h1Style = h1El ? getComputedStyle(h1El) : null;

        const headings = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6')).map((h) => ({
          tag: h.tagName,
          level: Number(h.tagName.slice(1)),
          text: (h.textContent || '').trim().slice(0, 70),
        }));
        const skippedHeadingLevels = [];
        for (let i = 1; i < headings.length; i++) {
          if (headings[i].level - headings[i - 1].level > 1) {
            skippedHeadingLevels.push({ prev: headings[i - 1], curr: headings[i] });
          }
        }

        const imgs = Array.from(document.querySelectorAll('img')).map((img) => ({
          src: img.getAttribute('src'),
          alt: img.getAttribute('alt'),
          complete: img.complete,
          naturalWidth: img.naturalWidth,
        }));
        const brokenImages = imgs.filter((i) => !i.complete || i.naturalWidth === 0);

        const skipLink = document.querySelector('a[href="#top"]');
        const mainHasIdTop = Boolean(main && main.id === 'top');

        const smallInteractiveControls = [];
        if (width <= 430) {
          const controls = main ? Array.from(main.querySelectorAll('button, input:not([type="checkbox"]), [role="tab"], a[class*="btn"], a[class*="cta"]')) : [];
          for (const el of controls) {
            const st = getComputedStyle(el);
            if (st.display === 'none' || st.visibility === 'hidden') continue;
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) continue;
            if (r.height < 36 || r.width < 40) {
              smallInteractiveControls.push({
                tag: el.tagName,
                text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 40),
                w: Math.round(r.width),
                h: Math.round(r.height),
              });
            }
          }
        }

        const clippedElements = [];
        for (const el of document.querySelectorAll('h1, h2, p, button, a, table')) {
          if (el.closest('[class*="tableWrap"], [class*="TableWrap"], [class*="matrixScroll"]')) continue;
          const st = getComputedStyle(el);
          if (st.display === 'none' || st.visibility === 'hidden') continue;
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.right > innerW + 2) {
            clippedElements.push({ tag: el.tagName, right: Math.round(r.right), innerW });
          }
        }

        const invisibleReveals = Array.from(document.querySelectorAll('[data-reveal]')).filter(
          (el) => parseFloat(getComputedStyle(el).opacity) < 0.9
        ).length;

        const bodyTextLower = (body.innerText || '').toLowerCase();
        const foundForbidden = forbidden.filter((s) => bodyTextLower.includes(s.toLowerCase()));

        return {
          routeKey,
          width,
          height,
          scrollHeight: body.scrollHeight,
          scrollWidth: scrollW,
          clientWidth: clientW,
          horizontalOverflowPx: Math.max(0, scrollW - clientW),
          hasHorizontalOverflow: scrollW > clientW + 1,
          navContainerWidth: navInner ? Math.round(navInner.getBoundingClientRect().width) : null,
          mainContainerWidth: mainContainers[0] ? Math.round(mainContainers[0].getBoundingClientRect().width) : null,
          footerContainerWidth: footerInner ? Math.round(footerInner.getBoundingClientRect().width) : null,
          h1Count: h1s.length,
          h1FontSize: h1Style ? h1Style.fontSize : null,
          h1Top: h1Rect ? Math.round(h1Rect.top) : null,
          skippedHeadingLevels,
          totalImages: imgs.length,
          brokenImages,
          hasSkipLink: Boolean(skipLink),
          mainHasIdTop,
          smallInteractiveControls: smallInteractiveControls.slice(0, 10),
          clippedElements: clippedElements.slice(0, 8),
          invisibleRevealsCount: invisibleReveals,
          foundForbidden,
        };
      }""",
        {"routeKey": route_key, "width": width, "height": height, "forbidden": FORBIDDEN_STRINGS},
    )


def run_interactive_qa(browser) -> dict:
    results = {}
    ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    page = ctx.new_page()
    page.set_default_timeout(6000)
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))

    # 1. Home: single figure only, no hero preview card, Escape dialog works, Skip link focus works
    page.goto(f"{BASE_URL}/", wait_until="domcontentloaded")
    page.wait_for_selector("main")
    dismiss_cookie_banner(page)
    page.keyboard.press("Tab")
    skip_active = page.evaluate(
        '() => ({ tag: document.activeElement?.tagName, href: document.activeElement?.getAttribute("href"), w: Math.round(document.activeElement?.getBoundingClientRect().width || 0), h: Math.round(document.activeElement?.getBoundingClientRect().height || 0) })'
    )
    home_figures_in_main = page.locator("main figure").count()
    page.locator("button", has_text="Try a sample question").first.click()
    page.wait_for_timeout(150)
    dlg_open = page.locator('[role="dialog"]').count() > 0
    page.keyboard.press("Escape")
    page.wait_for_timeout(280)
    dlg_closed = page.locator('[role="dialog"]').count() == 0
    results["home"] = {
        "skip_link": skip_active,
        "figures_in_main": home_figures_in_main,
        "dialog_opened": dlg_open,
        "dialog_closed_escape": dlg_closed,
    }

    # 2. Why Us: orbital SVG + 3-row matrix + 3-tab listening workbench + mobile head check
    page.goto(f"{BASE_URL}/why", wait_until="domcontentloaded")
    page.wait_for_selector("main")
    orbital_svg_present = page.locator('main svg[aria-hidden="true"]').count() > 0
    orbital_text = page.locator("main").inner_text()
    has_possibility_opportunity = "POSSIBILITY" in orbital_text and "OPPORTUNITY" in orbital_text
    aud_tabs = page.locator('#difference [role="tab"]')
    aud_tabs.first.focus()
    page.keyboard.press("ArrowRight")
    page.wait_for_timeout(120)
    aud_switched = aud_tabs.nth(1).get_attribute("aria-selected") == "true"
    row_count = page.locator("#compare-panel > div").count() - 1  # minus tableHead row
    step_tabs = page.locator('#product [role="tab"]')
    step_tabs.nth(1).click()
    page.wait_for_timeout(120)
    panel_has_career_view = page.locator('#demo-panel a[href="/career-view"]').count() > 0
    results["why"] = {
        "orbital_svg_present": orbital_svg_present,
        "has_possibility_opportunity": has_possibility_opportunity,
        "audience_arrow_switched": aud_switched,
        "comparison_rows": row_count,
        "listening_step2_career_link": panel_has_career_view,
    }

    # 3. Organisations: 3 tabs, 3 range inputs
    page.goto(f"{BASE_URL}/organizations", wait_until="domcontentloaded")
    page.wait_for_selector("main")
    results["organizations"] = {
        "tabs": page.locator('[role="tab"]').count(),
        "range_inputs": page.locator('input[type="range"]').count(),
    }

    # 4. Pricing: ?tab=organizations + FAQ accordion
    page.goto(f"{BASE_URL}/pricing", wait_until="domcontentloaded")
    page.wait_for_selector("main")
    page.locator('[role="tab"]', has_text="For hiring teams").first.click()
    page.wait_for_timeout(120)
    faq = page.locator("main button[aria-expanded]").first
    b4 = faq.get_attribute("aria-expanded")
    faq.click()
    page.wait_for_timeout(100)
    after = faq.get_attribute("aria-expanded")
    results["pricing"] = {
        "url_synced_orgs": "tab=organizations" in page.url,
        "faq_toggle": f"{b4}->{after}",
    }

    # 5. Contact: ?demo=1 -> support reset -> validation -> 429 & 200
    page.goto(f"{BASE_URL}/contact?demo=1", wait_until="domcontentloaded")
    page.wait_for_selector("main")
    demo_work_lbl = page.locator("label", has_text="Work email").count() > 0
    page.locator('[role="tab"]', has_text="Candidate").first.click()
    page.wait_for_timeout(120)
    sup_cleared = page.locator('textarea[name="message"]').input_value() == ""
    sup_url_clean = "demo=1" not in page.url

    page.locator('input[name="name"]').fill("Test Candidate")
    page.locator('input[name="email"]').fill("candidate@example.com")
    page.locator('textarea[name="message"]').fill("Hi")
    page.locator('input[type="checkbox"]').check()
    page.locator('button[type="submit"]').click()
    page.wait_for_timeout(100)
    short_err = page.locator("#contact-message-error").inner_text()

    calls = {"n": 0}

    def h(route):
        calls["n"] += 1
        if calls["n"] == 1:
            route.fulfill(status=429, content_type="application/json", body=json.dumps({"error": "Rate limit"}))
        else:
            route.fulfill(status=200, content_type="application/json", body=json.dumps({"ok": True}))

    page.route("**/api/contact", h)
    page.locator('textarea[name="message"]').fill("Checking my candidate report and billing details.")
    page.locator('button[type="submit"]').click()
    page.wait_for_timeout(180)
    err429 = page.locator('[role="alert"]').first.inner_text()
    page.locator('button[type="submit"]').click()
    page.wait_for_timeout(200)
    ok_focus = page.evaluate(
        '() => { const s = document.querySelector("[role=status]"); return Boolean(s && (s === document.activeElement || s.contains(document.activeElement))); }'
    )
    results["contact"] = {
        "demo_work_lbl": demo_work_lbl,
        "support_cleared": sup_cleared,
        "support_url_clean": sup_url_clean,
        "short_err_present": bool(short_err),
        "err429_fallback": "support@hirerighttt.com" in err429,
        "mock_200_focus": ok_focus,
    }
    results["page_errors"] = errors
    ctx.close()
    return results


def main() -> int:
    SCREENSHOT_DIR.mkdir(parents=True, exist_ok=True)
    TELEMETRY_PATH.parent.mkdir(parents=True, exist_ok=True)

    proc = subprocess.Popen(
        ["node", str(VITE_BIN), "preview", "--host", "127.0.0.1", "--port", "4181", "--strictPort"],
        cwd=str(FRONTEND_DIR),
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        wait_for_server(BASE_URL, proc)
        report = {
            "matrix": [],
            "consoleErrors": [],
            "pageErrors": [],
            "failedRequests": [],
            "reducedMotionCheck": {},
            "interactiveQA": {},
            "screenshots": [],
        }
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            for vp_w, vp_h in VIEWPORTS:
                print(f"Checking v2 viewport {vp_w}x{vp_h}...", flush=True)
                ctx = browser.new_context(viewport={"width": vp_w, "height": vp_h})
                page = ctx.new_page()
                c_errs, p_errs, f_reqs = [], [], []
                page.on("console", lambda m: c_errs.append(m.text) if m.type == "error" else None)
                page.on("pageerror", lambda e: p_errs.append(str(e)))
                page.on(
                    "response",
                    lambda r: f_reqs.append({"url": r.url, "status": r.status})
                    if r.status >= 400 and "favicon" not in r.url and "/api/" not in r.url
                    else None,
                )
                for route_key, route_path in ROUTES:
                    c_errs.clear()
                    p_errs.clear()
                    f_reqs.clear()
                    page.goto(f"{BASE_URL}{route_path}", wait_until="domcontentloaded", timeout=15000)
                    page.wait_for_selector("main", timeout=10000)
                    dismiss_cookie_banner(page)
                    page.evaluate("() => document.fonts.ready")
                    scroll_and_settle(page)
                    metrics = collect_dom_metrics(page, route_key, vp_w, vp_h)
                    metrics["consoleErrorsCount"] = len(c_errs)
                    metrics["pageErrorsCount"] = len(p_errs)
                    metrics["failedRequestsCount"] = len(f_reqs)
                    if c_errs:
                        report["consoleErrors"].append({"route": route_path, "vp": vp_w, "errs": list(c_errs)})
                    if p_errs:
                        report["pageErrors"].append({"route": route_path, "vp": vp_w, "errs": list(p_errs)})
                    if f_reqs:
                        report["failedRequests"].append({"route": route_path, "vp": vp_w, "reqs": list(f_reqs)})
                    report["matrix"].append(metrics)

                    if (vp_w, vp_h) == (1440, 900) and route_key in ("home", "why", "organizations", "pricing", "contact"):
                        fold_path = SCREENSHOT_DIR / f"{route_key}_v2_desktop_fold.png"
                        full_path = SCREENSHOT_DIR / f"{route_key}_v2_desktop_full.png"
                        page.screenshot(path=str(fold_path), full_page=False)
                        page.screenshot(path=str(full_path), full_page=True)
                        report["screenshots"].extend([str(fold_path), str(full_path)])

                    if (vp_w, vp_h) == (390, 844) and route_key in ("home", "why", "organizations", "pricing", "contact"):
                        m_fold = SCREENSHOT_DIR / f"{route_key}_v2_mobile_fold.png"
                        m_full = SCREENSHOT_DIR / f"{route_key}_v2_mobile_full.png"
                        page.screenshot(path=str(m_fold), full_page=False)
                        page.screenshot(path=str(m_full), full_page=True)
                        report["screenshots"].extend([str(m_fold), str(m_full)])
                ctx.close()

            rm_ctx = browser.new_context(viewport={"width": 1280, "height": 900})
            rm_page = rm_ctx.new_page()
            rm_page.emulate_media(reduced_motion="reduce")
            for rk, rp in [("home", "/"), ("why", "/why"), ("organizations", "/organizations"), ("pricing", "/pricing"), ("contact", "/contact")]:
                rm_page.goto(f"{BASE_URL}{rp}", wait_until="domcontentloaded")
                rm_page.wait_for_selector("main")
                rm_page.wait_for_timeout(120)
                report["reducedMotionCheck"][rk] = rm_page.evaluate(
                    '() => { const r = Array.from(document.querySelectorAll("[data-reveal]")); return { total: r.length, hidden: r.filter(e => parseFloat(getComputedStyle(e).opacity) < 0.99).length }; }'
                )
            rm_ctx.close()

            report["interactiveQA"] = run_interactive_qa(browser)
            browser.close()

        TELEMETRY_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")
        overflow = [f"{m['routeKey']}@{m['width']}({m['horizontalOverflowPx']}px)" for m in report["matrix"] if m["hasHorizontalOverflow"]]
        invis = [f"{m['routeKey']}@{m['width']}({m['invisibleRevealsCount']})" for m in report["matrix"] if m["invisibleRevealsCount"] > 0]
        heights_1440 = {m["routeKey"]: m["scrollHeight"] for m in report["matrix"] if m["width"] == 1440 and m["routeKey"] in ("home", "why", "organizations", "pricing", "contact")}
        print("V2 MATRIX:", len(report["matrix"]), "overflow:", overflow, "invis:", invis)
        print("CONSOLE_ERRS:", len(report["consoleErrors"]), "PAGE_ERRS:", len(report["pageErrors"]), "FAILED_REQS:", len(report["failedRequests"]))
        print("DESKTOP_1440_HEIGHTS:", heights_1440)
        print("REDUCED_MOTION:", report["reducedMotionCheck"])
        print("INTERACTIVE_QA:", json.dumps(report["interactiveQA"]))
        print("SCREENSHOTS:", len(report["screenshots"]))
        return 0
    finally:
        proc.kill()
        try:
            proc.wait(timeout=3)
        except Exception:
            pass


if __name__ == "__main__":
    sys.exit(main())
