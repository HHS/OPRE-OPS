"""Integration tests for Contract Modification requests (#3268).

The user sends the agreement's pending "Edits That Require a Contract Modification", plus any
Planned current-FY budget lines to execute, to the Division Director
(POST /agreements/<id>/contract-modifications/). The Director approves or declines it
(PATCH /contract-modification-requests/<id>/). Approval creates the ``AgreementMod``, attaches
the edits and executes the budget lines; a decline leaves Modified LOE edits pending (a COR
change is undone instead, #3269; see test_cor_change_awarded.py).
"""

import datetime

import pytest
from flask import url_for
from sqlalchemy import select

from models import (
    AgreementHistory,
    AgreementHistoryType,
    AgreementMod,
    BudgetLineItemStatus,
    ContractAgreement,
    ContractBudgetLineItem,
    ContractModificationRequest,
    ContractModificationRequestNotification,
    ContractModificationRequestStatus,
    Document,
    DocumentType,
    ModType,
    OpsEvent,
    OpsEventType,
    ServicesComponent,
    User,
)
from models.agreement_history import _services_components_added_phrase
from models.utils.fiscal_year import get_current_fiscal_year
from ops_api.ops.services.contract_modification_edits import BLI_IN_REVIEW_MODIFICATION_MESSAGE
from tests.ops.agreement.test_contract_modification_edits import (  # noqa: F401 (fixtures)
    BASIC_USER_ID,
    DIVISION_DIRECTOR_USER_ID,
    _direct_amount_edit,
    _edits,
    _get_pending,
    make_agreement,
    modified_loe_disabled,
    modified_loe_enabled,
)

# Director Derrek, DivisionDirectorAuthClient's director of division 6 (used below as a
# *deputy* of the agreement's own division, distinct from being that division's director).
DIVISION_6_DIRECTOR_USER_ID = 525


def _submit(client, agreement_id, **body):
    return client.post(url_for("api.agreements-contract-modifications", id=agreement_id), json=body)


def _review_mod(client, request_id, action="APPROVE", **body):
    return client.patch(
        url_for("api.contract-modification-requests-item", id=request_id), json={"action": action, **body}
    )


def _add_bli(
    loaded_db, agreement, test_can, *, status=BudgetLineItemStatus.PLANNED, date_needed=None, services_component_id=None
):
    """A BLI in the current fiscal year unless ``date_needed`` says otherwise."""
    bli = ContractBudgetLineItem(
        agreement_id=agreement.id,
        line_description="Contract mod request test BLI",
        amount=100000.00,
        can_id=test_can.id,
        date_needed=date_needed or datetime.date.today(),
        status=status,
        proc_shop_fee_percentage=0,
        created_by=BASIC_USER_ID,
        services_component_id=services_component_id,
    )
    loaded_db.add(bli)
    loaded_db.commit()
    return bli


@pytest.fixture()
def awarded_with_edit(
    modified_loe_enabled,  # noqa: F811
    basic_user_auth_client,
    loaded_db,
    test_can,
    make_agreement,  # noqa: F811
):
    """An Awarded agreement with one direct amount edit and one executable Planned BLI."""
    agreement, bli = make_agreement(test_can)
    _direct_amount_edit(basic_user_auth_client, loaded_db, bli, 500000.00)
    executable = _add_bli(loaded_db, agreement, test_can)
    return agreement, bli, executable


def _latest_event(loaded_db, event_type):
    return loaded_db.scalars(
        select(OpsEvent).where(OpsEvent.event_type == event_type).order_by(OpsEvent.id.desc()).limit(1)
    ).one()


# ---=== Submit ===---


def test_submit_puts_edits_in_review_and_notifies_the_director(
    awarded_with_edit, basic_user_auth_client, loaded_db, test_can, app_ctx
):
    agreement, _, executable = awarded_with_edit

    response = _submit(
        basic_user_auth_client,
        agreement.id,
        budget_line_item_ids=[executable.id],
        requestor_notes="Please review",
    )
    assert response.status_code == 201, response.json
    assert response.json["status"] == "IN_REVIEW"
    assert response.json["budget_line_item_ids"] == [executable.id]
    assert response.json["requestor_notes"] == "Please review"
    assert response.json["agreement_mod_id"] is None

    # The Division Director needs more than the bare id to actually review what they're
    # approving for execution.
    (budget_line_summary,) = response.json["budget_line_items"]
    assert budget_line_summary["id"] == executable.id
    assert budget_line_summary["line_description"] == executable.line_description
    assert budget_line_summary["amount"] == f"{executable.amount:.2f}"
    assert budget_line_summary["fiscal_year"] == executable.fiscal_year
    assert budget_line_summary["can_display_name"] == test_can.display_name

    # AC12: the edits stay on the list, now marked In Review; nothing is applied yet.
    (pending,) = _get_pending(basic_user_auth_client, agreement.id).json["data"]
    assert pending["in_review"] is True
    assert pending["id"] in {edit["id"] for edit in response.json["edits"]}
    assert {e.agreement_mod_id for e in _edits(loaded_db, agreement.id)} == {None}
    assert loaded_db.get(ContractBudgetLineItem, executable.id).status == BudgetLineItemStatus.PLANNED

    notification = loaded_db.scalars(
        select(ContractModificationRequestNotification).where(
            ContractModificationRequestNotification.contract_modification_request_id == response.json["id"]
        )
    ).one()
    assert notification.recipient_id == DIVISION_DIRECTOR_USER_ID
    # The Division Director can now review and act from their For Review list (#6546).
    assert notification.message.startswith(
        "A Contract Modification has been submitted for your review. "
        "You can review and approve or decline it from your For Review list."
    )
    # The link goes to the dedicated Mod Approval review page, not the Award & Modifications
    # tab (which only lists edits not yet attached to a modification -- it can't be used to
    # actually approve/decline this request once it's been submitted).
    assert f"/agreements/{agreement.id}/review-modification" in notification.message
    assert "award-modifications" not in notification.message

    # AC13: who / when / what / remote IP.
    event = _latest_event(loaded_db, OpsEventType.START_CONTRACT_MODIFICATION)
    assert event.created_by == BASIC_USER_ID
    assert event.event_details["contract_modification_request_id"] == response.json["id"]
    assert event.event_details["budget_line_item_ids"] == [executable.id]
    assert "request.remote_addr" in event.event_details
    history = loaded_db.scalars(
        select(AgreementHistory).where(
            AgreementHistory.agreement_id == agreement.id,
            AgreementHistory.history_type == AgreementHistoryType.CONTRACT_MODIFICATION_STARTED,
        )
    ).one()
    basic_user = loaded_db.get(User, BASIC_USER_ID)
    assert history.history_message == (
        f"{basic_user.full_name} requested to start a contract modification for this agreement "
        "and it's currently In Review for approval. It includes 1 edit "
        "and 1 budget line to execute."
    )
    assert history.ops_event_id == event.id


def test_submit_records_the_remote_ip(awarded_with_edit, basic_user_auth_client, loaded_db, app_ctx):
    agreement, _, _ = awarded_with_edit
    response = basic_user_auth_client.post(
        url_for("api.agreements-contract-modifications", id=agreement.id),
        json={},
        environ_base={"REMOTE_ADDR": "10.7.8.9"},
    )
    assert response.status_code == 201, response.json
    event = _latest_event(loaded_db, OpsEventType.START_CONTRACT_MODIFICATION)
    assert event.event_details["request.remote_addr"] == "10.7.8.9"


def test_submit_while_one_is_in_review_returns_400(awarded_with_edit, basic_user_auth_client, loaded_db, app_ctx):
    agreement, _, _ = awarded_with_edit
    assert _submit(basic_user_auth_client, agreement.id).status_code == 201
    assert _submit(basic_user_auth_client, agreement.id).status_code == 400
    requests = loaded_db.scalars(
        select(ContractModificationRequest).where(ContractModificationRequest.agreement_id == agreement.id)
    ).all()
    assert len(requests) == 1


def test_submit_with_only_budget_lines_to_execute(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, make_agreement, app_ctx  # noqa: F811
):
    """An "as is" execution: no edits, just Planned budget lines to execute."""
    agreement, _ = make_agreement(test_can)
    executable = _add_bli(loaded_db, agreement, test_can)

    response = _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[executable.id])

    assert response.status_code == 201, response.json
    assert response.json["edits"] == []


def test_submit_with_nothing_to_modify_returns_400(
    modified_loe_enabled, basic_user_auth_client, test_can, make_agreement, app_ctx  # noqa: F811
):
    agreement, _ = make_agreement(test_can)
    assert _submit(basic_user_auth_client, agreement.id).status_code == 400


@pytest.mark.parametrize(
    "status, date_needed, reason",
    [
        (BudgetLineItemStatus.DRAFT, None, "not in Planned status"),
        (BudgetLineItemStatus.OBLIGATED, None, "not in Planned status"),
        (BudgetLineItemStatus.IN_EXECUTION, None, "not in Planned status"),
        (BudgetLineItemStatus.PLANNED, datetime.date(2043, 1, 1), "not in the current fiscal year"),
    ],
)
def test_submit_rejects_budget_lines_that_cannot_be_executed(
    awarded_with_edit, basic_user_auth_client, loaded_db, test_can, status, date_needed, reason, app_ctx
):
    agreement, _, _ = awarded_with_edit
    ineligible = _add_bli(loaded_db, agreement, test_can, status=status, date_needed=date_needed)

    response = _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[ineligible.id])

    assert response.status_code == 400, response.json
    assert reason in response.json["errors"]["budget_line_item_ids"][0]


def _executable_bli(loaded_db, agreement, test_can):
    """A Planned BLI that can be both executed (current FY) and edited (Need By Date not past)."""
    return _add_bli(loaded_db, agreement, test_can, date_needed=datetime.date(get_current_fiscal_year(), 9, 30))


def _add_pending_sc(loaded_db, agreement, bli):
    """A fresh SC2, still awaiting approval, with ``bli`` linked directly -- bypassing the
    normal link-time apply so the SC stays pending (exercises the submit-time guard)."""
    sc2 = ServicesComponent(agreement_id=agreement.id, number=2, optional=False, awaiting_add_approval=True)
    loaded_db.add(sc2)
    loaded_db.flush()
    bli.services_component_id = sc2.id
    loaded_db.commit()
    return sc2.id


def _add_sc_with_executed_addition(client, loaded_db, agreement, bli):
    """Add SC2 after award and link ``bli`` to it, which applies its addition directly
    (OPS-3072/OPS-3268, no Division Director approval). Returns the new SC's id."""
    response = client.post(
        url_for("api.services-component-group"), json={"agreement_id": agreement.id, "number": 2, "optional": False}
    )
    assert response.status_code == 201, response.json
    sc2_id = response.json["id"]
    response = client.patch(url_for("api.budget-line-items-item", id=bli.id), json={"services_component_id": sc2_id})
    assert response.status_code == 200, response.json
    return sc2_id


def test_submit_rejects_a_budget_line_in_an_sc_awaiting_approval(
    awarded_with_edit, basic_user_auth_client, loaded_db, test_can, app_ctx
):
    agreement, _, _ = awarded_with_edit
    executable = _executable_bli(loaded_db, agreement, test_can)
    _add_pending_sc(loaded_db, agreement, executable)

    response = _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[executable.id])

    assert response.status_code == 400, response.json
    assert response.json["errors"]["budget_line_item_ids"] == [
        f"Budget line {executable.id} is in a Services Component that is awaiting approval."
    ]


def test_sc_addition_edit_is_attached_by_an_approved_modification(
    awarded_with_edit, basic_user_auth_client, division_director_auth_client, loaded_db, test_can, app_ctx
):
    agreement, _, _ = awarded_with_edit
    executable = _executable_bli(loaded_db, agreement, test_can)
    sc2_id = _add_sc_with_executed_addition(basic_user_auth_client, loaded_db, agreement, executable)
    (sc_edit,) = [e for e in _edits(loaded_db, agreement.id) if e.services_component_id == sc2_id]
    assert sc_edit.field == "services_component_create"

    request_id = _submit(basic_user_auth_client, agreement.id).json["id"]
    request = loaded_db.get(ContractModificationRequest, request_id)
    assert sc_edit.id in {edit.id for edit in request.edits}
    response = _review_mod(division_director_auth_client, request_id)

    assert response.status_code == 200, response.json
    loaded_db.expire_all()
    assert loaded_db.get(type(sc_edit), sc_edit.id).agreement_mod_id == response.json["agreement_mod_id"]
    assert loaded_db.get(ServicesComponent, sc2_id).awaiting_add_approval is False


def _sc_addition_edit(loaded_db, agreement, sc2_id):
    """The already-applied "Add SC2" edit's id and SC display name."""
    (edit,) = [e for e in _edits(loaded_db, agreement.id) if e.services_component_id == sc2_id]
    return edit.id, edit.new_value


def _history(loaded_db, agreement_id, history_type):
    return loaded_db.scalars(
        select(AgreementHistory).where(
            AgreementHistory.agreement_id == agreement_id, AgreementHistory.history_type == history_type
        )
    ).one()


def test_submitted_sc_addition_edit_shows_in_review_and_is_named_in_history(
    awarded_with_edit, basic_user_auth_client, loaded_db, test_can, app_ctx
):
    agreement, _, _ = awarded_with_edit
    executable = _executable_bli(loaded_db, agreement, test_can)
    sc2_id = _add_sc_with_executed_addition(basic_user_auth_client, loaded_db, agreement, executable)
    sc_edit_id, sc_name = _sc_addition_edit(loaded_db, agreement, sc2_id)

    response = _submit(basic_user_auth_client, agreement.id)

    assert response.status_code == 201, response.json
    assert sc_edit_id in {edit["id"] for edit in response.json["edits"]}
    pending = {edit["id"]: edit for edit in _get_pending(basic_user_auth_client, agreement.id).json["data"]}
    assert pending[sc_edit_id]["field"] == "services_component_create"
    assert pending[sc_edit_id]["in_review"] is True
    event = _latest_event(loaded_db, OpsEventType.START_CONTRACT_MODIFICATION)
    assert event.event_details["services_components_added"] == [sc_name]
    history = _history(loaded_db, agreement.id, AgreementHistoryType.CONTRACT_MODIFICATION_STARTED)
    assert f"includes 2 edits (adding {sc_name}) and 0 budget lines to execute." in history.history_message


def test_declined_modification_leaves_the_sc_addition_edit_pending(
    awarded_with_edit, basic_user_auth_client, division_director_auth_client, loaded_db, test_can, app_ctx
):
    agreement, _, _ = awarded_with_edit
    executable = _executable_bli(loaded_db, agreement, test_can)
    sc2_id = _add_sc_with_executed_addition(basic_user_auth_client, loaded_db, agreement, executable)
    sc_edit_id, sc_name = _sc_addition_edit(loaded_db, agreement, sc2_id)
    request_id = _submit(basic_user_auth_client, agreement.id).json["id"]

    response = _review_mod(division_director_auth_client, request_id, action="DECLINE")

    assert response.status_code == 200, response.json
    pending = {edit["id"]: edit for edit in _get_pending(basic_user_auth_client, agreement.id).json["data"]}
    assert pending[sc_edit_id]["in_review"] is False
    history = _history(loaded_db, agreement.id, AgreementHistoryType.CONTRACT_MODIFICATION_DECLINED)
    basic_user = loaded_db.get(User, BASIC_USER_ID)
    assert history.history_message.endswith(
        f"declined the contract modification for this agreement as requested by "
        f"{basic_user.full_name}. It included adding {sc_name}."
    )


@pytest.mark.parametrize(
    "names, expected",
    [
        ([], ""),
        (["SC2"], "adding SC2"),
        (["SC2", "OSC3"], "adding SC2 and OSC3"),
        (["SC2", "SC3", "OSC4"], "adding SC2, SC3 and OSC4"),
    ],
)
def test_services_components_added_phrase(names, expected):
    event = OpsEvent(
        event_type=OpsEventType.START_CONTRACT_MODIFICATION, event_details={"services_components_added": names}
    )

    assert _services_components_added_phrase(event) == expected


def _sc_addition_then_emptied(client, loaded_db, agreement, bli, sc1_id):
    """Apply "Add SC2" via ``bli``, then move ``bli`` back to SC1 so SC2 has no budget lines."""
    sc2_id = _add_sc_with_executed_addition(client, loaded_db, agreement, bli)
    response = client.patch(url_for("api.budget-line-items-item", id=bli.id), json={"services_component_id": sc1_id})
    assert response.status_code == 200, response.json
    return sc2_id


def test_deleting_an_sc_added_after_award_removes_its_pending_addition_edit(
    awarded_with_edit, basic_user_auth_client, loaded_db, test_can, app_ctx
):
    """An SC added after the award and deleted before any modification never made it onto the
    contract, so the add and the delete cancel out: no edit is left for it."""
    agreement, first, _ = awarded_with_edit
    executable = _executable_bli(loaded_db, agreement, test_can)
    sc2_id = _sc_addition_then_emptied(
        basic_user_auth_client, loaded_db, agreement, executable, first.services_component_id
    )

    response = basic_user_auth_client.delete(url_for("api.services-component-item", id=sc2_id))

    assert response.status_code == 200, response.json
    assert [e for e in _edits(loaded_db, agreement.id) if e.services_component_id == sc2_id] == []
    pending = _get_pending(basic_user_auth_client, agreement.id).json["data"]
    assert [e for e in pending if e["services_component_id"] == sc2_id] == []


def test_deleting_an_sc_whose_addition_is_in_a_modification_in_review_returns_400(
    awarded_with_edit, basic_user_auth_client, loaded_db, test_can, app_ctx
):
    agreement, first, _ = awarded_with_edit
    executable = _executable_bli(loaded_db, agreement, test_can)
    sc2_id = _sc_addition_then_emptied(
        basic_user_auth_client, loaded_db, agreement, executable, first.services_component_id
    )
    assert _submit(basic_user_auth_client, agreement.id).status_code == 201

    response = basic_user_auth_client.delete(url_for("api.services-component-item", id=sc2_id))

    assert response.status_code == 400, response.json
    assert "contract modification that is in review" in response.json["errors"]["services_component"][0]
    loaded_db.expire_all()
    assert loaded_db.get(ServicesComponent, sc2_id) is not None
    assert len([e for e in _edits(loaded_db, agreement.id) if e.services_component_id == sc2_id]) == 1


def test_submit_rejects_a_budget_line_on_another_agreement(
    awarded_with_edit, basic_user_auth_client, loaded_db, test_can, make_agreement, app_ctx  # noqa: F811
):
    agreement, _, _ = awarded_with_edit
    other_agreement, _ = make_agreement(test_can)
    other_bli = _add_bli(loaded_db, other_agreement, test_can)

    response = _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[other_bli.id])

    assert response.status_code == 400
    assert "not on this agreement" in response.json["errors"]["budget_line_item_ids"][0]


def test_submit_rejects_notes_over_150_characters(awarded_with_edit, basic_user_auth_client, app_ctx):
    agreement, _, _ = awarded_with_edit
    assert _submit(basic_user_auth_client, agreement.id, requestor_notes="x" * 151).status_code == 400


def test_submit_not_awarded_returns_400(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, make_agreement, app_ctx  # noqa: F811
):
    agreement, _ = make_agreement(test_can, awarded=False)
    executable = _add_bli(loaded_db, agreement, test_can)
    assert _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[executable.id]).status_code == 400


def test_submit_flag_off_returns_400(
    modified_loe_disabled, basic_user_auth_client, test_can, make_agreement, app_ctx  # noqa: F811
):
    agreement, _ = make_agreement(test_can)
    assert _submit(basic_user_auth_client, agreement.id).status_code == 400


def test_submit_still_blocked_by_flag_when_status_checks_pass(awarded_with_edit, basic_user_auth_client, app, app_ctx):
    """The flag reorder in submit() (#6525) must not stop it gating new requests -- confirm it
    still blocks a submission that would otherwise succeed once every other check passes."""
    agreement, _, executable = awarded_with_edit
    app.config["ENABLE_MODIFIED_LOE_EDITS"] = False

    response = _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[executable.id])

    assert response.status_code == 400
    assert "not enabled" in response.json["errors"]["agreement_id"]


def test_submit_unknown_agreement_returns_404(modified_loe_enabled, basic_user_auth_client, app_ctx):  # noqa: F811
    assert _submit(basic_user_auth_client, 9999999).status_code == 404


def test_submit_unassociated_user_returns_403(awarded_with_edit, division_6_director_auth_client, app_ctx):
    agreement, _, _ = awarded_with_edit
    assert _submit(division_6_director_auth_client, agreement.id).status_code == 403


# ---=== Review ===---


@pytest.mark.parametrize("action,expected_status", [("APPROVE", "APPROVED"), ("DECLINE", "DECLINED")])
def test_review_succeeds_when_flag_is_off_for_an_in_review_request(
    awarded_with_edit, basic_user_auth_client, division_director_auth_client, app, action, expected_status, app_ctx
):
    """ENABLE_MODIFIED_LOE_EDITS only gates starting a new request (see submit()); it must never
    block resolving one already IN_REVIEW (#6525)."""
    agreement, _, executable = awarded_with_edit
    request_id = _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[executable.id]).json["id"]
    app.config["ENABLE_MODIFIED_LOE_EDITS"] = False

    response = _review_mod(division_director_auth_client, request_id, action)

    assert response.status_code == 200, response.json
    assert response.json["status"] == expected_status


def test_approve_creates_the_mod_attaches_edits_and_executes_budget_lines(
    awarded_with_edit, basic_user_auth_client, division_director_auth_client, loaded_db, app_ctx
):
    agreement, _, executable = awarded_with_edit
    request_id = _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[executable.id]).json["id"]

    response = _review_mod(division_director_auth_client, request_id)

    assert response.status_code == 200, response.json
    assert response.json["status"] == "APPROVED"
    assert response.json["reviewed_by_id"] == DIVISION_DIRECTOR_USER_ID
    mod = loaded_db.get(AgreementMod, response.json["agreement_mod_id"])
    assert mod.agreement_id == agreement.id
    assert mod.mod_type == ModType.MODIFIED_LOE

    # Every edit (including superseded ones) is attached, so the list is now empty.
    assert {e.agreement_mod_id for e in _edits(loaded_db, agreement.id)} == {mod.id}
    assert _get_pending(basic_user_auth_client, agreement.id).json["data"] == []
    loaded_db.expire_all()
    assert loaded_db.get(ContractBudgetLineItem, executable.id).status == BudgetLineItemStatus.IN_EXECUTION

    submitter_notification = loaded_db.scalars(
        select(ContractModificationRequestNotification).where(
            ContractModificationRequestNotification.contract_modification_request_id == request_id,
            ContractModificationRequestNotification.recipient_id == BASIC_USER_ID,
        )
    ).one()
    assert submitter_notification.title == "Contract Modification Approved"
    # The submitter's success alert on the Award & Modifications tab shows this message (#3269).
    assert submitter_notification.message == (
        "Your Contract Modification has been successfully approved by your Division Director, "
        "and the procurement process has started."
    )

    event = _latest_event(loaded_db, OpsEventType.REVIEW_CONTRACT_MODIFICATION)
    assert event.created_by == DIVISION_DIRECTOR_USER_ID
    assert event.event_details["status"] == "APPROVED"
    assert event.event_details["requested_by_user_id"] == BASIC_USER_ID
    assert "request.remote_addr" in event.event_details
    history = loaded_db.scalars(
        select(AgreementHistory).where(
            AgreementHistory.agreement_id == agreement.id,
            AgreementHistory.history_type == AgreementHistoryType.CONTRACT_MODIFICATION_APPROVED,
        )
    ).one()
    assert history.ops_event_id == event.id
    basic_user = loaded_db.get(User, BASIC_USER_ID)
    assert f"as requested by {basic_user.full_name}" in history.history_message
    assert "The procurement process has started." in history.history_message
    assert f"BL {executable.id} changed from Planned to Executing" in history.history_message

    # A new modification can be started for later edits.
    assert _submit(basic_user_auth_client, agreement.id).status_code == 400  # nothing pending


def test_approve_with_only_budget_lines_tags_mod_as_as_is(
    modified_loe_enabled,  # noqa: F811
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    make_agreement,  # noqa: F811
):
    """A pure "as is" execution (#1008) -- no edits bundled -- tags the mod AS_IS, not MODIFIED_LOE."""
    agreement, _ = make_agreement(test_can)
    executable = _add_bli(loaded_db, agreement, test_can)
    request_id = _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[executable.id]).json["id"]

    response = _review_mod(division_director_auth_client, request_id)

    assert response.status_code == 200, response.json
    mod = loaded_db.get(AgreementMod, response.json["agreement_mod_id"])
    assert mod.mod_type == ModType.AS_IS


def test_approve_with_only_sc_changes_tags_mod_as_agreement_pop(
    modified_loe_enabled,  # noqa: F811
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    make_agreement,  # noqa: F811
):
    """OPS-6714: adding a Services Component changes only the period of performance, so the mod
    is Agreement PoP, and the For Review list says so."""
    agreement, _ = make_agreement(test_can)
    response = basic_user_auth_client.post(
        url_for("api.services-component-group"), json={"agreement_id": agreement.id, "number": 2, "optional": False}
    )
    assert response.status_code == 201, response.json
    request_id = _submit(basic_user_auth_client, agreement.id).json["id"]
    (pending,) = [r for r in _get_pending_review(division_director_auth_client).json["data"] if r["id"] == request_id]
    assert pending["modification_type"] == "AGREEMENT_POP"

    response = _review_mod(division_director_auth_client, request_id)

    assert response.status_code == 200, response.json
    assert loaded_db.get(AgreementMod, response.json["agreement_mod_id"]).mod_type == ModType.AGREEMENT_POP


def test_approve_with_sc_and_budget_line_changes_tags_mod_as_modified_loe(
    awarded_with_edit, basic_user_auth_client, division_director_auth_client, loaded_db, app_ctx
):
    """OPS-6714: a Modified LOE edit alongside a Services Component change keeps the mod
    Modified LOE."""
    agreement, _, _ = awarded_with_edit
    response = basic_user_auth_client.post(
        url_for("api.services-component-group"), json={"agreement_id": agreement.id, "number": 2, "optional": False}
    )
    assert response.status_code == 201, response.json
    request_id = _submit(basic_user_auth_client, agreement.id).json["id"]

    response = _review_mod(division_director_auth_client, request_id)

    assert response.status_code == 200, response.json
    assert loaded_db.get(AgreementMod, response.json["agreement_mod_id"]).mod_type == ModType.MODIFIED_LOE


def test_decline_returns_edits_to_pending(
    awarded_with_edit, basic_user_auth_client, division_director_auth_client, loaded_db, app_ctx
):
    agreement, _, executable = awarded_with_edit
    request_id = _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[executable.id]).json["id"]

    response = _review_mod(division_director_auth_client, request_id, "DECLINE", reviewer_notes="Let's talk Tuesday")

    assert response.status_code == 200, response.json
    assert response.json["status"] == "DECLINED"
    assert response.json["reviewer_notes"] == "Let's talk Tuesday"
    assert response.json["agreement_mod_id"] is None
    (pending,) = _get_pending(basic_user_auth_client, agreement.id).json["data"]
    assert pending["in_review"] is False
    loaded_db.expire_all()
    assert loaded_db.get(ContractBudgetLineItem, executable.id).status == BudgetLineItemStatus.PLANNED
    assert loaded_db.scalars(select(AgreementMod).where(AgreementMod.agreement_id == agreement.id)).all() == []

    history = loaded_db.scalars(
        select(AgreementHistory).where(
            AgreementHistory.agreement_id == agreement.id,
            AgreementHistory.history_type == AgreementHistoryType.CONTRACT_MODIFICATION_DECLINED,
        )
    ).one()
    assert history.history_message.endswith("Notes: Let's talk Tuesday")

    # The user can start again.
    assert _submit(basic_user_auth_client, agreement.id).status_code == 201


def test_review_twice_returns_400(awarded_with_edit, basic_user_auth_client, division_director_auth_client, app_ctx):
    agreement, _, _ = awarded_with_edit
    request_id = _submit(basic_user_auth_client, agreement.id).json["id"]
    assert _review_mod(division_director_auth_client, request_id).status_code == 200
    assert _review_mod(division_director_auth_client, request_id, "DECLINE").status_code == 400


def test_review_by_another_divisions_director_returns_403(
    awarded_with_edit, basic_user_auth_client, division_6_director_auth_client, loaded_db, app_ctx
):
    agreement, _, _ = awarded_with_edit
    request_id = _submit(basic_user_auth_client, agreement.id).json["id"]

    assert _review_mod(division_6_director_auth_client, request_id).status_code == 403
    assert loaded_db.get(ContractModificationRequest, request_id).status == ContractModificationRequestStatus.IN_REVIEW


def test_a_de_obligation_only_request_is_governed_by_the_same_review_guards(
    modified_loe_enabled,  # noqa: F811
    basic_user_auth_client,
    division_director_auth_client,
    division_6_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
):
    """`can_review()`/`review()` key off status and reviewer only, never modification_type -- a
    de-obligation-only request is rejected for a non-reviewer (OPS-6489) exactly like every other
    type, with no de-obligation-specific authorization code to duplicate-test."""
    from models import BudgetLineItemStatus
    from tests.ops.budget_line_items.test_de_obligation import (
        _cleanup,
        _make_agreement,
        _make_bli,
        _submit_de_obligation,
    )

    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="AUTHZ")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        request_id = _submit(basic_user_auth_client, agreement.id).json["id"]

        assert _review_mod(division_6_director_auth_client, request_id).status_code == 403
        assert (
            loaded_db.get(ContractModificationRequest, request_id).status == ContractModificationRequestStatus.IN_REVIEW
        )

        assert _review_mod(division_director_auth_client, request_id).status_code == 200
        assert _review_mod(division_director_auth_client, request_id, "DECLINE").status_code == 400
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_review_by_a_second_authorized_reviewer_after_approval_returns_400(
    awarded_with_edit,
    basic_user_auth_client,
    division_director_auth_client,
    power_user_auth_client,
    loaded_db,
    app_ctx,
):
    """Two different reviewers (not the same one retrying, like test_review_twice_returns_400)
    both authorized to review the same request: the Director approves, then a superuser who
    didn't see that happen tries to decline it. The row lock in review() means whichever commits
    second sees status != IN_REVIEW and is rejected -- it doesn't un-approve or double-apply."""
    agreement, _, executable = awarded_with_edit
    request_id = _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[executable.id]).json["id"]

    assert _review_mod(division_director_auth_client, request_id, "APPROVE").status_code == 200
    second_response = _review_mod(power_user_auth_client, request_id, "DECLINE")
    assert second_response.status_code == 400
    assert "already been reviewed" in second_response.json["errors"]["status"]

    # The second (rejected) call left the first call's approval untouched: still APPROVED (not
    # reverted or re-closed as DECLINED), and the budget line executed exactly once.
    loaded_db.expire_all()
    request = loaded_db.get(ContractModificationRequest, request_id)
    assert request.status == ContractModificationRequestStatus.APPROVED
    assert request.agreement_mod_id is not None
    assert loaded_db.get(ContractBudgetLineItem, executable.id).status == BudgetLineItemStatus.IN_EXECUTION


def test_review_unknown_request_returns_404(modified_loe_enabled, division_director_auth_client, app_ctx):  # noqa: F811
    assert _review_mod(division_director_auth_client, 9999999).status_code == 404


def test_review_invalid_action_returns_400(
    awarded_with_edit, basic_user_auth_client, division_director_auth_client, app_ctx
):
    agreement, _, _ = awarded_with_edit
    request_id = _submit(basic_user_auth_client, agreement.id).json["id"]
    assert _review_mod(division_director_auth_client, request_id, "MAYBE").status_code == 400


# ---=== List ===---


def test_get_requests_for_agreement_newest_first(
    awarded_with_edit, basic_user_auth_client, division_director_auth_client, app_ctx
):
    agreement, _, _ = awarded_with_edit
    first_id = _submit(basic_user_auth_client, agreement.id).json["id"]
    _review_mod(division_director_auth_client, first_id, "DECLINE")
    second_id = _submit(basic_user_auth_client, agreement.id).json["id"]

    response = basic_user_auth_client.get(url_for("api.agreements-contract-modifications", id=agreement.id))

    assert response.status_code == 200
    assert [r["id"] for r in response.json["data"]] == [second_id, first_id]
    assert [r["status"] for r in response.json["data"]] == ["IN_REVIEW", "DECLINED"]


def test_get_requests_can_review_is_true_only_for_an_authorized_director_on_the_in_review_request(
    awarded_with_edit, basic_user_auth_client, division_director_auth_client, division_6_director_auth_client
):
    agreement, _, _ = awarded_with_edit
    in_review_id = _submit(basic_user_auth_client, agreement.id).json["id"]

    by_client = {
        "director": division_director_auth_client,
        "submitter": basic_user_auth_client,
        "unrelated_director": division_6_director_auth_client,
    }
    can_review_by_client = {
        name: next(
            r["can_review"]
            for r in client.get(url_for("api.agreements-contract-modifications", id=agreement.id)).json["data"]
            if r["id"] == in_review_id
        )
        for name, client in by_client.items()
    }

    assert can_review_by_client == {"director": True, "submitter": False, "unrelated_director": False}

    # Once reviewed, even the authorized director no longer sees review controls for it.
    _review_mod(division_director_auth_client, in_review_id, "DECLINE")
    reviewed = next(
        r
        for r in division_director_auth_client.get(
            url_for("api.agreements-contract-modifications", id=agreement.id)
        ).json["data"]
        if r["id"] == in_review_id
    )
    assert reviewed["can_review"] is False


def test_get_requests_can_review_is_true_for_superuser_and_deputy_director(
    awarded_with_edit,
    basic_user_auth_client,
    power_user_auth_client,
    division_6_director_auth_client,
    loaded_db,
    test_can,
):
    """The superuser and deputy-director branches of can_review(), neither exercised by
    test_get_requests_can_review_is_true_only_for_an_authorized_director_on_the_in_review_request
    above (which only covers the primary-director branch)."""
    agreement, _, _ = awarded_with_edit
    in_review_id = _submit(basic_user_auth_client, agreement.id).json["id"]

    def can_review_for(client):
        response = client.get(url_for("api.agreements-contract-modifications", id=agreement.id))
        return next(r["can_review"] for r in response.json["data"] if r["id"] == in_review_id)

    # Superuser branch: can review regardless of division.
    assert can_review_for(power_user_auth_client) is True

    # Deputy branch: make Director Derrek (division_6_director_auth_client's user) the *deputy*
    # of the agreement's own division -- confirmed not its director by the test above, where he
    # was "unrelated_director": False.
    division = test_can.portfolio.division
    division.deputy_division_director_id = DIVISION_6_DIRECTOR_USER_ID
    loaded_db.add(division)
    loaded_db.commit()

    assert can_review_for(division_6_director_auth_client) is True


# ---=== Pending Review List (#6546) ===---


def _get_pending_review(client):
    return client.get(url_for("api.contract-modification-requests-pending-review"))


def test_pending_review_director_sees_it_submitter_and_unrelated_director_do_not(
    awarded_with_edit, basic_user_auth_client, division_director_auth_client, division_6_director_auth_client
):
    agreement, _, _ = awarded_with_edit
    in_review_id = _submit(basic_user_auth_client, agreement.id).json["id"]

    by_client = {
        "director": division_director_auth_client,
        "submitter": basic_user_auth_client,
        "unrelated_director": division_6_director_auth_client,
    }
    sees_it_by_client = {
        name: in_review_id in [r["id"] for r in _get_pending_review(client).json["data"]]
        for name, client in by_client.items()
    }

    assert sees_it_by_client == {"director": True, "submitter": False, "unrelated_director": False}


def test_pending_review_superuser_and_deputy_director_see_it(
    awarded_with_edit,
    basic_user_auth_client,
    power_user_auth_client,
    division_6_director_auth_client,
    loaded_db,
    test_can,
):
    """The superuser and deputy-director branches, neither exercised by the test above (which
    only covers the primary-director branch) -- mirrors
    test_get_requests_can_review_is_true_for_superuser_and_deputy_director."""
    agreement, _, _ = awarded_with_edit
    in_review_id = _submit(basic_user_auth_client, agreement.id).json["id"]

    def sees_it(client):
        return in_review_id in [r["id"] for r in _get_pending_review(client).json["data"]]

    # Superuser branch: sees it regardless of division.
    assert sees_it(power_user_auth_client) is True

    # Deputy branch: make Director Derrek (division_6_director_auth_client's user) the *deputy*
    # of the agreement's own division -- confirmed not its director by the test above.
    division = test_can.portfolio.division
    division.deputy_division_director_id = DIVISION_6_DIRECTOR_USER_ID
    loaded_db.add(division)
    loaded_db.commit()

    assert sees_it(division_6_director_auth_client) is True


def test_pending_review_excludes_an_already_decided_request(
    awarded_with_edit, basic_user_auth_client, division_director_auth_client
):
    agreement, _, _ = awarded_with_edit
    request_id = _submit(basic_user_auth_client, agreement.id).json["id"]
    _review_mod(division_director_auth_client, request_id, "DECLINE")

    ids = [r["id"] for r in _get_pending_review(division_director_auth_client).json["data"]]

    assert request_id not in ids


def test_pending_review_response_includes_can_review_true_and_modification_type(
    awarded_with_edit, basic_user_auth_client, division_director_auth_client
):
    agreement, _, _ = awarded_with_edit
    in_review_id = _submit(basic_user_auth_client, agreement.id).json["id"]

    row = next(r for r in _get_pending_review(division_director_auth_client).json["data"] if r["id"] == in_review_id)

    assert row["can_review"] is True
    # awarded_with_edit's request carries one approved amount edit (MODIFIED_LOE), no COR change.
    assert row["modification_type"] == "MODIFIED_LOE"


def test_agreement_notifications_include_contract_modification_requests(
    awarded_with_edit, basic_user_auth_client, division_director_auth_client, app_ctx
):
    agreement, _, _ = awarded_with_edit
    request_id = _submit(basic_user_auth_client, agreement.id).json["id"]
    _review_mod(division_director_auth_client, request_id, "DECLINE", reviewer_notes="No")

    response = basic_user_auth_client.get(
        url_for("api.notifications-group"), query_string={"agreement_id": agreement.id, "user_id": BASIC_USER_ID}
    )

    assert response.status_code == 200, response.json
    (notification,) = [
        n for n in response.json if n["notification_type"] == "CONTRACT_MODIFICATION_REQUEST_NOTIFICATION"
    ]
    assert notification["contract_modification_request"]["status"] == "DECLINED"
    assert notification["contract_modification_request"]["reviewer_notes"] == "No"


# ---=== Review findings: failed approval is all-or-nothing; uploads for the new types ===---


@pytest.mark.parametrize(
    "budget_line_change",
    [
        pytest.param({"status": BudgetLineItemStatus.IN_EXECUTION}, id="executed after submit"),
        pytest.param({"amount": 90000.00}, id="amount changed after submit"),
    ],
)
def test_failed_approval_leaves_nothing_behind(
    awarded_with_edit,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    budget_line_change,
    app_ctx,
):
    """Approving must not leave a partial modification when a selected budget line changed after
    the request was sent: no new mod, edits still pending, the other budget line not executed."""
    agreement, _, executable = awarded_with_edit
    untouched = _add_bli(loaded_db, agreement, test_can)
    request_id = _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[untouched.id, executable.id]).json[
        "id"
    ]

    bli = loaded_db.get(ContractBudgetLineItem, executable.id)
    for field, value in budget_line_change.items():
        setattr(bli, field, value)
    loaded_db.commit()

    response = _review_mod(division_director_auth_client, request_id)

    assert response.status_code == 400, response.json
    loaded_db.expire_all()
    assert loaded_db.scalars(select(AgreementMod).where(AgreementMod.agreement_id == agreement.id)).all() == []
    assert {e.agreement_mod_id for e in _edits(loaded_db, agreement.id)} == {None}
    assert loaded_db.get(ContractBudgetLineItem, untouched.id).status == BudgetLineItemStatus.PLANNED
    assert loaded_db.get(ContractModificationRequest, request_id).status == ContractModificationRequestStatus.IN_REVIEW
    # A decline still works, and leaves the edits pending for a new modification.
    assert _review_mod(division_director_auth_client, request_id, "DECLINE").status_code == 200
    assert _submit(basic_user_auth_client, agreement.id).status_code == 201


@pytest.mark.parametrize(
    "document_type",
    ["CONTRACT_MODIFICATION_MEMO", "REVISED_INDEPENDENT_GOVERNMENT_COST_ESTIMATE", "REVISED_STATEMENT_OF_REQUIREMENTS"],
)
def test_modification_document_types_can_be_uploaded(
    auth_client, loaded_db, test_can, make_agreement, document_type, app_ctx  # noqa: F811
):
    agreement, _ = make_agreement(test_can)

    response = auth_client.post(
        url_for("api.documents-list"),
        json={
            "agreement_id": agreement.id,
            "document_type": document_type,
            "document_name": "mod.pdf",
            "document_size": 1.0,
        },
    )

    assert response.status_code == 201, response.json
    document = loaded_db.scalars(select(Document).where(Document.agreement_id == agreement.id)).one()
    assert document.document_type == DocumentType[document_type]
    loaded_db.delete(document)
    loaded_db.commit()


def test_seeded_mod_lines_on_agreement_523_are_inside_its_sc_window(loaded_db, app_ctx):
    """Agreement 523's Planned lines for starting mods in manual testing (LI 5-7) must sit inside the
    agreement's services-component window, or every edit to them by a non-super user fails the
    window check in BudgetLineItemService."""
    agreement = loaded_db.get(ContractAgreement, 523)
    lines = {bli.line_description: bli for bli in agreement.budget_line_items}
    for description in ("LI 5", "LI 6", "LI 7"):
        assert lines[description].status == BudgetLineItemStatus.PLANNED
        assert agreement.sc_start_date <= lines[description].date_needed <= agreement.sc_end_date, description


def test_seeded_planned_and_executing_lines_on_agreement_523_are_in_the_future(loaded_db, app_ctx):
    """Request Pre-Award Approval validates every Planned and Executing line on the agreement, so a
    past Obligate By date on any of 523's would block manual testing of its seeded mod's request."""
    agreement = loaded_db.get(ContractAgreement, 523)
    for bli in agreement.budget_line_items:
        if bli.status in (BudgetLineItemStatus.PLANNED, BudgetLineItemStatus.IN_EXECUTION):
            assert bli.date_needed > datetime.date.today(), bli.line_description


def test_seeded_obligated_lines_on_agreement_523_have_clins(loaded_db, app_ctx):
    """Agreement 523's Obligated lines carry a CLIN of their own agreement, as awarded contract
    lines realistically always do, so manual testing of award approval on a contract mod doesn't
    hit lines with no CLIN."""
    agreement = loaded_db.get(ContractAgreement, 523)
    obligated = [bli for bli in agreement.budget_line_items if bli.status == BudgetLineItemStatus.OBLIGATED]
    assert sorted(bli.line_description for bli in obligated) == ["LI 1", "LI 2", "LI 3"]
    for bli in obligated:
        assert bli.clin is not None and bli.clin.agreement_id == 523, bli.line_description


def test_agreement_523_seeds_no_contract_modification_edits(loaded_db, app_ctx):
    """523 is the manual-testing contract for de-obligation (OPS-6489). Any pending edit seeded on
    it would be bundled into every modification sent there, turning a de-obligation into a
    Modified LOE request."""
    assert _edits(loaded_db, 523) == []


@pytest.mark.parametrize("action", ["APPROVE", "DECLINE"])
def test_review_marks_the_directors_request_notification_read(
    awarded_with_edit, basic_user_auth_client, division_director_auth_client, loaded_db, action, app_ctx
):
    """The Director's "please review" notification shares a type with the submitter's outcome
    notification; once reviewed it must not stay unread, or it shows as an outcome alert."""
    agreement, _, _ = awarded_with_edit
    request_id = _submit(basic_user_auth_client, agreement.id).json["id"]

    assert _review_mod(division_director_auth_client, request_id, action).status_code == 200

    loaded_db.expire_all()
    notifications = loaded_db.scalars(
        select(ContractModificationRequestNotification).where(
            ContractModificationRequestNotification.contract_modification_request_id == request_id
        )
    ).all()
    by_recipient = {n.recipient_id: n.is_read for n in notifications}
    assert by_recipient == {DIVISION_DIRECTOR_USER_ID: True, BASIC_USER_ID: False}


# ---=== A budget line in an in-review modification is locked everywhere (OPS-3268) ===---
#
# Covers ``_validate_not_in_review_modification`` and the two separate ``_meta`` lock
# implementations it shares with ``budget_line_ids_in_review_modification``: the single-BLI path
# (``get_is_editable_meta_data``, used by ``GET /budget-line-items/:id``) and the agreement-level
# batch path (``get_bli_is_editable_meta_data_for_agreements``, used by ``GET /agreements/:id``).


def test_patch_on_a_line_in_an_in_review_modification_is_blocked(awarded_with_edit, basic_user_auth_client, app_ctx):
    """The line with the pending direct edit is locked too: every pending edit attaches to the
    submitted modification, not just the lines explicitly selected to execute. (Not ``executable``
    -- it has no services_component_id, so a PATCH on it fails the unrelated required-fields check
    for a non-Draft status before ever reaching this validator.)"""
    agreement, bli, executable = awarded_with_edit
    assert _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[executable.id]).status_code == 201

    response = basic_user_auth_client.patch(
        url_for("api.budget-line-items-item", id=bli.id),
        json={"amount": 999999.00},
    )

    assert response.status_code == 400, response.json
    assert response.json["errors"]["status"] == [BLI_IN_REVIEW_MODIFICATION_MESSAGE]


def test_delete_on_a_line_in_an_in_review_modification_is_blocked(
    awarded_with_edit, basic_user_auth_client, loaded_db, app_ctx
):
    agreement, _, executable = awarded_with_edit
    assert _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[executable.id]).status_code == 201

    response = basic_user_auth_client.delete(url_for("api.budget-line-items-item", id=executable.id))

    assert response.status_code == 400, response.json
    assert response.json["errors"]["status"] == [BLI_IN_REVIEW_MODIFICATION_MESSAGE]
    loaded_db.expire_all()
    assert loaded_db.get(ContractBudgetLineItem, executable.id) is not None


def test_edit_bundle_on_a_line_in_an_in_review_modification_is_blocked(
    awarded_with_edit, basic_user_auth_client, app_ctx
):
    """The line with the pending direct edit is locked too: every pending edit attaches to the
    submitted modification, not just the lines explicitly selected to execute."""
    agreement, bli, executable = awarded_with_edit
    assert _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[executable.id]).status_code == 201

    response = basic_user_auth_client.patch(
        url_for("api.agreements-edit-bundle", id=agreement.id),
        json={"budget_line_items": {"update": [{"id": bli.id, "line_description": "Should not apply"}]}},
    )

    assert response.status_code == 400, response.json
    assert response.json["errors"]["status"] == [BLI_IN_REVIEW_MODIFICATION_MESSAGE]


def test_meta_locks_a_line_in_an_in_review_modification_with_a_message(
    awarded_with_edit, basic_user_auth_client, app_ctx
):
    agreement, _, executable = awarded_with_edit
    assert _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[executable.id]).status_code == 201

    response = basic_user_auth_client.get(url_for("api.budget-line-items-item", id=executable.id))

    assert response.status_code == 200
    meta = response.json["_meta"]
    assert meta["isEditable"] is False
    assert meta["isDeletable"] is False
    assert meta["lockedMessage"] == BLI_IN_REVIEW_MODIFICATION_MESSAGE


def test_agreement_batch_meta_also_locks_a_line_in_an_in_review_modification(
    awarded_with_edit, basic_user_auth_client, app_ctx
):
    """The agreement-level batch ``_meta`` computation (GET /agreements/:id) implements this lock
    independently of the single-BLI path above -- it has its own call into
    ``budget_line_ids_in_review_modification`` rather than delegating to the single-BLI function,
    so a regression there wouldn't be caught by the test above."""
    agreement, _, executable = awarded_with_edit
    assert _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[executable.id]).status_code == 201

    response = basic_user_auth_client.get(url_for("api.agreements-item", id=agreement.id))

    assert response.status_code == 200
    (bli,) = [bli for bli in response.json["budget_line_items"] if bli["id"] == executable.id]
    meta = bli["_meta"]
    assert meta["isEditable"] is False
    assert meta["isDeletable"] is False
    assert meta["lockedMessage"] == BLI_IN_REVIEW_MODIFICATION_MESSAGE


def test_an_unselected_line_with_no_pending_edit_stays_editable(
    awarded_with_edit, basic_user_auth_client, loaded_db, test_can, app_ctx
):
    """A third Planned line that is neither selected to execute nor has a pending edit isn't
    swept up by the lock -- only lines actually in review are affected."""
    agreement, bli, executable = awarded_with_edit
    unselected = _add_bli(
        loaded_db,
        agreement,
        test_can,
        services_component_id=bli.services_component_id,
        date_needed=datetime.date(2043, 1, 1),
    )
    assert _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[executable.id]).status_code == 201

    patch_response = basic_user_auth_client.patch(
        url_for("api.budget-line-items-item", id=unselected.id),
        json={"amount": 123456.00},
    )
    assert patch_response.status_code == 200, patch_response.json

    meta_response = basic_user_auth_client.get(url_for("api.budget-line-items-item", id=unselected.id))
    meta = meta_response.json["_meta"]
    assert meta["isEditable"] is True
    assert meta["isDeletable"] is True
    assert meta["lockedMessage"] is None


def test_budget_line_list_and_batch_meta_also_lock_a_line_in_an_in_review_modification(
    awarded_with_edit, basic_user_auth_client, app_ctx
):
    """The /budget-lines list and the batch endpoint build _meta through their own helper
    (``_list_item_meta``), so they need the lock too; otherwise the list shows edit/delete icons
    the API then rejects."""
    agreement, bli, executable = awarded_with_edit
    assert _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[executable.id]).status_code == 201

    listed = basic_user_auth_client.get(
        url_for("api.budget-line-items-group"),
        query_string={"agreement_id": agreement.id, "limit": 50, "offset": 0},
    )
    batch = basic_user_auth_client.post(url_for("api.budget-line-items-batch"), json={"ids": [bli.id, executable.id]})

    for response in (listed, batch):
        assert response.status_code == 200, response.json
        metas = {row["id"]: row["_meta"] for row in response.json}
        for bli_id in (bli.id, executable.id):
            assert metas[bli_id]["isEditable"] is False
            assert metas[bli_id]["isDeletable"] is False
            assert metas[bli_id]["lockedMessage"] == BLI_IN_REVIEW_MODIFICATION_MESSAGE


def test_superuser_delete_on_a_line_in_an_in_review_modification_is_blocked(
    awarded_with_edit, basic_user_auth_client, power_user_auth_client, loaded_db, app_ctx
):
    """Same as the PATCH path, which already blocks superusers."""
    agreement, _, executable = awarded_with_edit
    assert _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[executable.id]).status_code == 201

    response = power_user_auth_client.delete(url_for("api.budget-line-items-item", id=executable.id))

    assert response.status_code == 400, response.json
    assert response.json["errors"]["status"] == [BLI_IN_REVIEW_MODIFICATION_MESSAGE]
    loaded_db.expire_all()
    assert loaded_db.get(ContractBudgetLineItem, executable.id) is not None


def test_lines_stay_locked_while_in_review_after_the_flag_is_turned_off(
    awarded_with_edit, basic_user_auth_client, loaded_db, app, app_ctx
):
    """ENABLE_MODIFIED_LOE_EDITS only stops new requests (see submit()); turning it off mid-review
    must not unlock what the Division Director is reviewing (#6585). Covers both a line with a
    pending edit and a line selected to execute."""
    agreement, bli, executable = awarded_with_edit
    assert _submit(basic_user_auth_client, agreement.id, budget_line_item_ids=[executable.id]).status_code == 201
    app.config["ENABLE_MODIFIED_LOE_EDITS"] = False

    patch_response = basic_user_auth_client.patch(
        url_for("api.budget-line-items-item", id=bli.id), json={"amount": 999999.00}
    )
    assert patch_response.status_code == 400, patch_response.json
    assert patch_response.json["errors"]["status"] == [BLI_IN_REVIEW_MODIFICATION_MESSAGE]

    delete_response = basic_user_auth_client.delete(url_for("api.budget-line-items-item", id=executable.id))
    assert delete_response.status_code == 400, delete_response.json
    assert delete_response.json["errors"]["status"] == [BLI_IN_REVIEW_MODIFICATION_MESSAGE]

    single = basic_user_auth_client.get(url_for("api.budget-line-items-item", id=executable.id))
    agreement_response = basic_user_auth_client.get(url_for("api.agreements-item", id=agreement.id))
    metas = [single.json["_meta"]] + [
        row["_meta"] for row in agreement_response.json["budget_line_items"] if row["id"] in (bli.id, executable.id)
    ]
    assert len(metas) == 3
    for meta in metas:
        assert meta["isEditable"] is False
        assert meta["isDeletable"] is False
        assert meta["lockedMessage"] == BLI_IN_REVIEW_MODIFICATION_MESSAGE

    loaded_db.expire_all()
    assert loaded_db.get(ContractBudgetLineItem, executable.id) is not None
    assert float(loaded_db.get(ContractBudgetLineItem, bli.id).amount) == 500000.00
