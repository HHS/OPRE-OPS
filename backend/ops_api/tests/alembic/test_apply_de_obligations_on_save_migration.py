"""Migration test for 7a1e5c9d3b20 (apply de-obligations on save, OPS-6672).

Its upgrade applies any de-obligation still pending under the old behavior the way a save now
applies one, without changing the CAN's funding, before dropping the pending column. Its downgrade
must refuse while a de-obligation applied at save isn't in a modification yet, because the previous
code would apply it a second time on approval.

Each test runs in the test session's transaction and rolls back, DDL included.
"""

import importlib.util
from decimal import Decimal
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import text

MIGRATION_PATH = (
    Path(__file__).resolve().parents[3]
    / "alembic"
    / "versions"
    / "2026_12_16_1200-7a1e5c9d3b20_apply_de_obligations_on_save.py"
)


def _load_migration_module():
    spec = importlib.util.spec_from_file_location("apply_de_obligations_on_save_migration", MIGRATION_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _column_exists(connection, table, column):
    return bool(
        connection.execute(
            text(
                "SELECT 1 FROM information_schema.columns "
                "WHERE table_schema = 'ops' AND table_name = :table AND column_name = :column"
            ),
            {"table": table, "column": column},
        ).scalar()
    )


def _run(connection, step):
    with Operations.context(MigrationContext.configure(connection)):
        step()


def _a_budget_line(connection):
    return connection.execute(
        text(
            "SELECT bli.id, bli.agreement_id FROM ops.budget_line_item AS bli "
            "JOIN ops.agreement AS agreement ON agreement.id = bli.agreement_id "
            "WHERE bli.amount >= 1000 AND bli.status = 'OBLIGATED' "
            "AND agreement.agreement_type IN ('CONTRACT', 'AA') ORDER BY bli.id LIMIT 1"
        )
    ).one()


def _add_pending_edit(connection, bli_id, agreement_id, new_value, old_value=None):
    """A pending de-obligation edit as the old code wrote it: From is the line's amount unless given."""
    return connection.execute(
        text(
            "INSERT INTO ops.contract_modification_edit "
            "(agreement_id, modification_type, budget_line_item_id, field, old_value, new_value, created_on) "
            "VALUES (:agreement_id, 'DE_OBLIGATION', :bli_id, 'requested_de_obligation_amount', "
            "to_jsonb(CAST(coalesce(:old_value, (SELECT amount FROM ops.budget_line_item WHERE id = :bli_id)) "
            "AS float)), to_jsonb(CAST(:new_value AS float)), now()) RETURNING id"
        ),
        {"agreement_id": agreement_id, "bli_id": bli_id, "new_value": new_value, "old_value": old_value},
    ).scalar()


def _move_into_a_mod(connection, edit_id, agreement_id):
    """As this code's approval does: the edit joins a new mod on its agreement, and the legacy column
    is left alone."""
    agreement_mod_id = connection.execute(
        text(
            "INSERT INTO ops.agreement_mod (agreement_id, number, mod_type, created_on) "
            "VALUES (:agreement_id, 'OPS6672-TEST', 'DE_OBLIGATION', now()) RETURNING id"
        ),
        {"agreement_id": agreement_id},
    ).scalar()
    connection.execute(
        text("UPDATE ops.contract_modification_edit SET agreement_mod_id = :mod WHERE id = :id"),
        {"mod": agreement_mod_id, "id": edit_id},
    )
    assert (
        connection.execute(
            text("SELECT agreement_mod_id FROM ops.contract_modification_edit WHERE id = :id"), {"id": edit_id}
        ).scalar()
        == agreement_mod_id
    )


def _add_open_edit_version(connection, edit_id):
    """The edit's current sqlalchemy-continuum version row, as an ORM save would have written it."""
    columns = [
        name
        for (name,) in connection.execute(
            text(
                "SELECT v.column_name FROM information_schema.columns AS v "
                "JOIN information_schema.columns AS t ON t.table_schema = 'ops' "
                "  AND t.table_name = 'contract_modification_edit' AND t.column_name = v.column_name "
                "WHERE v.table_schema = 'ops' AND v.table_name = 'contract_modification_edit_version'"
            )
        )
    ]
    listed = ", ".join(columns)
    connection.execute(
        text(
            f"INSERT INTO ops.contract_modification_edit_version ({listed}, transaction_id, operation_type) "
            f"SELECT {listed}, (SELECT coalesce(max(id), 0) + 1 FROM ops.transaction), 0 "
            "FROM ops.contract_modification_edit WHERE id = :id"
        ),
        {"id": edit_id},
    )


def _open_edit_versions(connection, edit_id):
    return connection.execute(
        text(
            "SELECT new_value, old_value, budget_line_total_de_obligated_to_date, budget_line_original_obligated_amount "
            "FROM ops.contract_modification_edit_version WHERE id = :id AND end_transaction_id IS NULL"
        ),
        {"id": edit_id},
    ).all()


def _edit_values(connection, edit_id):
    return connection.execute(
        text(
            "SELECT new_value, old_value, budget_line_total_de_obligated_to_date, budget_line_original_obligated_amount "
            "FROM ops.contract_modification_edit WHERE id = :id"
        ),
        {"id": edit_id},
    ).one()


@pytest.mark.parametrize("edit", ["pending", "approved-into-a-mod", "none"])
def test_upgrade_applies_a_pending_de_obligation_without_changing_the_can_funding(loaded_db, edit):
    """approved-into-a-mod: this code approved an untouched legacy request before the migration ran,
    moving its edit into a mod but leaving the column set. none: a column with no edit at all."""
    migration = _load_migration_module()
    connection = loaded_db.connection()
    bli_id, agreement_id = _a_budget_line(connection)
    try:
        # The database is already at head: put back the column the upgrade drops.
        connection.execute(text("ALTER TABLE ops.budget_line_item ADD COLUMN requested_de_obligation_amount NUMERIC"))
        connection.execute(
            text("ALTER TABLE ops.budget_line_item_version ADD COLUMN requested_de_obligation_amount NUMERIC")
        )
        connection.execute(
            text(
                "UPDATE ops.budget_line_item "
                "SET total_de_obligated_amount = 50, requested_de_obligation_amount = 100.005 WHERE id = :id"
            ),
            {"id": bli_id},
        )
        amount_before, total_before = connection.execute(
            text("SELECT amount, total_de_obligated_amount FROM ops.budget_line_item WHERE id = :id"), {"id": bli_id}
        ).one()
        edit_id = None
        if edit != "none":
            edit_id = _add_pending_edit(connection, bli_id, agreement_id, 100.005)
            if edit == "approved-into-a-mod":
                _move_into_a_mod(connection, edit_id, agreement_id)
            _add_open_edit_version(connection, edit_id)

        _run(connection, migration.upgrade)

        amount_after, total_after = connection.execute(
            text("SELECT amount, total_de_obligated_amount FROM ops.budget_line_item WHERE id = :id"), {"id": bli_id}
        ).one()
        # Applied cent-rounded, and what the CAN counts (amount + total) doesn't move.
        assert amount_after == amount_before - Decimal("100.01")
        assert total_after == total_before + Decimal("100.01")
        assert amount_after + total_after == amount_before + total_before

        assert not _column_exists(connection, "budget_line_item", "requested_de_obligation_amount")
        assert not _column_exists(connection, "budget_line_item_version", "requested_de_obligation_amount")
        if edit_id is None:
            return
        snapshot, new_value, old_value, original = connection.execute(
            text(
                "SELECT budget_line_total_de_obligated_to_date, new_value, old_value, "
                "budget_line_original_obligated_amount FROM ops.contract_modification_edit WHERE id = :id"
            ),
            {"id": edit_id},
        ).one()
        assert snapshot == Decimal("50")  # the total before this de-obligation
        assert new_value == 100.01
        assert old_value == float(amount_before)
        assert original == amount_before + total_before
        # The edit's current version row is kept in step with it (raw SQL skips the ORM's versioning).
        assert _open_edit_versions(connection, edit_id) == [_edit_values(connection, edit_id)]
    finally:
        loaded_db.rollback()


@pytest.mark.parametrize("in_mod", [False, True], ids=["pending", "approved-into-a-mod"])
@pytest.mark.parametrize(
    "touched_by",
    ["new-code-correction", "old-worker-correction"],
)
def test_upgrade_refuses_a_pending_de_obligation_the_new_code_touched(loaded_db, touched_by, in_mod):
    """The prod jobs deploy the backend and run this migration independently, so both codes can
    write before it runs, and what's already applied can't be worked out reliably. Refuse instead.

    new-code-correction: a legacy $100 request corrected to $150 by this code, which moved the line
    by the $50 difference (it reads a pending edit as applied).
    old-worker-correction: this code saved and applied $100, then an old worker corrected it to $150,
    writing the column and re-adding the edit (From carried over, snapshot the live total) but not
    moving the line.
    approved-into-a-mod: this code's Division Director approval then moved the edit into a mod,
    leaving the column set.
    """
    migration = _load_migration_module()
    connection = loaded_db.connection()
    bli_id, agreement_id = _a_budget_line(connection)
    try:
        connection.execute(text("ALTER TABLE ops.budget_line_item ADD COLUMN requested_de_obligation_amount NUMERIC"))
        connection.execute(
            text("ALTER TABLE ops.budget_line_item_version ADD COLUMN requested_de_obligation_amount NUMERIC")
        )
        amount_before, total_before = connection.execute(
            text("SELECT amount, total_de_obligated_amount FROM ops.budget_line_item WHERE id = :id"), {"id": bli_id}
        ).one()
        if touched_by == "new-code-correction":
            legacy, moved, edit_from = 100, 50, amount_before + 100
        else:
            legacy, moved, edit_from = 150, 100, amount_before
        connection.execute(
            text(
                "UPDATE ops.budget_line_item SET requested_de_obligation_amount = :legacy, "
                "amount = amount - :moved, total_de_obligated_amount = total_de_obligated_amount + :moved "
                "WHERE id = :id"
            ),
            {"legacy": legacy, "moved": moved, "id": bli_id},
        )
        edit_id = _add_pending_edit(connection, bli_id, agreement_id, 150.0, old_value=edit_from)
        if in_mod:
            _move_into_a_mod(connection, edit_id, agreement_id)

        with pytest.raises(
            RuntimeError,
            match=rf"Refusing to upgrade: the de-obligation edit on 1 budget line.*budget line ids {bli_id}\.",
        ):
            _run(connection, migration.upgrade)

        amount_after = connection.execute(
            text("SELECT amount FROM ops.budget_line_item WHERE id = :id"), {"id": bli_id}
        ).scalar()
        assert amount_after == amount_before - moved
        assert _column_exists(connection, "budget_line_item", "requested_de_obligation_amount")
    finally:
        loaded_db.rollback()


def test_upgrade_refuses_a_pending_de_obligation_larger_than_the_line(loaded_db):
    """A request the old approval would have refused (the amount has since dropped below it)."""
    migration = _load_migration_module()
    connection = loaded_db.connection()
    bli_id, _ = _a_budget_line(connection)
    try:
        connection.execute(text("ALTER TABLE ops.budget_line_item ADD COLUMN requested_de_obligation_amount NUMERIC"))
        connection.execute(
            text("UPDATE ops.budget_line_item SET requested_de_obligation_amount = amount + 1 WHERE id = :id"),
            {"id": bli_id},
        )

        with pytest.raises(RuntimeError, match="Refusing to upgrade: 1 pending de-obligation"):
            _run(connection, migration.upgrade)

        assert _column_exists(connection, "budget_line_item", "requested_de_obligation_amount")
    finally:
        loaded_db.rollback()


@pytest.mark.parametrize("change", ["amount", "date_needed"])
def test_upgrade_refuses_a_pending_de_obligation_on_a_line_with_an_amount_change_in_review(loaded_db, change):
    """A save now refuses a line in review. Approving an amount change after the migration applied
    the de-obligation would write its amount over the reduced one while total_de_obligated_amount
    keeps the reduction, overstating the CAN. A change in review that isn't to the amount is safe."""
    migration = _load_migration_module()
    connection = loaded_db.connection()
    bli_id, agreement_id = _a_budget_line(connection)
    try:
        connection.execute(text("ALTER TABLE ops.budget_line_item ADD COLUMN requested_de_obligation_amount NUMERIC"))
        connection.execute(
            text("ALTER TABLE ops.budget_line_item_version ADD COLUMN requested_de_obligation_amount NUMERIC")
        )
        connection.execute(
            text("UPDATE ops.budget_line_item SET requested_de_obligation_amount = 100 WHERE id = :id"),
            {"id": bli_id},
        )
        _add_pending_edit(connection, bli_id, agreement_id, 100.0)
        connection.execute(
            text(
                "INSERT INTO ops.change_request (change_request_type, status, requested_change_data, "
                "agreement_id, budget_line_item_id, created_on) "
                "VALUES ('BUDGET_LINE_ITEM_CHANGE_REQUEST', 'IN_REVIEW', jsonb_build_object(:field, 1), "
                ":agreement_id, :bli_id, now())"
            ),
            {"field": change, "agreement_id": agreement_id, "bli_id": bli_id},
        )
        amount_before = connection.execute(
            text("SELECT amount FROM ops.budget_line_item WHERE id = :id"), {"id": bli_id}
        ).scalar()

        if change == "amount":
            with pytest.raises(
                RuntimeError,
                match=rf"Refusing to upgrade: 1 pending de-obligation.*amount change.*budget line ids {bli_id}\.",
            ):
                _run(connection, migration.upgrade)
            assert _column_exists(connection, "budget_line_item", "requested_de_obligation_amount")
            assert (
                connection.execute(
                    text("SELECT amount FROM ops.budget_line_item WHERE id = :id"), {"id": bli_id}
                ).scalar()
                == amount_before
            )
        else:
            _run(connection, migration.upgrade)
            assert not _column_exists(connection, "budget_line_item", "requested_de_obligation_amount")
    finally:
        loaded_db.rollback()


def test_upgrade_refuses_a_pending_de_obligation_on_a_line_no_longer_obligated(loaded_db):
    """A request the old approval would have refused (the line has since left Obligated)."""
    migration = _load_migration_module()
    connection = loaded_db.connection()
    bli_id, _ = _a_budget_line(connection)
    try:
        connection.execute(text("ALTER TABLE ops.budget_line_item ADD COLUMN requested_de_obligation_amount NUMERIC"))
        connection.execute(
            text(
                "UPDATE ops.budget_line_item SET status = 'IN_EXECUTION', requested_de_obligation_amount = 100 "
                "WHERE id = :id"
            ),
            {"id": bli_id},
        )

        with pytest.raises(RuntimeError, match="Refusing to upgrade: 1 pending de-obligation"):
            _run(connection, migration.upgrade)

        assert _column_exists(connection, "budget_line_item", "requested_de_obligation_amount")
    finally:
        loaded_db.rollback()


def test_upgrade_refuses_a_pending_de_obligation_outside_a_contract_or_aa(loaded_db):
    """The old code saved a de-obligation on any Awarded agreement but only submitted Contract/AA ones;
    this code can't clear or submit the rest, so applying one would strand it."""
    migration = _load_migration_module()
    connection = loaded_db.connection()
    bli_id, agreement_id = _a_budget_line(connection)
    try:
        connection.execute(text("ALTER TABLE ops.budget_line_item ADD COLUMN requested_de_obligation_amount NUMERIC"))
        connection.execute(
            text("UPDATE ops.agreement SET agreement_type = 'GRANT' WHERE id = :id"), {"id": agreement_id}
        )
        connection.execute(
            text("UPDATE ops.budget_line_item SET requested_de_obligation_amount = 100 WHERE id = :id"),
            {"id": bli_id},
        )
        amount_before = connection.execute(
            text("SELECT amount FROM ops.budget_line_item WHERE id = :id"), {"id": bli_id}
        ).scalar()

        with pytest.raises(RuntimeError, match="Refusing to upgrade: 1 pending de-obligation"):
            _run(connection, migration.upgrade)

        assert _column_exists(connection, "budget_line_item", "requested_de_obligation_amount")
        assert (
            connection.execute(text("SELECT amount FROM ops.budget_line_item WHERE id = :id"), {"id": bli_id}).scalar()
            == amount_before
        )
    finally:
        loaded_db.rollback()


def _a_line_in_a_mod_in_procurement(connection):
    agreement_mod_id, agreement_id = connection.execute(
        text(
            "SELECT action.agreement_mod_id, action.agreement_id FROM ops.procurement_action AS action "
            "JOIN ops.procurement_tracker AS tracker ON tracker.procurement_action = action.id "
            "WHERE action.agreement_mod_id IS NOT NULL AND tracker.status = 'ACTIVE' LIMIT 1"
        )
    ).one()
    bli_id = connection.execute(
        text("SELECT id FROM ops.budget_line_item WHERE agreement_id = :id ORDER BY id LIMIT 1"),
        {"id": agreement_id},
    ).scalar()
    return bli_id, agreement_id, agreement_mod_id


def _add_edit_in_mod(connection, bli_id, agreement_id, agreement_mod_id, new_value):
    edit_id = _add_pending_edit(connection, bli_id, agreement_id, new_value)
    connection.execute(
        text("UPDATE ops.contract_modification_edit SET agreement_mod_id = :mod WHERE id = :id"),
        {"mod": agreement_mod_id, "id": edit_id},
    )


@pytest.mark.parametrize("second_in_mod", [False, True], ids=["pending-beside-in-mod", "two-in-mod"])
def test_upgrade_refuses_a_line_with_more_than_one_editable_de_obligation(loaded_db, second_in_mod):
    """The old code could leave a later request pending beside an approved one in a mod in
    procurement, or batch two approved ones into it; this code edits one per line, so they must be
    reconciled first."""
    migration = _load_migration_module()
    connection = loaded_db.connection()
    try:
        connection.execute(text("ALTER TABLE ops.budget_line_item ADD COLUMN requested_de_obligation_amount NUMERIC"))
        bli_id, agreement_id, agreement_mod_id = _a_line_in_a_mod_in_procurement(connection)
        _add_edit_in_mod(connection, bli_id, agreement_id, agreement_mod_id, 100.0)
        if second_in_mod:
            _add_edit_in_mod(connection, bli_id, agreement_id, agreement_mod_id, 50.0)
        else:
            _add_pending_edit(connection, bli_id, agreement_id, 50.0)

        with pytest.raises(RuntimeError, match="Refusing to upgrade: 1 budget line"):
            _run(connection, migration.upgrade)

        assert _column_exists(connection, "budget_line_item", "requested_de_obligation_amount")
    finally:
        loaded_db.rollback()


@pytest.mark.parametrize(
    "freeze",
    [
        "status = 'COMPLETED'",
        "pre_award_approval_requested = true, pre_award_approval_status = NULL",
    ],
    ids=["pre-award-completed", "pre-award-requested"],
)
def test_upgrade_allows_a_pending_de_obligation_beside_one_in_a_frozen_mod(loaded_db, freeze):
    """A mod frozen at Pre-Award keeps its de-obligation as final, as the current-edit lookup does,
    so a later pending one on the same line is the only editable one and the upgrade goes ahead."""
    migration = _load_migration_module()
    connection = loaded_db.connection()
    try:
        connection.execute(text("ALTER TABLE ops.budget_line_item ADD COLUMN requested_de_obligation_amount NUMERIC"))
        connection.execute(
            text("ALTER TABLE ops.budget_line_item_version ADD COLUMN requested_de_obligation_amount NUMERIC")
        )
        bli_id, agreement_id, agreement_mod_id = _a_line_in_a_mod_in_procurement(connection)
        connection.execute(
            text(
                f"UPDATE ops.procurement_tracker_step SET {freeze} WHERE step_type = 'PRE_AWARD' "
                "AND procurement_tracker_id IN (SELECT tracker.id FROM ops.procurement_tracker AS tracker "
                "JOIN ops.procurement_action AS action ON tracker.procurement_action = action.id "
                "WHERE action.agreement_mod_id = :mod AND tracker.status = 'ACTIVE')"
            ),
            {"mod": agreement_mod_id},
        )
        _add_edit_in_mod(connection, bli_id, agreement_id, agreement_mod_id, 100.0)
        _add_pending_edit(connection, bli_id, agreement_id, 50.0)

        _run(connection, migration.upgrade)

        assert not _column_exists(connection, "budget_line_item", "requested_de_obligation_amount")
    finally:
        loaded_db.rollback()


def test_downgrade_refuses_while_a_saved_de_obligation_isnt_in_a_modification(loaded_db):
    migration = _load_migration_module()
    connection = loaded_db.connection()
    bli_id, agreement_id = _a_budget_line(connection)
    try:
        _add_pending_edit(connection, bli_id, agreement_id, 100.0)

        with pytest.raises(RuntimeError, match="Refusing to downgrade: 1 de-obligation"):
            _run(connection, migration.downgrade)

        assert not _column_exists(connection, "budget_line_item", "requested_de_obligation_amount")
    finally:
        loaded_db.rollback()


def test_downgrade_restores_the_column_when_nothing_is_pending(loaded_db):
    migration = _load_migration_module()
    connection = loaded_db.connection()
    try:
        connection.execute(
            text(
                "DELETE FROM ops.contract_modification_edit "
                "WHERE modification_type = 'DE_OBLIGATION' AND agreement_mod_id IS NULL"
            )
        )

        _run(connection, migration.downgrade)

        assert _column_exists(connection, "budget_line_item", "requested_de_obligation_amount")
        assert _column_exists(connection, "budget_line_item_version", "requested_de_obligation_amount")
    finally:
        loaded_db.rollback()
