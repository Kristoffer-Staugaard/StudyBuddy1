"""tests and hand-ins: no "what it covers" note any more

Revision ID: 0016
Revises: 0015
Create Date: 2026-10-12 12:00:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0016'
down_revision: Union[str, None] = '0015'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Not in a batch: SQLite drops a plain column in place (ALTER TABLE DROP COLUMN), the table
    # isn't rebuilt.
    op.drop_column('sheet', 'covers')


def downgrade() -> None:
    op.add_column('sheet', sa.Column('covers', sa.Text(), server_default='', nullable=False))
