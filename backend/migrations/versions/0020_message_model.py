"""message model: which Claude model (and effort) answered a message in the panel

Revision ID: 0020
Revises: 0019
Create Date: 2026-10-16 16:00:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0020'
down_revision: Union[str, None] = '0019'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # A new, empty column: nothing existing is rebuilt.
    op.add_column('claude_message', sa.Column('model', sa.String(length=64), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('claude_message', schema=None) as batch_op:
        batch_op.drop_column('model')
