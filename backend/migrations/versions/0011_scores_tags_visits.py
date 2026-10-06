"""test scores and coverage, practice tags and who made a set, app state (library visits)

Revision ID: 0011
Revises: 0010
Create Date: 2026-10-06 20:00:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0011'
down_revision: Union[str, None] = '0010'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Only new columns with defaults: SQLite adds them in place (ALTER TABLE ADD COLUMN), the
    # table isn't rebuilt.
    with op.batch_alter_table('sheet', schema=None) as batch_op:
        batch_op.add_column(sa.Column('score', sa.Double(), nullable=True))
        batch_op.add_column(sa.Column('score_max', sa.Double(), nullable=True))
        batch_op.add_column(sa.Column('covers', sa.Text(), server_default='', nullable=False))
        batch_op.add_column(sa.Column('tags', sa.JSON(), server_default='[]', nullable=False))
        batch_op.add_column(sa.Column('made_by', sa.String(length=16), server_default='me', nullable=False))

    op.create_table('app_state',
    sa.Column('key', sa.String(length=64), nullable=False),
    sa.Column('value', sa.JSON(), nullable=False),
    sa.PrimaryKeyConstraint('key')
    )


def downgrade() -> None:
    op.drop_table('app_state')
    with op.batch_alter_table('sheet', schema=None) as batch_op:
        batch_op.drop_column('made_by')
        batch_op.drop_column('tags')
        batch_op.drop_column('covers')
        batch_op.drop_column('score_max')
        batch_op.drop_column('score')
