from logging.config import fileConfig

from alembic import context

from studybuddy import backups
from studybuddy import models  # noqa: F401  (registers the tables on Base.metadata)
from studybuddy.db import Base, engine

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata


def include_name(name, type_, parent_names) -> bool:
    # The full-text search table (page_text and its page_text_* shadow tables) is managed by
    # hand-written migrations, not by models, so autogenerate should leave it alone.
    return not (type_ == "table" and name.startswith("page_text"))


def backup_if_updating(connection) -> None:
    """A backup before changing an existing database (not for a new, empty one)."""
    from alembic.runtime.migration import MigrationContext
    from alembic.script import ScriptDirectory

    current = set(MigrationContext.configure(connection).get_current_heads())
    # Reading the version opened a transaction; end it, or the foreign-keys pragma that follows
    # would be silently ignored (SQLite only applies it outside a transaction).
    connection.rollback()
    if current and current != set(ScriptDirectory.from_config(config).get_heads()) and backups.backup_root():
        print(f"Backed up the database before updating it: {backups.backup_now('before-migration')}")


def run_migrations_online() -> None:
    with engine.connect() as connection:
        # Batch mode rebuilds a table by copying it and dropping the old one. With foreign keys
        # on, dropping the old table would cascade-delete every row that points to it (rebuilding
        # `sheet` once wiped all exercises and answers). So: off while migrating, then check that
        # every reference still points somewhere. (The pragma only works outside a transaction.)
        backup_if_updating(connection)
        connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
        connection.commit()
        # render_as_batch: SQLite can't ALTER most column properties, so Alembic
        # rebuilds the table instead ("batch mode").
        context.configure(
            connection=connection, target_metadata=target_metadata, render_as_batch=True, include_name=include_name
        )
        with context.begin_transaction():
            context.run_migrations()
            broken = connection.exec_driver_sql("PRAGMA foreign_key_check").fetchall()
            if broken:
                raise RuntimeError(f"Migration left broken references, rolled back: {broken[:5]}")
        connection.exec_driver_sql("PRAGMA foreign_keys=ON")


run_migrations_online()
