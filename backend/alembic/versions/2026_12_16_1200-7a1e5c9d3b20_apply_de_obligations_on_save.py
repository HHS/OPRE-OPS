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
    # The old approval refused a request larger than the line's amount, on a line no longer
    # Obligated, or on an agreement other than a Contract or AA (it could be saved, never submitted).
    # Applying one here would push the amount below zero, or leave an edit this code can't clear or
    # submit (_check_line_can_be_de_obligated). Stop for manual handling.
    invalid = (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT count(*) FROM ops.budget_line_item AS bli WHERE bli.requested_de_obligation_amount IS NOT NULL "
                "AND (bli.amount IS NULL OR bli.amount < round(bli.requested_de_obligation_amount, 2) "
                "OR bli.status IS DISTINCT FROM 'OBLIGATED' "
                "OR NOT EXISTS (SELECT 1 FROM ops.agreement AS agreement WHERE agreement.id = bli.agreement_id "
                "AND agreement.agreement_type IN ('CONTRACT', 'AA')))"
            )
        )
        .scalar()
    )
    if invalid:
        raise RuntimeError(
            f"Refusing to upgrade: {invalid} pending de-obligation(s) exceed the budget line's amount, are on a "
            "line that's no longer Obligated, or are on an agreement that isn't a Contract or AA. Resolve them "
            "before running this migration."
        )
    # This code edits one de-obligation per line: the pending one, or the one in the agreement's mod
    # in procurement until it's frozen at Pre-Award (contract_mod_is_frozen; a frozen mod's edits are
    # final, so they don't count). The old code could leave more than one there -- a later request pending beside
    # an approved one (de-obligations never joined a mod in procurement), or several approved
    # requests batched into that mod (OPS-6513) -- and a correction would treat only the latest as
    # applied. Stop for manual reconciliation.
    split = (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT count(*) FROM ("
                "  SELECT edit.budget_line_item_id FROM ops.contract_modification_edit AS edit"
                "  LEFT JOIN ops.procurement_action AS action ON action.agreement_mod_id = edit.agreement_mod_id"
                "  LEFT JOIN ops.procurement_tracker AS tracker"
                "    ON tracker.procurement_action = action.id AND tracker.status = 'ACTIVE'"
                "  LEFT JOIN ops.procurement_tracker_step AS pre_award"
                "    ON pre_award.procurement_tracker_id = tracker.id AND pre_award.step_type = 'PRE_AWARD'"
                "  WHERE edit.field = 'requested_de_obligation_amount'"
                "    AND (edit.agreement_mod_id IS NULL OR (tracker.id IS NOT NULL AND NOT ("
                "      pre_award.status IS NOT DISTINCT FROM 'COMPLETED'"
                "      OR (coalesce(pre_award.pre_award_approval_requested, false)"
                "          AND pre_award.pre_award_approval_status IS DISTINCT FROM 'DECLINED'))))"
                "  GROUP BY edit.budget_line_item_id HAVING count(DISTINCT edit.id) > 1"
                ") AS lines"
            )
        )
        .scalar()
    )
    if split:
        raise RuntimeError(
            f"Refusing to upgrade: {split} budget line(s) have more than one de-obligation that's pending or in the "
            "agreement's modification in procurement. Reconcile them before running this migration."
        )
    # Snapshot first, while amount and total_de_obligated_amount are still from before the apply.
    # The edit keeps its own amount (``saved``): the old code kept it equal to the column, but if this
    # code ran before the migration (independent deploy jobs), a correction already moved the line by
    # ``saved - legacy`` and changed the edit, and the column still has the old amount. Taking the
    # amount and total before this modification from the line minus that difference keeps the edit
    # right in both cases; the line UPDATE below then applies the legacy amount on top.
    op.execute("""
        UPDATE ops.contract_modification_edit AS edit
        SET new_value = to_jsonb(round((edit.new_value #>> '{}')::numeric, 2)::float),
            -- From the live line, which a superuser may have changed since the request was saved.
            old_value = to_jsonb((bli.amount - round(bli.requested_de_obligation_amount, 2)
                + round((edit.new_value #>> '{}')::numeric, 2))::float),
            budget_line_total_de_obligated_to_date = bli.total_de_obligated_amount
                + round(bli.requested_de_obligation_amount, 2) - round((edit.new_value #>> '{}')::numeric, 2),
            budget_line_original_obligated_amount = bli.amount + bli.total_de_obligated_amount
        FROM ops.budget_line_item AS bli
        WHERE edit.budget_line_item_id = bli.id
          AND edit.field = 'requested_de_obligation_amount'
          AND edit.agreement_mod_id IS NULL
          AND bli.requested_de_obligation_amount IS NOT NULL
        """)
    op.execute("""
        UPDATE ops.budget_line_item
        SET amount = amount - round(requested_de_obligation_amount, 2),
            total_de_obligated_amount = total_de_obligated_amount + round(requested_de_obligation_amount, 2)
        WHERE requested_de_obligation_amount IS NOT NULL
        """)
    # Raw SQL skips the ORM's version and ops_db_history hooks, as in 6f1d2c3b4a59. Keep each changed
    # row's current version in step (as 3f9c2b7d1e4a does), so the next edit's version isn't the first
    # to show the applied amount. The "De-obligation Requested" agreement history and the edit cards
    # stay the record of who asked for it.
    op.execute("""
        UPDATE ops.budget_line_item_version AS version
        SET amount = bli.amount, total_de_obligated_amount = bli.total_de_obligated_amount
        FROM ops.budget_line_item AS bli
        WHERE version.id = bli.id
          AND version.end_transaction_id IS NULL
          AND bli.requested_de_obligation_amount IS NOT NULL
        """)
    op.execute("""
        UPDATE ops.contract_modification_edit_version AS version
        SET new_value = edit.new_value,
            old_value = edit.old_value,
            budget_line_total_de_obligated_to_date = edit.budget_line_total_de_obligated_to_date,
            budget_line_original_obligated_amount = edit.budget_line_original_obligated_amount
        FROM ops.contract_modification_edit AS edit
        JOIN ops.budget_line_item AS bli ON bli.id = edit.budget_line_item_id
        WHERE version.id = edit.id
          AND version.end_transaction_id IS NULL
          AND edit.field = 'requested_de_obligation_amount'
          AND edit.agreement_mod_id IS NULL
          AND bli.requested_de_obligation_amount IS NOT NULL
        """)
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
