"""add de-obligation approval support

OPS-6489: approving a de-obligation contract modification. Adds the DE_OBLIGATION modtype value
(for a request that is de-obligation edits only) and a total_de_obligated_amount column on
budget_line_item: a running total, incremented by the approved delta each time a line's
de-obligation is approved. Added back to the live amount (see can_funding_amount /
original_obligated_amount on the model), it keeps the line's original amount, the cumulative
total de-obligated to date, and CAN funding calculations all correct even if amount is changed
again later for a reason unrelated to de-obligation.

Also adds budget_line_original_obligated_amount/budget_line_total_de_obligated_to_date columns
on contract_modification_edit: a snapshot taken when the de-obligation is recorded, so these
stay viewable on the modification record even if the budget line itself is later deleted,
matching this model's own existing snapshot-for-survivability convention (see its docstring).

Revision ID: d4f6a8b3c7e2
Revises: ceb87e4d5c89
Create Date: 2026-11-24 12:00:00.000000+00:00

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from alembic_postgresql_enum import TableReference

# revision identifiers, used by Alembic.
revision: str = "d4f6a8b3c7e2"
down_revision: Union[str, None] = "ceb87e4d5c89"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

OLD_MOD_TYPES = ["NEW", "ADMIN", "AMOUNT_TBD", "AS_IS", "REPLACEMENT_AMOUNT_FINAL", "MODIFIED_LOE"]
NEW_MOD_TYPES = OLD_MOD_TYPES + ["DE_OBLIGATION"]


def _sync_mod_types(values) -> None:
    op.sync_enum_values(
        enum_schema="ops",
        enum_name="modtype",
        new_values=values,
        affected_columns=[
            TableReference(table_schema="ops", table_name="agreement_mod", column_name="mod_type"),
            TableReference(table_schema="ops", table_name="agreement_mod_version", column_name="mod_type"),
        ],
        enum_values_to_rename=[],
    )


def upgrade() -> None:
    _sync_mod_types(NEW_MOD_TYPES)
    op.add_column(
        "budget_line_item",
        sa.Column("total_de_obligated_amount", sa.Numeric(12, 2), nullable=False, server_default="0"),
    )
    op.add_column(
        "budget_line_item_version",
        sa.Column(
            "total_de_obligated_amount", sa.Numeric(12, 2), autoincrement=False, nullable=True, server_default="0"
        ),
    )
    op.add_column(
        "contract_modification_edit",
        sa.Column("budget_line_original_obligated_amount", sa.Numeric(12, 2), nullable=True),
    )
    op.add_column(
        "contract_modification_edit",
        sa.Column("budget_line_total_de_obligated_to_date", sa.Numeric(12, 2), nullable=True),
    )
    op.add_column(
        "contract_modification_edit_version",
        sa.Column(
            "budget_line_original_obligated_amount", sa.Numeric(12, 2), autoincrement=False, nullable=True
        ),
    )
    op.add_column(
        "contract_modification_edit_version",
        sa.Column(
            "budget_line_total_de_obligated_to_date", sa.Numeric(12, 2), autoincrement=False, nullable=True
        ),
    )


def downgrade() -> None:
    # Dropping total_de_obligated_amount while `amount` stays reduced would quietly hand every
    # approved de-obligation back to its CAN, with no way to rebuild the original afterwards.
    de_obligated_lines = (
        op.get_bind()
        .execute(sa.text("SELECT count(*) FROM ops.budget_line_item WHERE total_de_obligated_amount <> 0"))
        .scalar()
    )
    if de_obligated_lines:
        raise RuntimeError(
            f"Refusing to downgrade: {de_obligated_lines} budget line(s) have approved de-obligations. "
            "Reverse them first, or their CAN balances would be overstated."
        )
    op.drop_column("contract_modification_edit_version", "budget_line_total_de_obligated_to_date")
    op.drop_column("contract_modification_edit_version", "budget_line_original_obligated_amount")
    op.drop_column("contract_modification_edit", "budget_line_total_de_obligated_to_date")
    op.drop_column("contract_modification_edit", "budget_line_original_obligated_amount")
    op.drop_column("budget_line_item_version", "total_de_obligated_amount")
    op.drop_column("budget_line_item", "total_de_obligated_amount")
    op.execute("UPDATE ops.agreement_mod SET mod_type = NULL WHERE mod_type = 'DE_OBLIGATION'")
    op.execute("UPDATE ops.agreement_mod_version SET mod_type = NULL WHERE mod_type = 'DE_OBLIGATION'")
    _sync_mod_types(OLD_MOD_TYPES)
