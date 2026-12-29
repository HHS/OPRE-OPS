"""add agreement pop mod type

OPS-6714: a Services Component added, deleted or re-dated on an Awarded agreement changes only the
agreement's period of performance, so it becomes an Agreement PoP modification instead of a
Modified Level of Effort one. Adds AGREEMENT_POP to both the modificationedittype enum (the edit's
own type, shown on its card) and the modtype enum (the mod's type, which picks its tracker steps).

Pending Services Component edits were recorded as MODIFIED_LOE, so they are retyped to
AGREEMENT_POP here. That includes edits in a request still in review, which have no agreement_mod_id
until approval: the Division Director then sees, and approves, the type the new code would assign.
Edits already attached to a modification, and the modification's own mod_type, are left as they
are: that modification was approved, and started procurement, as Modified LOE.

Downgrade refuses while an Agreement PoP modification is in procurement. Otherwise it retypes every
AGREEMENT_POP row, including version rows, to MODIFIED_LOE, and the change is not reversible: which
rows were Agreement PoP is not recorded, and upgrading again only retypes pending edits. A completed
Agreement PoP modification then reads Modified LOE while its tracker keeps the vendor steps
(Review & Submit to Vendor, Clarification & Review) skipped. Nothing shows a modification's
mod_type, and the tracker is read by each step's status, so what users see does not change.

Revision ID: e3b7c1f4a9d2
Revises: b6d2e9f41a73
Create Date: 2026-12-25 12:00:00.000000+00:00

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from alembic_postgresql_enum import TableReference
from alembic_postgresql_enum.sql_commands.indexes import TableIndex

# revision identifiers, used by Alembic.
revision: str = "e3b7c1f4a9d2"
down_revision: Union[str, None] = "b6d2e9f41a73"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

OLD_MOD_TYPES = ["NEW", "ADMIN", "AMOUNT_TBD", "AS_IS", "REPLACEMENT_AMOUNT_FINAL", "MODIFIED_LOE", "DE_OBLIGATION"]
NEW_MOD_TYPES = OLD_MOD_TYPES + ["AGREEMENT_POP"]

OLD_MODIFICATION_EDIT_TYPES = ["MODIFIED_LOE", "ADMIN_CHANGE", "DE_OBLIGATION"]
NEW_MODIFICATION_EDIT_TYPES = OLD_MODIFICATION_EDIT_TYPES + ["AGREEMENT_POP"]

# This index's WHERE clause compares against the modificationedittype enum, so syncing that
# enum's values must recreate it (see 2026_11_18_1200-ceb87e4d5c89_add_de_obligation_support.py).
PENDING_COR_INDEX = TableIndex(
    name="ix_contract_modification_edit_one_pending_cor_change",
    definition=(
        "CREATE UNIQUE INDEX ix_contract_modification_edit_one_pending_cor_change "
        "ON ops.contract_modification_edit USING btree (agreement_id) "
        "WHERE ((modification_type = 'ADMIN_CHANGE'::modificationedittype) "
        "AND ((field)::text = 'project_officer_id'::text) AND (agreement_mod_id IS NULL))"
    ),
)

# A Services Component's own edit: an "Add SC", a delete, or a period-of-performance date.
PENDING_SC_EDIT = "agreement_mod_id IS NULL AND services_component_id IS NOT NULL AND budget_line_item_id IS NULL"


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


def _sync_modification_edit_types(values) -> None:
    op.sync_enum_values(
        enum_schema="ops",
        enum_name="modificationedittype",
        new_values=values,
        affected_columns=[
            TableReference(
                table_schema="ops", table_name="contract_modification_edit", column_name="modification_type"
            ),
            TableReference(
                table_schema="ops", table_name="contract_modification_edit_version", column_name="modification_type"
            ),
        ],
        enum_values_to_rename=[],
        indexes_to_recreate=[PENDING_COR_INDEX],
    )


def upgrade() -> None:
    _sync_mod_types(NEW_MOD_TYPES)
    _sync_modification_edit_types(NEW_MODIFICATION_EDIT_TYPES)
    op.execute(
        "UPDATE ops.contract_modification_edit SET modification_type = 'AGREEMENT_POP' "
        f"WHERE modification_type = 'MODIFIED_LOE' AND {PENDING_SC_EDIT}"
    )
    # Raw SQL skips the ORM's versioning: bring every edit's current version row back in step with
    # the edit (in practice, the rows retyped above).
    op.execute(
        "UPDATE ops.contract_modification_edit_version AS version "
        "SET modification_type = edit.modification_type "
        "FROM ops.contract_modification_edit AS edit "
        "WHERE version.id = edit.id AND version.end_transaction_id IS NULL "
        "AND version.modification_type IS DISTINCT FROM edit.modification_type"
    )


def downgrade() -> None:
    # An Agreement PoP mod in procurement skips the vendor steps (Review & Submit to Vendor,
    # Clarification & Review). Retyped Modified LOE it would need them, but they'd stay skipped.
    pop_mods_in_procurement = (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT count(*) FROM ops.procurement_tracker AS tracker "
                "JOIN ops.procurement_action AS action ON action.id = tracker.procurement_action "
                "JOIN ops.agreement_mod AS mod ON mod.id = action.agreement_mod_id "
                "WHERE tracker.status = 'ACTIVE' AND mod.mod_type = 'AGREEMENT_POP'"
            )
        )
        .scalar()
    )
    if pop_mods_in_procurement:
        raise RuntimeError(
            f"Refusing to downgrade: {pop_mods_in_procurement} Agreement PoP modification(s) are in "
            "procurement. As Modified LOE they would need the vendor steps their trackers skip."
        )
    # Everything that is AGREEMENT_POP was Modified LOE before this revision.
    op.execute(
        "UPDATE ops.contract_modification_edit SET modification_type = 'MODIFIED_LOE' "
        "WHERE modification_type = 'AGREEMENT_POP'"
    )
    op.execute(
        "UPDATE ops.contract_modification_edit_version SET modification_type = 'MODIFIED_LOE' "
        "WHERE modification_type = 'AGREEMENT_POP'"
    )
    op.execute("UPDATE ops.agreement_mod SET mod_type = 'MODIFIED_LOE' WHERE mod_type = 'AGREEMENT_POP'")
    op.execute("UPDATE ops.agreement_mod_version SET mod_type = 'MODIFIED_LOE' WHERE mod_type = 'AGREEMENT_POP'")
    _sync_modification_edit_types(OLD_MODIFICATION_EDIT_TYPES)
    _sync_mod_types(OLD_MOD_TYPES)
