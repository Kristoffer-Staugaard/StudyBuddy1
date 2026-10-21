# StudyBuddy — design

Personal, local-only study app: tracks how far behind/ahead you are on exercise sheets per course, and gives each course an AI tutor that knows the course material and your progress. Single user, no login, runs on your Mac.

Approved 2026-10-05 (ISO week 41). This document is the reference for every build step; update it when a decision changes.

---

## 1. Product decisions

### Progress
- Exercise status: `not_started | in_progress | done | skipped`. **Skipped** is a deliberate triage decision and removes the exercise from "behind".
- Optional confidence when done: `solo | hints | solution` — feeds exam revision later.
- Exercises have an effort size `S | M | L` (weights 1/2/4, default M, AI suggests one at upload).
- A sheet assigned to week *W* is "expected" once week *W* is over. Unfinished expected work = behind.
- States per course: **Behind** (expected work left) · **On track** · **Ahead of week** (current week's sheets also done).
- Shown as "≈ 1.5 weeks behind" (behind effort ÷ average effort per sheet in that course). Overall = ECTS-weighted.
- Optional per-course `behind_rule` (e.g. sheet must be ready before the exercise class weekday).
- Break weeks don't count.

### Deadlines (graded work)
- Generalised "graded sheet": hand-ins, quizzes, e-tests, project milestones. Has `due_at`, `weight_pct`, `ai_policy`.
- `ai_policy`: `full | hints_only | no_ai`. While a graded item is open, its problems are injected into **every** tutor prompt for that course as protected problems, so the guard can't be bypassed from another chat.
- A quiz/e-test without a PDF is a graded sheet with zero exercises (a dated checkbox).

### Tutor
- Explicit actions: **Hint** (escalating: nudge → key idea → outline) · **Check my work** · **Explain concept** · **Show solution** (absent for protected items) · free chat.
- Check my work: higher reasoning effort; solve independently first, compare step by step, name the weakest step before a verdict. Uses the official solution sheet when uploaded.
- Answers in the language you write in, keeps the course's terminology.
- Cites slides via the API citations feature → clickable chips that jump the PDF viewer.
- Attempts can be typed (Markdown + LaTeX), code (+ run output), or a **photo of handwritten work**.

### Material kinds
`lecture | sheet | solution | assignment | past_exam | reading | other` (`reading` = textbook chapters, section excerpts, books)

### Guessing where an upload belongs
Clues, most specific first: filename → PDF text → folders inside a zip (deepest first) → other PDFs from the same zip. Course: code, name or any of the course's `aliases` (semester file). Week: week markers in names ("uge 37" = calendar week, "week 3" = teaching week when ambiguous); for sheets a week in the page header, then written dates, the PDF's creation date, the sheet number; for lectures written dates and the creation date come first, since lecture text often mentions other weeks. Tested against the real autumn-2026 material: course 59/61, type 59/61, week 52/61 right before review.

### As built (step 3)
- Every library PDF of kind `sheet`/`assignment` gets a sheet automatically (kept in sync on edit; retyping a PDF that has tracked exercises is refused). Sheets without a PDF (quizzes, book exercises) are created on the course page.
- An unsplit sheet counts as one exercise of the course's average sheet size; split sheets count their exercises.
- Weeks behind = unfinished effort from past weeks ÷ average effort per week with sheets (so two sheets a week, as in DS803, is one week of work).
- "Mark all done" leaves already-done exercises (and their confidence) alone; skipped stay skipped.
- Every status change is logged in `status_event` for pace/burndown charts later.

### As built (step 4: workspace)
- One living `answer` per exercise (notes_md, code, last run output), autosaved 0.8 s after typing and on exercise switch / page close; `answer_revision` snapshots at most every 10 min of editing plus one when marked done (restore UI: later); `answer_photo` rows with JPEGs under `data/answers/<exercise>/` (orphaned files are removed at startup).
- Saving work or adding a photo to a not-started exercise marks it in progress.
- Python runs in a Web Worker with Pyodide 314.0.7 from jsDelivr (needs internet the first time, then browser-cached). Fresh globals per run (`__name__ == "__main__"`), stdin from a text box, matplotlib figures returned as PNGs, Stop = terminate the worker.
- Not yet: R (phase 2), multi-file programs, restoring old versions in the UI.

### As built (steps 5–6, changed plan: MCP instead of the Claude API)
The Claude API is billed separately from Claude Pro, so the tutor runs in **Claude Desktop** via an MCP server instead (`studybuddy.mcp_server`, stdio, installed with `make mcp-install`). No API key, no per-token cost; Pro's usage limits apply.
- Step 5 became local full-text search: every PDF page's text in an FTS5 table (`page_text`), indexed on upload and at startup; pages with < 40 characters (handwriting, scans) are sent to Claude as images instead.
- Tools: overview, list_sheets, get_sheet, list_material, search_material, read_pages (text, images for handwriting), find_in_book (textbook exercise/section by number: Rosen and Nicholson via the PDF's table of contents, OpenIntro by chapter numbering), get_my_work (notes, code + output, photos), update_exercise, add_exercises.
- Textbooks: DS820 Rosen 8th ed. (the course uses the 9th; sheets give 8th-ed. numbers as "(v8:N)", carried into those exercise labels; all other numbers verified identical), DS827 Nicholson, DS803 OpenIntro 4th ed. (PDF page = printed page), DS830 Practical Programming (Python 3.6). Prompts: study session, help with an exercise, check my work. Tutoring rules live in the server instructions.
- Hand-in guard: graded items carry their rule in every tool result; `no_ai` items' PDFs are withheld entirely. Softer than an app-enforced guard (it's instructions to Claude), but the data for `no_ai` items never reaches it.
- The in-app API tutor (original step 6) stays an optional upgrade.

### Downloads Inbox and itslearning deadlines (approved 2026-10-05)
There is no itslearning API for students, so the user still clicks Download; StudyBuddy picks it up from there.
- **Inbox:** PDFs and zips at the top level of `~/Downloads` (`STUDYBUDDY_INBOX_DIR`), modified in the last 30 days, that contain PDFs not yet in the library. No background process: the web app asks `GET /api/semesters/{slug}/inbox` on tab focus and once a minute, and the backend lists the folder and only reads files that are new or changed. Results are saved in the `inbox_file` table (survives restarts, and the MCP server reads it without touching Downloads).
  - "New" = a PDF whose SHA-256 is neither in the library nor in `inbox_ignored`. A zip is fingerprinted per PDF inside, so re-downloading a whole itslearning folder only shows the PDFs that weren't there last time.
  - Dismissing an item, or unticking a PDF in the review table and adding the rest, puts those fingerprints in `inbox_ignored`.
  - Add hands the file to the existing upload flow (the browser fetches it from the backend), so zips, guessing and review work as for a drag and drop. Originals stay in Downloads.
  - Items whose PDFs match no course go under "Other downloads", collapsed.
  - The tutor's overview lists waiting items.
- **Timetable instead (approved 2026-10-05):** `timetable.py` syncs the feed into `class_session` (by UID, at most hourly, `feed_sync` keeps the status; sessions that fell out of the feed's ~2-week look-back are kept; deleted ones inside the feed's range are removed). Dashboard "This week" (‹ › weeks, next class, cancelled marked). Step 2 (built): links (topic names "Chapter N" / "Set N" → that material/sheet in any week, else the same week's lecture PDFs / exercise sheets), course page "Next class", tutor overview lists the next 7 days (syncs itself, so it works with the web app closed).
- **Result 2026-10-05: dropped.** The SDU feed holds only the timetable (lectures, team lessons, labs, with room, teacher and the session's topic) and no task or test deadlines, so there's nothing to import as deadlines. Deadlines stay manual (+ Add deadline). The plan below is kept for reference.
- **itslearning calendar → deadlines:** the private subscription link goes in `.env` (`STUDYBUDDY_ITSLEARNING_CALENDAR`), never in chat or git. It isn't documented whether the feed holds task deadlines, so the rules are written after looking at the real feed. Events are synced by their UID: new ones become graded sheets (`source = "itslearning"`), changed ones are updated (status, AI policy and exercises untouched), removed ones are flagged rather than deleted. A deadline added by hand on the same course and day is linked instead of duplicated. Default AI policy: tests/quizzes/exams → no AI, hand-ins → hints only.

### Textbook exercises (approved and built 2026-10-06)
Sheets that only point at the book get `sheet.book_id`; their exercise labels are read as book references (`1.1.13aceg`, `1.5.52*`, `2.1.11 (v8:7)`, `3.24`, `4.2 (sheet: 4.6)`). `book_exercises.py` finds each one (`books.py`: TOC sections for Rosen/Nicholson, chapter numbering for OpenIntro) and stores where it is on `exercise.book_ref` (redone when the label or `VERSION` changes); `books.clip_exercise` cuts the area from the exercise's line to the next one as PNG pieces. Images, not text: PDF text loses the math. Pages are read in bands (full-width lines split the page, two columns inside a band), since Rosen mixes layouts on one page; OpenIntro-style books are single-column and stop at bold numbered lines (exercise numbers, headings), not at numbers in tables. Shown in the workspace above the answer, as a dialog from the course page, and as book pages in the tutor's `get_sheet`. A sheet is linked on its first split if a label is found in a course reading and the sheet cites it ("Section 1.1", or the exercise's title); else chosen in the sheet menu.
- **Migrations:** `migrations/env.py` turns foreign keys off while migrating (a batch rebuild of `sheet` once cascade-deleted every exercise and answer; restored from a copy), checks references after, and `tests/test_migrations.py` guards it. Copy `data/studybuddy.db` before migrating real data.

### Truth table editor (approved and built 2026-10-06)
The user asked for no formula parsing: they choose rows and columns, type the headings and click every value; only the variable columns' T/F pattern can be filled for them. Tables are saved as plain GFM Markdown tables in the notes (`workspace/truthTable.ts`: serialize, parse back, pattern), so the preview, the tutor and imported answers all use the same format; any table whose cells are all T/F/empty gets "Edit table" in the preview (react-markdown gives its offsets in the notes). No checking of values (no formulas); the tutor checks. It's a panel in the answer column (not a dialog) so the sheet and the From-the-book box stay visible; on phones it survives switching to the Sheet pane. Frontend unit tests via Vitest (`npm test`, part of `make test`).

### Notes as documents (approved and built 2026-10-06)
The user doesn't want to learn LaTeX. Notes are edited in TipTap (ProseMirror) like a Google Doc, with a toolbar and Unicode symbol row, and still stored as Markdown (`@tiptap/markdown`) so the tutor, revisions and older notes keep working. The user agreed to Markdown's formatting set: no underline, colours, fonts. `notesMarkdown.ts` holds the extensions plus `tidyMarkdown`, which undoes the writer's `&lt;`/`&gt;`/`&amp;` escaping wherever that can't change the meaning (an HTML-tag shape after "<", ">" first on a line, entities, code). Checked against all 35 real notes: same meaning after open+save, none with codes left. The editor only saves when the Markdown actually changes (opening a note must not mark an untouched exercise in progress; the trailing-node plugin edits the document on open). Tables are edited in place (table bar); "Edit as truth table" opens the truth table panel for a T/F table. Step 2 (built): equations via `@tiptap/extension-mathematics` (KaTeX 0.18 for display) edited in MathLive (`EquationEditor.tsx`, loaded on first use; fonts bundled, no sounds, no on-screen keyboard: our own button groups for logic & sets, algebra, matrices with add/remove row/column, Greek). Stored as `$…$` / `$$…$$`; no typing-to-maths input rules, and `$…$` is only read as an equation by pandoc's rule (no space inside, no digit after), so dollar amounts stay text. Multi-line equations (step 3, built): one MathLive box per line; Enter splits the line at the cursor (only when the cursor is at the line's top level, i.e. the two halves' LaTeX add up to the line; otherwise an empty line follows), Backspace at a line's start joins it onto the line above, arrows carry on across lines (`move-out`). The lines are saved as one `$$\begin{aligned}…\end{aligned}$$` with `&` before each line's first top-level relation (`equationLines.ts`; a matrix's own `&`/`\\` are inside `\begin…\end` and don't count), and split back into lines when reopened. Several lines are always "on its own line". New lines are focused with the browser's own focus (the box uses `delegatesFocus`): MathLive's `focus()` moves the keyboard 60 ms later, and keys typed meanwhile went into the old line. New equations and truth tables go at the end until the text has been clicked (the cursor is moved there in its own step: the maths commands insert at the cursor from before their chain).

### R in the browser (approved and built 2026-10-06)
R courses (`editors` includes "r": DS803) get an R tab instead of Python: webR 0.6 (R 4.6 in WebAssembly), served from this Mac (`scripts/copy-webr.mjs` copies it from node_modules into `public/webr` after `npm install`; git-ignored). `useR.ts` mirrors `usePython` (same `CodePanel`): `captureR` with autoprint, conditions shown as "Warning:"/"Error:", plots via captureGraphics as PNGs, packages from `library()`/`x::` installed from repo.r-wasm.org once per session (glue and openintro verified), Stop = close R (the PostMessage channel can't interrupt). Answers store `code_language` ("r"); the tutor sees ```r. Gotcha: Vite's dev server sends `.gz` files with `Content-Encoding: gzip`, so the browser unpacked webR's lazily loaded files before webR did and anything needing fonts (every plot) failed with a nameless error; a small Vite middleware serves `/webr/**/*.gz` as stored (FastAPI doesn't add that header). The six DS803 answers imported as ```r blocks in Notes were moved into the R tab (notes keep a pointer line); exercises with code open on the code tab.

### Daily backups (approved and built 2026-10-06)
Nothing backed StudyBuddy up (no Time Machine). `backups.py`: one zip a day in iCloud Drive/StudyBuddy Backups (`STUDYBUDDY_BACKUP_DIR`): the database via SQLite's backup API (consistent mid-write) plus answer photos; course PDFs mirrored once (re-downloadable, never deleted from the mirror); newest 30 kept. Made when the web app or the MCP server starts and hourly while running if the newest is ≥24 h old (file lock: one process at a time), and before every migration (`migrations/env.py`; the version check must end its transaction or the foreign-keys pragma is ignored). `restore.py` / `make restore` refuses while `lsof` shows the database open, moves the current data to `data/before-restore-…`, copies missing PDFs back. Dashboard line from `GET /api/backup`, amber when stale (>2 days) or failing. Tests run with backups off; the migration tests give alembic its own backup folder.

### Practice sets and tests (approved 2026-10-06; step 1 built)
The user wants a place for work no teacher handed out: practice from the web or the tutor, and itslearning tests. Answers: problems come typed/pasted (code formatted as code) or as screenshots; practice in one place, a course optional; sets of problems; tests are NOT practice: their own Tests tab, they count towards "behind" once past their deadline and show on the dashboard while not done; tests start as hints-only for the tutor; the tutor may create practice sets and check them. Teacher hand-ins with a PDF stay in their week (assumed, user said "yes" to the plan).
Step 1 (built): a practice set is a `sheet` of kind `practice` (so workspace, answers, history and tutor reading are shared), `course_id` nullable for it only (migration 0010 rebuilt `sheet` with FKs off; row counts checked before/after on real data), `week_start` = the week it was made (unused). Each exercise has `prompt_md` (the problem, Markdown like notes) and `problem_image` rows (data/problems/<exercise>/…jpg, served at /api/problem-images/<id>, referenced as `![](…)` in the text, backed up and restored with answers/, orphans removed at startup). Practice is excluded from progress, course pages and the tutor's list_sheets; `POST /sheets` refuses kind practice (`/practice-sets` makes them, numbering problems 1, 2, … never reusing a number). Workspace: the problem pane replaces the PDF (autosaves 600 ms after typing, flushes on switch/leave), "+ Problem", delete problem/set, rename / change course; no course → Python. The editor gained lowlight code highlighting (python, r only, to keep the download small; unlabelled blocks are auto-detected between them) for notes too, and optional images (paste/drop/pick) for problems; a pasted screenshot in the problem is marked handled so the answer's ⌘V-photo handler skips it. "Are you sure?" questions use StudyBuddy's own dialog (`components/Confirm.tsx`, `useConfirm()`), not `window.confirm`: the Claude app's browser pane answers that "no" without showing it, so "Delete set" (and deleting photos, sheets, PDFs, discarding equation/table changes) silently did nothing there. Step 2 (built): a test is a `sheet` of kind `test` (no migration: `kind` is free text): course required, `due_at` required (its week = the deadline's week, kept in step when the deadline moves), AI rule default hints-only, created with question "1"; questions use `prompt_md`/problem images like practice. `GRADED_KINDS = ("graded", "test")` is what the tutor's AI rules check. Tests are off course pages and the course's `list_sheets` shows them as "TEST due …". Progress: `tests` (by deadline) next to `deadlines` (hand-ins only now); a test whose deadline has passed (with `?today=`: before that day) and isn't done or skipped sets its course's state to "behind" and `tests_overdue`; weeks behind stays an exercise-effort measure. Tests page (To do / Done, "Mark done"), dashboard "Tests not done" (only when there are any) and a banner note, course card "· N tests missed". A graded item without a PDF can become a test (DS820 Mandatory Test 1 was moved, keeping "no AI"). The tutor's overview lists tests not done with their AI rule; a no-AI test's question text is never shown to it. Step 3 (built): tutor tools `create_practice_set(title, problems, course?)`, `add_practice_problems(sheet_id, problems)` (practice sets only; never tests or teachers' sheets) and `list_practice_sets(course?)`, plus a *Practice a topic* prompt and a paragraph in the server instructions (look at the material first, easy to hard, no solutions, never practice that answers a test). Problem texts go through `practice.editor_markdown`: `\(…\)` → `$…$`, `\[…\]` and `$$…$$` → a `$$` paragraph of its own (the editor reads display math only as its own block), code untouched; a frontend test checks that output opens as equations. `get_my_work` also returns the screenshots in a problem's text as images (not for no-AI tests).

### Practice that builds understanding (agreed 2026-10-09; steps 1–2 built)
The user is struggling in DS820: almost every exercise on sheets 1–4 is "done with hints", and what goes wrong is that *the lecture doesn't make sense* (their answer). So practice must build understanding before problems, give feedback inside StudyBuddy, and remember what went wrong. Answers: full step-by-step solutions may be revealed in the app (practice only, never tests or graded work); answers are typed. Steps: 1 the ladder + hidden help, 2 instant checks of typed answers (truth tables; quantifiers over small finite domains), 3 "How did it go?" (got it / needed a hint / didn't get it), problems coming back after 1, 3 and 7 days, weak spots per topic, 4 a mistake log (the tutor names the misconception when checking; later sets target it).
Step 1 (built): the tutor's problems climb a ladder (`Rung`: understand → example (worked; explain each step) → gaps → own → exam). Migration 0013 adds `problem_help` (1:1 with exercise): rung, notes topic, hints, steps, answer, sources, check status/note, truth table, and how far you revealed (hints_shown, steps_shown, answer_shown). Rules in `practice.py` (`ProblemIn`, `add_tutor_problems`, all or nothing): steps or an answer required; sources required when the set has a course (pages checked like notes); help whose propositional logic fails the truth table is refused; any change resets the check. API: `GET /exercises/{id}/help` returns only what's revealed (the rest never leaves the server); `POST …/help/reveal {hint|step|answer}`; failed help is hidden (409 on reveal). `ExerciseOut.rung`. MCP: `create_practice_set`/`add_practice_problems` take problem objects, new `revise_practice_problem` and `record_practice_check`; `get_sheet`/`get_my_work` show all help and how much was revealed; prompt *Practice a topic* builds the ladder (6–8 problems, aimed at what the user found hard); new prompt *Check practice* (new chat: solve first, re-read pages). Workspace: a tutor problem is shown read-only with its step on the ladder and what it asks; under it a *Stuck?* panel (Show a hint (1 of 2) → Next step → Show the answer, check line, Builds on: notes topic + pages). Your own problems are unchanged.
Step 2 (built): **answer boxes** (`problem_help.answer_boxes`/`box_results`, migration 0014, columns added in place): a box per part with a definite answer, kind truth | formula | number | choice; the right answer never leaves the server (`AnswerBoxOut` has no answer), `POST /exercises/{id}/help/boxes/{i} {value}` → right | wrong | inward | unreadable + message (unreadable doesn't count as a try); hidden with the rest of the help when it failed its check. Formulas are judged by meaning in `formula_check.py`: a parser for the course's predicate logic (∀x ∈ S : … reaches right; Rosen's ∀x P(x) covers what follows; ∃!; chains a < b < c; ≠ ≥ ≤ > as ¬=, ¬<; sides of = sorted; nm = n·m when both are bound; domains not compared), inner statements become predicates of their bound variables (x = y is real equality), and two formulas mean the same when no world of 1–4 things tells them apart (all worlds while ≤ 2^10 of a size, else 300 random, seeded). It knows no arithmetic, so inner statements must be written as the problem does. `negation_inward` boxes also require no ¬ in front of a quantifier or bracket ("inward": it means the same, but move the ¬ in). The tutor gives boxes in `ProblemIn.answer_boxes` (validated: formulas must parse, truth is true/false, choice answer among the options) and adds them to older problems with `revise_practice_problem`; `get_sheet`/`get_my_work` show each box's answer and the user's latest entry and tries. Workspace: *Check your answers* above *Stuck?*: True/False and option buttons check on click, a number field, and a one-line MathLive formula field with logic symbol buttons (focus moved at once, or keys typed straight after a button were lost), Enter or Check.

Practice per sheet (built 2026-10-09, the user asked): prompt *Practice a sheet* (course, sheet) makes one ladder set per topic the sheet covers, titled “Sheet N: <topic>”, aimed at the exercises the user found hard, new problems only, skipping topics that already have a set. Tool `sheet_topics(sheet_id)` (`notes.sheet_topics`): exercises grouped by notes topic via their textbook section (or a block naming them); otherwise the topics from the sheet's week's lectures, labelled as a guess to verify by reading the exercise; otherwise "no notes topic yet (section …)". Refuses no-AI graded work. Both practice prompts share the ladder instructions (`_LADDER`, `_AFTER`).

Practice around videos (built 2026-10-09, after the user's feedback that the practice tool wasn't working: they often don't understand what an exercise asks; 'The idea' texts did nothing; fill-in-the-gaps was confusing; true/false and multiple choice felt too easy). The user asked for videos from the YouTube series *Discrete Math I* (80 videos, numbered by Rosen's sections) instead. Migration 0015: `video` (course, youtube_id, series, number, title, section parsed from "1.5.1", cached `transcript` [[seconds, text]] merged into ~20 s pieces), `sheet.videos` (a practice set's watch-first list), `problem_help.asking_md`, `.video` {video, at}, `.prepares_for` (sheet exercise ids; not tests or graded work that isn't full help). `studybuddy/videos.py`: `python -m studybuddy.videos DS820 "Discrete Math I" list.json` imports a series ([youtube_id, title] in playlist order; DS820's 80 imported); transcripts via youtube-transcript-api, fetched once when the tutor reads them. New ladder for new problems: video (like a video's example, needs video_id + video_at) → own ("Like the sheet", with prepares_for) → exam; understand/example/gaps stay for older problems only. `asking` ("What is this asking?": plain words, symbols, shape of a finished answer, never the solution) is required. New answer boxes are formula or number only. MCP: `find_videos(course, sections)`, `video_transcript(video_id)` ([m:ss] lines), `set_watch_first`, `create_practice_set(videos=…)`; prompts rewritten (no 'The idea' texts, no gaps, no true/false). Workspace: *Watch first* at the top of a practice set (YouTube's privacy-enhanced player, youtube-nocookie.com; one player per set via `VideoPlayerProvider`), under each problem *What is this asking?* (toggle), *▶ Watch this part: 1.5.1 … at 1:49* (plays from that second) and *Gets you ready for 1.5.19ab · Exercise sheet 3* (links to the exercise).

Videos in notes (asked 2026-10-20: videos on every topic and concept, linked to the lectures; short videos preferred, full lectures only where nothing short exists; DS830 skipped for now; Claude researches the series). Migration 0022: `topic.videos` (videos picked for a topic besides those on its sections, for series without sections) and `note_block.video` {video, at, check, note} (the second a video shows a concept). A topic shows the course's videos on its textbook sections by itself (`notes.topic_videos`), in series order; `video.section` can now be given on import ([youtube_id, title, section]) for series whose titles don't name it. Tools `set_note_video` (concepts only, transcript must have been read, the second must lie inside it; only the link changes, so also on the user's blocks), `set_topic_videos`, `record_video_check`; prompt "Add videos to notes" (course); "Check new notes" also checks waiting video moments, and the background check stage counts them. App: topic page *Videos* list with the player (`VideoList`, shared with practice's *Watch first*), *▶ Watch this part: … at 1:35* under a concept (*Not checked yet* until checked; a failed moment is hidden; without a player, e.g. the exercise screen's Notes tab, it opens YouTube at that second), "N videos" in each topic's meta line, and in the Notes page's lecture list *▶ topic · N videos* for the topics the lecture added to (links to #videos).
Transcripts in the background (2026-10-20, after YouTube blocked the address (`IpBlocked`) when the tutor read a course's transcripts in a row): the web app downloads missing transcripts itself, one a minute (`videos.start_fetching`, a thread like the backups; state shared through app_state "transcripts" so the dev server and the background app don't both ask); a block pauses it for an hour, other errors 10 min; a video without captions keeps `[]`. While blocked the tutor's video_transcript doesn't ask either. find_videos marks each video saved / not downloaded yet / no captions; "Add videos to notes" reads only saved ones and skips topics whose aren't; the Notes page shows "Video transcripts: x of y downloaded" (with the pause) until all are in. No Claude involved in the downloads.
Library (2026-10-21, the user asked): a lecture with videos gets *▶ N videos* in its Library row, opening a panel under the row (*Videos for this lecture* with the player, then links to the topics they come from); the videos are those of the topics the lecture added notes to (`GET /semesters/{slug}/lecture-videos`). No panel in the PDF viewer (not chosen).

### Redesign (designed and approved 2026-10-06; built 2026-10-06)
Designed in the Design artifact https://claude.ai/artifact/F9YA3FZNjykF88tjYBt5z3 (option B: left sidebar, blue-tinted dark, Geist). Decisions: dark only; "Dashboard" is now "Overview"; breadcrumbs on every page; Overview = week calendar (Mon–Fri time grid with each class's material, semester week strip as the week picker) + equal-height cards (this week's sheets with when they're discussed, continue where you left off, tests and hand-ins); course page with sheet cards + side column (next classes, lectures, tests, practice); exercise screen with a slim rail, the book exercise on the left by default, and independent scrolling (fixes the sheet and answer scrolling together); Tests get score + "what it covers"; Practice gets tags; Library gets "new since last visit", the inbox strip and pinned past exams (no grouping toggle; the user removed it, also the AI badge and a "lectures it builds on" picker on tests). Phones: drawer menu, one day at a time, Exercise/Answer switch.
Build steps: 1 frame (done: dark-only via `<html class="dark">` + `@custom-variant dark`, the zinc palette remapped to the blue-tinted greys in `@theme` so existing classes follow, Geist bundled with @fontsource, `Sidebar`/`Rail`/drawer in Layout, `Breadcrumbs`), 2 exercise screen (done: the workspace route fills the window (`h-dvh`, page never scrolls) and each side is its own `overscroll-contain` scroller, which fixed the sheet and answer scrolling together; shared header with breadcrumbs ending in the exercise and one sideways-scrolling row of exercise chips; left side opens on the book exercise when there is one (`BookView`), with Sheet PDF / Other material; sticky editor toolbar with a Symbols menu; phones switch Exercise / Answer), 3 Overview (done: `WeekCalendar` = week strip as picker (no teaching/exam date labels; user removed them and the 'teaching week' wording) + Mon–Fri time grid, 34 px/hour, 08–18 widened to fit, blocks tinted with the course colour, past dimmed, now line, next outlined, links shortened ('Sheet 8'); phones get day tabs. Cards with equal heights: this week's sheets (discussed = timetable sessions linking the sheet), Continue where you left off (`GET /semesters/{slug}/recent-work`: last answer saved, the next open exercise on that sheet, in-progress others), tests and hand-ins. Course cards, the old week list strip and the deadline list were removed), 4 course page (done: header with code · ECTS · language, Library / + Sheet / + Hand-in, status line with a course-coloured bar; two columns that wrap into one without breakpoints (`flex-[999_1_520px]` + `flex-[1_1_260px]`). Left: hand-ins, to catch up (oldest first), this week, coming up, and done collapsed to one line ('3 sheets from weeks 37–38 are done' + Show); sheet cards show the title without '(week …, part …)', meta = week · part · textbook short name · when it's discussed in class, PDF / Work on this → / ⋯, a course-coloured bar with x/y done, and mono exercise chips (done solid → hints half → solution outline, in progress amber, optional dashed, skipped struck through). Side column: next three classes this week and next (timetable, with material links), five newest lectures/readings up to next week, the course's tests, its practice sets with *+ New practice set* (`/practice?new=CODE` opens the form with the course picked). `ThisWeek.tsx`/`NextClass` removed), 5 Tests/Practice/Library (done: migration 0011 adds `sheet.score`/`score_max`/`covers` (graded work), `sheet.tags` (JSON, tidied by `practice.clean_tags`) and `made_by` ('me'/'tutor'), and `app_state` (key → JSON). Tests page: a card per test with *What it covers* (+ *Score* once done), *Graded so far* = per-course average weighted by `weight_pct` when every scored test has one (`progress/scores.ts`); no AI badge (the user removed it; the AI rule stays in the test's own header). Practice: Course and Topic filter pills, set cards with tags and 'made by the tutor', intro cards + an example card while there are none, `TagsInput` in the new-set form and the set header; the tutor's create_practice_set takes tags. Library: pinned past exams ('None yet for …'), Coming up, this week + last week, older weeks behind a button (with how many are new), NEW badges via `POST /library/visit` (a visit continues while you're back within 30 min; `new_since` = when the previous visit ended; nothing is new on the first visit), the inbox strip (course downloads only; *Dismiss* asks first and ignores them all), Delete moved into the row's Edit form). Later (2026-10-12, the user asked): *What it covers* removed everywhere, column dropped in migration 0016.

### Notes and cheat sheets (designed and approved 2026-10-07; being built)
Mockups: the Design artifact's "Notes and cheat sheets" row (B-Notes, B-Topic, B-Topic-Cheat, B-Workspace-Notes), with real DS820 content.
The user has stopped taking notes in class but wants each course's material quick to look up and easy to digest. Decisions:
- **By topic, not by lecture** (the user's call): a course has topics (e.g. DS820: Propositional logic, Logical equivalences, Predicates and quantifiers, Nested quantifiers, Proof methods, Mathematical induction, Sets, Functions, Cardinality), each tied to textbook sections (§1.3) and the lectures it came from. A lecture only gets a short index entry ("Lecture 8: added to Sets, Functions, Cardinality"). Topics are matched to exercises by textbook section, so the exercise screen shows the right topic, and a topic shows "Exercises: 4 of 4 done".
- **Content shape** (learned from the user's own notes; their look is not copied, the app's is used): concept blocks (plain-language explanation of 1–3 sentences, formula, tiny worked example, figure from a slide, links to the exercises; no "Watch out" lines: the user removed all 161 on 2026-10-08 and wants none in future notes); comparisons as tables, taxonomies as nested lists, questions as headings where it helps; intuition first. **Cheat sheet** per topic = sections of rows *law/name · rule · what it lets you do · checked against*, plus "Does not hold" with when the two sides differ, plus rows you add after proving them; the course cheat sheet is all topics' rows, printable. English only (also for Danish-taught courses); the lecture's notation (⇒, ⇔ in DS820, noting Rosen's → and ↔).
- **Made through Claude Desktop** (no API costs): "Make notes for new lectures" reads lectures without notes (handwritten DS820 pages as images) and adds to existing topics or creates new ones. It only ever adds: blocks the user edited are never rewritten, and its additions are marked new.
- **Fact-checking is essential** (the user: no false information in notes or cheat sheets): (1) every block must cite pages of the course material, refused otherwise; (2) a second check in a NEW Claude Desktop chat ("Check new notes") re-reads each cited page and records ✓ or "failed a check" with the reason; unchecked or failed blocks never reach the cheat sheet; (3) StudyBuddy verifies what it can compute itself, starting with truth tables for every logic law and "does not hold" claim (also the user's own notes); (4) the user approves new blocks ("New, not approved yet" → Approve); printing can be limited to approved rows. While drawing the mockups, the truth-table check caught a wrong claim (converse/inverse differ "whenever p and q differ", not only when p is false and q true).
- Labels in plain words (the user didn't understand "L2 · TT" or "Reviewed"): "✓ Checked against Lecture 2, p. 3", "New, not approved yet · Approve", "Failed a check", "Exercises: 9 of 9 done".
- Build steps: 1 data + tutor tools + truth-table checker (done: migration 0012 adds `topic` (course, title, summary, textbook `sections`, sort, edited_by_user), `note_block` (kind concept|cheat, heading, body_md, rule_md, section, `sources` [{material_id, pages}], exercise_ids, made_by tutor|me, from_material, check_status unchecked|checked|failed + check_note, truth_table ok|wrong + note, approved_at, edited_by_user, sort) and `lecture_notes` (material, summary). `notes.py` enforces the rules (pages must exist and belong to the course; all-or-nothing adds; a block failing the truth table is refused; the tutor can't change what the user wrote or edited; a check needs a note). `truth_table.py` reads symbols or LaTeX, Rosen's precedence, skips anything ambiguous (⇒ chains, ∨ with ⊕) or non-propositional (a ≤ b, ∀x), checks chains of steps line by line. Tools: notes_overview, get_topic, create_topic, update_topic, add_notes, revise_note, record_check, finish_lecture; prompts make_notes and check_notes. A 'with gaps to fill in' copy of a lecture also there in full doesn't count as a lecture without notes. Exercises belong to a topic by label prefix: 1.3.7ab is in section 1.3, 3.24 in chapter 3), 2 Notes page + topic page (done: `GET /courses/{id}/notes` (topics with lectures, needs and exercise counts; lecture list newest first with what each added/started), `GET/PATCH/DELETE /topics/{id}`, `POST /topics/{id}/blocks` (your note: approved, no sources, truth-tabled but not refused), `PATCH /note-blocks/{id}` (your edit makes the text yours: edited_by_user, approved), `POST/DELETE /note-blocks/{id}/approve` (only after a passed check), `DELETE /note-blocks/{id}`. Frontend: sidebar Notes, NotesPage (course pills, topic filter, amber strip for lectures without notes, blue strip for blocks waiting for a check, lecture card with the newest 5), TopicPage (meta line, needs, exercise chips, concept blocks rendered read-only with the notes editor (NotesView), sources linking to #page=N, check line in words, Approve, Edit/Delete, + Your note, Edit topic, On this page, Sources); cheat rows only counted until step 3), 3 cheat sheet + print (done: topic page Notes | Cheat sheet switch (?view=cheat); CheatSheetTable: sections in first-appearance order with 'Does not hold' last, fixed column widths so sections line up, rules typeset with KaTeX (lines split at \\), $…$ and **bold** in 'what it lets you do', 'Checked against' = ✓ + source pages ('not in the lectures' when only the book), Waiting/Failed/Your row/Edited by you, New + Approve, Edit/Delete, your own rows (section with suggestions, LaTeX rule with live preview). `GET /courses/{id}/cheat-sheet` + CheatSheetPage (/s/:slug/notes/cheat-sheet?course=). Print: `printable()` = never unchecked/failed/truth-table-wrong tutor rows; unapproved only when 'Only print approved rows' is off (remembered in localStorage, on by default); your rows and edits print. @media print: white paper, .no-print hidden (status column, buttons, breadcrumbs), sidebar print:hidden), 4 Notes tab on the exercise screen + search (done: `GET /exercises/{id}/notes` = topics whose sections contain the label's section or whose blocks name the exercise, else topics with blocks from lectures of the sheet's week, 'hidden' for graded no_ai sheets; `GET /courses/{id}/notes/search?q=` (≥2 chars, heading/text/rule/section/topic title, 30 max). SheetSide gets a Notes tab (ExerciseNotes: header with the matched section and topic, search, compact blocks, cheat rows in a <details>, failed blocks left out with a count). NotesPage search shows block hits and keeps topics containing a hit; hits link to #block-N, which TopicPage scrolls to once loaded (cheat rows carry the id too)), 5 a real run (the user ran it on DS803 instead, 2026-10-07: 13 topics, 199 blocks, 195 checked, 4 failed: all overstated 'what it lets you do' lines, e.g. 'the SEs differ whenever p̂ ≠ p0', false when p̂ = 1 − p0; checked twice, so no further check needed). Follow-ups from it: `POST /topics/{id}/approve-checked` + 'Approve all N' on the topic page (with a confirm; approving 195 one by one was too much), and exercises numbered by chapter (OpenIntro 3.24) now find their section from the book: `notes.exercise_section` = the label's section (1.3.7ab) or the section of the page the exercise is on (`books.section_at_page`: TOC sections, else the latest running header like '3.2. CONDITIONAL PROBABILITY'), kept in Exercise.book_ref['section']. User feedback: Opus 5.5 at the highest effort for writing felt like a lot; advice: keep the strongest setting for checking and for handwritten DS820, normal effort for typed slides. Cheat-sheet rules: the tutor writes word definitions as \text{…}, which KaTeX keeps on one line (it overlapped the next column on DS803), so MathRule renders top-level \text{…} as ordinary wrapping text and only the maths through KaTeX (`rulePieces`; spacing commands at the cut become spaces; \text inside a formula stays), formulas in \displaystyle, and the cell scrolls sideways rather than overlapping if a formula is still too wide; the rule column is 40%. Claude Desktop asks before each tool: 'always allow' per tool, or in its settings (not ours to change).

### Catch-up planner (phase 2, deterministic — no AI)
*Shelved 2026-10-06 at the user's request (proposed: hours available → ECTS-weighted day-by-day checklist, deadlines/started/oldest first, learns pace).*
*Dropped 2026-10-06: proposed again in detail (hours per weekday, one course a day, learned pace, recalculated daily plan) and the user decided it isn't useful. Don't propose it again unless asked.*
Input: hours available this week. Split by ECTS share. Priority: current week first → deadlines → backlog oldest-first (cumulative courses) → suggest skips.

---

## 2. Multiple semesters

The app is meant to be reused every semester.

- Every course belongs to a semester; everything else (materials, sheets, exercises, progress, tutor threads) hangs off a course. Switching semester switches the whole dashboard; nothing leaks between semesters.
- **Weeks are stored as the Monday date** (`week_start`), not ISO week numbers, so they stay correct across New Year (autumn exams run into January) and across years. The UI shows them as "Week 41".
- A semester has `start_date` (Monday of the first teaching week), `teaching_end_date`, `end_date` (end of exam period) and `break_weeks` (Mondays). Spring's Easter break works the same as autumn's fall break.
- Weeks after `teaching_end_date` are exam-period weeks; material (e.g. past exams, revision notes) can be filed there too.
- **Current semester** is picked by date: the one containing today → else the next upcoming → else the latest past. Creating next semester's definition makes it the default view automatically.
- Semester definitions live in `semesters/<slug>.toml` and are imported with `make import-semester FILE=...` (idempotent: re-run after editing). A setup UI comes before February 2027.
- Course codes may repeat across semesters (retakes): each run is its own course row (`UNIQUE(semester_id, code)`).
- Files: `data/files/<semester>/<course>/<week>/…`.
- Past semesters stay browsable and searchable; their tutors keep working (useful for re-exams).
- Phase 4: link earlier courses as prerequisites so a later course's tutor can search them (e.g. an ML course using DS827's slides). Confidence data and the MCQ bank carry over.

---

## 3. Architecture

```
Browser (React + Vite)                 Local backend (FastAPI)                  Disk: data/
┌─────────────────────────────┐  HTTP  ┌───────────────────────────────┐        ┌─────────────────┐
│ Dashboard · Library ·       │◄──────►│ REST API                      │◄──────►│ studybuddy.db   │
│ Workspace                   │  SSE   │ Ingestion jobs (PDF → pages)  │        │ files/…         │
│ PDF.js · CodeMirror · KaTeX │        │ Progress engine (pure funcs)  │        └─────────────────┘
│ Pyodide in a Web Worker     │        │ Tutor: context builder ───────┼──► Claude API
└─────────────────────────────┘        │ Cost ledger + monthly cap     │
                                       └───────────────────────────────┘
```

- Dev: Vite on :5173 proxies `/api` to FastAPI on :8000. "Prod": FastAPI serves the built frontend on :8000 (one process).
- Always on: a LaunchAgent (`local.studybuddy.server`, scripts/service.py) runs scripts/serve.sh, the "prod" setup on :8765, at login and again whenever it stops (KeepAlive). Same database as dev. The tutor's links point here.
- Back up by copying `data/` (Time Machine covers it). `data/` and `samples/` are git-ignored — course material stays private.

| Layer | Choice | Why |
|---|---|---|
| Frontend | React + TS + Vite, TanStack Query, React Router, Tailwind | Familiar, nothing exotic |
| PDF viewer | PDF.js | Page jumps for citations |
| Math answers | CodeMirror 6 (Markdown) + KaTeX | Fast typed math; same renderer for tutor output |
| Python | Pyodide in a Web Worker | Free, in-browser, numpy/sympy; worker = killable |
| R (phase 2) | WebR in a Web Worker | Same pattern |
| Backend | Python + FastAPI | Best PDF tooling, first-class Anthropic SDK |
| DB | SQLite + SQLAlchemy 2 + Alembic migrations; FTS5 for search | Zero setup, one file, schema evolves safely |
| PDFs | PyMuPDF (backend), PDF.js via react-pdf (viewer) | Per-page text and page images. PyMuPDF is AGPL: fine for personal use, matters only if the app is ever distributed |
| AI | `anthropic` Python SDK, streamed to the browser via SSE | |

---

## 4. Data model

```
semester      id, slug "2026-autumn", name, start_date, teaching_end_date, end_date,
              break_weeks [Monday dates]
course        id, semester_id, code, name, ects, language, color, editors[math|python|r],
              exam_format, behind_rule                         UNIQUE(semester_id, code)
material      id, course_id, week_start, kind, title, file_path, sha256, page_count,
              status[processing|ready|failed]
page          id, material_id, page_no, text_md, summary, keywords   (FTS5 index)
sheet         id, course_id, material_id?, week_start, kind[exercise|graded],
              due_at?, weight_pct?, ai_policy[full|hints_only|no_ai], solution_material_id?
exercise      id, sheet_id, parent_id?, label "3.2b", text_md, page_from, page_to,
              effort[S|M|L], optional
progress      exercise_id PK, status, confidence?, updated_at
status_event  exercise_id, from, to, at          (history → burndown, pace)
attempt       id, exercise_id, kind[text|code|image], content, run_output?, created_at
thread        id, course_id, exercise_id?, model
message       id, thread_id, role, action, content, citations,
              tokens_in/out, cache_read/write, cost_usd
course_note   id, course_id, note, source_thread_id      (phase 2 "what you struggle with")
```

Tables are added by the build step that needs them, each with an Alembic migration.

---

## 5. AI tutor context

### A. Ingestion (once per PDF, background job)
1. Save PDF, hash for dedupe.
2. PyMuPDF: text per page (free).
3. Page image → Haiku 4.5 → clean Markdown + LaTeX, one-line summary, keywords in Danish **and** English (cross-language keyword search). ≈ $0.10–0.20 per 40-slide lecture, one-time; skip vision on pages whose text extraction is clean.
4. Exercise sheets → structured JSON (label, text, pages, effort guess) → confirmed by you in an editable table.
5. Per-lecture outline (~200 tokens). All outlines = the course's table of contents.

### B. Request layout (stable → volatile, for prompt caching)
```
tools        search_material(query, week?) · get_pages(material, pages)
system [1]   tutor rules                                         ← same for all courses
       [2]   course profile + lecture outlines + protected problems  ← cached per course
msg 1        exercise, progress snapshot (frozen at thread start), top-k slides as
             citable documents, official solution (hidden unless asked)  ← cached per thread
 …           conversation                                        ← automatic caching
 last        message + attempt + action
```
- 1-hour cache TTL: study pace means 5–60 min gaps between messages.
- Model routing (each action's model is a setting; cost ledger shows real numbers):
  - Haiku 4.5 — ingestion, splitting, session notes
  - Sonnet 5.5 (low–medium effort) — tutor chat, hints, explanations
  - Opus 5.5 (high effort) — one-off "deep check"
- Hard monthly cap enforced by the backend. Estimate: $5–15/month + $5–10 one-time ingestion.

---

## 6. Build plan

### MVP (target: end of fall break)
1. **Skeleton** — FastAPI + React + SQLite/Alembic, multi-semester model, semester import, dashboard shell with semester switcher.
2. **Library & upload** — multi-file drop (PDFs and zips; zip folder names are guessing clues), guessed course/week/type (filename, first-page text, dates, page shape), review table, duplicate detection, PDF viewer with `#page=N` jumps. Backfill weeks 36–41.
3. **Exercises & progress** — quick entry ("1–6, 7a–c"), status/skip/confidence, behind/on-track/ahead per course and overall, deadline items.
4. **Workspace** — sheet left; Markdown+KaTeX answer, photo attachments, Pyodide runner right.
5. **Ingestion** — transcription, FTS search, lecture outlines, AI exercise splitting.
6. **Tutor** — threads, actions, streaming, slide citations, hand-in guard, cost meter + cap.

### Later
- **Next (itslearning):** Downloads Inbox, then itslearning calendar → deadlines; see §1 "Downloads Inbox and itslearning deadlines".
- **Phase 2:** catch-up planner · WebR (DS803) · course notes · Opus deep check · burndown charts · **semester setup UI (before Feb 2027)**.
- **Phase 3 (exam prep):** MCQ practice from lectures + past exams · spaced repetition of misses and "used solution" exercises · exam countdown.
- **Phase 4:** MCP server for Claude Desktop · iPad/phone access on LAN · local multilingual embeddings if keyword search misses · prerequisite links between courses across semesters · automatic backups.
- **Out of scope:** auth, hosting, itslearning scraping, vector DB.

---

## 7. Defaults taken (open questions — change any time)

| Question | Default |
|---|---|
| Where math is solved | Paper/iPad → photo upload in MVP |
| Solution sheets published | Sometimes → supported as material kind |
| AI rules for graded work | `hints_only`, `no_ai` available per item |
| DS827 computational tool | Python/NumPy; R deferred to phase 2 |
| Teaching weeks | Weeks 36–50 (2026-08-31 → 2026-12-11), week 42 break, exams to 2027-01-31 |
| Stack | React + TS / Python + FastAPI |
| API budget | $10/month cap |
| Sub-exercises | Tracked separately, rolled up under the parent |
| Devices | Mac only for now |
