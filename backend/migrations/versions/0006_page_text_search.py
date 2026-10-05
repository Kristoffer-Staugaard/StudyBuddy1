"""page text search index

Revision ID: 0006
Revises: 0005
Create Date: 2026-10-05 21:15:57.703543
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0006'
down_revision: Union[str, None] = '0005'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # FTS5 is SQLite's built-in full-text search. One row per PDF page; material_id and
    # page_no are stored but not searched. remove_diacritics: "loesning" style variants match.
    op.execute("""
        CREATE VIRTUAL TABLE page_text USING fts5(
            text,
            material_id UNINDEXED,
            page_no UNINDEXED,
            tokenize = 'unicode61 remove_diacritics 2'
        )
    """)
    # Filled by studybuddy.pages.ensure_index at the next app start.


def downgrade() -> None:
    op.execute("DROP TABLE page_text")
