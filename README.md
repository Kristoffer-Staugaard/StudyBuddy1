# StudyBuddy

Personal study tracker + per-course AI tutor. Runs locally; course material never leaves your Mac (except the snippets sent to the Claude API from step 5 on). Design: [docs/DESIGN.md](docs/DESIGN.md).

## Run it

```bash
make setup   # once: Python venv, npm packages, database, imports semesters/2026-autumn.toml
make dev     # backend on :8000 + frontend on :5173, live reload (for working on the code)
```

Open http://localhost:5173. `make help` lists every command.

**Always on:** `make app-install` keeps StudyBuddy running in the background on http://localhost:8765: macOS starts it at login and again if it ever stops, so it's there whenever you open it (install it as an app from that address: Chrome ⋮ → Cast, save and share → Install page as app; Safari: File → Add to Dock). It runs the last build: after code changes, `make app-update`. `make app-status` shows whether it's running and its latest log lines (`data/logs/server.log`); `make app-uninstall` removes it. It uses the same database as `make dev`, on other ports.

**Getting around:** the sidebar has Overview (the start page), Tests, Practice, Library, Inbox and your courses, each with how far behind it is and a bar for how much of the past weeks is done; upload and the last backup are at the bottom. While you work on an exercise it shrinks to a rail of icons and course codes. On a phone the menu button (☰) opens it as a drawer. Every page starts with a trail back up, e.g. *Overview › DS820 Discrete Methods › Exercise sheet 4*. The app is dark only.

**Overview:** today's date and how far behind you are overall; the week's classes as a calendar (each with its slides or sheet, or the topic the teacher wrote; the week strip above it picks another week; on a phone one day at a time); and three cards: this week's sheets with when each is discussed in class, *Continue where you left off* (the exercise you worked on last and the next one to do on that sheet, plus others you've started), and tests and hand-ins (*+ Hand-in* adds one).

**Adding material:** drag PDFs or zip files anywhere onto the app (or click Upload). Zips are unpacked in the browser (nested zips too); only the PDFs inside are added, and other files are listed as skipped. Each PDF's course, week and type are guessed from its filename, the folders it sat in inside the zip, its first page, and the date the PDF was created; check them in the review table and click Add.

**Inbox:** course PDFs and zips you download (e.g. from itslearning) show up under **Inbox** in the sidebar (click it to fold the list open underneath), with a count in the tab title, as soon as you switch back to the StudyBuddy tab. Only PDFs that aren't in the library yet count, so downloading a whole itslearning folder again shows just the new files. *Add…* opens the same review as dragging the file in; *Dismiss*, or unticking a file in the review, means it won't be suggested again. Files that match no course are listed under "Other downloads". It looks at `~/Downloads` (files from the last 30 days); change with `STUDYBUDDY_INBOX_DIR` in `.env`, or set it empty to switch the Inbox off. The first time, macOS may ask whether Terminal may access Downloads: allow it.

**Timetable:** with your itslearning calendar link in `.env` (`STUDYBUDDY_ITSLEARNING_CALENDAR=…`, from itslearning → Calendar → … → Subscribe), the Overview shows the week's lectures, exercise classes and labs with time, room and the topic the teacher wrote; cancelled sessions are marked. Lectures link to their slides and exercise classes to their sheet (what the topic names, e.g. "Chapter 5" or "Exercise Set 2", otherwise that week's). The week strip picks other weeks; each course page lists its next three classes with their material, and the tutor's overview lists the coming week's classes. It's fetched at most once an hour (or with *Refresh*); past weeks are kept after itslearning drops them. Keep the link out of git and chats: anyone with it can read your calendar. Only starred courses are in the feed.

**Tracking progress:** every PDF of type *Exercise sheet* or *Graded assignment* becomes a sheet on its course page (click a course in the sidebar). Tick a sheet off as a whole, or split it into exercises with quick entry, e.g. `1-6, 7a-c, (8)`: ranges, lettered parts, and `(…)` for optional ones. Click an exercise to mark it done on your own / with hints / after seeing the solution, in progress or skipped (keys 1–3, i, s, n). Hand-ins without a PDF are added with **+ Hand-in**. Next to the sheets, a course page lists its next classes, newest lectures and readings, tests and practice sets (*+ New practice set* starts one for that course).

**Working on exercises:** click a sheet on its course page (or *Open in workspace* on an exercise). The exercise is on the left: cut out of the textbook when the sheet only points at the book, otherwise the sheet's PDF (*Sheet PDF* and *Other material* switch to any of the course's PDFs). The two sides scroll separately, so the exercise stays put while you write. On the right you answer each exercise as Notes (a document editor like Google Docs: headings, bold/italic/strikethrough, lists (numbered in any style: 1. 1) a. a) A. A) i., from the list button's menu or by typing e.g. `a) ` at the start of a line), checklists, quotes, code, tables, a *Symbols* menu with ¬ ∧ ∨ ⇒ ∀ ∃ ∈ …, and **∑ Equation** for maths you build visually: x^2 raises, / makes a fraction, buttons for logic and sets, algebra, matrices and Greek; **Enter** starts a new line for working something out step by step, and the lines are lined up at their = signs; click an equation to change it; no LaTeX needed), Photos (drop, paste ⌘V, or pick; iPhone HEIC works), Python (runs in the browser via Pyodide, loaded from cdn.jsdelivr.net the first time; numpy/matplotlib/sympy load automatically; `input()` reads from *Program input*) or, in R courses (DS803), R (runs in the browser via webR, served from this Mac out of `frontend/public/webr`, which `npm install` fills; packages used with `library(x)` or `x::` are fetched from repo.r-wasm.org once per session, e.g. glue, openintro; plots appear under the output). **⊞ Truth table** builds one in a panel next to the exercise: choose the rows and columns, type the headings (symbol buttons for ¬ ∧ ∨ ⇒ ⇔ …), click cells through T → F → empty (or type T/F), optionally fill the T/F pattern of the variable columns. With the cursor in a table, the table bar adds/removes rows and columns and offers *Edit as truth table*. Notes are stored as Markdown (what the tutor reads), so underline, colours and fonts aren't offered. Everything autosaves; starting work marks an exercise *in progress*, and marking it done keeps a snapshot of the answer.

**Textbook exercises:** when a sheet only points at the book ("Section 1.1: Exercise 13 a, c, e, g", labelled `1.1.13aceg`), the workspace's left side shows each exercise cut out of the textbook's page (with the parts to do and a link to the page), and an exercise's menu on the course page has *Show in book*. StudyBuddy links a sheet to its textbook when you split it, if the sheet cites the book; change it in the sheet's ⋯ menu → *Textbook…*. Labels like `2.1.11 (v8:7)` (exercise 7 in your edition) and `4.2 (sheet: 4.6)` (a typo on the sheet) are understood.

**Tests:** official tests on itslearning live under **Tests** in the sidebar, not on the course pages. *+ New test* takes the course, title, deadline, weight and the AI tutor's rule (hints only unless you change it). A test opens like a practice set: type or paste each question (*+ Question*) and work on it next to it. Click *✓ Mark test done* once you've handed it in. A test that isn't done by its deadline makes its course "behind" (shown as "1 test missed" on the course page), and the Overview lists every test that isn't done yet. On the Tests page each test gets your *Score* ("8 of 10") once it's done; *Graded so far* shows each course's average, weighted by each test's share of the grade when every scored test has one. The course page's Tests card shows the scores and the average too. *Skip* isn't offered; a test you'll never do can be deleted.

**Practice:** your own problems, outside the teachers' sheets (from a website, the AI tutor, or yourself), under **Practice** in the sidebar. *+ New practice set* takes a title and, optionally, a course (for filtering, and R instead of Python for DS803). A set holds numbered problems (*+ Problem*); each problem's text goes where a sheet's PDF would be: write or paste it with the same editor as notes, including equations, code blocks (coloured, indentation kept; start one with the `</>` button or by typing ```` ```python ```` and a space) and screenshots (paste with ⌘V, drop, or *🖼 Picture*). Your answer works as for any exercise. Give a set tags (comma-separated, e.g. `induction, proofs`; tags you already use are one click away), and filter the Practice page by course and by topic. Sets the AI tutor makes (Claude Desktop: + → StudyBuddy → *Practice a topic*) are tagged and marked "made by the tutor". Practice never counts towards progress or "behind"; the Practice page shows how many problems of each set are done.

**Library:** past exams are pinned at the top (with the courses that have none yet), then what's coming up (published ahead), this week and last week; older weeks are behind *Show weeks …*. Material added since your last visit is marked NEW (a visit lasts while you come back within half an hour). Course downloads not added yet show as a strip with *Review and add* (all through the upload review) and *Dismiss*. Filter by course and kind; *Edit* on a row moves, renames or deletes a PDF.

**Notes:** under **Notes** in the sidebar, each course's topics in the order they came up, with the lectures and textbook sections they come from and how many of their exercises you've done. The tutor writes them in Claude Desktop (*Make notes for new lectures*; a second, new chat runs *Check new notes*); the page says which lectures have no notes yet and how many blocks are waiting for a check. A topic shows its concepts with the pages each comes from (click to open the slide) and how it was checked: *✓ Checked* (a second chat re-read the page; for logic also StudyBuddy's own truth table), *Waiting for a check*, *Failed a check* (with what's wrong). Checked blocks are *New, not approved yet* until you click **Approve**, or **Approve all** once you've read the whole topic. Add your own notes with *+ Your note*; editing any block makes it yours, and the tutor never changes it again. *Edit topic* renames, summarises or deletes a topic. A topic's **Cheat sheet** view groups its rows by section (*Does not hold* last): name, rule, what it lets you do, and what it was checked against (✓ and the page, or *Waiting for a check*, *Failed a check*); *+ Add a row you've proved yourself* adds your own (StudyBuddy checks its logic by truth table). **DS820 cheat sheet** on the Notes page shows every topic's rows; **Print** gives black on white without the app around it. Rows that aren't checked yet or failed are never printed, and with *Only print approved rows* (on by default) neither are rows you haven't approved. On the exercise screen, the **Notes** tab (next to Sheet PDF) shows the topic the exercise belongs to by its textbook section ("1.3.19 is from §1.3 → Logical equivalences"), or else the notes from that week's lectures, in a compact form with the cheat-sheet rows folded underneath, plus a search across the course's notes; blocks that failed a check aren't shown there, and for graded work with no AI help the tab shows no notes. The Notes page's search box finds blocks in all of a course's notes and opens them on their topic.

**Search:** the Library's search box finds pages in all your PDFs (handwritten pages have no text and can't be found).

**AI tutor (Claude Desktop, uses your Claude plan, no API key):** run `make mcp-install` once, then quit and reopen Claude Desktop. In any chat Claude can now use StudyBuddy's tools: see where you stand, read your sheets, slides and textbook pages (handwritten pages as images), search the material, read your saved answers and photos, mark exercises done and split new sheets. It can also make practice sets for you ("give me 5 induction problems for DS820"): they appear on the Practice page with their equations and code, and it can check your answers afterwards. It also writes your **notes** (see Notes below): *Make notes for new lectures* turns lectures without notes into topic notes and cheat-sheet rows that cite their pages, and *Check new notes*, run in a new chat, re-reads those pages and checks every block; StudyBuddy verifies logic laws itself by truth table and refuses notes that fail, and the tutor can never change a note you wrote or edited. Start from the "+" menu → StudyBuddy prompts (*Study session*, *Help with an exercise*, *Check my work*, *Practice a topic*, *Make notes for new lectures*, *Check new notes*), or just ask. After updating StudyBuddy, quit and reopen Claude Desktop so it picks up new tools. Graded items marked *hints only* / *no AI* are enforced in what the tools return. Links point at the always-on app, http://localhost:8765 (set `STUDYBUDDY_APP_URL` in `.env` to change it).

**Backups:** once a day (when the app or the tutor starts, and hourly while they run) StudyBuddy zips the database (progress, notes, code), your answer photos and the screenshots in your practice problems into *iCloud Drive/StudyBuddy Backups* and keeps the newest 30; course PDFs are kept there as one up-to-date copy. A backup is also made before every database update. The dashboard's last line shows when the last one was made (amber if they stop). `make backup` makes one now; `make restore` lists them and `make restore BACKUP=2026-10-06` restores one (with the app and Claude Desktop closed; your current data is moved to `data/before-restore-…`, not deleted). Change the folder with `STUDYBUDDY_BACKUP_DIR` in `.env`.

**Teach the guesser:** if PDFs from a course rarely mention its code, add the names they do mention (Danish course name, textbook, sibling course codes) to `aliases` for that course in the semester file and re-run `make import-semester`. Filter the library by a course first and files without a course code default to that course.

**Time travel** (for testing date logic): add `?today=YYYY-MM-DD` to the URL, e.g. `http://localhost:5173/?today=2026-10-14` shows fall break.

## Layout

```
backend/studybuddy/   FastAPI app (Python)
  main.py             app entry; serves the API under /api (and the built frontend)
  api.py              semester endpoints
  materials.py        upload → review → library endpoints (list, view, edit, delete)
  backups.py          daily backups (database + photos zipped, PDFs copied) and the dashboard's status
  restore.py          `make restore`: list or restore a backup
  inbox.py            the Inbox: new course PDFs/zips in Downloads (fingerprints vs. the library)
  timetable.py        class timetable from the itslearning calendar feed (iCal)
  guess.py            guesses course/week/type for an uploaded PDF (pure functions, unit-tested)
  pdf.py              reads PDFs (page count, first-page text) with PyMuPDF
  storage.py          where files live: data/staging → data/files/<semester>/<course>/<week>/
  sheets.py           sheets, exercises, deadlines and the progress endpoint
  answers.py          your answers: autosaved notes/code, photos, earlier versions
  pages.py            full-text search over every PDF page (SQLite FTS5)
  mcp_server.py       the tutor's tools for Claude Desktop (MCP)
  notes.py            notes: topics, blocks, their sources and checks (rules enforced here)
  truth_table.py      checks propositional-logic claims (≡, ≢) by truth table
  books.py            find textbook sections/exercises (PDF table of contents, or chapter-numbered exercises) and cut them out of the page
  book_exercises.py   sheet exercises that live in the textbook: labels → book pages → images
  images.py           photos → upright JPEG ≤ 2000 px (HEIC supported)
  progress.py         how far behind you are (pure functions, unit-tested)
  exercise_spec.py    quick entry parser: "1-6, 7a-c, (8)"
  models.py           database tables (SQLAlchemy)
  schemas.py          JSON shapes the API sends and receives (Pydantic)
  weeks.py            semester calendar logic (pure functions, unit-tested)
  import_semester.py  imports a semester TOML file
backend/migrations/   database schema history (Alembic)
backend/tests/        pytest
frontend/src/         React + TypeScript (Vite, TanStack Query, Tailwind)
  workspace/          answer editor (CodeMirror), math preview (KaTeX), photos, Python worker (Pyodide)
semesters/            one TOML file per semester
data/                 database + uploaded files (git-ignored, back this up)
```

## New semester

1. Copy `semesters/2026-autumn.toml` to e.g. `semesters/2027-spring.toml`.
2. Change slug, name, dates, break weeks (Mondays) and courses.
3. `make import-semester FILE=semesters/2027-spring.toml`

Once its start date is the nearest upcoming one, it becomes the default view. Old semesters stay available in the switcher.
