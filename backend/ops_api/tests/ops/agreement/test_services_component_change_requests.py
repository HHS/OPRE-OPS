"""Integration tests for Services Component add/delete on Awarded agreements (OPS-6440, OPS-3072,
OPS-3268).

On an Awarded, tracked agreement, adding or deleting an SC applies directly and is tracked
immediately (no budget lines required, no Division Director approval -- OPS-3268 UX feedback
item 5), and deleting one is allowed for every user, not just superusers. Both are recorded as
"Edits That Require a Contract Modification". These tests cover the add, the delete, the legacy
pre-OPS-3268 deferred-add path still reachable for data created before that change, and the SC
lock while an edit is attached to a submitted modification that's in review.

``basic_user_auth_client`` (user 521) is a team member on the test agreements.
"""

import datetime

import pytest
from flask import url_for
from sqlalchemy import select, text, update

from models import (
    AgreementHistory,
    AgreementReason,
    AgreementType,
    AwardType,
    BudgetLineItemStatus,
    ContractAgreement,
    ContractBudgetLineItem,
    ContractModificationEdit,
    ContractType,
    ModificationEditType,
    ProcurementAction,
    ProcurementActionStatus,
    ServicesComponent,
    ServicesComponentChangeRequest,
    User,
)
from ops_api.ops.services.change_requests import ChangeRequestService
from ops_api.ops.services.contract_modification_edits import SC_IN_REVIEW_MODIFICATION_MESSAGE

SYSTEM_OWNER_USER_ID = 503
BASIC_USER_ID = 521
POWER_USER_ID = 528


@pytest.fixture()
def modified_loe_enabled(app):
    original = app.config.get("ENABLE_MODIFIED_LOE_EDITS", False)
    app.config["ENABLE_MODIFIED_LOE_EDITS"] = True
    yield
    app.config["ENABLE_MODIFIED_LOE_EDITS"] = original


@pytest.fixture()
def awarded_agreement(loaded_db, test_project, test_can):
    """An Awarded Contract agreement with SC1 and one Planned budget line on ``test_can``.

    That budget line is what resolves the agreement's Division Director (division 5).
    Cleans up everything the tests can create on it.
    """
    suffix = datetime.datetime.now().strftime("%H%M%S%f")
    agreement = ContractAgreement(
        name=f"SC Change Request Test Agreement {suffix}",
        contract_number=f"CTSCCR{suffix}",
        contract_type=ContractType.FIRM_FIXED_PRICE,
        agreement_type=AgreementType.CONTRACT,
        project_id=test_project.id,
        product_service_code_id=2,
        description="Agreement for the OPS-6440 services component change request tests",
        agreement_reason=AgreementReason.NEW_REQ,
        project_officer_id=SYSTEM_OWNER_USER_ID,
        awarding_entity_id=1,
    )
    loaded_db.add(agreement)
    loaded_db.flush()
    agreement.team_members.append(loaded_db.get(User, BASIC_USER_ID))
    loaded_db.add(
        ProcurementAction(
            agreement_id=agreement.id,
            status=ProcurementActionStatus.AWARDED,
            award_type=AwardType.NEW_AWARD,
        )
    )
    loaded_db.commit()

    sc1 = ServicesComponent(agreement_id=agreement.id, number=1, optional=False)
    loaded_db.add(sc1)
    loaded_db.commit()
    _add_bli(loaded_db, agreement, sc1, test_can, BudgetLineItemStatus.PLANNED)
    loaded_db.refresh(agreement)
    agreement_id = agreement.id

    yield agreement

    loaded_db.rollback()
    params = {"id": agreement_id}
    loaded_db.execute(text("DELETE FROM contract_modification_edit WHERE agreement_id = :id"), params)
    loaded_db.execute(text("DELETE FROM change_request WHERE agreement_id = :id"), params)
    loaded_db.execute(text("DELETE FROM procurement_action WHERE agreement_id = :id"), params)
    loaded_db.commit()
    for bli in loaded_db.query(ContractBudgetLineItem).filter_by(agreement_id=agreement_id).all():
        loaded_db.delete(bli)
    loaded_db.commit()
    for sc in loaded_db.query(ServicesComponent).filter_by(agreement_id=agreement_id).all():
        loaded_db.delete(sc)
    loaded_db.commit()
    agreement = loaded_db.get(ContractAgreement, agreement_id)
    if agreement is not None:
        loaded_db.delete(agreement)
        loaded_db.commit()


def _add_bli(loaded_db, agreement, sc, can, status):
    bli = ContractBudgetLineItem(
        agreement_id=agreement.id,
        line_description="SC change request test BLI",
        amount=100000.00,
        can_id=can.id,
        date_needed=datetime.date(2043, 1, 1),
        status=status,
        proc_shop_fee_percentage=0,
        created_by=SYSTEM_OWNER_USER_ID,
        services_component_id=sc.id if sc else None,
    )
    loaded_db.add(bli)
    loaded_db.commit()
    return bli


def _add_sc(loaded_db, agreement, number, *, awaiting_add_approval=False):
    sc = ServicesComponent(
        agreement_id=agreement.id, number=number, optional=False, awaiting_add_approval=awaiting_add_approval
    )
    loaded_db.add(sc)
    loaded_db.commit()
    return sc


def _sc_change_requests(loaded_db, agreement_id):
    loaded_db.expire_all()
    return list(
        loaded_db.scalars(
            select(ServicesComponentChangeRequest)
            .where(ServicesComponentChangeRequest.agreement_id == agreement_id)
            .order_by(ServicesComponentChangeRequest.id)
        ).all()
    )


def _edits(loaded_db, agreement_id):
    loaded_db.expire_all()
    return list(
        loaded_db.scalars(
            select(ContractModificationEdit)
            .where(ContractModificationEdit.agreement_id == agreement_id)
            .order_by(ContractModificationEdit.id)
        ).all()
    )


def _history_titles(loaded_db, agreement_id):
    loaded_db.expire_all()
    return [
        row.history_title
        for row in loaded_db.scalars(
            select(AgreementHistory).where(AgreementHistory.agreement_id_record == agreement_id)
        ).all()
    ]


def _post_sc(client, agreement_id, number):
    response = client.post(
        url_for("api.services-component-group"),
        json={"agreement_id": agreement_id, "number": number, "optional": False},
    )
    assert response.status_code == 201, response.json
    return response.json


def _patch_bli(client, bli_id, body):
    return client.patch(url_for("api.budget-line-items-item", id=bli_id), json=body)


# ---=== Creating an SC after award applies directly, with no budget lines required ===---


def test_sc_added_after_award_applies_directly(
    modified_loe_enabled, basic_user_auth_client, loaded_db, awarded_agreement, app_ctx
):
    """OPS-3268 UX feedback item 5: adding an SC is tracked on its own, with no budget lines
    required and no Division Director approval."""
    data = _post_sc(basic_user_auth_client, awarded_agreement.id, 2)

    assert data["awaiting_add_approval"] is False
    assert data["in_review"] is False
    assert _sc_change_requests(loaded_db, awarded_agreement.id) == []
    (edit,) = _edits(loaded_db, awarded_agreement.id)
    assert edit.services_component_id == data["id"]
    assert edit.budget_line_item_id is None
    assert edit.field == "services_component_create"
    assert edit.new_value == "SC2"
    assert edit.requested_by_id == BASIC_USER_ID
    # It changes only the agreement's period of performance (OPS-6714).
    assert edit.modification_type == ModificationEditType.AGREEMENT_POP


def test_sc_added_with_flag_off_is_not_pending(basic_user_auth_client, loaded_db, awarded_agreement, app, app_ctx):
    app.config["ENABLE_MODIFIED_LOE_EDITS"] = False

    data = _post_sc(basic_user_auth_client, awarded_agreement.id, 2)

    assert data["awaiting_add_approval"] is False
    assert _edits(loaded_db, awarded_agreement.id) == []


def test_draft_budget_line_on_already_added_sc_creates_no_additional_request(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, awarded_agreement, app_ctx
):
    sc2_id = _post_sc(basic_user_auth_client, awarded_agreement.id, 2)["id"]

    response = basic_user_auth_client.post(
        url_for("api.budget-line-items-group"),
        json={
            "agreement_id": awarded_agreement.id,
            "line_description": "Draft on already-added SC",
            "amount": 1000.0,
            "can_id": test_can.id,
            "status": "DRAFT",
            "services_component_id": sc2_id,
        },
    )
    assert response.status_code == 201, response.json

    assert _sc_change_requests(loaded_db, awarded_agreement.id) == []
    assert loaded_db.get(ServicesComponent, sc2_id).awaiting_add_approval is False
    (edit,) = _edits(loaded_db, awarded_agreement.id)
    assert edit.field == "services_component_create"


# ---=== Linking a non-Draft budget line applies the add directly (OPS-3072/OPS-3268) ===---


def test_linking_a_non_draft_bli_applies_the_sc_addition_directly(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, awarded_agreement, app_ctx
):
    sc2 = _add_sc(loaded_db, awarded_agreement, 2, awaiting_add_approval=True)
    bli = _add_bli(loaded_db, awarded_agreement, None, test_can, BudgetLineItemStatus.PLANNED)
    sc2_id = sc2.id

    response = _patch_bli(basic_user_auth_client, bli.id, {"services_component_id": sc2_id})
    assert response.status_code == 200, response.json

    loaded_db.expire_all()
    sc2 = loaded_db.get(ServicesComponent, sc2_id)
    assert sc2.awaiting_add_approval is False
    assert sc2.in_review is False
    assert _sc_change_requests(loaded_db, awarded_agreement.id) == []

    (edit,) = _edits(loaded_db, awarded_agreement.id)
    assert edit.services_component_id == sc2_id
    assert edit.budget_line_item_id is None
    assert edit.field == "services_component_create"
    assert edit.new_value == "SC2"
    assert edit.requested_by_id == BASIC_USER_ID

    response = basic_user_auth_client.get(
        url_for("api.agreements-contract-modification-edits", id=awarded_agreement.id)
    )
    assert response.status_code == 200, response.json
    (record,) = response.json["data"]
    assert record["services_component_id"] == sc2_id


def test_requires_contract_modification_is_false_when_flag_off(
    app, basic_user_auth_client, loaded_db, test_can, awarded_agreement, app_ctx
):
    app.config["ENABLE_MODIFIED_LOE_EDITS"] = False
    sc2 = _add_sc(loaded_db, awarded_agreement, 2, awaiting_add_approval=True)
    bli = _add_bli(loaded_db, awarded_agreement, None, test_can, BudgetLineItemStatus.PLANNED)

    response = _patch_bli(basic_user_auth_client, bli.id, {"services_component_id": sc2.id})
    assert response.status_code == 200, response.json

    assert _edits(loaded_db, awarded_agreement.id) == []


def test_linking_planned_budget_lines_applies_the_pending_sc_addition(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, awarded_agreement, app_ctx
):
    """Per-resource path: the SC is POSTed first and its budget lines are linked afterwards."""
    sc2_id = _post_sc(basic_user_auth_client, awarded_agreement.id, 2)["id"]
    first = _add_bli(loaded_db, awarded_agreement, None, test_can, BudgetLineItemStatus.PLANNED)
    second = _add_bli(loaded_db, awarded_agreement, None, test_can, BudgetLineItemStatus.PLANNED)

    response = _patch_bli(basic_user_auth_client, first.id, {"services_component_id": sc2_id})
    assert response.status_code == 200, response.json
    response = _patch_bli(basic_user_auth_client, second.id, {"services_component_id": sc2_id})
    assert response.status_code == 200, response.json

    assert _sc_change_requests(loaded_db, awarded_agreement.id) == []
    response = basic_user_auth_client.get(url_for("api.services-component-item", id=sc2_id))
    assert response.json["awaiting_add_approval"] is False
    assert response.json["in_review"] is False
    (edit,) = [e for e in _edits(loaded_db, awarded_agreement.id) if e.services_component_id == sc2_id]
    assert edit.field == "services_component_create"


def test_superuser_linking_a_planned_budget_line_applies_the_sc_addition(
    modified_loe_enabled, power_user_auth_client, loaded_db, test_can, awarded_agreement, app_ctx
):
    """A superuser's link clears the pending flag too, but bypasses the tracked-edit recording."""
    sc2 = _add_sc(loaded_db, awarded_agreement, 2, awaiting_add_approval=True)
    bli = _add_bli(loaded_db, awarded_agreement, None, test_can, BudgetLineItemStatus.PLANNED)
    sc2_id = sc2.id

    response = _patch_bli(power_user_auth_client, bli.id, {"services_component_id": sc2_id})
    assert response.status_code == 200, response.json

    assert _sc_change_requests(loaded_db, awarded_agreement.id) == []
    assert loaded_db.get(ServicesComponent, sc2_id).awaiting_add_approval is False


def test_ensure_add_request_rereads_flag_after_lock(
    app, mocker, modified_loe_enabled, loaded_db, test_can, awarded_agreement, app_ctx
):
    mocker.patch("ops_api.ops.utils.budget_line_items_helpers.is_super_user", return_value=False)
    sc2 = _add_sc(loaded_db, awarded_agreement, 2, awaiting_add_approval=True)
    _add_bli(loaded_db, awarded_agreement, sc2, test_can, BudgetLineItemStatus.PLANNED)
    # An approval committed by another request: the row is updated, the loaded SC still says pending.
    loaded_db.execute(
        update(ServicesComponent).where(ServicesComponent.id == sc2.id).values(awaiting_add_approval=False),
        execution_options={"synchronize_session": False},
    )
    assert sc2.awaiting_add_approval is True

    with app.test_request_context():
        change_request_id = ChangeRequestService(loaded_db).ensure_services_component_add_change_request(sc2)

    assert change_request_id is None
    assert _sc_change_requests(loaded_db, awarded_agreement.id) == []


# ---=== Draft -> Planned on a pending SC's budget line applies the add too ===---


def test_draft_to_planned_on_pending_sc_applies_the_sc_addition_too(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, awarded_agreement, app_ctx
):
    sc2 = _add_sc(loaded_db, awarded_agreement, 2, awaiting_add_approval=True)
    bli = _add_bli(loaded_db, awarded_agreement, sc2, test_can, BudgetLineItemStatus.DRAFT)
    sc2_id = sc2.id

    response = basic_user_auth_client.patch(
        url_for("api.budget-line-items-item", id=bli.id), json={"status": "PLANNED"}
    )
    assert response.status_code == 200, response.json

    loaded_db.expire_all()
    assert loaded_db.get(ServicesComponent, sc2_id).awaiting_add_approval is False
    types = {edit.field: edit.modification_type for edit in _edits(loaded_db, awarded_agreement.id)}
    # The SC add is an Agreement PoP edit and the Draft -> Planned a Modified LOE one, so the mod
    # they start together is Modified LOE (OPS-6714).
    assert types == {
        "services_component_create": ModificationEditType.AGREEMENT_POP,
        "status": ModificationEditType.MODIFIED_LOE,
    }
    assert _sc_change_requests(loaded_db, awarded_agreement.id) == []


def test_draft_to_planned_on_already_added_sc_records_no_sc_edit(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, awarded_agreement, app_ctx
):
    sc2 = _add_sc(loaded_db, awarded_agreement, 2)
    bli = _add_bli(loaded_db, awarded_agreement, sc2, test_can, BudgetLineItemStatus.DRAFT)

    response = basic_user_auth_client.patch(
        url_for("api.budget-line-items-item", id=bli.id), json={"status": "PLANNED"}
    )
    assert response.status_code == 200, response.json

    fields = {edit.field for edit in _edits(loaded_db, awarded_agreement.id)}
    assert "services_component_create" not in fields
    assert "status" in fields


def test_moving_a_budget_line_off_an_already_added_sc_keeps_its_edit(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, awarded_agreement, app_ctx
):
    """Once an SC's addition has applied directly, moving its budget line elsewhere doesn't
    retract the already-recorded edit (OPS-3072/OPS-3268: it already happened)."""
    sc2 = _add_sc(loaded_db, awarded_agreement, 2, awaiting_add_approval=True)
    bli = _add_bli(loaded_db, awarded_agreement, None, test_can, BudgetLineItemStatus.PLANNED)
    _patch_bli(basic_user_auth_client, bli.id, {"services_component_id": sc2.id})
    sc1_id = loaded_db.scalar(
        select(ServicesComponent.id).where(
            ServicesComponent.agreement_id == awarded_agreement.id, ServicesComponent.number == 1
        )
    )

    response = _patch_bli(basic_user_auth_client, bli.id, {"services_component_id": sc1_id})
    assert response.status_code == 200, response.json

    assert _sc_change_requests(loaded_db, awarded_agreement.id) == []
    fields = {edit.field for edit in _edits(loaded_db, awarded_agreement.id) if edit.services_component_id == sc2.id}
    assert "services_component_create" in fields


def test_deleting_a_planned_budget_line_does_not_discard_its_already_applied_sc_addition(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, awarded_agreement, app_ctx
):
    """The SC's addition stays recorded even though deleting a budget line that only went
    Draft -> Planned after the award drops its own now-moot status edit (OPS-3072/OPS-3268)."""
    sc2 = _add_sc(loaded_db, awarded_agreement, 2, awaiting_add_approval=True)
    bli = _add_bli(loaded_db, awarded_agreement, sc2, test_can, BudgetLineItemStatus.DRAFT)
    bli_id = bli.id
    sc2_id = sc2.id

    response = basic_user_auth_client.patch(
        url_for("api.budget-line-items-item", id=bli_id), json={"status": "PLANNED"}
    )
    assert response.status_code == 200, response.json
    assert loaded_db.get(ServicesComponent, sc2_id).awaiting_add_approval is False

    response = basic_user_auth_client.delete(url_for("api.budget-line-items-item", id=bli_id))
    assert response.status_code == 200, response.json

    edits = {(e.field, e.services_component_id, e.budget_line_item_id) for e in _edits(loaded_db, awarded_agreement.id)}
    assert edits == {("services_component_create", sc2_id, None)}


def test_superuser_deleting_the_last_planned_budget_line_leaves_no_sc_change_request(
    modified_loe_enabled, power_user_auth_client, loaded_db, test_can, awarded_agreement, app_ctx
):
    sc2 = _add_sc(loaded_db, awarded_agreement, 2, awaiting_add_approval=True)
    bli = _add_bli(loaded_db, awarded_agreement, None, test_can, BudgetLineItemStatus.PLANNED)
    _patch_bli(power_user_auth_client, bli.id, {"services_component_id": sc2.id})
    bli_id = bli.id

    response = power_user_auth_client.delete(url_for("api.budget-line-items-item", id=bli_id))
    assert response.status_code == 200, response.json

    assert _sc_change_requests(loaded_db, awarded_agreement.id) == []


# ---=== Deleting an SC applies directly for every user (OPS-3072/OPS-3268) ===---


@pytest.mark.parametrize("client_fixture", ["basic_user_auth_client", "budget_team_auth_client"])
def test_deleting_sc_with_planned_budget_lines_applies_directly_for_any_user(
    request, client_fixture, modified_loe_enabled, loaded_db, test_can, awarded_agreement, app_ctx
):
    client = request.getfixturevalue(client_fixture)
    sc2 = _add_sc(loaded_db, awarded_agreement, 2)
    bli = _add_bli(loaded_db, awarded_agreement, sc2, test_can, BudgetLineItemStatus.PLANNED)
    sc2_id, bli_id = sc2.id, bli.id

    response = client.delete(url_for("api.services-component-item", id=sc2_id))

    assert response.status_code == 200, response.json
    loaded_db.expire_all()
    assert loaded_db.get(ServicesComponent, sc2_id) is None
    # The FK is ON DELETE SET NULL: the budget line survives, just unlinked.
    assert loaded_db.get(ContractBudgetLineItem, bli_id).services_component_id is None
    (edit,) = _edits(loaded_db, awarded_agreement.id)
    assert edit.field == "delete"
    assert edit.services_component_id == sc2_id
    assert edit.new_value == "Deleted"


def test_deleting_sc_with_planned_budget_lines_applies_directly_when_flag_off(
    basic_user_auth_client, loaded_db, test_can, awarded_agreement, app_ctx
):
    sc2 = _add_sc(loaded_db, awarded_agreement, 2)
    _add_bli(loaded_db, awarded_agreement, sc2, test_can, BudgetLineItemStatus.PLANNED)
    sc2_id = sc2.id

    response = basic_user_auth_client.delete(url_for("api.services-component-item", id=sc2_id))

    assert response.status_code == 200, response.json
    loaded_db.expire_all()
    assert loaded_db.get(ServicesComponent, sc2_id) is None


def test_deleting_sc_with_only_draft_budget_lines_applies_directly(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, awarded_agreement, app_ctx
):
    """OPS-3268 UX feedback item 5: deleting an SC is tracked on its own, even one with no
    non-Draft budget lines."""
    sc2 = _add_sc(loaded_db, awarded_agreement, 2)
    bli = _add_bli(loaded_db, awarded_agreement, sc2, test_can, BudgetLineItemStatus.DRAFT)
    sc2_id, bli_id = sc2.id, bli.id

    response = basic_user_auth_client.delete(url_for("api.services-component-item", id=sc2_id))

    assert response.status_code == 200, response.json
    loaded_db.expire_all()
    assert loaded_db.get(ServicesComponent, sc2_id) is None
    assert loaded_db.get(ContractBudgetLineItem, bli_id).services_component_id is None
    assert _sc_change_requests(loaded_db, awarded_agreement.id) == []
    (edit,) = _edits(loaded_db, awarded_agreement.id)
    assert edit.field == "delete"
    assert edit.services_component_id == sc2_id
    assert edit.modification_type == ModificationEditType.AGREEMENT_POP


def test_adding_then_deleting_an_sc_before_a_modification_starts_nets_to_nothing(
    modified_loe_enabled, basic_user_auth_client, loaded_db, awarded_agreement, app_ctx
):
    """An SC added, then deleted, before its "Add SC" edit is attached to a modification was
    never on the contract, so no edit is left -- same as the budget-line equivalent."""
    sc_data = _post_sc(basic_user_auth_client, awarded_agreement.id, 2)
    sc_id = sc_data["id"]
    (add_edit,) = _edits(loaded_db, awarded_agreement.id)
    assert add_edit.field == "services_component_create"

    response = basic_user_auth_client.delete(url_for("api.services-component-item", id=sc_id))

    assert response.status_code == 200, response.json
    loaded_db.expire_all()
    assert loaded_db.get(ServicesComponent, sc_id) is None
    assert _edits(loaded_db, awarded_agreement.id) == []


def test_superuser_deleting_sc_with_planned_budget_lines_applies_directly(
    modified_loe_enabled, power_user_auth_client, loaded_db, test_can, awarded_agreement, app_ctx
):
    sc2 = _add_sc(loaded_db, awarded_agreement, 2)
    bli = _add_bli(loaded_db, awarded_agreement, sc2, test_can, BudgetLineItemStatus.PLANNED)
    sc2_id, bli_id = sc2.id, bli.id

    response = power_user_auth_client.delete(url_for("api.services-component-item", id=sc2_id))

    assert response.status_code == 200, response.json
    loaded_db.expire_all()
    assert loaded_db.get(ServicesComponent, sc2_id) is None
    assert loaded_db.get(ContractBudgetLineItem, bli_id).services_component_id is None
    assert _sc_change_requests(loaded_db, awarded_agreement.id) == []
    # Superusers bypass tracking on delete, the same as on create.
    assert _edits(loaded_db, awarded_agreement.id) == []


def test_superuser_add_then_delete_of_an_sc_leaves_no_edit(
    modified_loe_enabled, power_user_auth_client, loaded_db, awarded_agreement, app_ctx
):
    sc_id = _post_sc(power_user_auth_client, awarded_agreement.id, 2)["id"]
    assert _edits(loaded_db, awarded_agreement.id) == []

    response = power_user_auth_client.delete(url_for("api.services-component-item", id=sc_id))

    assert response.status_code == 200, response.json
    assert _edits(loaded_db, awarded_agreement.id) == []


# ---=== Deleting an SC is blocked while its budget line is in an in-review modification ===---


def _submit(client, agreement_id, **body):
    return client.post(url_for("api.agreements-contract-modifications", id=agreement_id), json=body)


def test_deleting_sc_whose_budget_line_is_in_an_in_review_modification_is_blocked(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, awarded_agreement, app_ctx
):
    """OPS-3268: the SC->BLI FK is ON DELETE SET NULL with no history trigger, so deleting the SC
    while its budget line is selected in an in-review Contract Modification Request would
    silently null the line's services_component_id out from under the Division Director's
    review -- and once null, the Director's re-validation on approval no longer sees the SC's
    awaiting-approval gate."""
    sc2 = _add_sc(loaded_db, awarded_agreement, 2)
    bli = ContractBudgetLineItem(
        agreement_id=awarded_agreement.id,
        line_description="SC change request test BLI",
        amount=100000.00,
        can_id=test_can.id,
        date_needed=datetime.date.today(),
        status=BudgetLineItemStatus.PLANNED,
        proc_shop_fee_percentage=0,
        created_by=SYSTEM_OWNER_USER_ID,
        services_component_id=sc2.id,
    )
    loaded_db.add(bli)
    loaded_db.commit()
    sc2_id, bli_id = sc2.id, bli.id

    submit_response = _submit(basic_user_auth_client, awarded_agreement.id, budget_line_item_ids=[bli_id])
    assert submit_response.status_code == 201, submit_response.json

    response = basic_user_auth_client.delete(url_for("api.services-component-item", id=sc2_id))

    assert response.status_code == 400, response.json
    loaded_db.expire_all()
    assert loaded_db.get(ServicesComponent, sc2_id) is not None
    assert loaded_db.get(ContractBudgetLineItem, bli_id).services_component_id == sc2_id


# ---=== Bundle (atomic multi-entity edit) ===---


def test_bundle_new_sc_with_planned_budget_line_applies_directly(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, awarded_agreement, app_ctx
):
    bli = _add_bli(loaded_db, awarded_agreement, None, test_can, BudgetLineItemStatus.PLANNED)

    response = basic_user_auth_client.patch(
        url_for("api.agreements-edit-bundle", id=awarded_agreement.id),
        json={
            "services_components": {"create": [{"ref": "sc2", "number": 2, "optional": False}]},
            "budget_line_items": {"update": [{"id": bli.id, "services_component_ref": "sc2"}]},
        },
    )

    assert response.status_code == 200, response.json
    loaded_db.expire_all()
    sc2 = loaded_db.scalars(
        select(ServicesComponent).where(
            ServicesComponent.agreement_id == awarded_agreement.id, ServicesComponent.number == 2
        )
    ).one()
    assert sc2.awaiting_add_approval is False
    assert _sc_change_requests(loaded_db, awarded_agreement.id) == []
    (edit,) = [e for e in _edits(loaded_db, awarded_agreement.id) if e.services_component_id == sc2.id]
    assert edit.field == "services_component_create"


def test_bundle_deleting_draft_budget_lines_then_their_sc_applies_directly(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, awarded_agreement, app_ctx
):
    sc2 = _add_sc(loaded_db, awarded_agreement, 2)
    bli = _add_bli(loaded_db, awarded_agreement, sc2, test_can, BudgetLineItemStatus.DRAFT)
    sc2_id = sc2.id

    response = basic_user_auth_client.patch(
        url_for("api.agreements-edit-bundle", id=awarded_agreement.id),
        json={"services_components": {"delete": [sc2_id]}, "budget_line_items": {"delete": [bli.id]}},
    )

    assert response.status_code == 200, response.json
    loaded_db.expire_all()
    assert loaded_db.get(ServicesComponent, sc2_id) is None
    assert _sc_change_requests(loaded_db, awarded_agreement.id) == []
    # OPS-3268 UX feedback item 5: deleting an SC is tracked on its own, even with no non-Draft
    # budget lines.
    (edit,) = _edits(loaded_db, awarded_agreement.id)
    assert edit.field == "delete"
    assert edit.services_component_id == sc2_id


def test_bundle_deleting_an_sc_with_a_planned_budget_line_applies_directly(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, awarded_agreement, app_ctx
):
    sc2 = _add_sc(loaded_db, awarded_agreement, 2)
    bli = _add_bli(loaded_db, awarded_agreement, sc2, test_can, BudgetLineItemStatus.PLANNED)
    sc3 = _add_sc(loaded_db, awarded_agreement, 3)
    sc2_id, sc3_id, bli_id = sc2.id, sc3.id, bli.id

    response = basic_user_auth_client.patch(
        url_for("api.agreements-edit-bundle", id=awarded_agreement.id),
        json={"services_components": {"delete": [sc3_id, sc2_id]}},
    )

    assert response.status_code == 200, response.json
    loaded_db.expire_all()
    assert loaded_db.get(ServicesComponent, sc2_id) is None
    assert loaded_db.get(ServicesComponent, sc3_id) is None
    assert loaded_db.get(ContractBudgetLineItem, bli_id).services_component_id is None
    # OPS-3268 UX feedback item 5: sc3 (no budget lines at all) is tracked too, not just sc2.
    edits = {(e.services_component_id, e.field) for e in _edits(loaded_db, awarded_agreement.id)}
    assert edits == {(sc2_id, "delete"), (sc3_id, "delete")}


# ---=== Period-of-performance edits on an Awarded agreement are tracked (OPS-3268) ===---


def _patch_sc(client, sc_id, body):
    return client.patch(url_for("api.services-component-item", id=sc_id), json=body)


def _sc_with_period(loaded_db, agreement, number):
    sc = ServicesComponent(
        agreement_id=agreement.id,
        number=number,
        optional=False,
        period_start=datetime.date(2043, 1, 1),
        period_end=datetime.date(2043, 12, 31),
    )
    loaded_db.add(sc)
    loaded_db.commit()
    return sc


def test_period_edit_on_awarded_agreement_applies_and_is_tracked_per_field(
    modified_loe_enabled, basic_user_auth_client, loaded_db, awarded_agreement, app_ctx
):
    sc2_id = _sc_with_period(loaded_db, awarded_agreement, 2).id

    response = _patch_sc(basic_user_auth_client, sc2_id, {"period_start": "2043-02-01", "period_end": "2044-01-31"})

    assert response.status_code == 200, response.json
    loaded_db.expire_all()
    sc2 = loaded_db.get(ServicesComponent, sc2_id)
    assert (sc2.period_start, sc2.period_end) == (datetime.date(2043, 2, 1), datetime.date(2044, 1, 31))
    assert _sc_change_requests(loaded_db, awarded_agreement.id) == []
    edits = {
        e.field: (
            e.old_value,
            e.new_value,
            e.modification_type.name,
            e.budget_line_item_id,
            e.requested_by_id,
            # Snapshotted: the card outlives the SC.
            e.services_component_display_name,
        )
        for e in _edits(loaded_db, awarded_agreement.id)
    }
    assert edits == {
        "period_start": ("2043-01-01", "2043-02-01", "AGREEMENT_POP", None, BASIC_USER_ID, "SC2"),
        "period_end": ("2043-12-31", "2044-01-31", "AGREEMENT_POP", None, BASIC_USER_ID, "SC2"),
    }

    listed = basic_user_auth_client.get(url_for("api.agreements-contract-modification-edits", id=awarded_agreement.id))
    assert listed.status_code == 200, listed.json
    cards = {edit["field"]: edit for edit in listed.json["data"]}
    assert cards.keys() == {"period_start", "period_end"}
    assert cards["period_start"]["services_component_display_name"] == "SC2"


def test_period_edits_merge_and_net_to_nothing(
    modified_loe_enabled, basic_user_auth_client, loaded_db, awarded_agreement, app_ctx
):
    sc2_id = _sc_with_period(loaded_db, awarded_agreement, 2).id

    first = _patch_sc(basic_user_auth_client, sc2_id, {"period_end": "2044-01-31"})
    assert first.status_code == 200
    # The response is the saved SC, not just the fields sent.
    assert (first.json["number"], first.json["display_name"]) == (2, "SC2")
    (new_edit,) = _edits(loaded_db, awarded_agreement.id)
    # Stamped on insert: the row is flushed before the commit-time created_by/updated_by hook.
    assert (new_edit.created_by, new_edit.updated_by) == (BASIC_USER_ID, BASIC_USER_ID)
    first_id = new_edit.id
    assert _patch_sc(basic_user_auth_client, sc2_id, {"period_end": "2044-06-30"}).status_code == 200
    (edit,) = _edits(loaded_db, awarded_agreement.id)
    assert (edit.old_value, edit.new_value) == ("2043-12-31", "2044-06-30")
    assert (edit.id, edit.updated_by) == (first_id, BASIC_USER_ID)

    # Back to the awarded value: the edit is dropped.
    assert _patch_sc(basic_user_auth_client, sc2_id, {"period_end": "2043-12-31"}).status_code == 200
    assert _edits(loaded_db, awarded_agreement.id) == []


def test_a_save_that_merges_one_period_edit_and_adds_another_keeps_the_merge_history(
    modified_loe_enabled, basic_user_auth_client, loaded_db, awarded_agreement, app_ctx
):
    """period_start merges in place and period_end adds a new edit, each flushed when it's recorded
    (before the before_commit history hook runs), so the merge's OpsDBHistory row is recorded at
    its flush."""
    from models import OpsDBHistory, OpsDBHistoryType

    sc2_id = _sc_with_period(loaded_db, awarded_agreement, 2).id
    assert _patch_sc(basic_user_auth_client, sc2_id, {"period_start": "2043-02-01"}).status_code == 200
    (start_edit,) = _edits(loaded_db, awarded_agreement.id)

    response = _patch_sc(basic_user_auth_client, sc2_id, {"period_start": "2043-03-01", "period_end": "2044-01-31"})

    assert response.status_code == 200, response.json
    edits = {e.field: (e.id, e.old_value, e.new_value) for e in _edits(loaded_db, awarded_agreement.id)}
    assert edits["period_start"] == (start_edit.id, "2043-01-01", "2043-03-01")
    assert edits["period_end"][1:] == ("2043-12-31", "2044-01-31")
    history = loaded_db.scalars(
        select(OpsDBHistory).where(
            OpsDBHistory.class_name == "ContractModificationEdit",
            OpsDBHistory.row_key == str(start_edit.id),
            OpsDBHistory.event_type == OpsDBHistoryType.UPDATED,
        )
    ).all()
    assert [(h.changes["new_value"], h.created_by) for h in history] == [
        ({"old": "2043-02-01", "new": "2043-03-01"}, BASIC_USER_ID)
    ]


def test_unchanged_period_in_a_full_form_save_records_nothing(
    modified_loe_enabled, basic_user_auth_client, loaded_db, awarded_agreement, app_ctx
):
    sc2_id = _sc_with_period(loaded_db, awarded_agreement, 2).id

    response = _patch_sc(
        basic_user_auth_client,
        sc2_id,
        {
            "number": 2,
            "optional": False,
            "period_start": "2043-01-01",
            "period_end": "2043-12-31",
            "description": "new description",
        },
    )

    assert response.status_code == 200, response.json
    assert _edits(loaded_db, awarded_agreement.id) == []


def test_period_edit_on_sc_added_after_award_records_nothing(
    modified_loe_enabled, basic_user_auth_client, loaded_db, awarded_agreement, app_ctx
):
    """An SC still carrying its pending "Add SC" edit was never on the contract."""
    sc_id = _post_sc(basic_user_auth_client, awarded_agreement.id, 2)["id"]

    assert _patch_sc(basic_user_auth_client, sc_id, {"period_start": "2044-01-01"}).status_code == 200

    (edit,) = _edits(loaded_db, awarded_agreement.id)
    assert edit.field == "services_component_create"


def test_period_edit_not_tracked_with_flag_off_or_for_superuser(
    app, basic_user_auth_client, power_user_auth_client, loaded_db, awarded_agreement, app_ctx
):
    sc2_id = _sc_with_period(loaded_db, awarded_agreement, 2).id
    app.config["ENABLE_MODIFIED_LOE_EDITS"] = False
    assert _patch_sc(basic_user_auth_client, sc2_id, {"period_start": "2043-02-01"}).status_code == 200

    app.config["ENABLE_MODIFIED_LOE_EDITS"] = True
    try:
        assert _patch_sc(power_user_auth_client, sc2_id, {"period_start": "2043-03-01"}).status_code == 200
    finally:
        app.config["ENABLE_MODIFIED_LOE_EDITS"] = False

    assert _edits(loaded_db, awarded_agreement.id) == []
    loaded_db.expire_all()
    assert loaded_db.get(ServicesComponent, sc2_id).period_start == datetime.date(2043, 3, 1)


@pytest.mark.parametrize(
    "superuser_end, expected",
    [
        pytest.param("2044-06-30", [("2043-12-31", "2044-06-30")], id="later change updates the pending card"),
        pytest.param("2043-12-31", [], id="putting it back drops the pending card"),
    ],
)
def test_superuser_period_edit_keeps_an_existing_pending_card_current(
    modified_loe_enabled,
    basic_user_auth_client,
    power_user_auth_client,
    loaded_db,
    awarded_agreement,
    app_ctx,
    superuser_end,
    expected,
):
    """A superuser's change isn't tracked on its own, but a card a team member's edit already
    recorded mustn't go to the Division Director with a stale To value."""
    sc2_id = _sc_with_period(loaded_db, awarded_agreement, 2).id
    assert _patch_sc(basic_user_auth_client, sc2_id, {"period_end": "2044-01-31"}).status_code == 200

    response = _patch_sc(power_user_auth_client, sc2_id, {"period_end": superuser_end})

    assert response.status_code == 200, response.json
    edits = _edits(loaded_db, awarded_agreement.id)
    assert [(e.old_value, e.new_value) for e in edits] == expected
    # The card now shows the superuser's value, so it's attributed to them.
    assert [e.requested_by_id for e in edits] == [POWER_USER_ID] * len(expected)


def test_period_edit_locks_the_sc_before_reading_its_pending_edits(
    modified_loe_enabled, basic_user_auth_client, loaded_db, awarded_agreement, app_ctx
):
    """Two saves to the same SC run one after the other. Without the lock, a save could merge into
    a pending edit a concurrent save had just removed, and fail with a 500."""
    from sqlalchemy import event

    sc2_id = _sc_with_period(loaded_db, awarded_agreement, 2).id
    assert _patch_sc(basic_user_auth_client, sc2_id, {"period_end": "2044-01-31"}).status_code == 200

    statements = []

    def _capture(conn, cursor, statement, *args):
        statements.append(" ".join(statement.split()))

    engine = loaded_db.get_bind()
    event.listen(engine, "before_cursor_execute", _capture)
    try:
        response = _patch_sc(basic_user_auth_client, sc2_id, {"period_end": "2044-06-30"})
    finally:
        event.remove(engine, "before_cursor_execute", _capture)

    assert response.status_code == 200, response.json
    sc_lock = next(
        i for i, sql in enumerate(statements) if "FROM services_component WHERE" in sql and sql.endswith("FOR UPDATE")
    )
    pending_read = next(i for i, sql in enumerate(statements) if "FROM contract_modification_edit WHERE" in sql)
    assert sc_lock < pending_read
    assert [(e.old_value, e.new_value) for e in _edits(loaded_db, awarded_agreement.id)] == [
        ("2043-12-31", "2044-06-30")
    ]


def test_superuser_period_edit_still_records_nothing_without_a_pending_card(
    modified_loe_enabled, power_user_auth_client, loaded_db, awarded_agreement, app_ctx
):
    sc2_id = _sc_with_period(loaded_db, awarded_agreement, 2).id

    assert _patch_sc(power_user_auth_client, sc2_id, {"period_end": "2044-06-30"}).status_code == 200

    assert _edits(loaded_db, awarded_agreement.id) == []


def test_period_edit_on_non_awarded_agreement_is_not_tracked(
    modified_loe_enabled, basic_user_auth_client, loaded_db, awarded_agreement, app_ctx
):
    sc2_id = _sc_with_period(loaded_db, awarded_agreement, 2).id
    loaded_db.execute(text("DELETE FROM procurement_action WHERE agreement_id = :id"), {"id": awarded_agreement.id})
    loaded_db.commit()

    response = _patch_sc(basic_user_auth_client, sc2_id, {"period_start": "2043-02-01", "number": 4})

    assert response.status_code == 200, response.json
    assert _edits(loaded_db, awarded_agreement.id) == []
    loaded_db.expire_all()
    assert loaded_db.get(ServicesComponent, sc2_id).number == 4


def test_deleting_an_sc_replaces_its_period_edits_with_the_delete(
    modified_loe_enabled, basic_user_auth_client, loaded_db, awarded_agreement, app_ctx
):
    sc2_id = _sc_with_period(loaded_db, awarded_agreement, 2).id
    assert _patch_sc(basic_user_auth_client, sc2_id, {"period_end": "2044-01-31"}).status_code == 200

    response = basic_user_auth_client.delete(url_for("api.services-component-item", id=sc2_id))

    assert response.status_code == 200, response.json
    (edit,) = _edits(loaded_db, awarded_agreement.id)
    assert (edit.services_component_id, edit.field) == (sc2_id, "delete")
    assert edit.modification_type == ModificationEditType.AGREEMENT_POP


def test_superuser_deleting_an_sc_discards_its_pending_period_edits(
    modified_loe_enabled, basic_user_auth_client, power_user_auth_client, loaded_db, awarded_agreement, app_ctx
):
    sc2_id = _sc_with_period(loaded_db, awarded_agreement, 2).id
    assert _patch_sc(basic_user_auth_client, sc2_id, {"period_end": "2044-01-31"}).status_code == 200

    response = power_user_auth_client.delete(url_for("api.services-component-item", id=sc2_id))

    assert response.status_code == 200, response.json
    assert _edits(loaded_db, awarded_agreement.id) == []


def test_period_edit_and_delete_blocked_while_its_edit_is_in_review(
    modified_loe_enabled, basic_user_auth_client, power_user_auth_client, loaded_db, awarded_agreement, app_ctx
):
    sc2_id = _sc_with_period(loaded_db, awarded_agreement, 2).id
    assert _patch_sc(basic_user_auth_client, sc2_id, {"period_end": "2044-01-31"}).status_code == 200
    item_url = url_for("api.services-component-item", id=sc2_id)
    assert basic_user_auth_client.get(item_url).json["in_review_modification"] is False
    submit_response = _submit(basic_user_auth_client, awarded_agreement.id)
    assert submit_response.status_code == 201, submit_response.json

    # The SC response says so, for the UI to lock its Edit/Delete.
    listed = basic_user_auth_client.get(
        url_for("api.services-component-group"), query_string={"agreement_id": awarded_agreement.id}
    )
    assert {sc["id"]: sc["in_review_modification"] for sc in listed.json}[sc2_id] is True

    for client in (basic_user_auth_client, power_user_auth_client):
        # The whole SC is locked, as the UI shows it, not just its period of performance.
        for body in ({"period_end": "2044-06-30"}, {"description": "changed"}):
            response = _patch_sc(client, sc2_id, body)
            assert response.status_code == 400, response.json
            assert "services_component" in response.json["errors"]

    for client in (basic_user_auth_client, power_user_auth_client):
        response = client.delete(url_for("api.services-component-item", id=sc2_id))
        assert response.status_code == 400, response.json

    loaded_db.expire_all()
    assert loaded_db.get(ServicesComponent, sc2_id).period_end == datetime.date(2044, 1, 31)


def test_sc_stays_locked_while_in_review_after_the_flag_is_turned_off(
    modified_loe_enabled, app, basic_user_auth_client, power_user_auth_client, loaded_db, awarded_agreement, app_ctx
):
    """ENABLE_MODIFIED_LOE_EDITS only stops new requests; turning it off mid-review must not
    unlock what the Division Director is reviewing (#6585)."""
    sc2_id = _sc_with_period(loaded_db, awarded_agreement, 2).id
    assert _patch_sc(basic_user_auth_client, sc2_id, {"period_end": "2044-01-31"}).status_code == 200
    submit_response = _submit(basic_user_auth_client, awarded_agreement.id)
    assert submit_response.status_code == 201, submit_response.json
    app.config["ENABLE_MODIFIED_LOE_EDITS"] = False

    item_url = url_for("api.services-component-item", id=sc2_id)
    assert basic_user_auth_client.get(item_url).json["in_review_modification"] is True
    for client in (basic_user_auth_client, power_user_auth_client):
        response = _patch_sc(client, sc2_id, {"period_end": "2044-06-30"})
        assert response.status_code == 400, response.json
        assert response.json["errors"]["services_component"] == [SC_IN_REVIEW_MODIFICATION_MESSAGE]
        response = client.delete(item_url)
        assert response.status_code == 400, response.json
        assert response.json["errors"]["services_component"] == [SC_IN_REVIEW_MODIFICATION_MESSAGE]

    loaded_db.expire_all()
    assert loaded_db.get(ServicesComponent, sc2_id).period_end == datetime.date(2044, 1, 31)


def test_concurrent_duplicate_period_edit_hits_the_unique_index(
    modified_loe_enabled, loaded_db, awarded_agreement, app_ctx
):
    """ix_contract_modification_edit_one_pending_sc_field: a second pending row for the same
    (SC, field) -- what a double-click/retry racing past the merge would insert -- is rejected."""
    from sqlalchemy.exc import IntegrityError

    sc2_id = _sc_with_period(loaded_db, awarded_agreement, 2).id

    def _row():
        return ContractModificationEdit(
            agreement_id=awarded_agreement.id,
            modification_type=ModificationEditType.AGREEMENT_POP,
            services_component_id=sc2_id,
            field="period_end",
            old_value="2043-12-31",
            new_value="2044-01-31",
            requested_by_id=BASIC_USER_ID,
        )

    loaded_db.add(_row())
    loaded_db.commit()
    loaded_db.add(_row())
    with pytest.raises(IntegrityError):
        loaded_db.commit()
    loaded_db.rollback()


# ---=== The SC's number / optional are locked on an Awarded agreement (OPS-3268) ===---


@pytest.mark.parametrize("body", [{"number": 3}, {"optional": True}], ids=["number", "optional"])
def test_changing_locked_sc_fields_on_awarded_agreement_is_rejected(
    modified_loe_enabled, basic_user_auth_client, loaded_db, awarded_agreement, app_ctx, body
):
    sc2_id = _sc_with_period(loaded_db, awarded_agreement, 2).id

    # Rejected as a whole: the period change in the same request isn't applied either.
    response = _patch_sc(basic_user_auth_client, sc2_id, {**body, "period_end": "2044-01-31"})

    assert response.status_code == 400, response.json
    assert set(response.json["errors"]) == set(body)
    loaded_db.expire_all()
    sc2 = loaded_db.get(ServicesComponent, sc2_id)
    assert (sc2.number, sc2.optional, sc2.period_end) == (2, False, datetime.date(2043, 12, 31))
    assert _edits(loaded_db, awarded_agreement.id) == []


def test_superuser_can_change_sc_number_on_awarded_agreement(
    modified_loe_enabled, power_user_auth_client, loaded_db, awarded_agreement, app_ctx
):
    sc2_id = _sc_with_period(loaded_db, awarded_agreement, 2).id

    response = _patch_sc(power_user_auth_client, sc2_id, {"number": 3, "optional": True})

    assert response.status_code == 200, response.json
    loaded_db.expire_all()
    sc = loaded_db.get(ServicesComponent, sc2_id)
    assert (sc.number, sc.optional) == (3, True)


def test_bundle_period_edit_is_tracked_and_number_change_rejected(
    modified_loe_enabled, basic_user_auth_client, loaded_db, awarded_agreement, app_ctx
):
    sc2_id = _sc_with_period(loaded_db, awarded_agreement, 2).id
    url = url_for("api.agreements-edit-bundle", id=awarded_agreement.id)

    response = basic_user_auth_client.patch(
        url, json={"services_components": {"update": [{"id": sc2_id, "number": 3}]}}
    )
    assert response.status_code == 400, response.json

    response = basic_user_auth_client.patch(
        url, json={"services_components": {"update": [{"id": sc2_id, "period_start": "2043-02-01"}]}}
    )
    assert response.status_code == 200, response.json
    (edit,) = _edits(loaded_db, awarded_agreement.id)
    assert (edit.field, edit.old_value, edit.new_value) == ("period_start", "2043-01-01", "2043-02-01")
    assert edit.modification_type == ModificationEditType.AGREEMENT_POP


def test_a_bundle_period_edit_merged_into_a_pending_edit_records_its_history(
    modified_loe_enabled, basic_user_auth_client, loaded_db, awarded_agreement, app_ctx
):
    """The bundle flushes the SC update before the before_commit history hook runs, so the merge
    records its OpsDBHistory row when it's flushed."""
    from models import OpsDBHistory, OpsDBHistoryType

    sc2_id = _sc_with_period(loaded_db, awarded_agreement, 2).id
    url = url_for("api.agreements-edit-bundle", id=awarded_agreement.id)
    for period_start in ("2043-02-01", "2043-03-01"):
        body = {"services_components": {"update": [{"id": sc2_id, "period_start": period_start}]}}
        response = basic_user_auth_client.patch(url, json=body)
        assert response.status_code == 200, response.json

    (edit,) = _edits(loaded_db, awarded_agreement.id)
    assert (edit.old_value, edit.new_value) == ("2043-01-01", "2043-03-01")
    history = loaded_db.scalars(
        select(OpsDBHistory).where(
            OpsDBHistory.class_name == "ContractModificationEdit",
            OpsDBHistory.row_key == str(edit.id),
            OpsDBHistory.event_type == OpsDBHistoryType.UPDATED,
        )
    ).all()
    assert [(h.changes["new_value"], h.created_by) for h in history] == [
        ({"old": "2043-02-01", "new": "2043-03-01"}, BASIC_USER_ID)
    ]


# ---=== Deleting an SC with Executing/Obligated budget lines is blocked (OPS-3268) ===---


@pytest.mark.parametrize("status", [BudgetLineItemStatus.IN_EXECUTION, BudgetLineItemStatus.OBLIGATED])
@pytest.mark.parametrize("client_fixture", ["basic_user_auth_client", "power_user_auth_client"])
def test_deleting_sc_with_executing_or_obligated_budget_lines_is_blocked(
    modified_loe_enabled, request, loaded_db, test_can, awarded_agreement, app_ctx, status, client_fixture
):
    """The SC->BLI FK is ON DELETE SET NULL, so the delete would silently unlink lines that are
    on the contract, with no history. Blocked for every user, superusers too."""
    client = request.getfixturevalue(client_fixture)
    sc2 = _add_sc(loaded_db, awarded_agreement, 2)
    bli = _add_bli(loaded_db, awarded_agreement, sc2, test_can, status)
    sc2_id, bli_id = sc2.id, bli.id

    response = client.delete(url_for("api.services-component-item", id=sc2_id))

    assert response.status_code == 400, response.json
    loaded_db.expire_all()
    assert loaded_db.get(ServicesComponent, sc2_id) is not None
    assert loaded_db.get(ContractBudgetLineItem, bli_id).services_component_id == sc2_id
    assert _edits(loaded_db, awarded_agreement.id) == []


def test_losing_a_concurrent_period_edit_save_returns_a_400_and_rolls_back(
    modified_loe_enabled, basic_user_auth_client, loaded_db, awarded_agreement, app_ctx, monkeypatch
):
    """Two saves of the same SC date that both read no pending edit (a double-click/retry): the
    second hits ix_contract_modification_edit_one_pending_sc_field. That is a 400 saying so, with
    nothing applied, not a 500."""
    from ops_api.ops.services.contract_modification_edits import ContractModificationEditService

    sc2_id = _sc_with_period(loaded_db, awarded_agreement, 2).id
    assert _patch_sc(basic_user_auth_client, sc2_id, {"period_end": "2044-01-31"}).status_code == 200

    # The second save read before the first committed, so it doesn't see the pending edit.
    monkeypatch.setattr(ContractModificationEditService, "_pending_for_services_component", lambda *a, **k: [])
    response = _patch_sc(basic_user_auth_client, sc2_id, {"period_end": "2044-06-30"})
    monkeypatch.undo()

    assert response.status_code == 400, response.json
    assert "saved at the same time" in response.json["errors"]["period_end"][0]
    loaded_db.expire_all()
    assert loaded_db.get(ServicesComponent, sc2_id).period_end == datetime.date(2044, 1, 31)
    (edit,) = _edits(loaded_db, awarded_agreement.id)
    assert (edit.old_value, edit.new_value) == ("2043-12-31", "2044-01-31")


def test_a_second_delete_of_the_same_sc_returns_404_and_records_nothing(
    modified_loe_enabled, basic_user_auth_client, loaded_db, awarded_agreement, app_ctx, monkeypatch
):
    """A double-clicked save sends two DELETEs. The second waits on the row lock until the first
    commits; by then the SC is gone, so it's a 404, not a second pending delete (which would hit
    ix_contract_modification_edit_one_pending_sc_field and return a 500)."""
    from ops_api.ops.services.change_requests import ChangeRequestService

    sc2_id = _add_sc(loaded_db, awarded_agreement, 2).id
    # The lock query finds no row: the first DELETE has already committed.
    monkeypatch.setattr(ChangeRequestService, "lock_services_component", lambda self, _id: False)

    response = basic_user_auth_client.delete(url_for("api.services-component-item", id=sc2_id))
    monkeypatch.undo()

    assert response.status_code == 404, response.json
    assert _edits(loaded_db, awarded_agreement.id) == []


def test_lock_services_component_reports_whether_the_row_still_exists(loaded_db, awarded_agreement, app_ctx):
    from ops_api.ops.services.change_requests import ChangeRequestService

    sc2_id = _add_sc(loaded_db, awarded_agreement, 2).id
    service = ChangeRequestService(loaded_db)

    assert service.lock_services_component(sc2_id) is True
    assert service.lock_services_component(99999999) is False
    loaded_db.rollback()
