"""practice sets: sheets without a course, problem text and images

Revision ID: 0010
Revises: 0009
Create Date: 2026-10-06 14:00:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0010'
down_revision: Union[str, None] = '0009'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Rebuilds `sheet` (SQLite can't change a column in place): foreign keys are off while
    # migrating (env.py), so its exercises stay.
    with op.batch_alter_table('sheet', schema=None) as batch_op:
        batch_op.alter_column('course_id', existing_type=sa.Integer(), nullable=True)

    with op.batch_alter_table('exercise', schema=None) as batch_op:
        batch_op.add_column(sa.Column('prompt_md', sa.Text(), server_default='', nullable=False))

    op.create_table('problem_image',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('exercise_id', sa.Integer(), nullable=False),
    sa.Column('file_path', sa.String(length=512), nullable=False),
    sa.Column('width', sa.Integer(), nullable=False),
    sa.Column('height', sa.Integer(), nullable=False),
    sa.Column('created_at', sa.DateTime(), nullable=False),
    sa.ForeignKeyConstraint(['exercise_id'], ['exercise.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id')
    )
    with op.batch_alter_table('problem_image', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_problem_image_exercise_id'), ['exercise_id'], unique=False)


def downgrade() -> None:
    with op.batch_alter_table('problem_image', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_problem_image_exercise_id'))
    op.drop_table('problem_image')

    with op.batch_alter_table('exercise', schema=None) as batch_op:
        batch_op.drop_column('prompt_md')

    # Practice sets without a course can't exist before this: remove them and their work
    # (foreign keys are off while migrating, so nothing cascades by itself).
    gone = "SELECT id FROM exercise WHERE sheet_id IN (SELECT id FROM sheet WHERE course_id IS NULL)"
    for table in ("answer", "answer_revision", "answer_photo", "status_event"):
        op.execute(f"DELETE FROM {table} WHERE exercise_id IN ({gone})")
    op.execute("DELETE FROM status_event WHERE sheet_id IN (SELECT id FROM sheet WHERE course_id IS NULL)")
    op.execute("DELETE FROM exercise WHERE sheet_id IN (SELECT id FROM sheet WHERE course_id IS NULL)")
    op.execute("DELETE FROM sheet WHERE course_id IS NULL")
    with op.batch_alter_table('sheet', schema=None) as batch_op:
        batch_op.alter_column('course_id', existing_type=sa.Integer(), nullable=False)
