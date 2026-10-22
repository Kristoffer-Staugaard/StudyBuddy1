"""sheet.opens_at: when a test opens on itslearning

Revision ID: 0025
Revises: 0024
Create Date: 2026-10-22 12:00:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0025'
down_revision: Union[str, None] = '0024'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('sheet') as batch:
        batch.add_column(sa.Column('opens_at', sa.DateTime(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('sheet') as batch:
        batch.drop_column('opens_at')
