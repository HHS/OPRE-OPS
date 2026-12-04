"""Integration tests for submitting (OPS-6488) and approving/declining (OPS-6489) a
de-obligation request on an Obligated budget line.
"""

import datetime
from decimal import Decimal

import pytest
from flask import url_for
from sqlalchemy import select, text

from models import (
    CAN,
    AgreementHistory,
    AgreementHistoryType,
    AgreementMod,
    AgreementReason,
    AgreementType,
    AwardType,
    BudgetLineItemStatus,
    ContractAgreement,
    ContractBudgetLineItem,
    ContractModificationEdit,
    ContractModificationRequest,
    ContractModificationRequestNotification,
    ContractModificationRequestStatus,
    ContractType,
    ModificationEditType,
    ModType,
    OpsEvent,
    OpsEventType,
    ProcurementAction,
    ProcurementActionStatus,
    Project,
    ServicesComponent,
    User,
)
from ops_api.ops.utils.cans import calculate_can_funding
from tests.ops.agreement.test_contract_modification_edits import delete_mods_and_procurement_records

SYSTEM_OWNER_USER_ID = 503
BASIC_USER_ID = 521


@pytest.fixture()
def modified_loe_enabled(app):
    """Turn ENABLE_MODIFIED_LOE_EDITS ON for the duration of a test."""
    original = app.config.get("ENABLE_MODIFIED_LOE_EDITS", False)
    app.config["ENABLE_MODIFIED_LOE_EDITS"] = True
    yield
    app.config["ENABLE_MODIFIED_LOE_EDITS"] = original


def _de_obligation_url(bli_id):
    return url_for("api.budget-line-item-de-obligation", id=bli_id)


def _submit_de_obligation(client, bli_id, requested_amount, **kwargs):
    body = {} if requested_amount is None else {"requested_amount": str(requested_amount)}
    return client.post(_de_obligation_url(bli_id), json=body, **kwargs)


def _submit_mod(client, agreement_id, **body):
    return client.post(url_for("api.agreements-contract-modifications", id=agreement_id), json=body)


def _review_mod(client, request_id, action="APPROVE", **body):
    return client.patch(
        url_for("api.contract-modification-requests-item", id=request_id), json={"action": action, **body}
    )


def _make_agreement(loaded_db, test_project, *, awarded: bool, name_suffix: str):
    agreement = ContractAgreement(
        name=f"De-obligation Test Agreement {name_suffix}",
        contract_number=f"CTDEOB{name_suffix}",
        contract_type=ContractType.FIRM_FIXED_PRICE,
        agreement_type=AgreementType.CONTRACT,
        project_id=test_project.id,
        product_service_code_id=2,
        description="Agreement for the OPS-6488 de-obligation tests",
        agreement_reason=AgreementReason.NEW_REQ,
        project_officer_id=SYSTEM_OWNER_USER_ID,
        awarding_entity_id=1,
    )
    loaded_db.add(agreement)
    loaded_db.flush()
    agreement.team_members.append(loaded_db.get(User, BASIC_USER_ID))
    if awarded:
        loaded_db.add(
            ProcurementAction(
                agreement_id=agreement.id, status=ProcurementActionStatus.AWARDED, award_type=AwardType.NEW_AWARD
            )
        )
    loaded_db.commit()
    loaded_db.refresh(agreement)
    return agreement


def _make_bli(loaded_db, agreement, test_can, status, amount=500000.00):
    sc = ServicesComponent(agreement_id=agreement.id, number=1, optional=False)
    loaded_db.add(sc)
    loaded_db.commit()

    bli = ContractBudgetLineItem(
        agreement_id=agreement.id,
        line_description="De-obligation test BLI",
        amount=amount,
        can_id=test_can.id,
        date_needed=datetime.date(2043, 1, 1),
        status=status,
        proc_shop_fee_percentage=0,
        created_by=SYSTEM_OWNER_USER_ID,
        services_component_id=sc.id,
    )
    loaded_db.add(bli)
    loaded_db.commit()
    return bli, sc


def _cleanup(loaded_db, agreement_id, bli_id, sc):
    loaded_db.rollback()
    params = {"id": agreement_id}
    loaded_db.execute(text("DELETE FROM contract_modification_request WHERE agreement_id = :id"), params)
    loaded_db.execute(text("DELETE FROM contract_modification_edit WHERE agreement_id = :id"), params)
    delete_mods_and_procurement_records(loaded_db, agreement_id)
    loaded_db.commit()
    for bli in loaded_db.query(ContractBudgetLineItem).filter_by(agreement_id=agreement_id).all():
        loaded_db.delete(bli)
    loaded_db.commit()
    loaded_db.delete(sc)
    loaded_db.commit()
    agreement = loaded_db.get(ContractAgreement, agreement_id)
    if agreement is not None:
        loaded_db.delete(agreement)
        loaded_db.commit()


def _get_edit(loaded_db, bli_id):
    return loaded_db.scalars(
        select(ContractModificationEdit).where(
            ContractModificationEdit.budget_line_item_id == bli_id,
            ContractModificationEdit.agreement_mod_id.is_(None),
        )
    ).one_or_none()


# ---=== Submit ===---


def test_submit_records_pending_edit_and_requested_amount(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="A")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        response = _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00)
        assert response.status_code == 200, response.json

        loaded_db.refresh(bli)
        assert float(bli.amount) == 500000.00  # original never mutated
        assert float(bli.requested_de_obligation_amount) == 100000.00

        edit = _get_edit(loaded_db, bli.id)
        assert edit is not None
        assert edit.modification_type == ModificationEditType.DE_OBLIGATION
        assert float(edit.old_value) == 500000.00
        assert float(edit.new_value) == 100000.00
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_submit_updates_the_description_only_when_sent(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """Figma leaves Description editable on an Obligated line; it applies right away, unlike the amount."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="DESC")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        bli.line_description = "Original description"
        loaded_db.commit()

        response = basic_user_auth_client.post(
            _de_obligation_url(bli.id), json={"requested_amount": "100000.00", "line_description": "Updated"}
        )
        assert response.status_code == 200, response.json
        loaded_db.refresh(bli)
        assert bli.line_description == "Updated"
        assert float(bli.amount) == 500000.00

        # Omitted: the description is left as it is.
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 50000.00).status_code == 200
        loaded_db.refresh(bli)
        assert bli.line_description == "Updated"

        too_long = basic_user_auth_client.post(
            _de_obligation_url(bli.id), json={"requested_amount": "50000.00", "line_description": "x" * 151}
        )
        assert too_long.status_code == 400
        loaded_db.refresh(bli)
        assert bli.line_description == "Updated"
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_full_amount_de_obligation_is_accepted(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """AC2: a line can be de-obligated in full."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="B")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        response = _submit_de_obligation(basic_user_auth_client, bli.id, 500000.00)
        assert response.status_code == 200, response.json
        loaded_db.refresh(bli)
        assert float(bli.requested_de_obligation_amount) == 500000.00
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_agreement_total_nets_the_pending_de_obligation(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """OPS-6488: the Agreement Total updates immediately -- nets against the pending request --
    without mutating the real amount."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="C")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        loaded_db.refresh(agreement)
        assert agreement.agreement_subtotal == 400000.00
        assert agreement.lifetime_obligated == 400000.00
        assert agreement.fy_obligated(2043) == 400000.00
        assert agreement.spending_by_fiscal_year[2043] == 400000.00
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_project_spending_nets_the_pending_de_obligation(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """Project totals and per-FY totals both net the pending de-obligation, so they agree."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="P")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        before = loaded_db.get(Project, test_project.id).project_list_metadata
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        loaded_db.expire_all()
        after = loaded_db.get(Project, test_project.id).project_list_metadata

        assert before["total"] - after["total"] == 100000
        assert before["total_by_fiscal_year"][2043] - after["total_by_fiscal_year"][2043] == 100000
        contract_before = before["spending_type_by_fiscal_year"][2043]["contract"]
        assert contract_before - after["spending_type_by_fiscal_year"][2043]["contract"] == 100000
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_submit_and_clear_write_agreement_history(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """AC: the original and requested amounts are viewable in the agreement history."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="H")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        assert _submit_de_obligation(basic_user_auth_client, bli.id, None).status_code == 200

        history = loaded_db.scalars(
            select(AgreementHistory)
            .where(AgreementHistory.agreement_id_record == agreement.id)
            .order_by(AgreementHistory.id)
        ).all()
        requested, removed = [h for h in history if h.history_title.startswith("De-obligation")]
        assert requested.history_title == "De-obligation Requested"
        assert requested.budget_line_id_record == bli.id
        assert "$100,000.00" in requested.history_message
        assert "$500,000.00" in requested.history_message
        assert removed.history_title == "De-obligation Removed"
    finally:
        loaded_db.rollback()
        loaded_db.execute(text("DELETE FROM agreement_history WHERE agreement_id_record = :id"), {"id": agreement.id})
        loaded_db.commit()
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_editing_back_to_the_original_amount_removes_the_pending_edit(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """Per the UX team's doc: "if the amount is edited back to the original, the card is removed"."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="D")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 0).status_code == 200

        loaded_db.refresh(bli)
        assert bli.requested_de_obligation_amount is None
        assert _get_edit(loaded_db, bli.id) is None
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_repeat_edit_replaces_rather_than_stacks(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="E")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 150000.00).status_code == 200

        edits = loaded_db.scalars(
            select(ContractModificationEdit).where(ContractModificationEdit.budget_line_item_id == bli.id)
        ).all()
        assert len(edits) == 1
        assert float(edits[0].new_value) == 150000.00
        assert float(edits[0].old_value) == 500000.00  # original carried forward, not the first request's amount

        loaded_db.refresh(bli)
        assert float(bli.requested_de_obligation_amount) == 150000.00
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_submit_records_who_when_and_remote_ip(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="F")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        response = _submit_de_obligation(
            basic_user_auth_client, bli.id, 100000.00, environ_base={"REMOTE_ADDR": "10.7.8.9"}
        )
        assert response.status_code == 200, response.json

        event = loaded_db.scalars(
            select(OpsEvent)
            .where(OpsEvent.event_type == OpsEventType.SUBMIT_DE_OBLIGATION)
            .order_by(OpsEvent.id.desc())
            .limit(1)
        ).one()
        assert event.created_by == BASIC_USER_ID
        assert event.event_details["budget_line_item_id"] == bli.id
        assert event.event_details["requested_de_obligation_amount"] == 100000.00
        assert event.event_details["request.remote_addr"] == "10.7.8.9"
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


# ---=== Validation ===---


def test_negative_amount_rejected(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="G")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        response = _submit_de_obligation(basic_user_auth_client, bli.id, -50.00)
        assert response.status_code == 400, response.json
        assert "requested_de_obligation_amount" in response.json["errors"]
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_sub_cent_amount_rejected(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="SUBCENT")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        response = _submit_de_obligation(basic_user_auth_client, bli.id, 0.005)
        assert response.status_code == 400, response.json
        assert "fractions of a cent" in response.json["errors"]["requested_de_obligation_amount"]
        loaded_db.expire_all()
        assert loaded_db.get(ContractBudgetLineItem, bli.id).requested_de_obligation_amount is None
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


# 1e26 is past Decimal's 28-digit precision once quantized to cents, so it must hit the range
# check before the sub-cent check.
@pytest.mark.parametrize("requested_amount", [500000.01, 1e26])
def test_amount_exceeding_remaining_rejected(
    requested_amount, modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="H")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED, amount=500000.00)
    try:
        response = _submit_de_obligation(basic_user_auth_client, bli.id, requested_amount)
        assert response.status_code == 400, response.json
        assert "requested_de_obligation_amount" in response.json["errors"]
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


@pytest.mark.parametrize(
    "status", [BudgetLineItemStatus.DRAFT, BudgetLineItemStatus.PLANNED, BudgetLineItemStatus.IN_EXECUTION]
)
def test_non_obligated_line_rejected(
    status, modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix=f"I{status.value}")
    bli, sc = _make_bli(loaded_db, agreement, test_can, status)
    try:
        response = _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00)
        assert response.status_code == 400, response.json
        assert "status" in response.json["errors"]
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_non_awarded_agreement_rejected(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    agreement = _make_agreement(loaded_db, test_project, awarded=False, name_suffix="J")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        response = _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00)
        assert response.status_code == 400, response.json
        assert "agreement_id" in response.json["errors"]
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_unassociated_user_rejected(
    modified_loe_enabled, division_6_director_auth_client, loaded_db, test_can, test_project, app_ctx
):
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="K")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        response = _submit_de_obligation(division_6_director_auth_client, bli.id, 100000.00)
        assert response.status_code == 403, response.json
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


# ---=== Approval (OPS-6489) ===---


def test_approving_a_de_obligation_request_reduces_the_obligated_amount(
    modified_loe_enabled,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
):
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="L")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        mod_request_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]
        edit_id = _get_edit(loaded_db, bli.id).id

        response = _review_mod(division_director_auth_client, mod_request_id, "APPROVE")
        assert response.status_code == 200, response.json

        loaded_db.expire_all()
        request = loaded_db.get(ContractModificationRequest, mod_request_id)
        assert request.status == ContractModificationRequestStatus.APPROVED
        assert request.agreement_mod.mod_type == ModType.DE_OBLIGATION

        bli = loaded_db.get(ContractBudgetLineItem, bli.id)
        assert float(bli.amount) == 400000.00
        assert bli.status == BudgetLineItemStatus.OBLIGATED
        assert bli.requested_de_obligation_amount is None
        assert float(bli.original_obligated_amount) == 500000.00
        assert float(bli.total_de_obligated_to_date) == 100000.00

        edit = loaded_db.get(ContractModificationEdit, edit_id)
        assert edit.agreement_mod_id == request.agreement_mod_id
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_full_amount_de_obligation_approval_leaves_the_line_obligated_at_zero(
    modified_loe_enabled,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
):
    """AC: a line reduced to $0 remains Obligated."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="Z")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 500000.00).status_code == 200
        mod_request_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]

        response = _review_mod(division_director_auth_client, mod_request_id, "APPROVE")
        assert response.status_code == 200, response.json

        loaded_db.refresh(bli)
        assert float(bli.amount) == 0.00
        assert bli.status == BudgetLineItemStatus.OBLIGATED
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_approving_a_mixed_request_executes_budget_lines_and_applies_the_de_obligation(
    modified_loe_enabled,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
):
    """A pending de-obligation doesn't block, and is itself applied alongside, other work on the
    same agreement (OPS-6489)."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="N")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    planned = ContractBudgetLineItem(
        agreement_id=agreement.id,
        line_description="Planned line to execute",
        amount=50000.00,
        can_id=test_can.id,
        date_needed=datetime.date.today(),
        status=BudgetLineItemStatus.PLANNED,
        proc_shop_fee_percentage=0,
        created_by=SYSTEM_OWNER_USER_ID,
        services_component_id=sc.id,
    )
    loaded_db.add(planned)
    loaded_db.commit()
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        submitted = _submit_mod(basic_user_auth_client, agreement.id, budget_line_item_ids=[planned.id])
        assert submitted.status_code == 201, submitted.json

        response = _review_mod(division_director_auth_client, submitted.json["id"], "APPROVE")
        assert response.status_code == 200, response.json

        loaded_db.expire_all()
        request = loaded_db.get(ContractModificationRequest, submitted.json["id"])
        assert request.status == ContractModificationRequestStatus.APPROVED
        assert request.agreement_mod.mod_type == ModType.AS_IS  # de-obligation doesn't override the type here
        assert loaded_db.get(ContractBudgetLineItem, planned.id).status == BudgetLineItemStatus.IN_EXECUTION
        assert _get_edit(loaded_db, bli.id) is None  # attached to the mod, no longer pending
        de_obligated_bli = loaded_db.get(ContractBudgetLineItem, bli.id)
        assert float(de_obligated_bli.amount) == 400000.00
        assert de_obligated_bli.requested_de_obligation_amount is None
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_failed_de_obligation_approval_leaves_nothing_changed(
    modified_loe_enabled,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
):
    """All-or-nothing (AC): a de-obligation's budget line changed out of Obligated status after
    the request was sent (a race with another user) leaves the request pending, with no mod
    created and the line untouched."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="FAIL")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        mod_request_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]

        # Simulate a race: the line is no longer Obligated by the time the Director approves.
        bli.status = BudgetLineItemStatus.IN_EXECUTION
        loaded_db.commit()

        response = _review_mod(division_director_auth_client, mod_request_id, "APPROVE")
        assert response.status_code == 400, response.json

        loaded_db.expire_all()
        assert loaded_db.scalars(select(AgreementMod).where(AgreementMod.agreement_id == agreement.id)).all() == []
        bli = loaded_db.get(ContractBudgetLineItem, bli.id)
        assert float(bli.amount) == 500000.00
        assert bli.original_obligated_amount is None
        assert float(bli.requested_de_obligation_amount) == 100000.00
        assert (
            loaded_db.get(ContractModificationRequest, mod_request_id).status
            == ContractModificationRequestStatus.IN_REVIEW
        )
    finally:
        bli.status = BudgetLineItemStatus.OBLIGATED
        loaded_db.commit()
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_approved_de_obligation_notifies_submitter_and_writes_history(
    modified_loe_enabled,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
):
    """AC9/AC14: the submitter is notified, with any reviewer notes, and the decision
    (who/when/what) appears in the agreement history. The notification itself uses the same
    generic message every mod type gets (Figma: no per-line amounts in this alert, and reviewer
    notes aren't embedded in the message text -- the frontend renders `reviewer_notes` in its
    own separate "Notes:" block). The per-line amounts this AC also asks for are covered by the
    agreement history assertion below instead."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="NOTIFY")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        mod_request_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]

        response = _review_mod(
            division_director_auth_client, mod_request_id, "APPROVE", reviewer_notes="Looks right to me"
        )
        assert response.status_code == 200, response.json

        notification = loaded_db.scalars(
            select(ContractModificationRequestNotification).where(
                ContractModificationRequestNotification.contract_modification_request_id == mod_request_id,
                ContractModificationRequestNotification.recipient_id == BASIC_USER_ID,
            )
        ).one()
        assert notification.title == "Contract Modification Approved"
        assert notification.message == (
            "Your Contract Modification has been successfully approved by your Division Director, "
            "and the procurement process has started."
        )
        # The reviewer's notes reach the submitter via the request record (the frontend's own
        # "Notes:" block), not embedded in the notification message above.
        assert notification.contract_modification_request.reviewer_notes == "Looks right to me"

        event = loaded_db.scalars(
            select(OpsEvent)
            .where(OpsEvent.event_type == OpsEventType.REVIEW_CONTRACT_MODIFICATION)
            .order_by(OpsEvent.id.desc())
            .limit(1)
        ).one()
        history = loaded_db.scalars(
            select(AgreementHistory).where(
                AgreementHistory.agreement_id == agreement.id,
                AgreementHistory.history_type == AgreementHistoryType.CONTRACT_MODIFICATION_APPROVED,
                AgreementHistory.ops_event_id == event.id,
            )
        ).one()
        assert f"BL {bli.id} de-obligated $100,000.00" in history.history_message
        assert "$400,000.00 remaining obligated" in history.history_message
    finally:
        loaded_db.rollback()
        loaded_db.execute(text("DELETE FROM agreement_history WHERE agreement_id_record = :id"), {"id": agreement.id})
        loaded_db.commit()
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_history_uses_the_lines_amount_at_approval_not_at_request(
    modified_loe_enabled,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
):
    """A superuser can correct an Obligated line's amount after the de-obligation is requested.
    History must describe what approval actually left on the line, not the request-time amount."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="CORRECTED")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        mod_request_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]
        # The superuser correction, written directly: $500,000 -> $450,000.
        loaded_db.get(ContractBudgetLineItem, bli.id).amount = Decimal("450000.00")
        loaded_db.commit()

        response = _review_mod(division_director_auth_client, mod_request_id, "APPROVE")
        assert response.status_code == 200, response.json

        loaded_db.expire_all()
        assert loaded_db.get(ContractBudgetLineItem, bli.id).amount == Decimal("350000.00")
        event = loaded_db.scalars(
            select(OpsEvent)
            .where(OpsEvent.event_type == OpsEventType.REVIEW_CONTRACT_MODIFICATION)
            .order_by(OpsEvent.id.desc())
            .limit(1)
        ).one()
        history = loaded_db.scalars(
            select(AgreementHistory).where(
                AgreementHistory.agreement_id == agreement.id,
                AgreementHistory.history_type == AgreementHistoryType.CONTRACT_MODIFICATION_APPROVED,
                AgreementHistory.ops_event_id == event.id,
            )
        ).one()
        assert "$350,000.00 remaining obligated ($100,000.00 de-obligated to date)" in history.history_message
    finally:
        loaded_db.rollback()
        loaded_db.execute(text("DELETE FROM agreement_history WHERE agreement_id_record = :id"), {"id": agreement.id})
        loaded_db.commit()
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_can_funding_summary_unchanged_before_and_after_approval(
    modified_loe_enabled,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
):
    """AC: a CAN's balance is the same before and after approval -- the original obligated
    amount remains deducted and consumed, and no funds are returned to it."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="CANBAL")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        can = loaded_db.get(CAN, test_can.id)
        before = calculate_can_funding(can)

        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        mod_request_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]
        response = _review_mod(division_director_auth_client, mod_request_id, "APPROVE")
        assert response.status_code == 200, response.json

        loaded_db.expire_all()
        can = loaded_db.get(CAN, test_can.id)
        after = calculate_can_funding(can)
        assert after == before
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_approving_a_sub_cent_edit_keeps_the_can_funded_amount_exact(
    modified_loe_enabled,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
):
    """amount and total_de_obligated_amount each round to cents, so approval must apply one
    rounded delta to both -- otherwise amount + total (what the CAN counts) drifts by a cent."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="SUBCENTAPPROVE")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100.00).status_code == 200
        mod_request_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]
        # A sub-cent value submit now rejects, as older data or a direct write could still hold.
        edit = loaded_db.scalars(
            select(ContractModificationEdit).where(
                ContractModificationEdit.budget_line_item_id == bli.id,
                ContractModificationEdit.modification_type == ModificationEditType.DE_OBLIGATION,
            )
        ).one()
        edit.new_value = 12.345
        loaded_db.commit()

        response = _review_mod(division_director_auth_client, mod_request_id, "APPROVE")
        assert response.status_code == 200, response.json

        loaded_db.expire_all()
        bli = loaded_db.get(ContractBudgetLineItem, bli.id)
        assert bli.amount == Decimal("499987.66")
        assert bli.total_de_obligated_amount == Decimal("12.34")
        assert bli.can_funding_amount == Decimal("500000.00")
        # The edit (which history reads) records what was actually applied, not the raw value.
        assert loaded_db.get(ContractModificationEdit, edit.id).new_value == 12.34
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_can_funding_resyncs_after_an_unrelated_later_amount_change(
    modified_loe_enabled,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
):
    """Regression guard: CAN funding must keep tracking `amount` even after a later, unrelated
    change to it (e.g. a superuser correction or a data-import reconciliation) -- not stay
    pinned to a point-in-time snapshot taken when the de-obligation was approved. A frozen
    `original_obligated_amount` snapshot would silently ignore this change; the cumulative
    `total_de_obligated_amount` accumulator added back to the live `amount` does not."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="CANRESYNC")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        mod_request_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]
        response = _review_mod(division_director_auth_client, mod_request_id, "APPROVE")
        assert response.status_code == 200, response.json

        loaded_db.expire_all()
        bli = loaded_db.get(ContractBudgetLineItem, bli.id)
        assert float(bli.amount) == 400000.00
        assert float(bli.can_funding_amount) == 500000.00  # unaffected by the de-obligation itself

        can = loaded_db.get(CAN, test_can.id)
        before_correction = calculate_can_funding(can)

        # A later, unrelated correction to amount -- outside the de-obligation/mod-approval flow
        # this PR adds, e.g. a superuser direct edit fixing a data-entry error.
        bli.amount = Decimal("600000.00")
        loaded_db.commit()
        loaded_db.expire_all()

        bli = loaded_db.get(ContractBudgetLineItem, bli.id)
        assert float(bli.can_funding_amount) == 700000.00  # 600,000 corrected + 100,000 still de-obligated
        assert float(bli.original_obligated_amount) == 700000.00
        assert float(bli.total_de_obligated_to_date) == 100000.00  # unchanged -- this edit wasn't a de-obligation

        can = loaded_db.get(CAN, test_can.id)
        after_correction = calculate_can_funding(can)
        # amount went from 400,000 to 600,000 -- a real 200,000 increase in what's obligated.
        # CAN funding must reflect that, not stay pinned to the pre-correction total a frozen
        # original_obligated_amount snapshot would leave behind.
        assert after_correction["obligated_funding"] - before_correction["obligated_funding"] == Decimal("200000.00")
        assert before_correction["available_funding"] - after_correction["available_funding"] == Decimal("200000.00")
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_resubmitting_while_the_modification_is_in_review_is_rejected(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="R")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        mod_request_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]
        edit_id = _get_edit(loaded_db, bli.id).id

        response = _submit_de_obligation(basic_user_auth_client, bli.id, 150000.00)
        assert response.status_code == 400, response.json

        loaded_db.expire_all()
        request = loaded_db.get(ContractModificationRequest, mod_request_id)
        assert [edit.id for edit in request.edits] == [edit_id]
        assert float(loaded_db.get(ContractBudgetLineItem, bli.id).requested_de_obligation_amount) == 100000.00

        meta = basic_user_auth_client.get(url_for("api.budget-line-items-item", id=bli.id)).json["_meta"]
        assert meta["inReviewModification"] is True
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_declining_a_de_obligation_request_puts_the_edit_back_to_pending(
    modified_loe_enabled,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
):
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="M")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        mod_request_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]

        response = _review_mod(
            division_director_auth_client, mod_request_id, "DECLINE", reviewer_notes="Let's talk Tuesday"
        )
        assert response.status_code == 200, response.json

        request = loaded_db.get(ContractModificationRequest, mod_request_id)
        assert request.status == ContractModificationRequestStatus.DECLINED
        assert _get_edit(loaded_db, bli.id) is not None  # still pending, available for a new mod

        # A decline has nothing de-obligation-specific to say, so it gets the exact same wording
        # as every other mod type's decline (OPS-6489 regression: the de-obligation-specific
        # branch used to say "de-obligation request" instead, and also appended the reviewer
        # notes into the message text -- doubling them, since the frontend's
        # ContractModificationApprovalAlert already renders reviewer_notes in its own "Notes:"
        # block from the request record directly).
        notification = loaded_db.scalars(
            select(ContractModificationRequestNotification).where(
                ContractModificationRequestNotification.contract_modification_request_id == mod_request_id,
                ContractModificationRequestNotification.recipient_id == BASIC_USER_ID,
            )
        ).one()
        assert notification.message == "Your Contract Modification has been declined by your Division Director."
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_a_second_de_obligation_shows_the_true_original_and_running_total_not_the_remaining_amount(
    modified_loe_enabled,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
):
    """Regression guard (OPS-6489): a second de-obligation's old_value is only the amount left
    after the first approval, not the line's true original -- the pending-review listing and
    the agreement history must still show the correct lifetime original and the correct
    cumulative total de-obligated to date for this second round."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="SECOND")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        # First round: de-obligate and approve.
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        first_mod_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]
        assert _review_mod(division_director_auth_client, first_mod_id, "APPROVE").status_code == 200
        loaded_db.expire_all()
        bli = loaded_db.get(ContractBudgetLineItem, bli.id)
        assert float(bli.amount) == 400000.00

        # Second round: de-obligate again -- old_value on this new edit will be 400,000, not the
        # line's true original of 500,000.
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 50000.00).status_code == 200
        second_mod_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]

        pending = division_director_auth_client.get(url_for("api.contract-modification-requests-pending-review")).json[
            "data"
        ]
        second_request = next(r for r in pending if r["id"] == second_mod_id)
        de_obligation_edit = next(e for e in second_request["edits"] if e["modification_type"] == "DE_OBLIGATION")
        assert de_obligation_edit["old_value"] == 400000.0  # the amount before THIS request
        assert de_obligation_edit["budget_line_original_obligated_amount"] == 500000.0  # the true original
        assert de_obligation_edit["budget_line_total_de_obligated_to_date"] == 100000.0  # before this approval

        # This submit's history entry names the true original (500,000), not the reduced 400,000.
        submit_history = loaded_db.scalars(
            select(AgreementHistory)
            .where(
                AgreementHistory.agreement_id == agreement.id,
                AgreementHistory.budget_line_id == bli.id,
                AgreementHistory.history_title == "De-obligation Requested",
            )
            .order_by(AgreementHistory.id.desc())
            .limit(1)
        ).one()
        assert "The original obligated amount is $500,000.00" in submit_history.history_message

        response = _review_mod(division_director_auth_client, second_mod_id, "APPROVE", reviewer_notes="Second round")
        assert response.status_code == 200, response.json

        loaded_db.expire_all()
        bli = loaded_db.get(ContractBudgetLineItem, bli.id)
        assert float(bli.amount) == 350000.00
        assert float(bli.original_obligated_amount) == 500000.00  # amount (350k) + total de-obligated (150k)
        assert float(bli.total_de_obligated_to_date) == 150000.00

        notification = loaded_db.scalars(
            select(ContractModificationRequestNotification).where(
                ContractModificationRequestNotification.contract_modification_request_id == second_mod_id,
                ContractModificationRequestNotification.recipient_id == BASIC_USER_ID,
            )
        ).one()
        # Generic approval text for every mod type (Figma: no per-line amounts in this alert --
        # those live on the line's details and the agreement history, asserted below instead).
        # The first round's mod is still in procurement, so this one joins it (OPS-6513).
        assert notification.title == "Contract Modification Approved"
        assert notification.message == (
            "Your Contract Modification has been successfully approved by your Division Director, "
            "and added to the contract modification already in procurement."
        )

        event = loaded_db.scalars(
            select(OpsEvent)
            .where(OpsEvent.event_type == OpsEventType.REVIEW_CONTRACT_MODIFICATION)
            .order_by(OpsEvent.id.desc())
            .limit(1)
        ).one()
        history = loaded_db.scalars(
            select(AgreementHistory).where(
                AgreementHistory.agreement_id == agreement.id,
                AgreementHistory.history_type == AgreementHistoryType.CONTRACT_MODIFICATION_APPROVED,
                AgreementHistory.ops_event_id == event.id,
            )
        ).one()
        assert f"BL {bli.id} de-obligated $50,000.00" in history.history_message
        assert "$350,000.00 remaining obligated" in history.history_message
        assert "$150,000.00 de-obligated to date" in history.history_message
    finally:
        loaded_db.rollback()
        loaded_db.execute(text("DELETE FROM agreement_history WHERE agreement_id_record = :id"), {"id": agreement.id})
        loaded_db.commit()
        _cleanup(loaded_db, agreement.id, bli.id, sc)
