import pytest
from flask import Flask

from models import (
    CAN,
    AgreementType,
    BudgetLineItemStatus,
    ContractBudgetLineItem,
    Division,
    GrantBudgetLineItem,
    Portfolio,
    ProcurementTrackerStatus,
    ProcurementTrackerStepType,
    User,
    UserStatus,
)
from ops_api.ops.services.budget_line_items import BudgetLineItemService
from ops_api.ops.utils.budget_line_items_helpers import (
    PreAwardLock,
    compute_bli_editable,
    compute_bli_is_deletable,
    convert_BLI_status_name_to_pretty_string,
    create_budget_line_item_instance,
    get_bli_locked_message,
    get_division_for_budget_line_item,
    get_pre_award_lock,
    is_post_pre_award_locked,
    is_pre_award_in_review,
    update_data,
)


class _FakeStep:
    """Stand-in for a ProcurementTrackerStep, exposing the pre-award and award approval fields
    that ``is_pre_award_in_review`` / ``is_post_pre_award_locked`` read."""

    def __init__(
        self,
        step_type,
        *,
        approval_requested=False,
        approval_status=None,
        requisition_approved_by=None,
        award_approval_status=None,
    ):
        self.step_type = step_type
        self.pre_award_approval_requested = approval_requested
        self.pre_award_approval_status = approval_status
        self.pre_award_requisition_approved_by = requisition_approved_by
        self.award_approval_status = award_approval_status


class _FakeTracker:
    def __init__(self, status, active_step_number, steps=None):
        self.status = status
        self.active_step_number = active_step_number
        self.steps = steps or []

    def get_step(self, step_type):
        return next((step for step in self.steps if step.step_type == step_type), None)


class _FakeAgreement:
    def __init__(self, procurement_trackers=None, is_awarded=False):
        self.procurement_trackers = procurement_trackers or []
        self.is_awarded = is_awarded


class _FakeBLI:
    """Lightweight stand-in so editability rules can be unit-tested without the DB."""

    def __init__(self, status, *, is_obe=False, agreement=None):
        self.status = status
        self.is_obe = is_obe
        self.agreement = agreement if agreement is not None else _FakeAgreement()


def _pre_award_in_review_agreement(active_step_number=1):
    """An agreement whose active tracker has a PRE_AWARD step with approval requested and not yet
    decided — i.e. ``is_pre_award_in_review`` is True."""
    step = _FakeStep(ProcurementTrackerStepType.PRE_AWARD, approval_requested=True, approval_status="PENDING")
    return _FakeAgreement([_FakeTracker(ProcurementTrackerStatus.ACTIVE, active_step_number, steps=[step])])


def _post_pre_award_locked_agreement(active_step_number=1):
    """An agreement whose active tracker has a fully-approved PRE_AWARD step (DD approved +
    requisition approved) — i.e. ``is_post_pre_award_locked`` is True."""
    step = _FakeStep(
        ProcurementTrackerStepType.PRE_AWARD,
        approval_requested=True,
        approval_status="APPROVED",
        requisition_approved_by=42,
    )
    return _FakeAgreement([_FakeTracker(ProcurementTrackerStatus.ACTIVE, active_step_number, steps=[step])])


@pytest.mark.parametrize(
    "input_status,expected",
    [
        ("DRAFT", str(BudgetLineItemStatus.DRAFT)),
        ("PLANNED", str(BudgetLineItemStatus.PLANNED)),
        ("IN_EXECUTION", str(BudgetLineItemStatus.IN_EXECUTION)),
        ("OBLIGATED", str(BudgetLineItemStatus.OBLIGATED)),
        ("UNKNOWN", str(BudgetLineItemStatus.DRAFT)),
    ],
)
def test_convert_bli_status_name_to_pretty_string(input_status, expected):
    assert convert_BLI_status_name_to_pretty_string(input_status) == expected


def test_get_division_for_budget_line_item_real_query(loaded_db, app_ctx):
    director = User(
        first_name="Jane",
        last_name="Doe",
        email="jane.doe@example.com",
        status=UserStatus.ACTIVE,
    )
    loaded_db.add(director)
    loaded_db.flush()  # to assign director.id

    division = Division(name="Health Division", abbreviation="HLTH", division_director_id=director.id)
    loaded_db.add(division)
    loaded_db.flush()

    portfolio = Portfolio(
        name="COVID Portfolio",
        description="Portfolio for COVID related projects",
        abbreviation="COVID",
        division_id=division.id,
    )
    loaded_db.add(portfolio)
    loaded_db.flush()

    can = CAN(number="CAN-2025", portfolio_id=portfolio.id)
    loaded_db.add(can)
    loaded_db.flush()

    bli = ContractBudgetLineItem(
        line_description="COVID Supplies",
        agreement_id=1,
        can_id=can.id,
        amount=123456.78,
        status=BudgetLineItemStatus.DRAFT,
        created_by=1,
    )
    loaded_db.add(bli)
    loaded_db.commit()

    try:
        result = get_division_for_budget_line_item(bli.id)

        assert result is not None
        assert isinstance(result, Division)
        assert result.id == division.id
        assert result.name == "Health Division"
        assert result.abbreviation == "HLTH"
        assert result.division_director_full_name == "Jane Doe"
    finally:
        loaded_db.delete(bli)
        loaded_db.delete(can)
        loaded_db.delete(portfolio)  # must delete this before division
        loaded_db.flush()
        loaded_db.delete(division)
        loaded_db.delete(director)
        loaded_db.commit()


def test_update_data_only_valid_fields():
    bli = ContractBudgetLineItem(
        line_description="Original Description",
        agreement_id=1,
        can_id=500,
        amount=1000.0,
        status=BudgetLineItemStatus.DRAFT,
        proc_shop_fee_percentage=1.23,
        created_by=1,
    )

    data = {
        "line_description": "Updated Description",  # valid
        "amount": 2000.0,  # valid
        "status": BudgetLineItemStatus.PLANNED,  # valid
        "invalid_field": "should be ignored",  # invalid
    }

    update_data(bli, data)

    assert bli.line_description == "Updated Description"
    assert bli.amount == 2000.0
    assert bli.status == BudgetLineItemStatus.PLANNED
    assert not hasattr(bli, "invalid_field")


def test_update_data_empty_dict():
    bli = ContractBudgetLineItem(
        line_description="Test Description",
        agreement_id=1,
        can_id=500,
        amount=100.0,
        status=BudgetLineItemStatus.DRAFT,
        proc_shop_fee_percentage=1.0,
        created_by=1,
    )

    original_values = bli.to_dict()
    update_data(bli, {})  # Nothing should change
    assert bli.to_dict() == original_values


# ---------------------------------------------------------------------------
# create_budget_line_item_instance — strips subclass-mismatched fields (issue #6163)
# ---------------------------------------------------------------------------


def test_create_budget_line_item_instance_strips_grant_number_id_for_contract():
    # grant_number_id lives on the shared RequestBodySchema, so a CONTRACT create payload can
    # carry it (e.g. from duplicating a BLI). ContractBudgetLineItem has no such column, so it
    # must be dropped before construction rather than raising a TypeError.
    data = {
        "line_description": "Contract BLI",
        "agreement_id": 1,
        "can_id": 500,
        "amount": 1000.0,
        "status": BudgetLineItemStatus.DRAFT,
        "created_by": 1,
        "grant_number_id": None,
    }

    bli = create_budget_line_item_instance(AgreementType.CONTRACT, data)

    assert isinstance(bli, ContractBudgetLineItem)
    assert bli.line_description == "Contract BLI"


def test_create_budget_line_item_instance_keeps_grant_number_id_for_grant():
    data = {
        "line_description": "Grant BLI",
        "agreement_id": 1,
        "can_id": 500,
        "amount": 1000.0,
        "status": BudgetLineItemStatus.DRAFT,
        "created_by": 1,
        "grant_number_id": 10,
    }

    bli = create_budget_line_item_instance(AgreementType.GRANT, data)

    assert isinstance(bli, GrantBudgetLineItem)
    assert bli.grant_number_id == 10


def test_create_budget_line_item_instance_strips_requestor_notes():
    # requestor_notes is on RequestBodySchema but isn't a column on any BLI subclass — it only
    # feeds a change request generated as a side effect. Unlike grant_number_id this one would
    # break every agreement type, so check it against a GRANT to keep the two cases independent.
    # As above, construction returning without a TypeError is the assertion.
    data = {
        "line_description": "Grant BLI",
        "agreement_id": 1,
        "can_id": 500,
        "amount": 1000.0,
        "status": BudgetLineItemStatus.DRAFT,
        "created_by": 1,
        "requestor_notes": "please approve",
    }

    bli = create_budget_line_item_instance(AgreementType.GRANT, data)

    assert isinstance(bli, GrantBudgetLineItem)
    assert bli.line_description == "Grant BLI"


# ---------------------------------------------------------------------------
# is_pre_award_in_review — the write-path guard now mirrored into editability (R1).
# The True path is covered via compute_bli_editable below; here we pin down the
# terminal / not-requested branches that must NOT block editing.
# ---------------------------------------------------------------------------


def _agreement_with_pre_award_step(step):
    return _FakeAgreement([_FakeTracker(ProcurementTrackerStatus.ACTIVE, 1, steps=[step])])


def test_is_pre_award_in_review_true_when_requested_and_pending():
    step = _FakeStep(ProcurementTrackerStepType.PRE_AWARD, approval_requested=True, approval_status="PENDING")
    assert is_pre_award_in_review(_agreement_with_pre_award_step(step)) is True


def test_is_pre_award_in_review_false_when_not_requested():
    step = _FakeStep(ProcurementTrackerStepType.PRE_AWARD, approval_requested=False)
    assert is_pre_award_in_review(_agreement_with_pre_award_step(step)) is False


def test_is_pre_award_in_review_false_when_fully_approved():
    # APPROVED *and* requisition approved → terminal, not in review.
    step = _FakeStep(
        ProcurementTrackerStepType.PRE_AWARD,
        approval_requested=True,
        approval_status="APPROVED",
        requisition_approved_by=42,
    )
    assert is_pre_award_in_review(_agreement_with_pre_award_step(step)) is False


def test_is_pre_award_in_review_true_when_approved_but_requisition_pending():
    # APPROVED but requisition not yet approved → still in review (defensive branch).
    step = _FakeStep(
        ProcurementTrackerStepType.PRE_AWARD,
        approval_requested=True,
        approval_status="APPROVED",
        requisition_approved_by=None,
    )
    assert is_pre_award_in_review(_agreement_with_pre_award_step(step)) is True


def test_is_pre_award_in_review_false_when_declined():
    step = _FakeStep(
        ProcurementTrackerStepType.PRE_AWARD,
        approval_requested=True,
        approval_status="DECLINED",
    )
    assert is_pre_award_in_review(_agreement_with_pre_award_step(step)) is False


def test_is_pre_award_in_review_false_without_active_tracker():
    assert is_pre_award_in_review(_FakeAgreement([])) is False


# ---------------------------------------------------------------------------
# is_post_pre_award_locked — the permanent lock once pre-award is fully approved
# (DD approved + requisition approved). Mirrored into editability (OPS-2280).
# ---------------------------------------------------------------------------


def test_is_post_pre_award_locked_true_when_approved_and_requisition_approved():
    step = _FakeStep(
        ProcurementTrackerStepType.PRE_AWARD,
        approval_requested=True,
        approval_status="APPROVED",
        requisition_approved_by=42,
    )
    assert is_post_pre_award_locked(_agreement_with_pre_award_step(step)) is True


def test_is_post_pre_award_locked_false_when_approved_but_requisition_pending():
    step = _FakeStep(
        ProcurementTrackerStepType.PRE_AWARD,
        approval_requested=True,
        approval_status="APPROVED",
        requisition_approved_by=None,
    )
    assert is_post_pre_award_locked(_agreement_with_pre_award_step(step)) is False


def test_is_post_pre_award_locked_false_when_declined():
    step = _FakeStep(
        ProcurementTrackerStepType.PRE_AWARD,
        approval_requested=True,
        approval_status="DECLINED",
    )
    assert is_post_pre_award_locked(_agreement_with_pre_award_step(step)) is False


def _agreement_with_pre_award_and_award_steps(award_approval_status):
    """An agreement whose active tracker has a fully-approved PRE_AWARD step plus an AWARD step
    with the given ``award_approval_status``."""
    pre_award_step = _FakeStep(
        ProcurementTrackerStepType.PRE_AWARD,
        approval_requested=True,
        approval_status="APPROVED",
        requisition_approved_by=42,
    )
    award_step = _FakeStep(ProcurementTrackerStepType.AWARD, award_approval_status=award_approval_status)
    return _FakeAgreement([_FakeTracker(ProcurementTrackerStatus.ACTIVE, 1, steps=[pre_award_step, award_step])])


def test_is_post_pre_award_locked_false_when_award_approved():
    # Budget Team approved the Award request — lock is released even though step 6 is incomplete.
    assert is_post_pre_award_locked(_agreement_with_pre_award_and_award_steps("APPROVED")) is False


def test_is_post_pre_award_locked_true_when_award_pending():
    # Award requested but not yet decided — lock stays in place.
    assert is_post_pre_award_locked(_agreement_with_pre_award_and_award_steps("PENDING")) is True
    assert is_post_pre_award_locked(_agreement_with_pre_award_and_award_steps(None)) is True


def test_is_post_pre_award_locked_true_when_award_declined():
    # A declined Award request does not reopen editing.
    assert is_post_pre_award_locked(_agreement_with_pre_award_and_award_steps("DECLINED")) is True


def test_is_post_pre_award_locked_false_without_active_tracker():
    assert is_post_pre_award_locked(_FakeAgreement([])) is False


# ---------------------------------------------------------------------------
# compute_bli_editable (single source of truth)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "status,expected",
    [
        (BudgetLineItemStatus.DRAFT, True),
        (BudgetLineItemStatus.PLANNED, True),
        (BudgetLineItemStatus.IN_EXECUTION, True),
        (BudgetLineItemStatus.OBLIGATED, False),
    ],
)
def test_compute_bli_editable_by_status(status, expected):
    bli = _FakeBLI(status)
    assert compute_bli_editable(bli, in_review=False, is_super=False) is expected


def test_compute_bli_editable_none_bli():
    assert compute_bli_editable(None, in_review=False, is_super=False) is False


def test_compute_bli_editable_in_review_blocks():
    bli = _FakeBLI(BudgetLineItemStatus.IN_EXECUTION)
    assert compute_bli_editable(bli, in_review=True, is_super=False) is False


def test_compute_bli_editable_obe_blocks_non_super():
    bli = _FakeBLI(BudgetLineItemStatus.PLANNED, is_obe=True)
    assert compute_bli_editable(bli, in_review=False, is_super=False) is False
    # super users may still edit OBE
    assert compute_bli_editable(bli, in_review=False, is_super=True) is True


def test_compute_bli_editable_editable_while_at_pre_award_step_not_in_review():
    """OPS-2280: merely sitting at a pre-award tracker step no longer blocks editing. An
    IN_EXECUTION BLI whose active tracker is at a pre-award step but is neither pre-award-in-review
    nor post-pre-award-locked stays editable for a non-super user."""
    step = _FakeStep(ProcurementTrackerStepType.PRE_AWARD, approval_requested=False)
    agreement = _FakeAgreement([_FakeTracker(ProcurementTrackerStatus.ACTIVE, 5, steps=[step])])
    bli = _FakeBLI(BudgetLineItemStatus.IN_EXECUTION, agreement=agreement)
    assert compute_bli_editable(bli, in_review=False, is_super=False) is True


def test_compute_bli_editable_obligated_super_can_edit():
    bli = _FakeBLI(BudgetLineItemStatus.OBLIGATED)
    assert compute_bli_editable(bli, in_review=False, is_super=True) is True


def test_compute_bli_editable_blocked_when_pre_award_in_review():
    """OPS-2280: a Pre-Award approval awaiting a decision blocks edits so the pen icon disables
    rather than being clickable-then-erroring on PATCH. Super users are NO LONGER exempt from this
    lock — they are blocked too."""
    bli = _FakeBLI(BudgetLineItemStatus.IN_EXECUTION, agreement=_pre_award_in_review_agreement(active_step_number=1))
    assert compute_bli_editable(bli, in_review=False, is_super=False) is False
    # super users are now ALSO blocked while pre-award is in review (OPS-2280)
    assert compute_bli_editable(bli, in_review=False, is_super=True) is False


def test_compute_bli_editable_blocked_when_post_pre_award_locked():
    """OPS-2280: once pre-award is fully approved (DD approved + requisition approved), editing is
    permanently locked for EVERYONE, including super users."""
    bli = _FakeBLI(BudgetLineItemStatus.IN_EXECUTION, agreement=_post_pre_award_locked_agreement())
    assert compute_bli_editable(bli, in_review=False, is_super=False) is False
    assert compute_bli_editable(bli, in_review=False, is_super=True) is False


def test_compute_bli_editable_not_blocked_when_pre_award_declined():
    """R1 must not over-block: once the pre-award approval reaches a terminal state (DECLINED),
    is_pre_award_in_review is False, so a pre-step-5 Executing BLI is editable again."""
    declined = _FakeStep(ProcurementTrackerStepType.PRE_AWARD, approval_requested=True, approval_status="DECLINED")
    agreement = _FakeAgreement([_FakeTracker(ProcurementTrackerStatus.ACTIVE, 1, steps=[declined])])
    bli = _FakeBLI(BudgetLineItemStatus.IN_EXECUTION, agreement=agreement)
    assert compute_bli_editable(bli, in_review=False, is_super=False) is True


# ---------------------------------------------------------------------------
# compute_bli_is_deletable
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "status,expected",
    [
        (BudgetLineItemStatus.DRAFT, True),
        (BudgetLineItemStatus.PLANNED, True),
        (BudgetLineItemStatus.IN_EXECUTION, True),
        (BudgetLineItemStatus.OBLIGATED, False),
    ],
)
def test_compute_bli_is_deletable_by_status_non_super(status, expected, bli_app_ctx):
    """Deletability now mirrors editability: DRAFT/PLANNED/IN_EXECUTION deletable (PLANNED/EXECUTING
    route through an approval request), OBLIGATED not. DRAFT deletes immediately. Not awarded/
    tracked (the default ``_FakeAgreement``), so the OPS-6652 Executing lock doesn't apply."""
    bli = _FakeBLI(status)
    assert compute_bli_is_deletable(bli, in_review=False, is_super=False) is expected


def test_compute_bli_is_deletable_none_bli():
    assert compute_bli_is_deletable(None, in_review=False, is_super=False) is False


def test_compute_bli_is_deletable_requires_editable():
    # A PLANNED BLI that is in_review is not editable, so it is not deletable either.
    bli = _FakeBLI(BudgetLineItemStatus.PLANNED)
    assert compute_bli_is_deletable(bli, in_review=True, is_super=False) is False


def test_compute_bli_is_deletable_super_can_delete_executing():
    bli = _FakeBLI(BudgetLineItemStatus.IN_EXECUTION)
    assert compute_bli_is_deletable(bli, in_review=False, is_super=True) is True


# ---------------------------------------------------------------------------
# compute_bli_is_deletable / get_bli_locked_message -- OPS-6652 Executing-on-Awarded delete lock
# ---------------------------------------------------------------------------


@pytest.fixture()
def bli_app_ctx():
    """A bare Flask app context (no DB), so ``tracks_contract_modifications`` can read
    ``current_app.config`` without pulling in the real app/db fixtures -- this keeps the BLI
    unit tests in this file DB-free, per the module's ``_FakeBLI`` design intent.
    ``ENABLE_MODIFIED_LOE_EDITS`` defaults to False; use ``modified_loe_enabled_ctx`` to turn it on."""
    fake_app = Flask(__name__)
    fake_app.config["ENABLE_MODIFIED_LOE_EDITS"] = False
    with fake_app.app_context():
        yield fake_app


@pytest.fixture()
def modified_loe_enabled_ctx(bli_app_ctx):
    bli_app_ctx.config["ENABLE_MODIFIED_LOE_EDITS"] = True


def test_compute_bli_is_deletable_blocks_executing_on_awarded_tracked_for_non_super(modified_loe_enabled_ctx):
    bli = _FakeBLI(BudgetLineItemStatus.IN_EXECUTION, agreement=_FakeAgreement(is_awarded=True))
    assert compute_bli_is_deletable(bli, in_review=False, is_super=False) is False


def test_compute_bli_is_deletable_super_can_delete_executing_on_awarded_tracked(modified_loe_enabled_ctx):
    bli = _FakeBLI(BudgetLineItemStatus.IN_EXECUTION, agreement=_FakeAgreement(is_awarded=True))
    assert compute_bli_is_deletable(bli, in_review=False, is_super=True) is True


def test_compute_bli_is_deletable_planned_on_awarded_tracked_still_deletable_for_non_super(
    modified_loe_enabled_ctx,
):
    """AC: Planned budget lines on an awarded agreement are unaffected by the OPS-6652 lock."""
    bli = _FakeBLI(BudgetLineItemStatus.PLANNED, agreement=_FakeAgreement(is_awarded=True))
    assert compute_bli_is_deletable(bli, in_review=False, is_super=False) is True


def test_compute_bli_is_deletable_executing_not_blocked_when_not_awarded(modified_loe_enabled_ctx):
    """The lock is scoped to Awarded, tracked agreements -- a non-awarded agreement's Executing
    line stays deletable (it routes through the usual approval change request instead)."""
    bli = _FakeBLI(BudgetLineItemStatus.IN_EXECUTION, agreement=_FakeAgreement(is_awarded=False))
    assert compute_bli_is_deletable(bli, in_review=False, is_super=False) is True


# ---------------------------------------------------------------------------
# get_bli_locked_message
# ---------------------------------------------------------------------------


def test_get_bli_locked_message_none_when_editable(bli_app_ctx):
    bli = _FakeBLI(BudgetLineItemStatus.IN_EXECUTION)
    assert get_bli_locked_message(bli, in_review=False, is_super=False) is None


def test_get_bli_locked_message_pre_award_in_review(bli_app_ctx):
    """OPS-2280: a Pre-Award approval in review yields an explanatory locked message so the
    frontend can show why the pen is disabled."""
    bli = _FakeBLI(BudgetLineItemStatus.IN_EXECUTION, agreement=_pre_award_in_review_agreement(active_step_number=1))
    msg = get_bli_locked_message(bli, in_review=False, is_super=False)
    assert msg == "This budget line can't be edited while Pre-Award Approval is in review."


def test_get_bli_locked_message_pre_award_in_review_for_super():
    """OPS-2280: super users are no longer exempt from the pre-award locks, so they receive the
    locked message too (the old None-for-super early return was removed)."""
    bli = _FakeBLI(BudgetLineItemStatus.IN_EXECUTION, agreement=_pre_award_in_review_agreement(active_step_number=1))
    msg = get_bli_locked_message(bli, in_review=False, is_super=True)
    assert msg == "This budget line can't be edited while Pre-Award Approval is in review."


def test_get_bli_locked_message_post_pre_award_locked(bli_app_ctx):
    """OPS-2280: once pre-award is fully approved, the message explains the permanent post-approval
    lock. It applies to super users too."""
    bli = _FakeBLI(BudgetLineItemStatus.IN_EXECUTION, agreement=_post_pre_award_locked_agreement())
    assert (
        get_bli_locked_message(bli, in_review=False, is_super=False)
        == "This budget line can't be edited after Pre-Award Approval has been completed."
    )
    assert (
        get_bli_locked_message(bli, in_review=False, is_super=True)
        == "This budget line can't be edited after Pre-Award Approval has been completed."
    )


def test_get_bli_locked_message_executing_on_awarded_tracked_for_non_super(modified_loe_enabled_ctx):
    """OPS-6652: the delete-only lock surfaces its own message, distinct from the edit locks."""
    bli = _FakeBLI(BudgetLineItemStatus.IN_EXECUTION, agreement=_FakeAgreement(is_awarded=True))
    assert (
        get_bli_locked_message(bli, in_review=False, is_super=False)
        == "This budget line has an Executing status and can't be deleted."
    )


def test_get_bli_locked_message_executing_on_awarded_tracked_for_super_is_none(modified_loe_enabled_ctx):
    """Super users are exempt from the OPS-6652 lock, so they get no locked message either."""
    bli = _FakeBLI(BudgetLineItemStatus.IN_EXECUTION, agreement=_FakeAgreement(is_awarded=True))
    assert get_bli_locked_message(bli, in_review=False, is_super=True) is None


def test_get_bli_locked_message_pre_award_in_review_takes_priority_over_executing_delete_lock(
    modified_loe_enabled_ctx,
):
    """An Executing line on an Awarded, tracked agreement is both edit-locked (Pre-Award in
    review, OPS-2280) and delete-locked (OPS-6652). The pen and trash icons share this same
    message (`_meta.lockedMessage`), so it must be the real edit-blocking reason, not the
    delete-only OPS-6652 message -- otherwise the disabled pen would show the wrong tooltip."""
    agreement = _pre_award_in_review_agreement(active_step_number=1)
    agreement.is_awarded = True
    bli = _FakeBLI(BudgetLineItemStatus.IN_EXECUTION, agreement=agreement)
    assert (
        get_bli_locked_message(bli, in_review=False, is_super=False)
        == "This budget line can't be edited while Pre-Award Approval is in review."
    )


def test_get_bli_locked_message_post_pre_award_locked_takes_priority_over_executing_delete_lock(
    modified_loe_enabled_ctx,
):
    """Same overlap as above, for the permanent post-pre-award-approval lock."""
    agreement = _post_pre_award_locked_agreement()
    agreement.is_awarded = True
    bli = _FakeBLI(BudgetLineItemStatus.IN_EXECUTION, agreement=agreement)
    assert (
        get_bli_locked_message(bli, in_review=False, is_super=False)
        == "This budget line can't be edited after Pre-Award Approval has been completed."
    )


# ---------------------------------------------------------------------------
# Two ACTIVE trackers (OPS-6513): a contract mod's tracker can start while the initial award's is
# still ACTIVE (award approved, step 6 not yet completed). The locks must not depend on which one
# the relationship happens to load first.
# ---------------------------------------------------------------------------


def _awarded_initial_tracker():
    """The initial award's tracker after award approval, with step 6 not yet completed."""
    return _FakeTracker(
        ProcurementTrackerStatus.ACTIVE,
        6,
        steps=[
            _FakeStep(
                ProcurementTrackerStepType.PRE_AWARD,
                approval_requested=True,
                approval_status="APPROVED",
                requisition_approved_by=42,
            ),
            _FakeStep(ProcurementTrackerStepType.AWARD, award_approval_status="APPROVED"),
        ],
    )


@pytest.mark.parametrize("initial_first", [True, False])
def test_mod_pre_award_in_review_locks_with_the_initial_tracker_still_active(initial_first):
    mod_tracker = _FakeTracker(
        ProcurementTrackerStatus.ACTIVE,
        5,
        steps=[_FakeStep(ProcurementTrackerStepType.PRE_AWARD, approval_requested=True, approval_status="PENDING")],
    )
    trackers = [_awarded_initial_tracker(), mod_tracker]
    agreement = _FakeAgreement(trackers if initial_first else trackers[::-1])

    assert is_pre_award_in_review(agreement) is True
    assert get_pre_award_lock(agreement) == PreAwardLock.IN_REVIEW
    assert (
        compute_bli_editable(
            _FakeBLI(BudgetLineItemStatus.PLANNED, agreement=agreement), in_review=False, is_super=False
        )
        is False
    )


@pytest.mark.parametrize("initial_first", [True, False])
def test_mod_post_pre_award_lock_holds_with_the_initial_tracker_still_active(initial_first):
    mod_tracker = _FakeTracker(
        ProcurementTrackerStatus.ACTIVE,
        6,
        steps=[
            _FakeStep(
                ProcurementTrackerStepType.PRE_AWARD,
                approval_requested=True,
                approval_status="APPROVED",
                requisition_approved_by=42,
            ),
            _FakeStep(ProcurementTrackerStepType.AWARD),
        ],
    )
    trackers = [_awarded_initial_tracker(), mod_tracker]
    agreement = _FakeAgreement(trackers if initial_first else trackers[::-1])

    assert is_post_pre_award_locked(agreement) is True
    assert get_pre_award_lock(agreement) == PreAwardLock.POST_APPROVAL


def test_an_awarded_initial_tracker_alone_does_not_lock():
    agreement = _FakeAgreement([_awarded_initial_tracker()])

    assert get_pre_award_lock(agreement) is None


# ---------------------------------------------------------------------------
# ALWAYS_DIRECT_EDIT_FIELDS — guards PR #5816 (must keep the two original fields)
# ---------------------------------------------------------------------------


def test_always_direct_edit_fields_contains_expected_fields():
    # services_component_id + line_description guard PR #5816; comments was added for editable
    # Executing BLIs (#5819); clin_id is the lazy-CLIN direct-edit field; grant_number_id is the
    # grant-BLI direct-edit field from OPS-2280 (grant numbers).
    assert BudgetLineItemService.ALWAYS_DIRECT_EDIT_FIELDS == {
        "services_component_id",
        "grant_number_id",
        "line_description",
        "comments",
        "clin_id",
    }
