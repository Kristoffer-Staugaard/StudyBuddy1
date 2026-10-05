"""App settings, read from environment variables (prefix STUDYBUDDY_) or the repo's .env file."""

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

# backend/studybuddy/config.py -> repo root is two levels up from this package
REPO_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="STUDYBUDDY_", env_file=REPO_ROOT / ".env", extra="ignore"
    )

    data_dir: Path = REPO_ROOT / "data"
    frontend_dist: Path = REPO_ROOT / "frontend" / "dist"

    @property
    def db_url(self) -> str:
        return f"sqlite:///{self.data_dir / 'studybuddy.db'}"


settings = Settings()
