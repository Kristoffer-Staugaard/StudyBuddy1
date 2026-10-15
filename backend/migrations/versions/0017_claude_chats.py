"""claude chats: the in-app Claude panel's saved chats and their messages

Revision ID: 0017
Revises: 0016
Create Date: 2026-10-15 19:00:00
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0017'
down_revision: Union[str, None] = '0016'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Two new tables: nothing existing is touched.
    op.create_table('claude_chat',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('key', sa.String(length=64), nullable=False),
    sa.Column('title', sa.String(length=200), nullable=False),
    sa.Column('context_label', sa.String(length=300), nullable=False),
    sa.Column('session_id', sa.String(length=64), nullable=True),
    sa.Column('created_at', sa.DateTime(), nullable=False),
    sa.Column('updated_at', sa.DateTime(), nullable=False),
    sa.PrimaryKeyConstraint('id')
    )
    with op.batch_alter_table('claude_chat', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_claude_chat_key'), ['key'], unique=False)
    op.create_table('claude_message',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('chat_id', sa.Integer(), nullable=False),
    sa.Column('role', sa.String(length=16), nullable=False),
    sa.Column('text', sa.Text(), nullable=False),
    sa.Column('label', sa.String(length=200), nullable=True),
    sa.Column('tools', sa.JSON(), nullable=False),
    sa.Column('error', sa.Text(), nullable=True),
    sa.Column('created_at', sa.DateTime(), nullable=False),
    sa.ForeignKeyConstraint(['chat_id'], ['claude_chat.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id')
    )
    with op.batch_alter_table('claude_message', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_claude_message_chat_id'), ['chat_id'], unique=False)


def downgrade() -> None:
    with op.batch_alter_table('claude_message', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_claude_message_chat_id'))
    op.drop_table('claude_message')
    with op.batch_alter_table('claude_chat', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_claude_chat_key'))
    op.drop_table('claude_chat')
