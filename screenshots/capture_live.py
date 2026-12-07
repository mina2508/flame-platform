# -*- coding: utf-8 -*-
"""
Capture fresh ACTION-level screenshots from the LIVE FLAME site for the
walkthrough deck + docs. Covers current features including the unified
dashboard (date-derived status), Period<->date sync, Workers admin, etc.
Run:  python capture_live.py
"""
import os
from playwright.sync_api import sync_playwright

OUT = os.path.dirname(os.path.abspath(__file__))
BASE = "https://flame-platform-ppu3.vercel.app"
ADMIN_EMAIL = os.environ.get("FLAME_ADMIN_EMAIL", "")
ADMIN_PASS = os.environ.get("FLAME_ADMIN_PASS", "")  # never commit credentials; export FLAME_ADMIN_EMAIL / FLAME_ADMIN_PASS
WAIT = "domcontentloaded"   # the live site keeps connections open -> never 'networkidle'

def shot(page, name, full=True):
    page.screenshot(path=os.path.join(OUT, name), full_page=full)
    print("captured", name)

def safe(fn, label):
    try:
        fn()
    except Exception as e:
        print("skip", label, "->", e)

def go(pg, path, wait_ms):
    pg.goto(BASE + path, wait_until=WAIT, timeout=45000)
    pg.wait_for_timeout(wait_ms)

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={"width": 1440, "height": 950})

    go(pg, "/", 3500); shot(pg, "a01_home.png")

    def apply_form():
        pg.click("text=Apply", timeout=6000); pg.wait_for_timeout(1200)
        shot(pg, "a02_apply_form.png", full=False)
    safe(apply_form, "apply")

    go(pg, "/dashboard", 5000); shot(pg, "a03_dashboard.png")

    def period_sync():
        go(pg, "/dashboard", 4000)
        safe(lambda: pg.get_by_text("Period", exact=False).first.scroll_into_view_if_needed(), "scroll period")
        pg.wait_for_timeout(700)
        shot(pg, "a04_period_sync.png", full=False)
    safe(period_sync, "period")

    def detailed():
        go(pg, "/dashboard", 4500)
        safe(lambda: pg.get_by_text("What happened", exact=False).first.scroll_into_view_if_needed(), "scroll story")
        pg.wait_for_timeout(500)
        safe(lambda: pg.locator("details summary").first.click(timeout=4000), "expand school")
        pg.wait_for_timeout(900)
        shot(pg, "a05_detailed_story.png")
    safe(detailed, "detailed")

    go(pg, "/map", 4000); shot(pg, "a06_map.png")
    go(pg, "/birthdays", 2500); shot(pg, "a07_birthdays.png")
    go(pg, "/curriculum", 2500); shot(pg, "a08_curriculum.png")
    go(pg, "/activities", 2200); shot(pg, "a09_activities.png")
    go(pg, "/news", 2200); shot(pg, "a10_news.png")

    # --- Admin ---
    go(pg, "/login", 1500); shot(pg, "a11_login.png", full=False)
    def login():
        pg.fill("input[type='email'], input[placeholder*='mail']", ADMIN_EMAIL)
        pg.fill("input[type='password'], input[placeholder*='assword']", ADMIN_PASS)
        pg.click("button:has-text('Login'), button:has-text('Sign in')")
        pg.wait_for_timeout(3000)
    safe(login, "login")
    shot(pg, "a12_admin_home.png")

    def clicktab(labels, name, wait=1600):
        for lb in labels:
            try:
                pg.click(f"button:has-text('{lb}')", timeout=4000); pg.wait_for_timeout(wait)
                shot(pg, name); return
            except Exception:
                continue
        print("skip tab", name)

    clicktab(["Log a Form", "Log Form"], "a13_admin_logform.png")
    clicktab(["Missions"], "a14_admin_missions.png")
    clicktab(["Database"], "a15_admin_database.png")

    def workers():
        safe(lambda: pg.get_by_text("Workers", exact=False).first.scroll_into_view_if_needed(), "scroll workers")
        pg.wait_for_timeout(600); shot(pg, "a16_admin_workers.png")
    safe(workers, "workers")

    clicktab(["Reports"], "a17_admin_reports.png")
    clicktab(["Users"], "a18_admin_users.png")
    clicktab(["Application Form", "Form Builder", "Forms"], "a19_admin_formbuilder.png")

    b.close()
print("Live screenshots done.")
