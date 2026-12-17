"""apply de-obligations on save

OPS-6672: a de-obligation now applies to the budget line's ``amount`` when it's saved, like every
other edit to an awarded agreement, instead of waiting for the Division Director's approval. The
pending ``budget_line_item.requested_de_obligation_amount`` column is no longer needed.

Before dropping it, any de-obligation still pending under the old behavior is applied the way a
save now applies it: ``amount`` goes down and ``total_de_obligated_amount`` goes up by the same
cent-rounded amount (so the CAN's funding, ``amount + total_de_obligated_amount``, is unchanged),
and its edit's ``budget_line_total_de_obligated_to_date`` snapshot is the total before it.

Revision ID: 7a1e5c9d3b20
Revises: 5d3f8a1c7e92
Create Date: 2026-12-16 12:00:00.000000+00:00

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "7a1e5c9d3b20"
down_revision: Union[str, None] = "5d3f8a1c7e92"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # The old approval refused a request larger than the line's amount, or on a line no longer
    # Obligated; applying one here would push the amount below zero. Stop for manual handling.
    invalid = (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT count(*) FROM ops.budget_line_item WHERE requested_de_obligation_amount IS NOT NULL "
                "AND (amount IS NULL OR amount < round(requested_de_obligation_amount, 2) OR status IS DISTINCT FROM 'OBLIGATED')"
            )
        )
        .scalar()
    )
    if invalid:
        raise RuntimeError(
            f"Refusing to upgrade: {invalid} pending de-obligation(s) exceed the budget line's amount, or are on a "
            "line that's no longer Obligated. Resolve them before running this migration."
        )
    # The old code never let a de-obligation join a mod in procurement, so a line can hold an
    # approved one in that mod and a later pending one. This code edits one de-obligation per line
    # and mod, so a correction would change only one of the two. Stop for manual reconciliation.
    split = (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT count(DISTINCT pending.id) FROM ops.contract_modification_edit AS pending "
                "JOIN ops.contract_modification_edit AS in_mod "
                "  ON in_mod.budget_line_item_id = pending.budget_line_item_id "
                " AND in_mod.field = 'requested_de_obligation_amount' AND in_mod.agreement_mod_id IS NOT NULL "
                "JOIN ops.procurement_action AS action ON action.agreement_mod_id = in_mod.agreement_mod_id "
                "JOIN ops.procurement_tracker AS tracker "
                "  ON tracker.procurement_action = action.id AND tracker.status = 'ACTIVE' "
                "WHERE pending.field = 'requested_de_obligation_amount' AND pending.agreement_mod_id IS NULL"
            )
        )
        .scalar()
    )
    if split:
        raise RuntimeError(
            f"Refusing to upgrade: {split} pending de-obligation(s) are on a line that also has a de-obligation "
            "in the agreement's modification in procurement. Reconcile them before running this migration."
        )
    # Snapshot first, while total_de_obligated_amount is still the total before the pending one.
    op.execute(
        """
        UPDATE ops.contract_modification_edit AS edit
        SET budget_line_total_de_obligated_to_date = bli.total_de_obligated_amount,
            new_value = to_jsonb(round(bli.requested_de_obligation_amount, 2)::float),
            -- From the live line, which a superuser may have changed since the request was saved.
            old_value = to_jsonb(bli.amount::float),
            budget_line_original_obligated_amount = bli.amount + bli.total_de_obligated_amount
        FROM ops.budget_line_item AS bli
        WHERE edit.budget_line_item_id = bli.id
          AND edit.field = 'requested_de_obligation_amount'
          AND edit.agreement_mod_id IS NULL
          AND bli.requested_de_obligation_amount IS NOT NULL
        """
    )
    op.execute(
        """
        UPDATE ops.budget_line_item
        SET amount = amount - round(requested_de_obligation_amount, 2),
            total_de_obligated_amount = total_de_obligated_amount + round(requested_de_obligation_amount, 2)
        WHERE requested_de_obligation_amount IS NOT NULL
        """
    )
    op.drop_column("budget_line_item_version", "requested_de_obligation_amount")
    op.drop_column("budget_line_item", "requested_de_obligation_amount")


def downgrade() -> None:
    # The previous code applies a de-obligation when its modification request is approved. Rolling
    # back while a de-obligation this code already applied at save hasn't joined a modification
    # (pending, or in a request still in review) would apply it a second time on approval.
    unapproved = (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT count(*) FROM ops.contract_modification_edit "
                "WHERE modification_type = 'DE_OBLIGATION' AND agreement_mod_id IS NULL"
            )
        )
        .scalar()
    )
    if unapproved:
        raise RuntimeError(
            f"Refusing to downgrade: {unapproved} de-obligation(s) were applied when saved and aren't approved yet. "
            "The previous code would apply them again on approval."
        )
    op.add_column("budget_line_item", sa.Column("requested_de_obligation_amount", sa.Numeric(12, 2), nullable=True))
    op.add_column(
        "budget_line_item_version",
        sa.Column("requested_de_obligation_amount", sa.Numeric(12, 2), autoincrement=False, nullable=True),
    )
