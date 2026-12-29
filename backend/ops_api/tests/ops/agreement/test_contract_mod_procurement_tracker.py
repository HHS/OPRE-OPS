"""Integration tests for a contract mod's Procurement Tracker (OPS-6513, OPS-6712).

When the Division Director approves a contract modification, the agreement's contract mod starts
its procurement cycle: a MODIFICATION ProcurementAction linked to the new AgreementMod and the
budget lines it executes, plus a new tracker. A mod's tracker has 5 steps, not an award's 6: step 4
(Evaluation) is always SKIPPED. A Modified LOE mod needs the other five; every other type (As-Is,
Admin, De-obligation) needs only steps 1, 5 and 6, so steps 2-4 are SKIPPED.

An agreement has one contract mod in procurement at a time, and each mod is exactly the request
that started it: no new request can be sent or approved until that mod's award is approved.
"""

import datetime

import pytest
from sqlalchemy import select

from models import (
    DE_OBLIGATION_AMOUNT_FIELD,
    PROJECT_OFFICER_EDIT_FIELD,
    AgreementMod,
    BudgetLineItemStatus,
    ContractAgreement,
    ContractBudgetLineItem,
    ContractModificationEdit,
    ModificationEditType,
    ModType,
    OpsEvent,
    OpsEventType,
    ProcurementAction,
    ProcurementTrackerStepStatus,
    User,
)
from models.procurement_action import AwardType, ProcurementActionStatus
from models.procurement_tracker import (
    DefaultProcurementTracker,
    ProcurementTrackerStatus,
    ProcurementTrackerStepType,
)
from models.procurement_workflow import create_procurement_records_for_contract_mod
from models.utils.fiscal_year import get_current_fiscal_year
from ops_api.ops.services.agreement_award_history import AgreementAwardHistoryService
from ops_api.ops.services.contract_modification_edits import ContractModificationEditService
from ops_api.ops.services.ops_service import ValidationError
from ops_api.ops.services.procurement_tracker_steps import ProcurementTrackerStepService
from ops_api.ops.utils.budget_line_items_helpers import PreAwardLock, compute_bli_editable, get_pre_award_lock
from ops_api.ops.utils.contract_modification_edits_helpers import net_mod_edits
from ops_api.ops.validation.context import ValidationContext
from ops_api.ops.validation.rules.procurement_tracker_step import Step4CompletionRequiredForApprovalRequestRule
from ops_api.tests.utils import make_awarded_tracker
from tests.ops.agreement.test_contract_modification_edits import (  # noqa: F401 (fixtures)
    BASIC_USER_ID,
    make_agreement,
    modified_loe_disabled,
    modified_loe_enabled,
)
from tests.ops.agreement.test_contract_modification_requests import (  # noqa: F401 (fixtures)
    _add_bli,
    _review_mod,
    _submit,
    awarded_with_edit,
)

SKIPPED_FOR_MODIFIED_LOE = {ProcurementTrackerStepType.EVALUATION}
SKIPPED_FOR_SHORT_MOD = SKIPPED_FOR_MODIFIED_LOE | {
    ProcurementTrackerStepType.PRE_SOLICITATION,
    ProcurementTrackerStepType.SOLICITATION,
}
# The steps a short mod skips that a Modified LOE mod needs: they come back when one becomes the other.
REVIEW_AND_CLARIFICATION = SKIPPED_FOR_SHORT_MOD - SKIPPED_FOR_MODIFIED_LOE


def _mod_action(loaded_db, agreement_id):
    return loaded_db.scalars(
        select(ProcurementAction).where(
            ProcurementAction.agreement_id == agreement_id,
            ProcurementAction.award_type == AwardType.MODIFICATION,
        )
    ).one_or_none()


def _tracker_for(loaded_db, action):
    return loaded_db.scalars(
        select(DefaultProcurementTracker).where(DefaultProcurementTracker.procurement_action == action.id)
    ).one()


def _statuses(tracker):
    return {step.step_type: step.status for step in tracker.steps}


@pytest.fixture()
def approved_as_is(
    modified_loe_enabled,  # noqa: F811
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    make_agreement,  # noqa: F811
):
    """An Awarded agreement whose As-Is mod (one budget line executed) was just approved."""
    agreement, _ = make_agreement(test_can)
    executable = _add_bli(loaded_db, agreement, test_can)
    request_id = _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[executable.id]).json["id"]
    response = _review_mod(division_director_auth_client, request_id)
    assert response.status_code == 200, response.json
    loaded_db.expire_all()
    action = _mod_action(loaded_db, agreement.id)
    return agreement, executable, action, _tracker_for(loaded_db, action)


def test_approving_a_modified_loe_mod_starts_a_five_step_tracker(
    awarded_with_edit,  # noqa: F811
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    app_ctx,
):
    agreement, _, executable = awarded_with_edit
    request_id = _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[executable.id]).json["id"]

    response = _review_mod(division_director_auth_client, request_id)

    assert response.status_code == 200, response.json
    loaded_db.expire_all()
    mod = loaded_db.get(AgreementMod, response.json["agreement_mod_id"])
    assert mod.mod_type == ModType.MODIFIED_LOE

    action = _mod_action(loaded_db, agreement.id)
    assert action.agreement_mod_id == mod.id
    assert action.status == ProcurementActionStatus.PLANNED
    assert [bli.id for bli in action.budget_line_items] == [executable.id]

    tracker = _tracker_for(loaded_db, action)
    assert tracker.status == ProcurementTrackerStatus.ACTIVE
    assert tracker.active_step_number == 1
    statuses = _statuses(tracker)
    assert statuses.pop(ProcurementTrackerStepType.ACQUISITION_PLANNING) == ProcurementTrackerStepStatus.ACTIVE
    assert statuses.pop(ProcurementTrackerStepType.EVALUATION) == ProcurementTrackerStepStatus.SKIPPED
    assert set(statuses.values()) == {ProcurementTrackerStepStatus.PENDING}

    tracker_event = loaded_db.scalars(
        select(OpsEvent)
        .where(OpsEvent.event_type == OpsEventType.CREATE_PROCUREMENT_TRACKER)
        .order_by(OpsEvent.id.desc())
        .limit(1)
    ).one()
    assert tracker_event.event_details["tracker_id"] == tracker.id


@pytest.mark.parametrize(
    "mod_type, skipped",
    [
        (ModType.MODIFIED_LOE, SKIPPED_FOR_MODIFIED_LOE),
        (ModType.AS_IS, SKIPPED_FOR_SHORT_MOD),
        (ModType.ADMIN, SKIPPED_FOR_SHORT_MOD),
        (ModType.DE_OBLIGATION, SKIPPED_FOR_SHORT_MOD),
        (ModType.AGREEMENT_POP, SKIPPED_FOR_SHORT_MOD),
    ],
)
def test_a_contract_mods_tracker_skips_the_steps_its_type_does_not_need(
    mod_type, skipped, loaded_db, test_can, make_agreement, app_ctx  # noqa: F811
):
    """Modified LOE goes through all 5 mod steps; As-Is, Admin, De-obligation and Agreement PoP go through 3
    (Modification Planning, Pre-Execution, Execution). Every mod skips step 4 (Evaluation)."""
    agreement, _ = make_agreement(test_can)
    agreement_mod = AgreementMod(agreement_id=agreement.id, mod_type=mod_type, mod_date=datetime.date.today())
    loaded_db.add(agreement_mod)
    loaded_db.flush()

    _, tracker = create_procurement_records_for_contract_mod(loaded_db, agreement, agreement_mod, [])
    loaded_db.commit()

    statuses = _statuses(tracker)
    assert len(statuses) == 6
    assert {t for t, s in statuses.items() if s == ProcurementTrackerStepStatus.SKIPPED} == skipped
    assert statuses[ProcurementTrackerStepType.ACQUISITION_PLANNING] == ProcurementTrackerStepStatus.ACTIVE
    assert tracker.active_step_number == 1


def test_a_new_awards_tracker_keeps_all_six_steps(loaded_db, test_can, make_agreement, app_ctx):  # noqa: F811
    tracker = DefaultProcurementTracker.create_with_steps(agreement_id=make_agreement(test_can)[0].id)

    assert [step.step_type for step in sorted(tracker.steps, key=lambda step: step.step_number)] == list(
        ProcurementTrackerStepType
    )
    assert ProcurementTrackerStepStatus.SKIPPED not in set(_statuses(tracker).values())


def test_approving_an_as_is_mod_skips_steps_2_to_4(approved_as_is, loaded_db, app_ctx):
    _, _, action, tracker = approved_as_is

    assert action.agreement_mod.mod_type == ModType.AS_IS
    statuses = _statuses(tracker)
    assert {t for t, s in statuses.items() if s == ProcurementTrackerStepStatus.SKIPPED} == SKIPPED_FOR_SHORT_MOD
    assert statuses[ProcurementTrackerStepType.ACQUISITION_PLANNING] == ProcurementTrackerStepStatus.ACTIVE
    assert statuses[ProcurementTrackerStepType.PRE_AWARD] == ProcurementTrackerStepStatus.PENDING
    assert statuses[ProcurementTrackerStepType.AWARD] == ProcurementTrackerStepStatus.PENDING


def test_declining_a_mod_starts_no_tracker(
    awarded_with_edit,  # noqa: F811
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    app_ctx,
):
    agreement, _, executable = awarded_with_edit
    request_id = _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[executable.id]).json["id"]

    response = _review_mod(division_director_auth_client, request_id, "DECLINE")

    assert response.status_code == 200, response.json
    loaded_db.expire_all()
    assert _mod_action(loaded_db, agreement.id) is None
    assert (
        loaded_db.scalars(
            select(DefaultProcurementTracker).where(DefaultProcurementTracker.agreement_id == agreement.id)
        ).all()
        == []
    )
    assert loaded_db.get(ContractBudgetLineItem, executable.id).procurement_action_id is None


def test_tracker_list_puts_the_latest_mod_first_with_its_mod_details(
    approved_as_is, basic_user_auth_client, loaded_db, app_ctx
):
    agreement, executable, action, tracker = approved_as_is
    older = DefaultProcurementTracker.create_with_steps(
        agreement_id=agreement.id,
        status=ProcurementTrackerStatus.COMPLETED,
        created_on=datetime.datetime(2020, 1, 1),
    )
    loaded_db.add(older)
    loaded_db.commit()

    response = basic_user_auth_client.get("/api/v1/procurement-trackers/", query_string={"agreement_id": agreement.id})

    assert response.status_code == 200, response.json
    first, second = response.json["data"]
    assert first["id"] == tracker.id
    assert first["award_type"] == "MODIFICATION"
    assert first["agreement_mod_id"] == action.agreement_mod_id
    assert first["mod_type"] == "AS_IS"
    assert first["budget_line_item_ids"] == [executable.id]
    assert [step["status"] for step in first["steps"]][1:4] == ["SKIPPED"] * 3
    assert second["id"] == older.id
    assert second["award_type"] is None
    assert second["budget_line_item_ids"] == []


def test_completing_step_1_of_an_as_is_tracker_moves_to_step_5(
    approved_as_is, basic_user_auth_client, loaded_db, app_ctx
):
    _, _, _, tracker = approved_as_is
    step_1 = tracker.get_step(ProcurementTrackerStepType.ACQUISITION_PLANNING)

    response = basic_user_auth_client.patch(
        f"/api/v1/procurement-tracker-steps/{step_1.id}",
        json={
            "status": "COMPLETED",
            "date_completed": datetime.date.today().isoformat(),
            "task_completed_by": BASIC_USER_ID,
        },
    )

    assert response.status_code == 200, response.json
    loaded_db.expire_all()
    tracker = loaded_db.get(DefaultProcurementTracker, tracker.id)
    assert tracker.active_step_number == 5
    statuses = _statuses(tracker)
    assert statuses[ProcurementTrackerStepType.PRE_AWARD] == ProcurementTrackerStepStatus.ACTIVE
    assert {t for t, s in statuses.items() if s == ProcurementTrackerStepStatus.SKIPPED} == SKIPPED_FOR_SHORT_MOD


def test_a_contract_mod_award_cannot_be_numbered_base(approved_as_is, basic_user_auth_client, loaded_db, app_ctx):
    """ "Base" is the initial award's Modification #; a contract mod's award takes a P number, which
    award approval copies to its AgreementMod."""
    _, _, _, tracker = approved_as_is
    award_step = tracker.get_step(ProcurementTrackerStepType.AWARD)
    url = f"/api/v1/procurement-tracker-steps/{award_step.id}"

    response = basic_user_auth_client.patch(url, json={"modification_number": "Base"})
    assert response.status_code == 400, response.json
    assert "can't be Base" in str(response.json)
    loaded_db.expire_all()
    assert loaded_db.get(type(award_step), award_step.id).award_modification_number != "Base"

    response = basic_user_auth_client.patch(url, json={"modification_number": "P00001"})
    assert response.status_code == 200, response.json
    loaded_db.expire_all()
    assert loaded_db.get(type(award_step), award_step.id).award_modification_number == "P00001"


def test_a_contract_mod_award_cannot_reuse_another_trackers_number(
    approved_as_is, basic_user_auth_client, loaded_db, app_ctx
):
    """Each contract mod gets its own P number: one already used on another tracker of the agreement
    is rejected, while an unused one (or the mod's own, re-saved) is accepted."""
    agreement, _, _, tracker = approved_as_is
    make_awarded_tracker(loaded_db, agreement.id, None, award_modification_number="P00001")
    loaded_db.commit()
    award_step = tracker.get_step(ProcurementTrackerStepType.AWARD)
    url = f"/api/v1/procurement-tracker-steps/{award_step.id}"

    response = basic_user_auth_client.patch(url, json={"modification_number": "P00001"})
    assert response.status_code == 400, response.json
    assert "already used" in str(response.json)
    loaded_db.expire_all()
    assert loaded_db.get(type(award_step), award_step.id).award_modification_number != "P00001"

    for _ in range(2):  # the second PATCH re-saves the mod's own number
        response = basic_user_auth_client.patch(url, json={"modification_number": "P00002"})
        assert response.status_code == 200, response.json
    loaded_db.expire_all()
    assert loaded_db.get(type(award_step), award_step.id).award_modification_number == "P00002"


def test_a_skipped_step_cannot_be_updated(approved_as_is, basic_user_auth_client, loaded_db, app_ctx):
    _, _, _, tracker = approved_as_is
    step_3 = tracker.get_step(ProcurementTrackerStepType.SOLICITATION)

    response = basic_user_auth_client.patch(
        f"/api/v1/procurement-tracker-steps/{step_3.id}", json={"notes": "Should not be saved"}
    )

    assert response.status_code == 400, response.json
    loaded_db.expire_all()
    assert loaded_db.get(type(step_3), step_3.id).status == ProcurementTrackerStepStatus.SKIPPED


def _complete_step(client, step):
    response = client.patch(
        f"/api/v1/procurement-tracker-steps/{step.id}",
        json={
            "status": "COMPLETED",
            "date_completed": datetime.date.today().isoformat(),
            "task_completed_by": BASIC_USER_ID,
        },
    )
    assert response.status_code == 200, response.json


def _pre_award_request_context(loaded_db):
    return ValidationContext(
        user=loaded_db.get(User, BASIC_USER_ID), updated_fields={"approval_requested": True}, db_session=loaded_db
    )


def test_pre_award_request_allowed_when_step_4_was_skipped(approved_as_is, basic_user_auth_client, loaded_db, app_ctx):
    _, _, _, tracker = approved_as_is
    _complete_step(basic_user_auth_client, tracker.get_step(ProcurementTrackerStepType.ACQUISITION_PLANNING))
    loaded_db.expire_all()
    tracker = loaded_db.get(DefaultProcurementTracker, tracker.id)

    rule = Step4CompletionRequiredForApprovalRequestRule()
    rule.validate(tracker.get_step(ProcurementTrackerStepType.PRE_AWARD), _pre_award_request_context(loaded_db))


def test_pre_award_request_needs_the_steps_before_a_skipped_step_4(approved_as_is, loaded_db, app_ctx):
    """Step 4 is skipped from the start on a mod, so it doesn't show that step 1 was done."""
    _, _, _, tracker = approved_as_is
    step_5 = tracker.get_step(ProcurementTrackerStepType.PRE_AWARD)

    with pytest.raises(ValidationError) as error:
        Step4CompletionRequiredForApprovalRequestRule().validate(step_5, _pre_award_request_context(loaded_db))
    assert error.value.validation_errors == {
        "approval_requested": "Cannot request pre-execution approval: complete step 1 first."
    }


def test_a_modified_loe_mod_completes_steps_1_to_3_without_dates_then_requests_pre_execution(
    awarded_with_edit,  # noqa: F811
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    app_ctx,
):
    """Review & Submit to Vendor and Clarification & Review have no dates on a mod: completing them
    without any moves the tracker past the skipped Evaluation step to Pre-Execution."""
    agreement, _, executable = awarded_with_edit
    _approve_mod(basic_user_auth_client, division_director_auth_client, agreement.id, [executable.id])
    loaded_db.expire_all()
    tracker = _tracker_for(loaded_db, _mod_action(loaded_db, agreement.id))
    step_5 = tracker.get_step(ProcurementTrackerStepType.PRE_AWARD)
    rule = Step4CompletionRequiredForApprovalRequestRule()

    for step_type in (
        ProcurementTrackerStepType.ACQUISITION_PLANNING,
        ProcurementTrackerStepType.PRE_SOLICITATION,
        ProcurementTrackerStepType.SOLICITATION,
    ):
        with pytest.raises(ValidationError):
            rule.validate(step_5, _pre_award_request_context(loaded_db))
        _complete_step(basic_user_auth_client, tracker.get_step(step_type))
        loaded_db.expire_all()
        tracker = loaded_db.get(DefaultProcurementTracker, tracker.id)
        step_5 = tracker.get_step(ProcurementTrackerStepType.PRE_AWARD)

    assert tracker.active_step_number == 5
    statuses = _statuses(tracker)
    assert statuses[ProcurementTrackerStepType.PRE_AWARD] == ProcurementTrackerStepStatus.ACTIVE
    assert statuses[ProcurementTrackerStepType.EVALUATION] == ProcurementTrackerStepStatus.SKIPPED
    pre_solicitation = tracker.get_step(ProcurementTrackerStepType.PRE_SOLICITATION)
    solicitation = tracker.get_step(ProcurementTrackerStepType.SOLICITATION)
    assert pre_solicitation.status == solicitation.status == ProcurementTrackerStepStatus.COMPLETED
    assert pre_solicitation.pre_solicitation_draft_solicitation_date is None
    assert solicitation.solicitation_period_start_date is None
    rule.validate(step_5, _pre_award_request_context(loaded_db))  # does not raise


def test_awarding_a_mod_obligates_only_its_budget_lines_and_records_its_number(
    approved_as_is, loaded_db, test_can, app_ctx
):
    agreement, executable, action, tracker = approved_as_is
    # Another cycle's Executing line on the same agreement isn't part of this mod's award.
    other_cycle = _add_bli(loaded_db, agreement, test_can, status=BudgetLineItemStatus.IN_EXECUTION)
    award_step = tracker.get_step(ProcurementTrackerStepType.AWARD)
    award_step.award_modification_number = "P00001"
    award_step.award_approval_status = "APPROVED"
    loaded_db.commit()
    obligated_date = datetime.date(2026, 9, 15)

    service = ProcurementTrackerStepService(loaded_db)
    service._handle_award_approval(award_step, "APPROVED", obligated_date, loaded_db.get(User, BASIC_USER_ID))
    loaded_db.commit()

    loaded_db.expire_all()
    assert loaded_db.get(ContractBudgetLineItem, executable.id).status == BudgetLineItemStatus.OBLIGATED
    assert loaded_db.get(ContractBudgetLineItem, other_cycle.id).status == BudgetLineItemStatus.IN_EXECUTION
    action = loaded_db.get(ProcurementAction, action.id)
    assert action.status == ProcurementActionStatus.AWARDED
    assert action.date_awarded_obligated == obligated_date
    assert action.agreement_mod.number == "P00001"

    history = AgreementAwardHistoryService(loaded_db).get_award_history(agreement.id)
    mod_entry = next(entry for entry in history if entry["modification_number"] == "P00001")
    assert mod_entry["fiscal_year_label"] == "FY 2026 Contract Modification (09/15/2026)"


def test_seeded_as_is_mod_on_agreement_523_has_its_own_tracker(basic_user_auth_client, loaded_db, app_ctx):
    """CONTRACT #523 seeds an approved As-Is mod for manual testing; its tracker is listed first."""
    mod = loaded_db.scalars(select(AgreementMod).where(AgreementMod.agreement_id == 523)).one()
    assert mod.mod_type == ModType.AS_IS

    response = basic_user_auth_client.get("/api/v1/procurement-trackers/", query_string={"agreement_id": 523})

    assert response.status_code == 200, response.json
    latest = response.json["data"][0]
    assert latest["agreement_mod_id"] == mod.id
    assert latest["award_type"] == "MODIFICATION"
    assert latest["status"] == "ACTIVE"
    assert [step["status"] for step in latest["steps"]] == [
        "ACTIVE",
        "SKIPPED",
        "SKIPPED",
        "SKIPPED",
        "PENDING",
        "PENDING",
    ]
    (bli_id,) = latest["budget_line_item_ids"]
    assert loaded_db.get(ContractBudgetLineItem, bli_id).status == BudgetLineItemStatus.IN_EXECUTION


def _executable_line(loaded_db, agreement, test_can, seeded_bli):
    """A Planned current-FY line that can be executed and, once Executing, edited."""
    return _add_bli(
        loaded_db,
        agreement,
        test_can,
        services_component_id=seeded_bli.services_component_id,
        date_needed=datetime.date(get_current_fiscal_year(), 9, 1),
    )


def _approve_mod(basic_user_auth_client, division_director_auth_client, agreement_id, budget_line_item_ids=()):
    request_id = _submit(basic_user_auth_client, agreement_id, budget_line_item_ids=list(budget_line_item_ids)).json[
        "id"
    ]
    response = _review_mod(division_director_auth_client, request_id)
    assert response.status_code == 200, response.json
    return response.json


def _request_pre_award(tracker, loaded_db, status=None):
    pre_award = tracker.get_step(ProcurementTrackerStepType.PRE_AWARD)
    pre_award.pre_award_approval_requested = True
    pre_award.pre_award_approval_status = status
    loaded_db.commit()
    return pre_award


def test_contract_mod_pre_award_request_locks_the_whole_agreement(
    modified_loe_enabled,  # noqa: F811
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    make_agreement,  # noqa: F811
):
    """Once a contract mod's Pre-Award approval is requested, nothing on the agreement can be
    edited, as for the initial award: not the mod's lines, not the agreement's other lines and
    not the agreement itself."""
    agreement, seeded_bli = make_agreement(test_can)
    mod_line = _executable_line(loaded_db, agreement, test_can, seeded_bli)
    unrelated = _executable_line(loaded_db, agreement, test_can, seeded_bli)
    _approve_mod(basic_user_auth_client, division_director_auth_client, agreement.id, [mod_line.id])
    tracker = _tracker_for(loaded_db, _mod_action(loaded_db, agreement.id))

    def assert_locked(lock):
        loaded_db.expire_all()
        assert get_pre_award_lock(loaded_db.get(ContractAgreement, agreement.id)) == lock
        for bli_id in (mod_line.id, unrelated.id):
            bli = loaded_db.get(ContractBudgetLineItem, bli_id)
            assert compute_bli_editable(bli, in_review=False, is_super=False) is False
            assert get_pre_award_lock(bli.agreement) == lock

    _request_pre_award(tracker, loaded_db, status="PENDING")
    assert_locked(PreAwardLock.IN_REVIEW)
    response = basic_user_auth_client.patch(f"/api/v1/budget-line-items/{unrelated.id}", json={"amount": 1234.0})
    assert response.status_code == 400
    assert loaded_db.get(ContractBudgetLineItem, unrelated.id).amount != 1234.0

    pre_award = tracker.get_step(ProcurementTrackerStepType.PRE_AWARD)
    pre_award.pre_award_approval_status = "APPROVED"
    pre_award.pre_award_requisition_approved_by = BASIC_USER_ID
    loaded_db.commit()
    assert_locked(PreAwardLock.POST_APPROVAL)
    response = basic_user_auth_client.patch(f"/api/v1/budget-line-items/{unrelated.id}", json={"amount": 1234.0})
    assert response.status_code == 400


def _start_mod_directly(loaded_db, agreement, budget_line_items):
    """An approved contract mod in procurement, made without a request: the state a request sent
    earlier can find by the time the Division Director reviews it."""
    agreement_mod = AgreementMod(agreement_id=agreement.id, mod_type=ModType.AS_IS, mod_date=datetime.date.today())
    loaded_db.add(agreement_mod)
    loaded_db.flush()
    for bli in budget_line_items:
        bli.status = BudgetLineItemStatus.IN_EXECUTION
    _, tracker = create_procurement_records_for_contract_mod(loaded_db, agreement, agreement_mod, budget_line_items)
    loaded_db.commit()
    return tracker


@pytest.mark.parametrize("pre_award_status", ["not requested", None, "APPROVED", "DECLINED"])
def test_no_new_modification_while_a_mod_is_in_procurement(
    approved_as_is, pre_award_status, basic_user_auth_client, loaded_db, test_can, app_ctx
):
    """From the Division Director's approval until its award is approved, the mod in procurement
    takes no new request, whatever its Pre-Award step's state; only a declined request reopens
    Start Modification."""
    agreement, _, _, tracker = approved_as_is
    if pre_award_status != "not requested":
        _request_pre_award(tracker, loaded_db, status=pre_award_status)
    another = _add_bli(loaded_db, agreement, test_can)

    response = _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[another.id])

    assert response.status_code == 400, response.json
    assert "is in procurement" in str(response.json)
    agreement_response = basic_user_auth_client.get(f"/api/v1/agreements/{agreement.id}")
    assert agreement_response.json["is_active_contract_mod_locked"] is True


def test_approving_while_a_mod_is_in_procurement_is_rejected_and_writes_nothing(
    modified_loe_enabled,  # noqa: F811
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    make_agreement,  # noqa: F811
):
    """A request sent before the agreement's contract mod was in procurement can't be approved after."""
    agreement, seeded_bli = make_agreement(test_can)
    line = _executable_line(loaded_db, agreement, test_can, seeded_bli)
    other = _executable_line(loaded_db, agreement, test_can, seeded_bli)
    request_id = _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[line.id]).json["id"]
    _start_mod_directly(loaded_db, agreement, [other])

    response = _review_mod(division_director_auth_client, request_id)

    assert response.status_code == 400, response.json
    assert "is in procurement" in str(response.json)
    loaded_db.expire_all()
    line = loaded_db.get(ContractBudgetLineItem, line.id)
    assert line.status == BudgetLineItemStatus.PLANNED
    assert line.procurement_action_id is None
    assert len(loaded_db.scalars(select(AgreementMod).where(AgreementMod.agreement_id == agreement.id)).all()) == 1


def _complete_with_award(tracker, loaded_db, award_approval_status=None):
    """The mod's tracker COMPLETED with its award requested and, unless given, not yet decided."""
    award_step = tracker.get_step(ProcurementTrackerStepType.AWARD)
    award_step.award_approval_requested = True
    award_step.award_approval_status = award_approval_status
    tracker.status = ProcurementTrackerStatus.COMPLETED
    loaded_db.commit()


@pytest.mark.parametrize("award_approval_status", [None, "DECLINED"])
def test_no_new_modification_while_a_completed_mods_award_is_unapproved(
    approved_as_is, award_approval_status, basic_user_auth_client, loaded_db, test_can, app_ctx
):
    """A mod's tracker can complete before the Budget Team approves its award. A new mod then would
    become the newest tracker, and the award pages act on the newest one, so the earlier award
    could no longer be approved."""
    agreement, _, _, tracker = approved_as_is
    _complete_with_award(tracker, loaded_db, award_approval_status=award_approval_status)
    another = _add_bli(loaded_db, agreement, test_can)

    response = _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[another.id])

    assert response.status_code == 400, response.json
    assert "waiting for award approval" in str(response.json)
    agreement_response = basic_user_auth_client.get(f"/api/v1/agreements/{agreement.id}")
    assert agreement_response.json["is_active_contract_mod_locked"] is True


def test_approving_while_a_completed_mods_award_is_pending_is_rejected_and_writes_nothing(
    modified_loe_enabled,  # noqa: F811
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    make_agreement,  # noqa: F811
):
    """A request sent before a mod's tracker completed can't be approved while its award waits."""
    agreement, seeded_bli = make_agreement(test_can)
    line = _executable_line(loaded_db, agreement, test_can, seeded_bli)
    other = _executable_line(loaded_db, agreement, test_can, seeded_bli)
    request_id = _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[line.id]).json["id"]
    _complete_with_award(_start_mod_directly(loaded_db, agreement, [other]), loaded_db)

    response = _review_mod(division_director_auth_client, request_id)

    assert response.status_code == 400, response.json
    assert "waiting for award approval" in str(response.json)
    loaded_db.expire_all()
    line = loaded_db.get(ContractBudgetLineItem, line.id)
    assert line.status == BudgetLineItemStatus.PLANNED
    assert line.procurement_action_id is None
    assert len(loaded_db.scalars(select(AgreementMod).where(AgreementMod.agreement_id == agreement.id)).all()) == 1


def _active_tracker(loaded_db, agreement, award_type):
    """An ACTIVE tracker that isn't a contract mod's: the initial award's (NEW_AWARD, approved but
    step 6 not completed) or an imported modification cycle's (MODIFICATION with no AgreementMod)."""
    action = loaded_db.scalars(
        select(ProcurementAction).where(
            ProcurementAction.agreement_id == agreement.id, ProcurementAction.award_type == award_type
        )
    ).first()
    if action is None:
        action = ProcurementAction(
            agreement_id=agreement.id, award_type=award_type, status=ProcurementActionStatus.PLANNED
        )
        loaded_db.add(action)
        loaded_db.flush()
    tracker = DefaultProcurementTracker.create_with_steps(
        agreement_id=agreement.id, status=ProcurementTrackerStatus.ACTIVE, procurement_action=action.id
    )
    loaded_db.add(tracker)
    loaded_db.commit()
    return tracker


@pytest.mark.parametrize("award_type", [AwardType.NEW_AWARD, AwardType.MODIFICATION])
def test_no_new_modification_while_another_tracker_is_active(
    award_type,
    modified_loe_enabled,  # noqa: F811
    basic_user_auth_client,
    loaded_db,
    test_can,
    make_agreement,  # noqa: F811
):
    """A new contract mod's tracker would become the newest, and the tracker tab and the approval
    pages act on the newest tracker, so an older active cycle's remaining steps (and the obligation
    of an imported cycle's Executing lines) could no longer be done."""
    agreement, seeded_bli = make_agreement(test_can)
    tracker = _active_tracker(loaded_db, agreement, award_type)
    line = _executable_line(loaded_db, agreement, test_can, seeded_bli)

    response = _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[line.id])

    assert response.status_code == 400, response.json
    assert "Procurement Tracker isn't complete yet" in str(response.json)
    agreement_response = basic_user_auth_client.get(f"/api/v1/agreements/{agreement.id}")
    assert agreement_response.json["is_active_contract_mod_locked"] is True

    tracker.status = ProcurementTrackerStatus.COMPLETED
    loaded_db.commit()
    response = _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[line.id])
    assert response.status_code == 201, response.json


def test_approving_while_another_tracker_is_active_is_rejected_and_writes_nothing(
    modified_loe_enabled,  # noqa: F811
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    make_agreement,  # noqa: F811
):
    """A request sent before an imported cycle's tracker was active can't be approved while it is."""
    agreement, seeded_bli = make_agreement(test_can)
    line = _executable_line(loaded_db, agreement, test_can, seeded_bli)
    request_id = _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[line.id]).json["id"]
    _active_tracker(loaded_db, agreement, AwardType.MODIFICATION)

    response = _review_mod(division_director_auth_client, request_id)

    assert response.status_code == 400, response.json
    assert "Procurement Tracker isn't complete yet" in str(response.json)
    loaded_db.expire_all()
    line = loaded_db.get(ContractBudgetLineItem, line.id)
    assert line.status == BudgetLineItemStatus.PLANNED
    assert line.procurement_action_id is None
    assert loaded_db.scalars(select(AgreementMod).where(AgreementMod.agreement_id == agreement.id)).all() == []


def test_a_completed_mod_lets_the_next_approval_start_a_new_one(
    approved_as_is,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    app_ctx,
):
    agreement, _, action, tracker = approved_as_is
    _complete_with_award(tracker, loaded_db, award_approval_status="APPROVED")
    another = _add_bli(loaded_db, agreement, test_can)

    approved = _approve_mod(basic_user_auth_client, division_director_auth_client, agreement.id, [another.id])

    loaded_db.expire_all()
    assert approved["agreement_mod_id"] != action.agreement_mod_id
    new_action = loaded_db.scalars(
        select(ProcurementAction).where(ProcurementAction.agreement_mod_id == approved["agreement_mod_id"])
    ).one()
    assert _tracker_for(loaded_db, new_action).status == ProcurementTrackerStatus.ACTIVE


# ---=== Edits made while a contract mod is in procurement join it (OPS-6513) ===---


def _mod_of(loaded_db, tracker):
    loaded_db.expire_all()
    action = loaded_db.get(ProcurementAction, tracker.procurement_action)
    return action.agreement_mod


def _edits_of(loaded_db, agreement_id):
    loaded_db.expire_all()
    return list(
        loaded_db.scalars(
            select(ContractModificationEdit)
            .where(ContractModificationEdit.agreement_id == agreement_id)
            .order_by(ContractModificationEdit.id)
        ).all()
    )


def test_an_edit_saved_while_a_mod_is_in_procurement_joins_it(
    approved_as_is, basic_user_auth_client, loaded_db, test_can, app_ctx
):
    """No Start Modification needed: the edit goes straight into the mod in procurement, the
    As-Is mod becomes Modified LOE, and steps 2-3 come back. Step 4 stays skipped."""
    agreement, _, _, tracker = approved_as_is
    seeded = loaded_db.scalars(
        select(ContractBudgetLineItem)
        .where(ContractBudgetLineItem.agreement_id == agreement.id)
        .order_by(ContractBudgetLineItem.id)
    ).first()

    response = basic_user_auth_client.patch(f"/api/v1/budget-line-items/{seeded.id}", json={"amount": 550000.0})

    assert response.status_code == 200, response.json
    mod = _mod_of(loaded_db, tracker)
    (edit,) = [e for e in _edits_of(loaded_db, agreement.id) if e.budget_line_item_id == seeded.id]
    assert edit.agreement_mod_id == mod.id
    assert (edit.old_value, edit.new_value) == (600000.0, 550000.0)
    assert mod.mod_type == ModType.MODIFIED_LOE
    tracker = loaded_db.get(DefaultProcurementTracker, tracker.id)
    assert tracker.status == ProcurementTrackerStatus.ACTIVE
    assert tracker.active_step_number == 1
    assert {_statuses(tracker)[step] for step in REVIEW_AND_CLARIFICATION} == {ProcurementTrackerStepStatus.PENDING}
    assert _statuses(tracker)[ProcurementTrackerStepType.EVALUATION] == ProcurementTrackerStepStatus.SKIPPED
    pending = basic_user_auth_client.get(f"/api/v1/agreements/{agreement.id}/contract-modification-edits/")
    assert pending.json["data"] == []
    agreement_response = basic_user_auth_client.get(f"/api/v1/agreements/{agreement.id}")
    assert agreement_response.json["is_active_contract_mod_locked"] is True


def test_a_second_edit_to_the_same_field_joins_as_a_new_row_and_the_history_nets_them(
    approved_as_is, basic_user_auth_client, loaded_db, app_ctx
):
    agreement, _, _, tracker = approved_as_is
    seeded = loaded_db.scalars(
        select(ContractBudgetLineItem)
        .where(ContractBudgetLineItem.agreement_id == agreement.id)
        .order_by(ContractBudgetLineItem.id)
    ).first()
    for amount in (550000.0, 500000.0):
        response = basic_user_auth_client.patch(f"/api/v1/budget-line-items/{seeded.id}", json={"amount": amount})
        assert response.status_code == 200, response.json

    mod = _mod_of(loaded_db, tracker)
    edits = [e for e in _edits_of(loaded_db, agreement.id) if e.budget_line_item_id == seeded.id]
    assert [(e.old_value, e.new_value, e.agreement_mod_id) for e in edits] == [
        (600000.0, 550000.0, mod.id),
        (550000.0, 500000.0, mod.id),
    ]
    ((first, latest),) = net_mod_edits(edits)
    assert (first.old_value, latest.new_value) == (600000.0, 500000.0)


def test_an_edit_on_an_as_is_mod_past_step_1_moves_its_tracker_back_to_step_2(
    approved_as_is, basic_user_auth_client, loaded_db, app_ctx
):
    agreement, _, _, tracker = approved_as_is
    response = basic_user_auth_client.patch(
        f"/api/v1/procurement-tracker-steps/{tracker.get_step(ProcurementTrackerStepType.ACQUISITION_PLANNING).id}",
        json={
            "status": "COMPLETED",
            "date_completed": datetime.date.today().isoformat(),
            "task_completed_by": BASIC_USER_ID,
        },
    )
    assert response.status_code == 200, response.json
    loaded_db.expire_all()
    assert loaded_db.get(DefaultProcurementTracker, tracker.id).active_step_number == 5
    seeded = loaded_db.scalars(
        select(ContractBudgetLineItem)
        .where(ContractBudgetLineItem.agreement_id == agreement.id)
        .order_by(ContractBudgetLineItem.id)
    ).first()

    response = basic_user_auth_client.patch(f"/api/v1/budget-line-items/{seeded.id}", json={"amount": 550000.0})

    assert response.status_code == 200, response.json
    loaded_db.expire_all()
    tracker = loaded_db.get(DefaultProcurementTracker, tracker.id)
    assert tracker.active_step_number == 2
    statuses = _statuses(tracker)
    assert statuses[ProcurementTrackerStepType.ACQUISITION_PLANNING] == ProcurementTrackerStepStatus.COMPLETED
    assert statuses[ProcurementTrackerStepType.PRE_SOLICITATION] == ProcurementTrackerStepStatus.ACTIVE
    assert statuses[ProcurementTrackerStepType.PRE_AWARD] == ProcurementTrackerStepStatus.PENDING


def test_a_cor_change_while_a_mod_is_in_procurement_makes_an_as_is_mod_admin(
    approved_as_is, basic_user_auth_client, loaded_db, app_ctx
):
    """As-Is with an Admin change still needs only 3 steps, so nothing comes back."""
    agreement, _, _, tracker = approved_as_is

    response = basic_user_auth_client.patch(f"/api/v1/agreements/{agreement.id}", json={"project_officer_id": 512})

    assert response.status_code == 200, response.json
    mod = _mod_of(loaded_db, tracker)
    (edit,) = [e for e in _edits_of(loaded_db, agreement.id) if e.field == PROJECT_OFFICER_EDIT_FIELD]
    assert edit.agreement_mod_id == mod.id
    assert mod.mod_type == ModType.ADMIN
    tracker = loaded_db.get(DefaultProcurementTracker, tracker.id)
    assert {
        t for t, s in _statuses(tracker).items() if s == ProcurementTrackerStepStatus.SKIPPED
    } == SKIPPED_FOR_SHORT_MOD


@pytest.mark.parametrize("cor_change_first", [False, True])
def test_an_sc_added_while_a_mod_is_in_procurement_makes_it_an_agreement_pop_mod(
    approved_as_is, cor_change_first, basic_user_auth_client, loaded_db, app_ctx
):
    """OPS-6714: a Services Component change joining the mod retypes it Agreement PoP, from As-Is
    or from Admin (an Agreement PoP edit outranks it). All three skip the vendor steps, so the
    tracker keeps them skipped."""
    agreement, _, _, tracker = approved_as_is
    if cor_change_first:
        response = basic_user_auth_client.patch(f"/api/v1/agreements/{agreement.id}", json={"project_officer_id": 512})
        assert response.status_code == 200, response.json
        assert _mod_of(loaded_db, tracker).mod_type == ModType.ADMIN

    response = basic_user_auth_client.post(
        "/api/v1/services-components/", json={"agreement_id": agreement.id, "number": 2, "optional": False}
    )

    assert response.status_code == 201, response.json
    mod = _mod_of(loaded_db, tracker)
    (edit,) = [e for e in _edits_of(loaded_db, agreement.id) if e.field == "services_component_create"]
    assert edit.modification_type == ModificationEditType.AGREEMENT_POP
    assert edit.agreement_mod_id == mod.id
    assert mod.mod_type == ModType.AGREEMENT_POP
    tracker = loaded_db.get(DefaultProcurementTracker, tracker.id)
    statuses = _statuses(tracker)
    assert {t for t, s in statuses.items() if s == ProcurementTrackerStepStatus.SKIPPED} == SKIPPED_FOR_SHORT_MOD


def test_a_budget_line_edit_on_an_agreement_pop_mod_in_procurement_brings_back_the_vendor_steps(
    approved_as_is, basic_user_auth_client, loaded_db, app_ctx
):
    """OPS-6714: an Agreement PoP mod in procurement that gains a Modified LOE edit becomes Modified
    LOE, so steps 2-3 come back. Step 4 stays skipped."""
    agreement, _, _, tracker = approved_as_is
    response = basic_user_auth_client.post(
        "/api/v1/services-components/", json={"agreement_id": agreement.id, "number": 2, "optional": False}
    )
    assert response.status_code == 201, response.json
    assert _mod_of(loaded_db, tracker).mod_type == ModType.AGREEMENT_POP
    seeded = loaded_db.scalars(
        select(ContractBudgetLineItem)
        .where(ContractBudgetLineItem.agreement_id == agreement.id)
        .order_by(ContractBudgetLineItem.id)
    ).first()

    response = basic_user_auth_client.patch(f"/api/v1/budget-line-items/{seeded.id}", json={"amount": 550000.0})

    assert response.status_code == 200, response.json
    loaded_db.expire_all()
    mod = _mod_of(loaded_db, tracker)
    (edit,) = [e for e in _edits_of(loaded_db, agreement.id) if e.budget_line_item_id == seeded.id]
    assert edit.modification_type == ModificationEditType.MODIFIED_LOE
    assert edit.agreement_mod_id == mod.id
    assert mod.mod_type == ModType.MODIFIED_LOE
    tracker = loaded_db.get(DefaultProcurementTracker, tracker.id)
    statuses = _statuses(tracker)
    assert {statuses[step] for step in REVIEW_AND_CLARIFICATION} == {ProcurementTrackerStepStatus.PENDING}
    assert {t for t, s in statuses.items() if s == ProcurementTrackerStepStatus.SKIPPED} == SKIPPED_FOR_MODIFIED_LOE


@pytest.mark.parametrize("pre_award_status", ["PENDING", "APPROVED"])
def test_once_pre_award_is_requested_nothing_more_joins_the_mod(approved_as_is, pre_award_status, loaded_db, app_ctx):
    """The agreement is locked from the Pre-Award request; anything still recorded after that (a
    legacy change request approved late, say) waits for the next mod."""
    agreement, _, _, tracker = approved_as_is
    _request_pre_award(tracker, loaded_db, status=pre_award_status)
    late = _pending_edit(loaded_db, agreement)

    ContractModificationEditService(loaded_db).join_active_contract_mod(agreement.id)
    loaded_db.commit()

    loaded_db.expire_all()
    assert loaded_db.get(ContractModificationEdit, late.id).agreement_mod_id is None
    assert _mod_of(loaded_db, tracker).mod_type == ModType.AS_IS


def test_a_declined_pre_award_request_lets_edits_join_again(approved_as_is, loaded_db, app_ctx):
    agreement, _, _, tracker = approved_as_is
    _request_pre_award(tracker, loaded_db, status="DECLINED")
    edit = _pending_edit(loaded_db, agreement)

    ContractModificationEditService(loaded_db).join_active_contract_mod(agreement.id)
    loaded_db.commit()

    mod = _mod_of(loaded_db, tracker)
    assert loaded_db.get(ContractModificationEdit, edit.id).agreement_mod_id == mod.id
    assert mod.mod_type == ModType.MODIFIED_LOE


def test_a_de_obligation_joins_a_mod_in_procurement(approved_as_is, loaded_db, app_ctx):
    """De-obligations apply when saved (OPS-6672), like every other post-award edit, so one saved
    while a mod is in procurement joins it."""
    agreement, _, _, tracker = approved_as_is
    edit = _pending_edit(
        loaded_db,
        agreement,
        modification_type=ModificationEditType.DE_OBLIGATION,
        field=DE_OBLIGATION_AMOUNT_FIELD,
        new_value=1000.0,
    )

    ContractModificationEditService(loaded_db).join_active_contract_mod(agreement.id)
    loaded_db.commit()

    loaded_db.expire_all()
    assert loaded_db.get(ContractModificationEdit, edit.id).agreement_mod_id == _mod_of(loaded_db, tracker).id


def test_edits_on_an_agreement_with_no_mod_in_procurement_stay_pending(
    awarded_with_edit, loaded_db, app_ctx  # noqa: F811
):
    agreement, _, _ = awarded_with_edit
    assert [edit.agreement_mod_id for edit in _edits_of(loaded_db, agreement.id)] == [None]


def _pending_edit(
    loaded_db,
    agreement,
    modification_type=ModificationEditType.MODIFIED_LOE,
    field="amount",
    new_value=550000.0,
):
    bli = loaded_db.scalars(
        select(ContractBudgetLineItem)
        .where(ContractBudgetLineItem.agreement_id == agreement.id)
        .order_by(ContractBudgetLineItem.id)
    ).first()
    edit = ContractModificationEdit(
        agreement_id=agreement.id,
        modification_type=modification_type,
        budget_line_item_id=bli.id,
        field=field,
        old_value=600000.0,
        new_value=new_value,
        requested_by_id=BASIC_USER_ID,
        requested_on=datetime.datetime.now(),
    )
    loaded_db.add(edit)
    loaded_db.commit()
    return edit


def test_an_edit_saved_while_the_request_was_in_review_joins_the_mod_on_approval(
    modified_loe_enabled,  # noqa: F811
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    make_agreement,  # noqa: F811
):
    agreement, seeded_bli = make_agreement(test_can)
    line = _executable_line(loaded_db, agreement, test_can, seeded_bli)
    request_id = _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[line.id]).json["id"]
    response = basic_user_auth_client.patch(f"/api/v1/budget-line-items/{seeded_bli.id}", json={"amount": 550000.0})
    assert response.status_code == 200, response.json
    assert _edits_of(loaded_db, agreement.id)[0].agreement_mod_id is None

    response = _review_mod(division_director_auth_client, request_id)

    assert response.status_code == 200, response.json
    loaded_db.expire_all()
    mod = loaded_db.get(AgreementMod, response.json["agreement_mod_id"])
    (edit,) = _edits_of(loaded_db, agreement.id)
    assert edit.agreement_mod_id == mod.id
    assert mod.mod_type == ModType.MODIFIED_LOE
    tracker = _tracker_for(loaded_db, _mod_action(loaded_db, agreement.id))
    assert {_statuses(tracker)[step] for step in REVIEW_AND_CLARIFICATION} == {ProcurementTrackerStepStatus.PENDING}
    assert _statuses(tracker)[ProcurementTrackerStepType.EVALUATION] == ProcurementTrackerStepStatus.SKIPPED
