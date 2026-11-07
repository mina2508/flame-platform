# -*- coding: utf-8 -*-
"""
Build the FLAME feature walkthrough DOCUMENT (and best-effort PDF):
  FLAME_Walkthrough.docx
One section per feature: a short description, numbered STEPS, and the live
SCREENSHOT. Mirrors FLAME_Overview.pptx so the deck and the doc stay in sync.

Regenerate after recapturing screenshots:
    python screenshots/capture_live.py
    python make_walkthrough_doc.py
"""
import os
from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from PIL import Image as PImage

HERE = os.path.dirname(os.path.abspath(__file__))
SHOTS = os.path.join(HERE, "screenshots")

FLAME_DEEP = RGBColor(0xA7, 0x19, 0x14)
SKY = RGBColor(0x1C, 0x6E, 0x8E)
LEAF = RGBColor(0x1E, 0x6B, 0x4C)
INK = RGBColor(0x24, 0x1C, 0x1A)
MUTED = RGBColor(0x6B, 0x5E, 0x5A)

def shot(name):
    p = os.path.join(SHOTS, name)
    return p if os.path.exists(p) else None

# section, title, intro, steps[], screenshot  (identical content to the deck)
FEATURES = [
    ("Overview", "Welcome to FLAME",
     "A simple window into the FLAME educational missions. Visitors explore the public pages; the team signs in to log activity and manage data. The whole site supports English and French.",
     ["Open the website on any phone, tablet or computer.",
      "Visitors explore the public pages freely.",
      "The team signs in to log activity and manage data.",
      "Switch language any time (English / French)."],
     "a01_home.png"),

    ("For Visitors", "Apply to Join",
     "Anyone can apply to serve, directly from the home page. The application reaches the team instantly for review.",
     ["Click the Apply button.",
      "A simple form opens.",
      "Fill it in and submit.",
      "The team receives the application instantly for review."],
     "a02_apply_form.png"),

    ("For Visitors", "The Missions Story (Dashboard)",
     "A live, colourful summary of what is happening across the schools. It shares one source of truth with the Reports, so the two screens always agree.",
     ["Open the Dashboard.",
      "See the totals: tracked areas, active schools, complete, in progress, not started.",
      "Every number is read live from the logged forms.",
      "Scroll down to explore each activity area and school."],
     "a03_dashboard.png"),

    ("For Visitors", "Choose a Period (dates stay in sync)",
     "Pick a time window once. The Period menu and the From/To dates keep each other in sync automatically.",
     ["Pick a Period (Today, Last 7/30 Days, All Time).",
      "The From and To dates update to match instantly.",
      "Or type your own From/To — the Period switches to 'Custom Range'.",
      "The whole dashboard refreshes for that window."],
     "a04_period_sync.png"),

    ("For Visitors", "What Happened & What Didn't",
     "Open any school to see each activity area and whether it is complete, in progress, or not started. Status is derived automatically from the dates.",
     ["Scroll to the Detailed Story.",
      "Click a school to expand it.",
      "See each area: how many sessions were logged versus expected.",
      "Status is derived automatically — nothing is typed."],
     "a05_detailed_story.png"),

    ("For Visitors", "Explore the World Map",
     "See where the service reaches on an interactive map, filterable by country and city.",
     ["Open the Map page.",
      "Click a country to focus on it.",
      "Click a school pin to see its details.",
      "Use the filters to narrow the view."],
     "a06_map.png"),

    ("For Visitors", "Birthday Calendar",
     "Never miss a celebration, with one-tap contact copying.",
     ["Open the Birthdays page.",
      "Pick a month or day to see whose birthday it is.",
      "Tap a contact chip to copy the number.",
      "Search by name to find someone quickly."],
     "a07_birthdays.png"),

    ("For Visitors", "Curriculum & Formation Library",
     "Read the shared curriculum, values and formation materials.",
     ["Open the Curriculum page.",
      "Switch between Curriculum, Values and Formation.",
      "Open any document to read it.",
      "Materials are managed by the team in the admin area."],
     "a08_curriculum.png"),

    ("For Visitors", "Activities & News",
     "Follow the latest activities and published news from the service.",
     ["Open Activities to see recent events.",
      "Open News for published stories.",
      "News is written by the team and reviewed before publishing.",
      "Everything respects the chosen language."],
     "a09_activities.png"),

    ("For the Team", "Secure Sign-In",
     "The team signs in to manage everything safely. There are seven roles, each seeing only what it is allowed to.",
     ["Open the Login page.",
      "Enter your email and password.",
      "You only see what your role allows.",
      "Roles: admin, viewer, team member, resident, priest, principal, teacher."],
     "a11_login.png"),

    ("For the Team", "The Admin Home",
     "Everything the team manages, organised into simple tabs.",
     ["After signing in you land on the admin area.",
      "Use the tabs: Log a Form, Database, Missions, Reports, Users, Application Form.",
      "Each tab holds friendly, collapsible sections.",
      "Admin-only tabs are hidden from other roles."],
     "a12_admin_home.png"),

    ("For the Team", "Log a Form (the 8 activities)",
     "The single place to record what happened: morning assembly, classroom visitation, values, activity, formation, medical awareness, medical checkup, follow-up.",
     ["Open the Log a Form tab.",
      "Pick the form type and the school.",
      "Answer the short checklist and set the date.",
      "Saved logs feed the Dashboard and the Reports automatically."],
     "a13_admin_logform.png"),

    ("For the Team", "Create & Track Missions (admin)",
     "Plan a mission, pick schools and people, and track its status. Missions are admin-only to create and view.",
     ["Open the Missions tab (admin only).",
      "Add a title, dates, status and the schools involved.",
      "Edit any mission later.",
      "Its progress shows on the Dashboard's Missions summary."],
     "a14_admin_missions.png"),

    ("For the Team", "The Database (schools, people, workers)",
     "Manage the people and places behind the service in one organised tab.",
     ["Open the Database tab.",
      "Expand Schools to manage each school and assign roles.",
      "Manage People, and add Workers with a job description.",
      "Open the Curriculum, Values & Formation library here."],
     "a15_admin_database.png"),

    ("For the Team", "Workers & Role Scope",
     "Add workers with a free-text job description, and assign roles correctly by country and school.",
     ["In Database, open the Workers section.",
      "Add a worker — a school is required, plus a job description.",
      "Teachers and Workers attach to a school; residents and priests to a country.",
      "People already holding a role are highlighted when assigning."],
     "a16_admin_workers.png"),

    ("For the Team", "Reports",
     "Eleven report types with date-range totals, sharing the same logged data as the Dashboard.",
     ["Open the Reports tab.",
      "Choose a report (assembly, visitation, values, medical, etc.).",
      "Set the date range and scope.",
      "Review the per-school breakdown and totals."],
     "a17_admin_reports.png"),

    ("For the Team", "Manage Team Members",
     "Admins add team members and choose what each can do. Scope limits each person to their country or school.",
     ["Open the Users tab (admin only).",
      "Add a member and assign one or more roles.",
      "Roles control who edits, reviews, or manages forms.",
      "Scope limits each person to their country or school."],
     "a18_admin_users.png"),

    ("For the Team", "Design the Apply Form",
     "Decide what applicants are asked, with no developer needed.",
     ["Open the Application Form tab.",
      "Add fields: text, number, dropdown, toggle or rating.",
      "Reorder or deactivate fields.",
      "Changes appear on the public Apply form instantly."],
     "a19_admin_formbuilder.png"),

    ("For the Team", "Clear Feedback Everywhere",
     "Every action tells you what happened. Creating, editing and deleting all show a short confirmation message, and deletes ask first. Email fields are checked for a valid format, and the date picker opens right next to its field.",
     ["Add or edit anything — a green success message appears.",
      "If something goes wrong, a clear error message explains why.",
      "Deleting opens a tidy 'Are you sure?' confirmation.",
      "Email fields must be a valid address; the calendar opens beside its field."],
     "a15_admin_database.png"),
]

SECTION_COLOR = {"Overview": FLAME_DEEP, "For Visitors": SKY, "For the Team": LEAF}

doc = Document()
# Base styles
normal = doc.styles["Normal"].font
normal.name = "Segoe UI"; normal.size = Pt(11)

# Title page
t = doc.add_paragraph(); t.alignment = WD_ALIGN_PARAGRAPH.CENTER
logo = os.path.join(HERE, "client", "public", "flame-logo.png")
if os.path.exists(logo):
    try: doc.add_picture(logo, width=Inches(1.4)); doc.paragraphs[-1].alignment = WD_ALIGN_PARAGRAPH.CENTER
    except Exception: pass
h = doc.add_paragraph(); h.alignment = WD_ALIGN_PARAGRAPH.CENTER
r = h.add_run("FLAME Platform"); r.font.size = Pt(34); r.font.bold = True; r.font.color.rgb = FLAME_DEEP
s = doc.add_paragraph(); s.alignment = WD_ALIGN_PARAGRAPH.CENTER
rs = s.add_run("Feature Walkthrough — Steps & Screenshots"); rs.font.size = Pt(16); rs.font.color.rgb = MUTED
doc.add_paragraph()

current = None
num = 0
for section, title, intro, steps, img in FEATURES:
    if section != current:
        doc.add_page_break()
        hd = doc.add_paragraph(); r = hd.add_run(section.upper())
        r.font.size = Pt(20); r.font.bold = True; r.font.color.rgb = SECTION_COLOR.get(section, FLAME_DEEP)
        current = section
    num += 1
    ht = doc.add_heading(level=1)
    rr = ht.add_run(f"{num}. {title}"); rr.font.color.rgb = INK; rr.font.size = Pt(16)
    pi = doc.add_paragraph(); ri = pi.add_run(intro); ri.font.color.rgb = MUTED; ri.italic = True
    ps = doc.add_paragraph(); rs = ps.add_run("Steps"); rs.bold = True; rs.font.color.rgb = SECTION_COLOR.get(section, FLAME_DEEP)
    for st in steps:
        doc.add_paragraph(st, style="List Number")
    sp = shot(img)
    if sp:
        try:
            iw, ih = PImage.open(sp).size
            w = Inches(6.3)
            if ih / iw > 1.6:  # tall full-page shots — cap height
                w = Inches(3.6)
            doc.add_picture(sp, width=w)
            doc.paragraphs[-1].alignment = WD_ALIGN_PARAGRAPH.CENTER
            cap = doc.add_paragraph(); rc = cap.add_run(f"Screenshot — {title}")
            rc.font.size = Pt(9); rc.font.color.rgb = MUTED; cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
        except Exception as e:
            doc.add_paragraph(f"[screenshot missing: {img}]")

out = os.path.join(HERE, "FLAME_Walkthrough.docx")
doc.save(out)
print("Saved", out, "with", num, "feature sections")
