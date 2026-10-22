"""claude_job.resume_at / paused_stage: a job paused at Claude's session limit continues by itself

Revision ID: 0024
Revises: 0023
Create Date: 2026-10-22 09:00:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0024'
down_revision: Union[str, None] = '0023'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('claude_job') as batch:
        batch.add_column(sa.Column('resume_at', sa.DateTime(), nullable=True))
        batch.add_column(sa.Column('paused_stage', sa.String(length=16), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('claude_job') as batch:
        batch.drop_column('paused_stage')
        batch.drop_column('resume_at')
