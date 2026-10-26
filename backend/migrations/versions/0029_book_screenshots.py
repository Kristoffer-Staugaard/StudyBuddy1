"""book_screenshots: your own screenshot of a book exercise, for when it couldn't be cut out

Revision ID: 0029
Revises: 0028
Create Date: 2026-10-25 12:00:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0029'
down_revision: Union[str, None] = '0028'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # One new column with a default, added in place: existing images are pasted-in ones (False).
    op.add_column('problem_image', sa.Column('book', sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    with op.batch_alter_table('problem_image', schema=None) as batch_op:
        batch_op.drop_column('book')
