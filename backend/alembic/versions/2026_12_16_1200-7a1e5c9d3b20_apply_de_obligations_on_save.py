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
    # How much of each pending de-obligation is still to apply. The old code applied nothing until
    # approval, but this code may already be serving (the schema and backend deploy jobs are
    # independent), and its saves move the line as soon as they're made. Either code can write last:
    # a save here can correct a legacy request, and an old worker can correct a de-obligation this
    # code already applied (it writes the column and the edit, but not the line). The line's total
    # minus the edit's snapshot (the total before this de-obligation) is what's already applied,
    # whichever wrote last, so only the rest is applied below. Without a snapshot, nothing but the
    # legacy column can have been applied by this code, as the difference from the edit's amount.
    rows = (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT bli.id, bli.amount, bli.total_de_obligated_amount AS total, bli.status::text AS status, "
                "  round(bli.requested_de_obligation_amount, 2) AS legacy, "
                "  EXISTS (SELECT 1 FROM ops.agreement AS agreement WHERE agreement.id = bli.agreement_id "
                "    AND agreement.agreement_type IN ('CONTRACT', 'AA')) AS supported, "
                "  edit.id AS edit_id, round((edit.new_value #>> '{}')::numeric, 2) AS saved, "
                "  edit.budget_line_total_de_obligated_to_date AS snapshot "
                "FROM ops.budget_line_item AS bli "
                "LEFT JOIN ops.contract_modification_edit AS edit ON edit.budget_line_item_id = bli.id "
                "  AND edit.field = 'requested_de_obligation_amount' AND edit.agreement_mod_id IS NULL "
                "WHERE bli.requested_de_obligation_amount IS NOT NULL"
            )
        )
        .mappings()
        .all()
    )
    plans = []
    for row in rows:
        total = row["total"] or 0
        if row["edit_id"] is None:
            applied, remaining = 0, row["legacy"]
        else:
            if row["snapshot"] is not None:
                applied = total - round(row["snapshot"], 2)
            else:
                applied = row["saved"] - row["legacy"]
            remaining = row["saved"] - applied
        plans.append({**row, "total": total, "applied": applied, "remaining": remaining})
    # The old approval refused a request larger than the line's amount, on a line no longer
    # Obligated, or on an agreement other than a Contract or AA (it could be saved, never submitted).
    # Applying one here would push the amount below zero, or leave an edit this code can't clear or
    # submit (_check_line_can_be_de_obligated). Stop for manual handling.
    invalid = sum(
        1
        for plan in plans
        if plan["amount"] is None
        or plan["amount"] < plan["remaining"]
        or plan["status"] != "OBLIGATED"
        or not plan["supported"]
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
    # The edit keeps its own amount; its before-amounts come from the line minus what's already
    # applied. Then the line moves by the rest, keeping amount + total_de_obligated_amount (the CAN's
    # funding) unchanged.
    for plan in plans:
        if plan["edit_id"] is not None:
            op.get_bind().execute(
                sa.text(
                    "UPDATE ops.contract_modification_edit "
                    "SET new_value = to_jsonb(CAST(:saved AS float)), "
                    # From the live line, which a superuser may have changed since the request was saved.
                    "    old_value = to_jsonb(CAST(:before_amount AS float)), "
                    "    budget_line_total_de_obligated_to_date = :before_total, "
                    "    budget_line_original_obligated_amount = :original "
                    "WHERE id = :edit_id"
                ),
                {
                    "saved": plan["saved"],
                    "before_amount": plan["amount"] + plan["applied"],
                    "before_total": plan["total"] - plan["applied"],
                    "original": plan["amount"] + plan["total"],
                    "edit_id": plan["edit_id"],
                },
            )
        op.get_bind().execute(
            sa.text(
                "UPDATE ops.budget_line_item "
                "SET amount = amount - :remaining, total_de_obligated_amount = total_de_obligated_amount + :remaining "
                "WHERE id = :id"
            ),
            {"remaining": plan["remaining"], "id": plan["id"]},
        )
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
