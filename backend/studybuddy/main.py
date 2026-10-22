"""FastAPI app: the JSON API under /api, plus the built frontend (after `make build`)."""

from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from studybuddy import answers, api, assistant, backups, book_exercises, claude_chat, claude_settings, find, inbox, jobs, materials, notes, pages, practice, scratches, semester_setup, sheets, storage, timetable, todos, videos
from studybuddy.config import settings
from studybuddy.db import SessionLocal


@asynccontextmanager
async def lifespan(_app: FastAPI):
    storage.clean_staging()  # drop uploads that were never confirmed
    with SessionLocal() as db:
        answers.collect_orphan_photos(db)  # photos of exercises that were deleted
        practice.collect_orphan_images(db)  # and screenshots in their problems
        pages.ensure_index(db)  # make PDFs searchable that aren't yet (first run: all of them)
        claude_chat.collect_orphan_photos(db)  # chat photos never sent, or whose chat was deleted
        jobs.mark_interrupted(db)  # a job cut off by a restart
    backups.start_schedule()  # a backup if the last is a day old, checked hourly
    videos.start_fetching(SessionLocal)  # missing video transcripts, one a minute
    jobs.start_auto_continue()  # Claude's jobs paused at the session limit continue after it resets
    yield


app = FastAPI(title="StudyBuddy", lifespan=lifespan)
app.include_router(api.router, prefix="/api")
app.include_router(semester_setup.router, prefix="/api")
app.include_router(materials.router, prefix="/api")
app.include_router(sheets.router, prefix="/api")
app.include_router(answers.router, prefix="/api")
app.include_router(inbox.router, prefix="/api")
app.include_router(timetable.router, prefix="/api")
app.include_router(book_exercises.router, prefix="/api")
app.include_router(backups.router, prefix="/api")
app.include_router(practice.router, prefix="/api")
app.include_router(notes.router, prefix="/api")
app.include_router(assistant.router, prefix="/api")
app.include_router(claude_chat.router, prefix="/api")
app.include_router(find.router, prefix="/api")
app.include_router(jobs.router, prefix="/api")
app.include_router(claude_settings.router, prefix="/api")
app.include_router(todos.router, prefix="/api")
app.include_router(scratches.router, prefix="/api")

# In dev, Vite serves the frontend on :5173. After `make build`, this process serves it too,
# so the whole app runs from a single command on :8000.
dist = settings.frontend_dist
if (dist / "index.html").exists():
    app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        if path.startswith("api/"):
            raise HTTPException(404)
        file = dist / path
        if path and file.is_file() and dist in file.resolve().parents:
            return FileResponse(file)
        return FileResponse(dist / "index.html")  # client-side routes
