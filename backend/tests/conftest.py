import pytest

from studybuddy.config import settings


@pytest.fixture(autouse=True)
def no_outside_world(monkeypatch):
    """Tests never read the real Downloads folder, fetch the real itslearning calendar or write backups (all
    come from .env). Tests that need them point them somewhere else."""
    monkeypatch.setattr(settings, "inbox_dir", "")
    monkeypatch.setattr(settings, "itslearning_calendar", "")
    monkeypatch.setattr(settings, "backup_dir", "")
    from studybuddy import videos

    monkeypatch.setattr(videos, "start_fetching", lambda *_a, **_k: None)  # no downloads from YouTube
    from studybuddy import jobs

    monkeypatch.setattr(jobs, "start_auto_continue", lambda *_a, **_k: None)  # no continuing real paused jobs
