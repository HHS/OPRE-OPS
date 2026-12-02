"""add agreement_total_at_approval to contract_modification_request

OPS-6489 follow-up (PR 6617 review): a de-obligation modification approved through the Mod
Approval page never gets a real ProcurementAction, so the Award & Modifications tab's
synthesized "Pending" record for it has no ProcurementAction.agreement_total snapshot to read.
Previously it read the agreement's live, current total, which kept changing every time a LATER
request was approved -- contradicting this record's own (already snapshot-based)
original_obligated_amount/total_de_obligated_to_date. This column snapshots
Agreement.applied_agreement_total at approval time, with this request's own change already
applied, so the record stays internally consistent regardless of what happens afterward.

Revision ID: c80157f05830
Revises: d4f6a8b3c7e2
Create Date: 2026-12-02 23:00:00.000000+00:00

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c80157f05830"
down_revision: Union[str, None] = "d4f6a8b3c7e2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "contract_modification_request",
        sa.Column("agreement_total_at_approval", sa.Numeric(12, 2), nullable=True),
    )
    op.add_column(
        "contract_modification_request_version",
        sa.Column("agreement_total_at_approval", sa.Numeric(12, 2), autoincrement=False, nullable=True),
    )


def downgrade() -> None:
    op.drop_column("contract_modification_request_version", "agreement_total_at_approval")
    op.drop_column("contract_modification_request", "agreement_total_at_approval")
