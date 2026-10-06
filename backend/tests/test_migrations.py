"""Migrations must never lose data. SQLite's "batch mode" rebuilds a table by copying it and
dropping the original; with foreign keys on, that drop once cascade-deleted every exercise and
answer (migration 0009 rebuilt `sheet`). migrations/env.py now switches them off while migrating."""

import os
import sqlite3
import subprocess
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]


def alembic(data_dir: Path, *args: str) -> None:
    # Its own data and backup folders: never the real database or the real backups.
    env = {**os.environ, "STUDYBUDDY_DATA_DIR": str(data_dir), "STUDYBUDDY_BACKUP_DIR": str(data_dir / "backups")}
    subprocess.run([sys.executable, "-m", "alembic", *args], cwd=BACKEND, env=env, check=True, capture_output=True)


def test_upgrading_keeps_every_row(tmp_path):
    alembic(tmp_path, "upgrade", "0005")  # sheets, exercises and answers exist from here on
    db = sqlite3.connect(tmp_path / "studybuddy.db")
    db.executescript("""
        INSERT INTO semester (id, slug, name, start_date, teaching_end_date, end_date, break_weeks)
            VALUES (1, 's', 'S', '2026-08-31', '2026-12-11', '2027-01-31', '[]');
        INSERT INTO course (id, semester_id, code, name, ects, language, color, editors, exam_format, behind_rule)
            VALUES (1, 1, 'DS820', 'Discrete', 10, 'da', '#000', '[]', '', 'weekly');
        INSERT INTO sheet (id, course_id, week_start, title, kind, status, ai_policy, created_at)
            VALUES (1, 1, '2026-08-31', 'Sheet 1', 'exercise', 'not_started', 'full', '2026-09-01 10:00');
        INSERT INTO exercise (id, sheet_id, label, sort, effort, optional, status, updated_at)
            VALUES (1, 1, '1.1.13', 1, 'M', 0, 'done', '2026-09-02 10:00');
        INSERT INTO answer (exercise_id, notes_md, code, code_language, code_output, updated_at)
            VALUES (1, 'my proof', '', 'python', '', '2026-09-02 10:00');
    """)
    db.commit()
    db.close()

    alembic(tmp_path, "upgrade", "head")

    db = sqlite3.connect(tmp_path / "studybuddy.db")
    counts = {t: db.execute(f"SELECT count(*) FROM {t}").fetchone()[0] for t in ("course", "sheet", "exercise", "answer")}
    assert counts == {"course": 1, "sheet": 1, "exercise": 1, "answer": 1}
    assert db.execute("SELECT notes_md FROM answer").fetchone() == ("my proof",)
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []


def test_a_backup_is_made_before_updating_an_existing_database(tmp_path):
    alembic(tmp_path, "upgrade", "head")  # a new database: nothing to back up
    assert not (tmp_path / "backups").exists()

    alembic(tmp_path, "downgrade", "0008")
    alembic(tmp_path, "upgrade", "head")
    [backup] = (tmp_path / "backups" / "daily").glob("*.zip")
    assert backup.name.endswith("-before-migration.zip")
