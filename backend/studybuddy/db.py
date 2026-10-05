"""Database engine and session.

SQLite is a single file (data/studybuddy.db). SQLAlchemy maps Python classes in models.py
to tables; Alembic (backend/migrations) creates and evolves those tables.
"""

from collections.abc import Iterator

from sqlalchemy import Engine, create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from studybuddy.config import settings


class Base(DeclarativeBase):
    pass


def make_engine(url: str) -> Engine:
    # check_same_thread=False: FastAPI may serve a request on a different thread than the
    # one that opened the connection. Safe because each request gets its own session.
    engine = create_engine(url, connect_args={"check_same_thread": False})

    @event.listens_for(engine, "connect")
    def _sqlite_pragmas(dbapi_conn, _record):
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")  # SQLite ignores foreign keys unless asked
        cur.execute("PRAGMA journal_mode=WAL")  # readers don't block the writer
        cur.close()

    return engine


settings.data_dir.mkdir(parents=True, exist_ok=True)
engine = make_engine(settings.db_url)
SessionLocal = sessionmaker(engine, expire_on_commit=False)


def get_session() -> Iterator[Session]:
    """FastAPI dependency: one session per request, closed afterwards."""
    with SessionLocal() as session:
        yield session
