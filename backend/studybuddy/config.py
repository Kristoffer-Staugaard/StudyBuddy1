"""App settings, read from environment variables (prefix STUDYBUDDY_) or the repo's .env file."""

from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

# backend/studybuddy/config.py -> repo root is two levels up from this package
REPO_ROOT = Path(__file__).resolve().parents[2]


def _default_backup_dir() -> str:
    """iCloud Drive when there is one (so a copy exists off this Mac), else the home folder."""
    icloud = Path.home() / "Library" / "Mobile Documents" / "com~apple~CloudDocs"
    return str((icloud if icloud.is_dir() else Path.home()) / "StudyBuddy Backups")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="STUDYBUDDY_", env_file=REPO_ROOT / ".env", extra="ignore"
    )

    data_dir: Path = REPO_ROOT / "data"
    frontend_dist: Path = REPO_ROOT / "frontend" / "dist"
    # Where the web app runs, for links the MCP tutor puts in its answers.
    # The always-on background app (make app-install) is on :8765, so links work whenever you
    # click them; `make dev` also serves it on :5173 and `make start` on :8000.
    app_url: str = "http://localhost:8765"
    # The Inbox shows new course PDFs and zips from this folder ("" switches it off).
    inbox_dir: str = str(Path.home() / "Downloads")
    inbox_days: int = 30  # only files modified this recently
    # Private subscription link of the itslearning calendar (itslearning → Calendar → … → Subscribe).
    # Anyone with it can read the calendar: keep it here in .env, never in git.
    itslearning_calendar: str = ""
    timezone: str = "Europe/Copenhagen"  # for class times and week boundaries
    # Daily backups (see studybuddy.backups); "" switches them off.
    backup_dir: str = Field(default_factory=_default_backup_dir)
    backup_keep: int = 30  # how many to keep (one a day, so about a month)
    # The `claude` command (Claude Code) for the in-app Claude panel; "" finds it by itself.
    claude_bin: str = ""

    @property
    def db_url(self) -> str:
        return f"sqlite:///{self.data_dir / 'studybuddy.db'}"


settings = Settings()
