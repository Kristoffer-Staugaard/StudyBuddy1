"""chat_moves: a Claude chat remembers where it was last, and marks the messages sent from elsewhere

Revision ID: 0027
Revises: 0026
Create Date: 2026-10-22 20:00:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0027'
down_revision: Union[str, None] = '0026'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Two new nullable columns: nothing existing is touched.
    with op.batch_alter_table('claude_chat', schema=None) as batch_op:
        batch_op.add_column(sa.Column('last_context', sa.String(length=300), nullable=True))
    with op.batch_alter_table('claude_message', schema=None) as batch_op:
        batch_op.add_column(sa.Column('moved_to', sa.String(length=300), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('claude_message', schema=None) as batch_op:
        batch_op.drop_column('moved_to')
    with op.batch_alter_table('claude_chat', schema=None) as batch_op:
        batch_op.drop_column('last_context')
