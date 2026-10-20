"""note videos: a topic's extra videos, and the part of a video a concept note points to

Revision ID: 0022
Revises: 0021
Create Date: 2026-10-20 15:00:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0022'
down_revision: Union[str, None] = '0021'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # New columns only: nothing existing is rebuilt.
    op.add_column('topic', sa.Column('videos', sa.JSON(), server_default='[]', nullable=False))
    op.add_column('note_block', sa.Column('video', sa.JSON(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('note_block', schema=None) as batch_op:
        batch_op.drop_column('video')
    with op.batch_alter_table('topic', schema=None) as batch_op:
        batch_op.drop_column('videos')
