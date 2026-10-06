import sqlite3
import zipfile
from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from studybuddy import backups, restore
from studybuddy.config import settings
from studybuddy.main import app


@pytest.fixture
def data(tmp_path, monkeypatch):
    """A data folder with a small database, a photo and a PDF, and an empty backup folder."""
    data_dir, backup_dir = tmp_path / "data", tmp_path / "backups"
    monkeypatch.setattr(settings, "data_dir", data_dir)
    monkeypatch.setattr(settings, "backup_dir", str(backup_dir))
    (data_dir / "answers" / "7").mkdir(parents=True)
    (data_dir / "answers" / "7" / "photo.jpg").write_bytes(b"jpeg")
    (data_dir / "problems" / "9").mkdir(parents=True)
    (data_dir / "problems" / "9" / "shot.jpg").write_bytes(b"screenshot")
    (data_dir / "files" / "2026-autumn" / "DS820").mkdir(parents=True)
    (data_dir / "files" / "2026-autumn" / "DS820" / "sheet-1.pdf").write_bytes(b"%PDF sheet 1")
    db = sqlite3.connect(data_dir / "studybuddy.db")
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("CREATE TABLE note (text TEXT)")
    db.execute("INSERT INTO note VALUES ('my proof')")
    db.commit()
    db.close()
    return data_dir, backup_dir


def notes(path):
    db = sqlite3.connect(path)
    try:
        return [r[0] for r in db.execute("SELECT text FROM note")]
    finally:
        db.close()


def test_backup_holds_the_database_and_photos_and_copies_the_pdfs(data, tmp_path):
    data_dir, backup_dir = data
    path = backups.backup_now()
    assert path.parent == backup_dir / "daily" and path.name.startswith("studybuddy-")
    with zipfile.ZipFile(path) as z:
        assert set(z.namelist()) == {"README.txt", "studybuddy.db", "answers/7/photo.jpg", "problems/9/shot.jpg"}
        z.extract("studybuddy.db", tmp_path / "out")
    assert notes(tmp_path / "out" / "studybuddy.db") == ["my proof"]
    assert (backup_dir / "files" / "2026-autumn" / "DS820" / "sheet-1.pdf").read_bytes() == b"%PDF sheet 1"


def test_a_backup_while_the_app_is_writing_is_consistent(data, tmp_path):
    data_dir, _ = data
    writer = sqlite3.connect(data_dir / "studybuddy.db")
    writer.execute("BEGIN")
    writer.execute("INSERT INTO note VALUES ('half-written')")  # not committed yet
    path = backups.backup_now()
    writer.rollback()
    writer.close()
    with zipfile.ZipFile(path) as z:
        z.extract("studybuddy.db", tmp_path / "out")
    assert notes(tmp_path / "out" / "studybuddy.db") == ["my proof"]


def test_a_backup_is_due_once_a_day(data):
    first = backups.backup_if_due()
    assert first is not None
    assert backups.backup_if_due() is None  # just made one
    assert backups.backup_if_due(now=datetime.now() + timedelta(hours=25)) is not None


def test_only_the_newest_are_kept(data, monkeypatch):
    _, backup_dir = data
    monkeypatch.setattr(settings, "backup_keep", 3)
    daily = backup_dir / "daily"
    daily.mkdir(parents=True)
    for day in range(1, 6):
        (daily / f"studybuddy-2026-09-0{day}-0900.zip").write_bytes(b"old")
    backups.backup_now()
    names = sorted(b.path.name for b in backups.list_backups())
    assert len(names) == 3 and names[:2] == ["studybuddy-2026-09-04-0900.zip", "studybuddy-2026-09-05-0900.zip"]


def test_the_dashboard_shows_when_backups_stop_working(data, monkeypatch, tmp_path):
    client = TestClient(app)
    assert client.get("/api/backup").json()["stale"] is True  # none yet

    backups.backup_now()
    status = client.get("/api/backup").json()
    assert status["enabled"] and not status["stale"] and status["count"] == 1 and status["error"] is None

    blocked = tmp_path / "not-a-folder"
    blocked.write_text("a file where the backup folder should be")
    monkeypatch.setattr(settings, "backup_dir", str(blocked))
    with pytest.raises(OSError):
        backups.backup_now()
    status = client.get("/api/backup").json()
    assert "Error" in status["error"] and status["stale"] is True

    monkeypatch.setattr(settings, "backup_dir", "")
    assert client.get("/api/backup").json()["enabled"] is False
    assert backups.backup_if_due() is None


def test_restore_puts_the_backup_back_and_keeps_the_current_data(data, monkeypatch):
    data_dir, _ = data
    backups.backup_now()
    db = sqlite3.connect(data_dir / "studybuddy.db")
    db.execute("DELETE FROM note")
    db.execute("INSERT INTO note VALUES ('later mistake')")
    db.commit()
    db.close()
    (data_dir / "files" / "2026-autumn" / "DS820" / "sheet-1.pdf").unlink()
    monkeypatch.setattr(restore, "users_of_database", lambda: [])

    assert restore.main([datetime.now().strftime("%Y-%m-%d")]) == 0
    assert notes(data_dir / "studybuddy.db") == ["my proof"]
    assert (data_dir / "answers" / "7" / "photo.jpg").read_bytes() == b"jpeg"
    assert (data_dir / "problems" / "9" / "shot.jpg").read_bytes() == b"screenshot"
    assert (data_dir / "files" / "2026-autumn" / "DS820" / "sheet-1.pdf").exists()  # from the PDF copy
    [aside] = data_dir.glob("before-restore-*")
    assert notes(aside / "studybuddy.db") == ["later mistake"]


def test_restore_refuses_while_the_database_is_open(data, monkeypatch, capsys):
    backups.backup_now()
    monkeypatch.setattr(restore, "users_of_database", lambda: ["Python (123)"])
    assert restore.main([datetime.now().strftime("%Y-%m-%d")]) == 1
    assert "in use by: Python (123)" in capsys.readouterr().out
    assert restore.main(["1999-01-01"]) == 1
