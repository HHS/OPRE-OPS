"""Migration test for d4f6a8b3c7e2 (de-obligation approval support): its downgrade must refuse to
run while any budget line carries an approved de-obligation, because dropping
``total_de_obligated_amount`` would hand those funds back to the CAN.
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
    / "2026_11_24_1200-d4f6a8b3c7e2_add_de_obligation_approval_support.py"
)


def _load_migration_module():
    spec = importlib.util.spec_from_file_location("de_obligation_approval_support_migration", MIGRATION_PATH)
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


def test_downgrade_refuses_while_a_line_has_an_approved_de_obligation(loaded_db):
    migration = _load_migration_module()
    connection = loaded_db.connection()
    bli_id = connection.execute(text("SELECT id FROM ops.budget_line_item ORDER BY id LIMIT 1")).scalar()
    try:
        connection.execute(
            text("UPDATE ops.budget_line_item SET total_de_obligated_amount = 100 WHERE id = :id"), {"id": bli_id}
        )

        with pytest.raises(RuntimeError, match="Refusing to downgrade: 1 budget line"):
            with Operations.context(MigrationContext.configure(connection)):
                migration.downgrade()

        # It refuses before dropping anything.
        assert _column_exists(connection, "budget_line_item", "total_de_obligated_amount")
        assert _column_exists(connection, "contract_modification_edit", "budget_line_original_obligated_amount")
    finally:
        loaded_db.rollback()
