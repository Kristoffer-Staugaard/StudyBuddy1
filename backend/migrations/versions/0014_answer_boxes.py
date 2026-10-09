"""answer boxes: parts of a practice problem that StudyBuddy checks at once

Revision ID: 0014
Revises: 0013
Create Date: 2026-10-09 15:00:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0014'
down_revision: Union[str, None] = '0013'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # New columns with defaults: SQLite adds them in place, nothing is rebuilt.
    op.add_column('problem_help', sa.Column('answer_boxes', sa.JSON(), nullable=False, server_default='[]'))
    op.add_column('problem_help', sa.Column('box_results', sa.JSON(), nullable=False, server_default='[]'))


def downgrade() -> None:
    with op.batch_alter_table('problem_help', schema=None) as batch_op:
        batch_op.drop_column('box_results')
        batch_op.drop_column('answer_boxes')
