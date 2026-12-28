"""contract mod tracker uses the 5 modification steps

OPS-6712: a contract mod's Procurement Tracker has 5 steps, not an award's 6. It reuses the award
step rows (Modification Planning is step 1, Review & Submit to Vendor step 2, Clarification &
Review step 3, Pre-Execution step 5, Execution step 6) and step 4 (Evaluation) has no mod step.
A Modified LOE mod goes through all 5; every other type goes through steps 1, 5 and 6.

Under OPS-6513 only an As-Is mod skipped steps (2-4), so an active Admin, De-obligation or
Modified LOE mod has steps this rule now skips. This marks those steps SKIPPED on every ACTIVE
contract-mod tracker, unless they're already COMPLETED, and, if the tracker sits on one of them,
moves it on to the next step it still goes through, which then starts today. A completed step stays
COMPLETED, so the tracker still shows that work was done. A newly skipped step only changes status:
whatever was entered on it, its start date included, stays in its columns. Award trackers and
completed mod trackers aren't touched.

Revision ID: b6d2e9f41a73
Revises: 7a1e5c9d3b20
Create Date: 2026-12-24 12:00:00.000000+00:00

"""

import datetime
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b6d2e9f41a73"
down_revision: Union[str, None] = "7a1e5c9d3b20"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# The ACTIVE trackers of contract mods (a MODIFICATION action with an agreement_mod), and the
# step types each one's mod type doesn't need: models.procurement_workflow.skipped_step_types_for_mod.
_MOD_STEPS_TO_SKIP = """
    SELECT step.id AS step_id, step.procurement_tracker_id AS tracker_id
    FROM ops.procurement_tracker AS tracker
    JOIN ops.procurement_action AS action ON action.id = tracker.procurement_action
    JOIN ops.agreement_mod AS mod ON mod.id = action.agreement_mod_id
    JOIN ops.procurement_tracker_step AS step ON step.procurement_tracker_id = tracker.id
    WHERE tracker.status = 'ACTIVE'
      AND step.status NOT IN ('SKIPPED', 'COMPLETED')
      AND (
        step.step_type = 'EVALUATION'
        OR (
          step.step_type IN ('PRE_SOLICITATION', 'SOLICITATION')
          AND mod.mod_type IS DISTINCT FROM 'MODIFIED_LOE'
        )
      )
"""


def upgrade() -> None:
    connection = op.get_bind()
    rows = connection.execute(sa.text(_MOD_STEPS_TO_SKIP)).all()
    if not rows:
        return
    step_ids = [row.step_id for row in rows]
    tracker_ids = sorted({row.tracker_id for row in rows})

    connection.execute(
        sa.text(
            "UPDATE ops.procurement_tracker_step SET status = 'SKIPPED' WHERE id = ANY(:step_ids)"
        ),
        {"step_ids": step_ids},
    )

    # A tracker on a step that's now skipped moves on to the next step it goes through. Step 6
    # (Execution) is never skipped, so there always is one.
    moved = connection.execute(
        sa.text("""
            UPDATE ops.procurement_tracker AS tracker
            SET active_step_number = (
                SELECT min(next.step_number) FROM ops.procurement_tracker_step AS next
                WHERE next.procurement_tracker_id = tracker.id
                  AND next.step_number > tracker.active_step_number
                  AND next.status <> 'SKIPPED'
            )
            FROM ops.procurement_tracker_step AS active
            WHERE tracker.id = ANY(:tracker_ids)
              AND active.procurement_tracker_id = tracker.id
              AND active.step_number = tracker.active_step_number
              AND active.status = 'SKIPPED'
            RETURNING tracker.id, tracker.active_step_number
            """),
        {"tracker_ids": tracker_ids},
    ).all()
    # The app dates a step's start in Python (date.today()), not the database's time zone.
    today = datetime.date.today()
    moved_step_ids = []
    for tracker_id, active_step_number in moved:
        moved_step_ids += (
            connection.execute(
                sa.text(
                    "UPDATE ops.procurement_tracker_step SET status = 'ACTIVE', step_start_date = :today "
                    "WHERE procurement_tracker_id = :tracker_id AND step_number = :step_number AND status = 'PENDING' "
                    "RETURNING id"
                ),
                {"tracker_id": tracker_id, "step_number": active_step_number, "today": today},
            )
            .scalars()
            .all()
        )

    # Raw SQL skips sqlalchemy-continuum: keep each changed row's current version in step with it.
    connection.execute(
        sa.text(
            "UPDATE ops.procurement_tracker_step_version AS version "
            "SET status = step.status, step_start_date = step.step_start_date "
            "FROM ops.procurement_tracker_step AS step "
            "WHERE version.id = step.id AND version.end_transaction_id IS NULL AND step.id = ANY(:step_ids)"
        ),
        {"step_ids": step_ids + moved_step_ids},
    )
    connection.execute(
        sa.text(
            "UPDATE ops.procurement_tracker_version AS version "
            "SET active_step_number = tracker.active_step_number "
            "FROM ops.procurement_tracker AS tracker "
            "WHERE version.id = tracker.id AND version.end_transaction_id IS NULL AND tracker.id = ANY(:tracker_ids)"
        ),
        {"tracker_ids": tracker_ids},
    )


def downgrade() -> None:
    # Nothing to undo. Which steps were PENDING, ACTIVE or COMPLETED before the upgrade isn't
    # recorded, and the previous code handles a SKIPPED step on any mod type: it jumps over it and
    # brings it back if the mod is retyped (ProcurementTracker.unskip_steps).
    pass
