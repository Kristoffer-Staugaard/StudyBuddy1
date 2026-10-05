from logging.config import fileConfig

from alembic import context

from studybuddy import models  # noqa: F401  (registers the tables on Base.metadata)
from studybuddy.db import Base, engine

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata


def run_migrations_online() -> None:
    with engine.connect() as connection:
        # render_as_batch: SQLite can't ALTER most column properties, so Alembic
        # rebuilds the table instead ("batch mode").
        context.configure(connection=connection, target_metadata=target_metadata, render_as_batch=True)
        with context.begin_transaction():
            context.run_migrations()


run_migrations_online()
