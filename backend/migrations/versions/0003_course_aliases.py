"""course aliases

Revision ID: 0003
Revises: 0002
Create Date: 2026-10-05 20:03:10.793529
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0003'
down_revision: Union[str, None] = '0002'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('course', schema=None) as batch_op:
        # server_default: existing courses get an empty list
        batch_op.add_column(sa.Column('aliases', sa.JSON(), nullable=False, server_default='[]'))



def downgrade() -> None:
    with op.batch_alter_table('course', schema=None) as batch_op:
        batch_op.drop_column('aliases')

