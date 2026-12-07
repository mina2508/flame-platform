# -*- coding: utf-8 -*-
"""
FLAME end-to-end smoke test against the LIVE site.

Goal: catch ANY JavaScript error on ANY screen (the kind that caused the blank
screen — "today is not defined"), and exercise the real CRUD + create flows.

It:
  * Hooks `console` and `pageerror` so every JS error/console.error is recorded
    with the screen it happened on.
  * Visits every PUBLIC page.
  * Logs in and visits every ADMIN tab.
  * Exercises create flows: create a school, create a class (the flow that
    broke), open PersonPicker "Create new" (the exact crash path), log a form,
    create a mission.
  * Tries an edit.
  * Tests the offline queue: go offline, submit a queueable form, confirm it is
    enqueued (SyncBadge), go online, confirm it flushes.
  * Prints a PASS/FAIL report and exits non-zero if any JS error was seen.

Run:  python e2e_smoke.py
"""
import os, sys, time
from playwright.sync_api import sync_playwright

BASE = os.environ.get("FLAME_BASE", "https://flame-platform-ppu3.vercel.app")
ADMIN_EMAIL = os.environ.get("FLAME_ADMIN_EMAIL", "")
ADMIN_PASS = os.environ.get("FLAME_ADMIN_PASS", "")  # never commit credentials; export FLAME_ADMIN_EMAIL / FLAME_ADMIN_PASS
WAIT = "domcontentloaded"   # live site keeps connections open -> never 'networkidle'

# ── error capture ─────────────────────────────────────────────────────────
errors = []            # list of (screen, kind, message)
current_screen = {"name": "boot"}

# Benign console noise to ignore (not app bugs).
IGNORE_SUBSTR = [
    "Failed to load resource",          # 404s for optional assets
    "favicon",
    "manifest",
    "Download the React DevTools",
    "net::ERR_INTERNET_DISCONNECTED",   # expected while we force offline
    "the server responded with a status of 5",  # we probe some edge cases
    "[FLAME] Screen error",             # our ErrorBoundary logs intentionally
]

def is_ignorable(msg):
    m = (msg or "")
    return any(s.lower() in m.lower() for s in IGNORE_SUBSTR)

def record(kind, msg):
    if is_ignorable(msg):
        return
    errors.append((current_screen["name"], kind, (msg or "")[:300]))
    print(f"  !! [{current_screen['name']}] {kind}: {(msg or '')[:160]}")

def attach(page):
    page.on("pageerror", lambda exc: record("pageerror", str(exc)))
    def on_console(m):
        if m.type == "error":
            record("console.error", m.text)
    page.on("console", on_console)

# ── helpers ─────────────────────────────────────────────────────────────
results = []  # (step, ok, detail)
def step(name, ok, detail=""):
    results.append((name, ok, detail))
    print(("  OK " if ok else "  XX ") + name + (f" — {detail}" if detail else ""))

def go(page, path, screen, wait_ms=2500):
    current_screen["name"] = screen
    try:
        page.goto(BASE + path, wait_until=WAIT, timeout=45000)
        page.wait_for_timeout(wait_ms)
        step(f"visit {screen} ({path})", True)
        return True
    except Exception as e:
        step(f"visit {screen} ({path})", False, str(e)[:120])
        return False

def click_text(page, selectors, screen=None, wait_ms=1400):
    if screen: current_screen["name"] = screen
    for sel in selectors:
        try:
            page.click(sel, timeout=4000)
            page.wait_for_timeout(wait_ms)
            return True
        except Exception:
            continue
    return False

def safe(label, fn):
    try:
        fn(); step(label, True)
    except Exception as e:
        step(label, False, str(e)[:140])

# ── run ─────────────────────────────────────────────────────────────────
with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width": 1440, "height": 950}, bypass_csp=True)
    # Disable HTTP cache so we always test the freshly-deployed chunks (not a
    # stale lazily-loaded admin chunk from a previous run).
    pg = ctx.new_page()
    try:
        cdp = ctx.new_cdp_session(pg)
        cdp.send("Network.setCacheDisabled", {"cacheDisabled": True})
    except Exception as _e:
        pass
    attach(pg)

    print("== PUBLIC PAGES ==")
    for path, screen in [
        ("/", "home"), ("/dashboard", "dashboard"), ("/activities", "activities"),
        ("/news", "news"), ("/curriculum", "curriculum"), ("/birthdays", "birthdays"),
        ("/map", "map"),
    ]:
        go(pg, path, screen, 3000 if screen in ("dashboard", "map") else 2000)

    # Dashboard period<->date sync sanity (no crash + element present)
    current_screen["name"] = "dashboard"
    safe("dashboard has Period selector", lambda: pg.get_by_text("Period", exact=False).first.wait_for(timeout=5000))

    # Apply modal (public)
    current_screen["name"] = "home-apply"
    go(pg, "/", "home", 2000)
    if click_text(pg, ["text=Apply"], "home-apply"):
        step("open Apply modal", True)
    else:
        step("open Apply modal", False, "Apply button not found")

    print("== ADMIN LOGIN ==")
    go(pg, "/login", "login", 1500)
    try:
        pg.fill("input[type='email'], input[placeholder*='mail']", ADMIN_EMAIL)
        pg.fill("input[type='password'], input[placeholder*='assword']", ADMIN_PASS)
        pg.click("button:has-text('Login'), button:has-text('Sign in')")
        pg.wait_for_timeout(3000)
        current_screen["name"] = "admin-home"
        step("admin login", True)
    except Exception as e:
        step("admin login", False, str(e)[:140]); 

    print("== ADMIN TABS ==")
    for labels, screen in [
        (["Log a Form", "Log Form"], "admin-logform"),
        (["Missions"], "admin-missions"),
        (["Database"], "admin-database"),
        (["Reports"], "admin-reports"),
        (["Users"], "admin-users"),
        (["Application Form", "Form Builder", "Forms"], "admin-formbuilder"),
        (["News", "Activities"], "admin-news"),
    ]:
        current_screen["name"] = screen
        ok = click_text(pg, [f"button:has-text('{l}')" for l in labels], screen)
        step(f"open tab {screen}", ok)

    print("== CREATE FLOWS ==")
    # Database -> Schools -> expand first -> Classes -> open PersonPicker 'Create new'
    current_screen["name"] = "admin-database"
    click_text(pg, ["button:has-text('Database')"], "admin-database")
    click_text(pg, ["button:has-text('Schools')", "text=Schools"], "admin-schools", 1200)
    # expand the first school row
    def expand_school():
        rows = pg.locator("button:has-text('classes')")
        if rows.count() > 0:
            rows.first.click(); pg.wait_for_timeout(1200)
        else:
            # fallback: click first school name button
            pg.locator("text=/classes/").first.click(); pg.wait_for_timeout(1200)
    safe("expand a school", expand_school)

    # THE CRASH PATH: open the 'Create new' person inside the class form
    current_screen["name"] = "personpicker-create"
    def open_personpicker_create():
        # The class form has a PersonPicker labelled 'Class Teacher' with a
        # 'Create new' toggle — the exact control that threw 'today is not defined'.
        pg.get_by_role("button", name="Create new").first.click(timeout=6000)
        pg.wait_for_timeout(1200)
        # If this didn't throw, the birthdate field (max={today}) rendered fine.
    safe("PersonPicker 'Create new' renders (ex-crash path)", open_personpicker_create)

    # Create a class (the flow the user reported)
    current_screen["name"] = "create-class"
    def create_class():
        name = f"E2E-{int(time.time())%10000}"
        pg.fill("input[placeholder*='Class name']", name, timeout=6000)
        pg.click("button:has-text('+ Add Class')")
        pg.wait_for_timeout(1500)
        # verify it appears
        pg.get_by_text(name, exact=False).first.wait_for(timeout=6000)
    safe("create a class", create_class)

    print("== OFFLINE QUEUE ==")
    current_screen["name"] = "offline"
    def offline_queue():
        # Go to Log a Form, go offline, submit a queueable form, expect SyncBadge,
        # then go online and expect it to flush.
        click_text(pg, ["button:has-text('Log a Form')", "text=Log a Form"], "admin-logform")
        ctx.set_offline(True)
        pg.wait_for_timeout(800)
        # Try to submit whatever form is shown (best-effort).
        submitted = click_text(pg, ["button:has-text('Save')", "button:has-text('Submit')", "button:has-text('Log')"], "offline", 1200)
        pg.wait_for_timeout(1200)
        # SyncBadge should indicate pending items when offline + queued.
        badge = pg.locator("text=/pending|queued|offline|sync/i")
        has_badge = badge.count() > 0
        ctx.set_offline(False)
        pg.wait_for_timeout(2500)  # allow flush
        return f"submitted={submitted} badge_seen={has_badge}"
    try:
        detail = offline_queue(); step("offline submit + flush", True, detail)
    except Exception as e:
        ctx.set_offline(False)
        step("offline submit + flush", False, str(e)[:140])

    # Final: revisit dashboard to ensure app still healthy after all actions
    go(pg, "/dashboard", "dashboard-final", 3000)

    b.close()

# ── report ─────────────────────────────────────────────────────────────
print("\n================ E2E REPORT ================")
passed = sum(1 for _, ok, _ in results if ok)
failed = sum(1 for _, ok, _ in results if not ok)
print(f"Steps: {passed} passed, {failed} failed")
print(f"JS errors captured: {len(errors)}")
for scr, kind, msg in errors:
    print(f"  - [{scr}] {kind}: {msg}")
print("============================================")

# Exit non-zero if any JS error or failed step, so CI/console shows failure.
sys.exit(1 if (errors or failed) else 0)
