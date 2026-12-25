"""Migration test for e3b7c1f4a9d2 (Agreement PoP mod type, OPS-6714): pending Services Component
edits recorded as Modified LOE become Agreement PoP, and nothing else is retyped. Downgrade turns
every Agreement PoP edit and mod back into Modified LOE.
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

    _run(connection, _load_migration_module().upgrade)

    assert _types(connection, ids) == {
        "sc_add": "AGREEMENT_POP",
        "sc_period": "AGREEMENT_POP",
        "sc_delete": "AGREEMENT_POP",
        "budget_line": "MODIFIED_LOE",
        # Already requested and reviewed as Modified LOE.
        "sc_in_a_mod": "MODIFIED_LOE",
    }


def test_downgrade_turns_agreement_pop_back_into_modified_loe(rows):
    connection, ids, agreement_mod_id = rows
    migration = _load_migration_module()
    _run(connection, migration.upgrade)
    connection.execute(
        text("UPDATE ops.agreement_mod SET mod_type = 'AGREEMENT_POP' WHERE id = :id"), {"id": agreement_mod_id}
    )

    _run(connection, migration.downgrade)

    assert set(_types(connection, ids).values()) == {"MODIFIED_LOE"}
    assert (
        connection.execute(
            text("SELECT mod_type::text FROM ops.agreement_mod WHERE id = :id"), {"id": agreement_mod_id}
        ).scalar_one()
        == "MODIFIED_LOE"
    )
    enum_values = connection.execute(text("SELECT unnest(enum_range(NULL::ops.modificationedittype))::text")).all()
    assert "AGREEMENT_POP" not in {value for (value,) in enum_values}
