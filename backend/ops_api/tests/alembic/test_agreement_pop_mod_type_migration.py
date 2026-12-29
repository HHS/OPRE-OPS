"""Migration test for e3b7c1f4a9d2 (Agreement PoP mod type, OPS-6714): pending Services Component
edits recorded as Modified LOE become Agreement PoP, with their current version rows kept in step,
and nothing else is retyped. Downgrade turns every Agreement PoP edit and mod back into Modified LOE.
"""

import importlib.util
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import text

MIGRATION_PATH = (
    Path(__file__).resolve().parents[3]
    / "alembic"
    / "versions"
    / "2026_12_25_1200-e3b7c1f4a9d2_add_agreement_pop_mod_type.py"
)
# services_component_id has no FK (rows outlive the SC), so any id works here.
SC_ID = 987655


def _load_migration_module():
    spec = importlib.util.spec_from_file_location("agreement_pop_mod_type_migration", MIGRATION_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _run(connection, step):
    with Operations.context(MigrationContext.configure(connection)):
        step()


def _insert(connection, agreement_id, field, *, sc_id=None, bli_id=None, agreement_mod_id=None):
    return connection.execute(
        text(
            "INSERT INTO ops.contract_modification_edit (agreement_id, modification_type, services_component_id, "
            "budget_line_item_id, field, requested_on, agreement_mod_id) "
            "VALUES (:agreement_id, 'MODIFIED_LOE', :sc_id, :bli_id, :field, now(), :agreement_mod_id) RETURNING id"
        ),
        {
            "agreement_id": agreement_id,
            "sc_id": sc_id,
            "bli_id": bli_id,
            "field": field,
            "agreement_mod_id": agreement_mod_id,
        },
    ).scalar_one()


VERSIONED_TABLES = {"contract_modification_edit", "agreement_mod"}


def _add_open_version(connection, table, row_id):
    """The row's current sqlalchemy-continuum version row, as an ORM save would have written it."""
    assert table in VERSIONED_TABLES
    columns = [
        name
        for (name,) in connection.execute(
            text(
                "SELECT v.column_name FROM information_schema.columns AS v "
                "JOIN information_schema.columns AS t ON t.table_schema = 'ops' "
                "  AND t.table_name = :table AND t.column_name = v.column_name "
                "WHERE v.table_schema = 'ops' AND v.table_name = :table || '_version'"
            ),
            {"table": table},
        )
    ]
    listed = ", ".join(columns)
    connection.execute(
        text(
            f"INSERT INTO ops.{table}_version ({listed}, transaction_id, operation_type) "
            f"SELECT {listed}, (SELECT coalesce(max(id), 0) + 1 FROM ops.transaction), 0 "
            f"FROM ops.{table} WHERE id = :id"
        ),
        {"id": row_id},
    )


def _add_open_edit_version(connection, edit_id):
    _add_open_version(connection, "contract_modification_edit", edit_id)


def _open_version_type(connection, edit_id):
    return connection.execute(
        text(
            "SELECT modification_type::text FROM ops.contract_modification_edit_version "
            "WHERE id = :id AND end_transaction_id IS NULL"
        ),
        {"id": edit_id},
    ).scalar_one()


def _open_mod_version_type(connection, mod_id):
    return connection.execute(
        text("SELECT mod_type::text FROM ops.agreement_mod_version " "WHERE id = :id AND end_transaction_id IS NULL"),
        {"id": mod_id},
    ).scalar_one()


def _types(connection, ids):
    rows = connection.execute(
        text("SELECT id, modification_type::text FROM ops.contract_modification_edit WHERE id = ANY(:ids)"),
        {"ids": list(ids.values())},
    ).all()
    by_id = dict(rows)
    return {name: by_id[row_id] for name, row_id in ids.items()}


@pytest.fixture()
def rows(loaded_db):
    """A pending SC edit of each kind, a pending budget line edit, and an SC edit already in a mod."""
    connection = loaded_db.connection()
    agreement_mod_id, agreement_id = connection.execute(
        text("SELECT id, agreement_id FROM ops.agreement_mod ORDER BY id LIMIT 1")
    ).one()
    bli_id = connection.execute(
        text("SELECT id FROM ops.budget_line_item WHERE agreement_id = :id ORDER BY id LIMIT 1"),
        {"id": agreement_id},
    ).scalar_one()
    ids = {
        "sc_add": _insert(connection, agreement_id, "services_component_create", sc_id=SC_ID),
        "sc_period": _insert(connection, agreement_id, "period_end", sc_id=SC_ID + 1),
        "sc_delete": _insert(connection, agreement_id, "delete", sc_id=SC_ID + 2),
        "budget_line": _insert(connection, agreement_id, "amount", bli_id=bli_id),
        "sc_in_a_mod": _insert(
            connection, agreement_id, "period_start", sc_id=SC_ID + 3, agreement_mod_id=agreement_mod_id
        ),
    }
    yield connection, ids, agreement_mod_id
    loaded_db.rollback()


def test_upgrade_retypes_only_pending_services_component_edits(rows):
    connection, ids, _ = rows
    for name in ("sc_period", "budget_line"):
        _add_open_edit_version(connection, ids[name])

    _run(connection, _load_migration_module().upgrade)

    assert _types(connection, ids) == {
        "sc_add": "AGREEMENT_POP",
        "sc_period": "AGREEMENT_POP",
        "sc_delete": "AGREEMENT_POP",
        "budget_line": "MODIFIED_LOE",
        # Already requested and reviewed as Modified LOE.
        "sc_in_a_mod": "MODIFIED_LOE",
    }
    # Raw SQL skips the ORM's versioning, so the migration keeps the current version row in step.
    assert _open_version_type(connection, ids["sc_period"]) == "AGREEMENT_POP"
    assert _open_version_type(connection, ids["budget_line"]) == "MODIFIED_LOE"


def _enum_values(connection, enum_name):
    return {value for (value,) in connection.execute(text(f"SELECT unnest(enum_range(NULL::ops.{enum_name}))::text"))}


def test_downgrade_turns_agreement_pop_back_into_modified_loe(rows):
    connection, ids, agreement_mod_id = rows
    migration = _load_migration_module()
    _add_open_edit_version(connection, ids["sc_period"])
    _run(connection, migration.upgrade)
    assert _open_version_type(connection, ids["sc_period"]) == "AGREEMENT_POP"
    # A mod with no tracker in procurement, so the downgrade's guard lets it through.
    pop_mod_id = connection.execute(
        text(
            "INSERT INTO ops.agreement_mod (agreement_id, mod_type) "
            "SELECT agreement_id, 'AGREEMENT_POP' FROM ops.agreement_mod WHERE id = :id RETURNING id"
        ),
        {"id": agreement_mod_id},
    ).scalar_one()
    _add_open_version(connection, "agreement_mod", pop_mod_id)
    assert _open_mod_version_type(connection, pop_mod_id) == "AGREEMENT_POP"

    _run(connection, migration.downgrade)

    assert set(_types(connection, ids).values()) == {"MODIFIED_LOE"}
    assert (
        connection.execute(
            text("SELECT mod_type::text FROM ops.agreement_mod WHERE id = :id"), {"id": pop_mod_id}
        ).scalar_one()
        == "MODIFIED_LOE"
    )
    # The version tables are retyped too, or the enum couldn't drop the value.
    assert _open_version_type(connection, ids["sc_period"]) == "MODIFIED_LOE"
    assert _open_mod_version_type(connection, pop_mod_id) == "MODIFIED_LOE"
    assert "AGREEMENT_POP" not in _enum_values(connection, "modificationedittype")
    assert "AGREEMENT_POP" not in _enum_values(connection, "modtype")


def test_downgrade_refuses_while_an_agreement_pop_mod_is_in_procurement(rows):
    """As Modified LOE the mod would need the vendor steps its tracker skips (OPS-6712)."""
    connection, _, agreement_mod_id = rows
    migration = _load_migration_module()
    _run(connection, migration.upgrade)
    assert connection.execute(
        text(
            "SELECT count(*) FROM ops.procurement_tracker AS tracker "
            "JOIN ops.procurement_action AS action ON action.id = tracker.procurement_action "
            "WHERE action.agreement_mod_id = :id AND tracker.status = 'ACTIVE'"
        ),
        {"id": agreement_mod_id},
    ).scalar_one(), "the seeded mod is expected to be in procurement"
    connection.execute(
        text("UPDATE ops.agreement_mod SET mod_type = 'AGREEMENT_POP' WHERE id = :id"), {"id": agreement_mod_id}
    )

    with pytest.raises(RuntimeError, match="Refusing to downgrade: 1 Agreement PoP modification"):
        _run(connection, migration.downgrade)

    # It refuses before changing anything.
    assert "AGREEMENT_POP" in _enum_values(connection, "modificationedittype")
