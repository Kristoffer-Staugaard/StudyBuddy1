"""exercise_videos: the moments of the course's videos picked for an exercise

Revision ID: 0028
Revises: 0027
Create Date: 2026-10-22 21:00:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0028'
down_revision: Union[str, None] = '0027'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # One new nullable column, added in place (no batch rebuild of exercise: nothing existing is touched).
    op.add_column('exercise', sa.Column('videos', sa.JSON(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('exercise', schema=None) as batch_op:
        batch_op.drop_column('videos')
