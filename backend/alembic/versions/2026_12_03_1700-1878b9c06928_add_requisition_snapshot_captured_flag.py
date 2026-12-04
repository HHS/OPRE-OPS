"""add requisition_snapshot_captured flag to contract_modification_request

OPS-6489 follow-up (PR 6617 review): requisition_number_at_approval /
requisition_approval_date_at_approval (added in 09d801c674e5) are both legitimately null when a
de-obligation is approved while the agreement has no approved tracker at all -- that is a real,
captured result, not a missing snapshot. Without a separate marker, that case was
indistinguishable from "approved before these columns existed", so the read-time fallback for
the latter would wrongly recompute (and could drift) for the former. This flag disambiguates the
two: true means the snapshot ran and its (possibly null) values are final.

Revision ID: 1878b9c06928
Revises: 09d801c674e5
Create Date: 2026-12-03 17:00:00.000000+00:00

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "1878b9c06928"
down_revision: Union[str, None] = "09d801c674e5"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "contract_modification_request",
        sa.Column("requisition_snapshot_captured", sa.Boolean(), nullable=True),
    )
    op.add_column(
        "contract_modification_request_version",
        sa.Column("requisition_snapshot_captured", sa.Boolean(), autoincrement=False, nullable=True),
    )


def downgrade() -> None:
    op.drop_column("contract_modification_request_version", "requisition_snapshot_captured")
    op.drop_column("contract_modification_request", "requisition_snapshot_captured")
