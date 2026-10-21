"""semester.end_date_estimated: the end of exams is a guess until you set it

Revision ID: 0023
Revises: 0022
Create Date: 2026-10-21 20:00:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0023'
down_revision: Union[str, None] = '0022'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('semester') as batch:
        batch.add_column(sa.Column('end_date_estimated', sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    with op.batch_alter_table('semester') as batch:
        batch.drop_column('end_date_estimated')
