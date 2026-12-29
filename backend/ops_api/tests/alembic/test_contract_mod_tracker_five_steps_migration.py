"""Migration test for b6d2e9f41a73 (contract mod tracker uses the 5 modification steps, OPS-6712).

Its upgrade gives every ACTIVE contract-mod tracker started under OPS-6513's rule the new step
shape: step 4 (Evaluation) is skipped on every mod, and steps 2-3 too unless the mod is Modified
LOE. A tracker sitting on a step that's now skipped moves on to the next one, and what was entered
on a skipped step stays. Award trackers and completed mod trackers aren't touched.

Each test runs in the test session's transaction and rolls back.
"""

import datetime
import importlib.util
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import text

from models import AgreementMod, ModType, ProcurementAction, ProcurementTrackerStepStatus
from models.procurement_action import AwardType, ProcurementActionStatus
from models.procurement_tracker import DefaultProcurementTracker, ProcurementTrackerStatus, ProcurementTrackerStepType

MIGRATION_PATH = (
    Path(__file__).resolve().parents[3]
    / "alembic"
    / "versions"
    / "2026_12_24_1200-b6d2e9f41a73_contract_mod_tracker_five_steps.py"
)

# CONTRACT #532: Awarded, with no contract mod in the seed data.
AGREEMENT_ID = 532

Status = ProcurementTrackerStepStatus
Step = ProcurementTrackerStepType


def _load_migration_module():
    spec = importlib.util.spec_from_file_location("contract_mod_tracker_five_steps_migration", MIGRATION_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _upgrade(loaded_db):
    loaded_db.flush()
    with Operations.context(MigrationContext.configure(loaded_db.connection())):
        _load_migration_module().upgrade()
    loaded_db.expire_all()


def _tracker(loaded_db, mod_type=None, *, active_step=1, status=ProcurementTrackerStatus.ACTIVE, skipped=frozenset()):
    """A tracker as OPS-6513 made it: all six steps (As-Is skipping 2-4), on ``active_step``, with
    the steps before it completed. No ``mod_type`` makes it an award's tracker."""
    action = ProcurementAction(
        agreement_id=AGREEMENT_ID,
        award_type=AwardType.MODIFICATION if mod_type else AwardType.NEW_AWARD,
        status=ProcurementActionStatus.PLANNED,
    )
    if mod_type:
        action.agreement_mod = AgreementMod(
            agreement_id=AGREEMENT_ID, mod_type=mod_type, mod_date=datetime.date(2026, 12, 1)
        )
    loaded_db.add(action)
    loaded_db.flush()
    tracker = DefaultProcurementTracker.create_with_steps(
        agreement_id=AGREEMENT_ID, skipped_step_types=skipped, procurement_action=action.id, status=status
    )
    for step in tracker.steps:
        if step.status == Status.SKIPPED:
            continue
        if step.step_number < active_step:
            step.status = Status.COMPLETED
        elif step.step_number == active_step:
            step.status = Status.ACTIVE
        else:
            step.status = Status.PENDING
    tracker.active_step_number = active_step
    loaded_db.add(tracker)
    loaded_db.flush()
    return tracker


def _statuses(loaded_db, tracker):
    tracker = loaded_db.get(DefaultProcurementTracker, tracker.id)
    return tracker.active_step_number, {step.step_type: step.status for step in tracker.steps}


def _open_versions_match_live_rows(loaded_db, tracker_id):
    """The migration updates each row's current *_version row too, so it must still match the row."""
    connection = loaded_db.connection()
    step_columns = "id, status, step_start_date"
    steps = connection.execute(
        text(f"SELECT {step_columns} FROM ops.procurement_tracker_step WHERE procurement_tracker_id = :id ORDER BY id"),
        {"id": tracker_id},
    ).all()
    step_versions = connection.execute(
        text(
            f"SELECT {step_columns} FROM ops.procurement_tracker_step_version "
            "WHERE procurement_tracker_id = :id AND end_transaction_id IS NULL ORDER BY id"
        ),
        {"id": tracker_id},
    ).all()
    tracker_query = "SELECT active_step_number FROM ops.{table} WHERE id = :id{open_only}"
    tracker_row = connection.execute(
        text(tracker_query.format(table="procurement_tracker", open_only="")), {"id": tracker_id}
    ).all()
    tracker_versions = connection.execute(
        text(tracker_query.format(table="procurement_tracker_version", open_only=" AND end_transaction_id IS NULL")),
        {"id": tracker_id},
    ).all()
    assert step_versions and tracker_versions, "the fixture should have written version rows"
    return steps == step_versions and tracker_row == tracker_versions


@pytest.mark.parametrize(
    "mod_type, active_step, expected_active, expected",
    [
        # A Modified LOE mod on step 1 only loses Evaluation.
        (
            ModType.MODIFIED_LOE,
            1,
            1,
            [Status.ACTIVE, Status.PENDING, Status.PENDING, Status.SKIPPED, Status.PENDING, Status.PENDING],
        ),
        # A Modified LOE mod on Evaluation moves on to Pre-Execution.
        (
            ModType.MODIFIED_LOE,
            4,
            5,
            [Status.COMPLETED, Status.COMPLETED, Status.COMPLETED, Status.SKIPPED, Status.ACTIVE, Status.PENDING],
        ),
        # Admin and De-obligation mods go through steps 1, 5 and 6 only.
        (
            ModType.ADMIN,
            1,
            1,
            [Status.ACTIVE, Status.SKIPPED, Status.SKIPPED, Status.SKIPPED, Status.PENDING, Status.PENDING],
        ),
        (
            ModType.DE_OBLIGATION,
            2,
            5,
            [Status.COMPLETED, Status.SKIPPED, Status.SKIPPED, Status.SKIPPED, Status.ACTIVE, Status.PENDING],
        ),
        # Steps it already completed stay COMPLETED, so the tracker still shows that work.
        (
            ModType.ADMIN,
            5,
            5,
            [Status.COMPLETED, Status.COMPLETED, Status.COMPLETED, Status.COMPLETED, Status.ACTIVE, Status.PENDING],
        ),
        (
            ModType.DE_OBLIGATION,
            3,
            5,
            [Status.COMPLETED, Status.COMPLETED, Status.SKIPPED, Status.SKIPPED, Status.ACTIVE, Status.PENDING],
        ),
    ],
)
def test_upgrade_gives_an_active_mod_tracker_the_new_steps(loaded_db, mod_type, active_step, expected_active, expected):
    try:
        tracker = _tracker(loaded_db, mod_type, active_step=active_step)

        _upgrade(loaded_db)

        active_step_number, statuses = _statuses(loaded_db, tracker)
        assert active_step_number == expected_active
        assert [statuses[step_type] for step_type in Step] == expected
        assert _open_versions_match_live_rows(loaded_db, tracker.id)
    finally:
        loaded_db.rollback()


def test_upgrade_keeps_what_was_entered_on_a_step_it_skips(loaded_db):
    try:
        tracker = _tracker(loaded_db, ModType.MODIFIED_LOE, active_step=4)
        evaluation = tracker.get_step(Step.EVALUATION)
        evaluation.evaluation_notes = "Vendor answered every question"
        evaluation.step_start_date = datetime.date(2026, 12, 10)
        evaluation.evaluation_target_completion_date = datetime.date(2027, 1, 15)
        pre_solicitation = tracker.get_step(Step.PRE_SOLICITATION)
        pre_solicitation.pre_solicitation_notes = "Sent to the vendor"

        _upgrade(loaded_db)

        tracker = loaded_db.get(DefaultProcurementTracker, tracker.id)
        evaluation = tracker.get_step(Step.EVALUATION)
        assert evaluation.status == Status.SKIPPED
        assert evaluation.evaluation_notes == "Vendor answered every question"
        assert evaluation.evaluation_target_completion_date == datetime.date(2027, 1, 15)
        assert evaluation.step_start_date == datetime.date(2026, 12, 10)
        assert tracker.get_step(Step.PRE_SOLICITATION).pre_solicitation_notes == "Sent to the vendor"
        assert tracker.get_step(Step.PRE_AWARD).step_start_date == datetime.date.today()
    finally:
        loaded_db.rollback()


def test_upgrade_leaves_an_as_is_mod_tracker_as_it_was(loaded_db):
    try:
        tracker = _tracker(
            loaded_db,
            ModType.AS_IS,
            active_step=5,
            skipped=frozenset({Step.PRE_SOLICITATION, Step.SOLICITATION, Step.EVALUATION}),
        )
        before = _statuses(loaded_db, tracker)

        _upgrade(loaded_db)

        assert _statuses(loaded_db, tracker) == before
    finally:
        loaded_db.rollback()


@pytest.mark.parametrize(
    "mod_type, status",
    [
        (None, ProcurementTrackerStatus.ACTIVE),  # a new award's tracker
        (ModType.ADMIN, ProcurementTrackerStatus.COMPLETED),
    ],
    ids=["award", "completed-mod"],
)
def test_upgrade_leaves_award_and_completed_trackers_alone(loaded_db, mod_type, status):
    try:
        tracker = _tracker(loaded_db, mod_type, active_step=2, status=status)
        before = _statuses(loaded_db, tracker)

        _upgrade(loaded_db)

        assert _statuses(loaded_db, tracker) == before
        assert Status.SKIPPED not in before[1].values()
    finally:
        loaded_db.rollback()
