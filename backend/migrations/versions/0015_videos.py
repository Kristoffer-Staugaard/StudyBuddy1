"""videos: a series to watch before practice; practice problems follow a video and prepare for sheet exercises

Revision ID: 0015
Revises: 0014
Create Date: 2026-10-09 20:00:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0015'
down_revision: Union[str, None] = '0014'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # A new table and new columns with defaults: nothing existing is rebuilt.
    op.create_table('video',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('course_id', sa.Integer(), nullable=False),
    sa.Column('youtube_id', sa.String(length=32), nullable=False),
    sa.Column('series', sa.String(length=200), nullable=False),
    sa.Column('number', sa.Integer(), nullable=False),
    sa.Column('title', sa.String(length=300), nullable=False),
    sa.Column('section', sa.String(length=16), nullable=True),
    sa.Column('transcript', sa.JSON(), nullable=True),
    sa.ForeignKeyConstraint(['course_id'], ['course.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('course_id', 'youtube_id')
    )
    with op.batch_alter_table('video', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_video_course_id'), ['course_id'], unique=False)
    op.add_column('sheet', sa.Column('videos', sa.JSON(), nullable=False, server_default='[]'))
    op.add_column('problem_help', sa.Column('asking_md', sa.Text(), nullable=False, server_default=''))
    op.add_column('problem_help', sa.Column('video', sa.JSON(), nullable=True))
    op.add_column('problem_help', sa.Column('prepares_for', sa.JSON(), nullable=False, server_default='[]'))


def downgrade() -> None:
    with op.batch_alter_table('problem_help', schema=None) as batch_op:
        batch_op.drop_column('prepares_for')
        batch_op.drop_column('video')
        batch_op.drop_column('asking_md')
    with op.batch_alter_table('sheet', schema=None) as batch_op:
        batch_op.drop_column('videos')
    with op.batch_alter_table('video', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_video_course_id'))
    op.drop_table('video')
