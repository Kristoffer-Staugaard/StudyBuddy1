"""chat photos: photos sent with a message in the Claude panel

Revision ID: 0018
Revises: 0017
Create Date: 2026-10-16 12:00:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0018'
down_revision: Union[str, None] = '0017'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # A new column with a default: nothing existing is rebuilt.
    op.add_column('claude_message', sa.Column('images', sa.JSON(), nullable=False, server_default='[]'))


def downgrade() -> None:
    with op.batch_alter_table('claude_message', schema=None) as batch_op:
        batch_op.drop_column('images')
