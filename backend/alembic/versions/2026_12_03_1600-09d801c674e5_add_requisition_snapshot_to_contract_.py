"""add requisition snapshot to contract_modification_request

OPS-6489 follow-up (PR 6617 review): the Award & Modifications tab's synthesized "Pending"
record for an approved de-obligation borrows the agreement's current Requisition #/Requisition
Approval Date, since a de-obligation request never goes through the Procurement Tracker itself.
Recomputing "the agreement's latest approved tracker" at render time used
award_approval_responded_date (a bare date, no time-of-day) to filter out trackers approved after
the de-obligation's own decision -- but two trackers approved on the same calendar day can't be
told apart that way, so a same-day-but-later tracker approval could still silently change an
already-decided record's requisition info. These columns snapshot the agreement's requisition
info at the exact moment of approval instead, sidestepping the ambiguity entirely.

Revision ID: 09d801c674e5
Revises: c80157f05830
Create Date: 2026-12-03 16:00:00.000000+00:00

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "09d801c674e5"
down_revision: Union[str, None] = "c80157f05830"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "contract_modification_request",
        sa.Column("requisition_number_at_approval", sa.String(), nullable=True),
    )
    op.add_column(
        "contract_modification_request",
        sa.Column("requisition_approval_date_at_approval", sa.Date(), nullable=True),
    )
    op.add_column(
        "contract_modification_request_version",
        sa.Column("requisition_number_at_approval", sa.String(), autoincrement=False, nullable=True),
    )
    op.add_column(
        "contract_modification_request_version",
        sa.Column("requisition_approval_date_at_approval", sa.Date(), autoincrement=False, nullable=True),
    )


def downgrade() -> None:
    op.drop_column("contract_modification_request_version", "requisition_approval_date_at_approval")
    op.drop_column("contract_modification_request_version", "requisition_number_at_approval")
    op.drop_column("contract_modification_request", "requisition_approval_date_at_approval")
    op.drop_column("contract_modification_request", "requisition_number_at_approval")
