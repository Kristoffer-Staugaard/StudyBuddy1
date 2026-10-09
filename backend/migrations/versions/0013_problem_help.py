"""problem help: hints, solution steps and answer for practice problems

Revision ID: 0013
Revises: 0012
Create Date: 2026-10-09 12:00:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0013'
down_revision: Union[str, None] = '0012'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # A new table only: nothing existing is rebuilt.
    op.create_table('problem_help',
    sa.Column('exercise_id', sa.Integer(), nullable=False),
    sa.Column('rung', sa.String(length=16), nullable=False),
    sa.Column('topic_id', sa.Integer(), nullable=True),
    sa.Column('hints', sa.JSON(), nullable=False),
    sa.Column('steps', sa.JSON(), nullable=False),
    sa.Column('answer_md', sa.Text(), nullable=False),
    sa.Column('sources', sa.JSON(), nullable=False),
    sa.Column('check_status', sa.String(length=16), nullable=False),
    sa.Column('check_note', sa.Text(), nullable=False),
    sa.Column('checked_at', sa.DateTime(), nullable=True),
    sa.Column('truth_table', sa.String(length=8), nullable=True),
    sa.Column('truth_table_note', sa.Text(), nullable=False),
    sa.Column('hints_shown', sa.Integer(), nullable=False),
    sa.Column('steps_shown', sa.Integer(), nullable=False),
    sa.Column('answer_shown', sa.Boolean(), nullable=False),
    sa.ForeignKeyConstraint(['exercise_id'], ['exercise.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['topic_id'], ['topic.id'], ondelete='SET NULL'),
    sa.PrimaryKeyConstraint('exercise_id')
    )


def downgrade() -> None:
    op.drop_table('problem_help')
