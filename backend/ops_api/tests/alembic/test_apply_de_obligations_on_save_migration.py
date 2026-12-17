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


def _add_pending_edit(connection, bli_id, agreement_id, new_value):
    return connection.execute(
        text(
            "INSERT INTO ops.contract_modification_edit "
            "(agreement_id, modification_type, budget_line_item_id, field, old_value, new_value, created_on) "
            "VALUES (:agreement_id, 'DE_OBLIGATION', :bli_id, 'requested_de_obligation_amount', "
            "to_jsonb(0), to_jsonb(CAST(:new_value AS float)), now()) RETURNING id"
        ),
        {"agreement_id": agreement_id, "bli_id": bli_id, "new_value": new_value},
    ).scalar()


def _set_snapshot(connection, edit_id, snapshot):
    connection.execute(
        text("UPDATE ops.contract_modification_edit SET budget_line_total_de_obligated_to_date = :s WHERE id = :id"),
        {"s": snapshot, "id": edit_id},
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


def test_upgrade_applies_a_pending_de_obligation_without_changing_the_can_funding(loaded_db):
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
        edit_id = _add_pending_edit(connection, bli_id, agreement_id, 100.005)

        _run(connection, migration.upgrade)

        amount_after, total_after = connection.execute(
            text("SELECT amount, total_de_obligated_amount FROM ops.budget_line_item WHERE id = :id"), {"id": bli_id}
        ).one()
        # Applied cent-rounded, and what the CAN counts (amount + total) doesn't move.
        assert amount_after == amount_before - Decimal("100.01")
        assert total_after == total_before + Decimal("100.01")
        assert amount_after + total_after == amount_before + total_before

        snapshot, new_value, old_value, original = connection.execute(
            text(
                "SELECT budget_line_total_de_obligated_to_date, new_value, old_value, "
                "budget_line_original_obligated_amount FROM ops.contract_modification_edit WHERE id = :id"
            ),
            {"id": edit_id},
        ).one()
        assert snapshot == Decimal("50")  # the total before this de-obligation
        assert new_value == 100.01
        # Refreshed from the live line (the pending edit was recorded with old_value 0).
        assert old_value == float(amount_before)
        assert original == amount_before + total_before
        assert not _column_exists(connection, "budget_line_item", "requested_de_obligation_amount")
        assert not _column_exists(connection, "budget_line_item_version", "requested_de_obligation_amount")
    finally:
        loaded_db.rollback()


@pytest.mark.parametrize("with_snapshot", [True, False], ids=["snapshot", "no-snapshot"])
def test_upgrade_keeps_a_correction_saved_before_it_ran(loaded_db, with_snapshot):
    """The prod jobs deploy the backend and run this migration independently. If this code served
    first, a correction moved the line by (saved - legacy) and changed the edit while the legacy
    column kept the old amount. The edit keeps the corrected amount, and the line ends up reduced by
    it. The current version rows of the line and its edit are kept in step with them. Without a
    snapshot (older legacy edits), what's applied is worked out from the legacy column."""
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
        # Legacy $100 pending, then this code corrected it to $150: it applied the $50 difference.
        connection.execute(
            text(
                "UPDATE ops.budget_line_item SET requested_de_obligation_amount = 100, "
                "amount = amount - 50, total_de_obligated_amount = total_de_obligated_amount + 50 WHERE id = :id"
            ),
            {"id": bli_id},
        )
        edit_id = _add_pending_edit(connection, bli_id, agreement_id, 150.0)
        if with_snapshot:
            _set_snapshot(connection, edit_id, total_before)
        _add_open_edit_version(connection, edit_id)

        _run(connection, migration.upgrade)

        amount_after, total_after = connection.execute(
            text("SELECT amount, total_de_obligated_amount FROM ops.budget_line_item WHERE id = :id"), {"id": bli_id}
        ).one()
        assert amount_after == amount_before - Decimal("150")
        assert total_after == total_before + Decimal("150")
        snapshot, new_value, old_value = connection.execute(
            text(
                "SELECT budget_line_total_de_obligated_to_date, new_value, old_value "
                "FROM ops.contract_modification_edit WHERE id = :id"
            ),
            {"id": edit_id},
        ).one()
        assert new_value == 150.0
        assert old_value == float(amount_before)
        assert snapshot == total_before
        open_versions = connection.execute(
            text(
                "SELECT amount, total_de_obligated_amount FROM ops.budget_line_item_version "
                "WHERE id = :id AND end_transaction_id IS NULL"
            ),
            {"id": bli_id},
        ).all()
        assert open_versions
        assert all(row == (amount_after, total_after) for row in open_versions)
        edit_versions = _open_edit_versions(connection, edit_id)
        assert edit_versions == [_edit_values(connection, edit_id)]
        assert edit_versions[0][:3] == (150.0, float(amount_before), total_before)
    finally:
        loaded_db.rollback()


def test_upgrade_applies_only_the_rest_of_a_de_obligation_an_old_worker_corrected(loaded_db):
    """This code saved $100 (and applied it) before the migration ran; an old worker then corrected
    it to $150, writing the legacy column and the edit but not the line. Only the other $50 is
    applied, not another $150."""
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
        connection.execute(
            text(
                "UPDATE ops.budget_line_item SET requested_de_obligation_amount = 150, "
                "amount = amount - 100, total_de_obligated_amount = total_de_obligated_amount + 100 WHERE id = :id"
            ),
            {"id": bli_id},
        )
        edit_id = _add_pending_edit(connection, bli_id, agreement_id, 150.0)
        _set_snapshot(connection, edit_id, total_before)

        _run(connection, migration.upgrade)

        amount_after, total_after = connection.execute(
            text("SELECT amount, total_de_obligated_amount FROM ops.budget_line_item WHERE id = :id"), {"id": bli_id}
        ).one()
        assert amount_after == amount_before - Decimal("150")
        assert total_after == total_before + Decimal("150")
        assert _edit_values(connection, edit_id)[:3] == (150.0, float(amount_before), total_before)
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
