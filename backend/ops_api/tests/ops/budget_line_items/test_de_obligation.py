"""Integration tests for saving (OPS-6488, OPS-6672: applied when saved) and approving/declining
(OPS-6489) a de-obligation on an Obligated budget line.
"""

import datetime
from decimal import Decimal

import pytest
from flask import url_for
from sqlalchemy import select, text
from sqlalchemy.orm.attributes import set_committed_value

from models import (
    CAN,
    AgreementHistory,
    AgreementHistoryType,
    AgreementMod,
    AgreementReason,
    AgreementType,
    AwardType,
    BudgetLineItem,
    BudgetLineItemChangeRequest,
    BudgetLineItemStatus,
    ChangeRequestStatus,
    ChangeRequestType,
    ContractBudgetLineItem,
    ContractModificationEdit,
    ContractModificationRequest,
    ContractModificationRequestNotification,
    ContractModificationRequestStatus,
    GrantAgreement,
    GrantBudgetLineItem,
    ModificationEditType,
    ModType,
    OpsDBHistory,
    OpsDBHistoryType,
    OpsEvent,
    OpsEventType,
    ProcurementAction,
    ProcurementActionStatus,
    ProcurementShopFee,
    Project,
    User,
)
from models.procurement_tracker import (
    DefaultProcurementTracker,
    ProcurementTrackerStatus,
    ProcurementTrackerStepStatus,
    ProcurementTrackerStepType,
)
from ops_api.ops.services.budget_line_items import BudgetLineItemService
from ops_api.ops.services.contract_modification_edits import ContractModificationEditService
from ops_api.ops.utils.cans import calculate_can_funding
from ops_api.tests.utils import (
    BASIC_USER_ID,
    SYSTEM_OWNER_USER_ID,
)
from ops_api.tests.utils import cleanup_de_obligation_agreement as _cleanup
from ops_api.tests.utils import de_obligation_url as _de_obligation_url
from ops_api.tests.utils import make_contract_agreement as _make_agreement
from ops_api.tests.utils import make_contract_bli as _make_bli
from ops_api.tests.utils import review_contract_modification as _review_mod
from ops_api.tests.utils import submit_contract_modification as _submit_mod
from ops_api.tests.utils import submit_de_obligation as _submit_de_obligation


@pytest.fixture()
def modified_loe_enabled(app):
    """Turn ENABLE_MODIFIED_LOE_EDITS ON for the duration of a test."""
    original = app.config.get("ENABLE_MODIFIED_LOE_EDITS", False)
    app.config["ENABLE_MODIFIED_LOE_EDITS"] = True
    yield
    app.config["ENABLE_MODIFIED_LOE_EDITS"] = original


def _get_edit(loaded_db, bli_id):
    return loaded_db.scalars(
        select(ContractModificationEdit).where(
            ContractModificationEdit.budget_line_item_id == bli_id,
            ContractModificationEdit.agreement_mod_id.is_(None),
        )
    ).one_or_none()


# ---=== Submit ===---


def test_save_applies_the_de_obligation_and_records_its_edit(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """OPS-6672: a de-obligation applies to the line's amount as soon as it's saved."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="A")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        response = _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00)
        assert response.status_code == 200, response.json
        assert response.json["requested_de_obligation_amount"] == 100000.00
        assert response.json["amount"] == 400000.00

        loaded_db.refresh(bli)
        assert bli.amount == Decimal("400000.00")
        assert bli.total_de_obligated_amount == Decimal("100000.00")
        assert bli.can_funding_amount == Decimal("500000.00")
        assert bli.original_obligated_amount == Decimal("500000.00")
        assert bli.status == BudgetLineItemStatus.OBLIGATED

        edit = _get_edit(loaded_db, bli.id)
        assert edit is not None
        assert edit.modification_type == ModificationEditType.DE_OBLIGATION
        assert float(edit.old_value) == 500000.00
        assert float(edit.new_value) == 100000.00
        # The total before this edit: history adds new_value on top of it.
        assert edit.budget_line_total_de_obligated_to_date == Decimal("0")
        assert edit.budget_line_original_obligated_amount == Decimal("500000.00")
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_a_first_save_writes_the_amount_change_to_db_history(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """The first save flushes mid-request; its amount change must still reach ops_db_history."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="DBH")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        rows = loaded_db.scalars(
            select(OpsDBHistory).where(
                OpsDBHistory.row_key == str(bli.id),
                OpsDBHistory.class_name == type(bli).__name__,
                OpsDBHistory.event_type == OpsDBHistoryType.UPDATED,
            )
        ).all()
        amount_changes = [r.changes["amount"] for r in rows if "amount" in (r.changes or {})]
        assert amount_changes == [{"old": 500000.0, "new": 400000.0}]
        loaded_db.refresh(bli)
        assert bli.updated_by == BASIC_USER_ID
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_submit_updates_the_description_only_when_sent(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """Figma leaves Description editable on an Obligated line; it applies right away, like the amount."""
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
        assert float(bli.amount) == 400000.00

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
    """A line can be de-obligated in full, and stays Obligated at $0."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="B")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        response = _submit_de_obligation(basic_user_auth_client, bli.id, 500000.00)
        assert response.status_code == 200, response.json
        loaded_db.refresh(bli)
        assert bli.amount == Decimal("0.00")
        assert bli.status == BudgetLineItemStatus.OBLIGATED
        assert bli.can_funding_amount == Decimal("500000.00")
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_agreement_total_reflects_the_saved_de_obligation(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """OPS-6672: the Agreement Total and spending-by-FY drop as soon as the de-obligation is saved."""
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


def test_the_fee_stays_on_the_original_obligated_amount(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """OPS-6672: a de-obligated line's fee is still charged on its original obligated amount,
    in Python (fees, agreement_total) and in SQL (spending_by_fiscal_year), through a correction."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="FEE")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    fee = ProcurementShopFee(procurement_shop_id=1, fee=Decimal("5.0"))
    loaded_db.add(fee)
    loaded_db.commit()
    try:
        bli.procurement_shop_fee_id = fee.id
        loaded_db.commit()

        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        loaded_db.expire_all()
        bli = loaded_db.get(ContractBudgetLineItem, bli.id)
        agreement = bli.agreement
        assert bli.amount == Decimal("400000.00")
        assert bli.fees == Decimal("25000.00")
        assert agreement.agreement_total == 425000.00
        assert agreement.spending_by_fiscal_year[2043] == 425000.00

        # A correction changes the amount, not the fee.
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 150000.00).status_code == 200
        loaded_db.expire_all()
        bli = loaded_db.get(ContractBudgetLineItem, bli.id)
        assert bli.amount == Decimal("350000.00")
        assert bli.fees == Decimal("25000.00")
        assert bli.agreement.spending_by_fiscal_year[2043] == 375000.00
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)
        loaded_db.delete(loaded_db.get(ProcurementShopFee, fee.id))
        loaded_db.commit()


def test_a_correction_refreshes_the_amount_before_the_modification(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """A correction after a superuser changed the amount shows the live amount before this
    modification on its card (old_value), not the one from the first save."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="OLDV")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        loaded_db.refresh(bli)
        bli.amount = Decimal("450000.00")  # a superuser correction to the remaining amount
        loaded_db.commit()

        assert _submit_de_obligation(basic_user_auth_client, bli.id, 150000.00).status_code == 200
        loaded_db.expire_all()
        assert loaded_db.get(ContractBudgetLineItem, bli.id).amount == Decimal("400000.00")
        edit = _get_edit(loaded_db, bli.id)
        assert float(edit.old_value) == 550000.00
        assert float(edit.old_value) - float(edit.new_value) == 400000.00
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_fee_inclusive_totals_keep_a_fully_de_obligated_lines_fee():
    """A $0 line (fully de-obligated) still carries its fee on the original amount (OPS-6672)."""
    from types import SimpleNamespace

    from ops_api.ops.services.budget_line_items import _get_totals_with_or_without_fees

    zero = SimpleNamespace(
        amount=Decimal("0"), fees=Decimal("25000"), status=BudgetLineItemStatus.OBLIGATED, is_obe=False
    )
    other = SimpleNamespace(
        amount=Decimal("100"), fees=Decimal("5"), status=BudgetLineItemStatus.OBLIGATED, is_obe=False
    )
    totals = _get_totals_with_or_without_fees([zero, other], [True])
    assert totals["total_amount"] == Decimal("25105")
    assert totals["total_obligated_amount"] == Decimal("25105")


def test_project_spending_reflects_the_saved_de_obligation(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """Project totals and per-FY totals both drop by the saved de-obligation, so they agree."""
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


def test_save_and_clear_write_agreement_history(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """The de-obligated amount and the line's new total are viewable in the agreement history."""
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
        saved, removed = [h for h in history if h.history_title.startswith("Change to Amount (de-obligate")]
        assert saved.history_title == "Change to Amount (de-obligate)"
        assert removed.history_title == "Change to Amount (de-obligate update)"
        assert saved.budget_line_id_record == bli.id
        assert f"de-obligated $100,000.00 from BL {bli.id} making the new total $400,000.00" in (saved.history_message)
        # UX's wording for a cleared de-obligation.
        assert removed.history_message.endswith(
            f"changed the de-obligated amount on BL {bli.id} from $100,000.00 to $0.00 making the new total "
            "$500,000.00. This returns the total to the original obligated amount and it is no longer a "
            "modification of the awarded agreement."
        )
    finally:
        loaded_db.rollback()
        loaded_db.execute(text("DELETE FROM agreement_history WHERE agreement_id_record = :id"), {"id": agreement.id})
        loaded_db.commit()
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def _de_obligation_events(loaded_db, bli_id):
    return loaded_db.scalars(
        select(OpsEvent)
        .where(
            OpsEvent.event_type == OpsEventType.SUBMIT_DE_OBLIGATION,
            OpsEvent.event_details["budget_line_item_id"].as_integer() == bli_id,
        )
        .order_by(OpsEvent.id)
    ).all()


def test_each_save_writes_its_own_history_entry_and_keeps_one_edit(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """OPS-6674: every saved de-obligation is its own history entry, showing how much that save
    changed it and the line's new total (per UX), even one that repeats an earlier entry within a
    minute, while the mod card stays one edit."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="EACH")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        # UX's example: entering $10,000, then $5,000, then $20,000 reads $10,000, a change from
        # $10,000 to $5,000, and $15,000. Clearing it and entering $10,000 again repeats the first entry word for word.
        for amount in (10000.00, 5000.00, 20000.00, None, 10000.00):
            assert _submit_de_obligation(basic_user_auth_client, bli.id, amount).status_code == 200

        entries = loaded_db.scalars(
            select(AgreementHistory)
            .where(
                AgreementHistory.agreement_id_record == agreement.id,
                AgreementHistory.history_title.startswith("Change to Amount (de-obligate"),
            )
            .order_by(AgreementHistory.id)
        ).all()
        user_name = loaded_db.get(User, BASIC_USER_ID).full_name
        notice = " This is a modification of the awarded agreement."

        def change(amount, total):
            return f"{user_name} de-obligated {amount} from BL {bli.id} making the new total {total}." + notice

        assert [h.history_message for h in entries] == [
            change("$10,000.00", "$490,000.00"),
            f"{user_name} changed the de-obligated amount on BL {bli.id} from $10,000.00 to $5,000.00 making the "
            "new total $495,000.00." + notice,
            change("$15,000.00", "$480,000.00"),
            f"{user_name} changed the de-obligated amount on BL {bli.id} from $20,000.00 to $0.00 making the "
            "new total $500,000.00. This returns the total to the original obligated amount and it is no longer a "
            "modification of the awarded agreement.",
            change("$10,000.00", "$490,000.00"),
        ]
        assert len({h.ops_event_id for h in entries}) == 5
        # The first save, and the first one after clearing it, start a de-obligation; the rest update it.
        assert [h.history_title for h in entries] == [
            "Change to Amount (de-obligate)",
            "Change to Amount (de-obligate update)",
            "Change to Amount (de-obligate update)",
            "Change to Amount (de-obligate update)",
            "Change to Amount (de-obligate)",
        ]

        edits = loaded_db.scalars(
            select(ContractModificationEdit).where(ContractModificationEdit.budget_line_item_id == bli.id)
        ).all()
        assert len(edits) == 1
        assert float(edits[0].new_value) == 10000.00

        # What this modification had before each save, which each entry's amount is measured from.
        assert [e.event_details["previous_de_obligation_amount"] for e in _de_obligation_events(loaded_db, bli.id)] == [
            0.0,
            10000.0,
            5000.0,
            20000.0,
            0.0,
        ]
    finally:
        loaded_db.rollback()
        loaded_db.execute(text("DELETE FROM agreement_history WHERE agreement_id_record = :id"), {"id": agreement.id})
        loaded_db.commit()
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_a_save_that_changes_nothing_writes_no_history_entry(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """OPS-6674: a retry that re-sends the same amount, or a second clear, isn't a new save."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="NOOP")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        for amount in (100000.00, 100000.00, None, None):
            assert _submit_de_obligation(basic_user_auth_client, bli.id, amount).status_code == 200

        titles = loaded_db.scalars(
            select(AgreementHistory.history_title)
            .where(
                AgreementHistory.agreement_id_record == agreement.id,
                AgreementHistory.history_title.startswith("Change to Amount (de-obligate"),
            )
            .order_by(AgreementHistory.id)
        ).all()
        assert len(titles) == 2  # one save, one clear
    finally:
        loaded_db.rollback()
        loaded_db.execute(text("DELETE FROM agreement_history WHERE agreement_id_record = :id"), {"id": agreement.id})
        loaded_db.commit()
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_editing_back_to_zero_restores_the_amount_and_removes_the_edit(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """Per the UX team's doc: "if the amount is edited back to the original, the card is removed"."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="D")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        response = _submit_de_obligation(basic_user_auth_client, bli.id, 0)
        assert response.status_code == 200, response.json
        assert response.json["requested_de_obligation_amount"] is None

        loaded_db.refresh(bli)
        assert bli.amount == Decimal("500000.00")
        assert bli.total_de_obligated_amount == Decimal("0.00")
        assert _get_edit(loaded_db, bli.id) is None
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_repeat_edit_corrects_the_edit_in_place_and_applies_the_difference(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="E")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        first_edit_id = _get_edit(loaded_db, bli.id).id
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 150000.00).status_code == 200

        loaded_db.expire_all()
        edits = loaded_db.scalars(
            select(ContractModificationEdit).where(ContractModificationEdit.budget_line_item_id == bli.id)
        ).all()
        assert [edit.id for edit in edits] == [first_edit_id]
        assert float(edits[0].new_value) == 150000.00
        assert float(edits[0].old_value) == 500000.00  # the amount before this modification, carried forward
        assert edits[0].budget_line_total_de_obligated_to_date == Decimal("0")  # not re-read from the reduced line

        bli = loaded_db.get(ContractBudgetLineItem, bli.id)
        assert bli.amount == Decimal("350000.00")
        assert bli.total_de_obligated_amount == Decimal("150000.00")

        # Lowering it gives the difference back to the line.
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 20000.00).status_code == 200
        loaded_db.expire_all()
        bli = loaded_db.get(ContractBudgetLineItem, bli.id)
        assert bli.amount == Decimal("480000.00")
        assert bli.total_de_obligated_amount == Decimal("20000.00")
        assert bli.can_funding_amount == Decimal("500000.00")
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
        assert loaded_db.get(ContractBudgetLineItem, bli.id).amount == Decimal("500000.00")
        assert _get_edit(loaded_db, bli.id) is None
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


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


def test_line_with_a_change_request_in_review_rejected(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """A pending budget change request (say, raised while the line was Executing, before Award made it
    Obligated) sets its own amount when approved; a de-obligation saved in between would be undone
    while the line kept counting it as de-obligated."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="CRREV")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    change_request = BudgetLineItemChangeRequest(
        budget_line_item_id=bli.id,
        agreement_id=agreement.id,
        change_request_type=ChangeRequestType.BUDGET_LINE_ITEM_CHANGE_REQUEST,
        status=ChangeRequestStatus.IN_REVIEW,
        requested_change_data={"amount": 600000.00},
        created_by=SYSTEM_OWNER_USER_ID,
    )
    loaded_db.add(change_request)
    loaded_db.commit()
    try:
        response = _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00)
        assert response.status_code == 400, response.json
        assert "status" in response.json["errors"]
        loaded_db.expire_all()
        line = loaded_db.get(ContractBudgetLineItem, bli.id)
        assert line.amount == Decimal("500000.00")
        assert not line.total_de_obligated_amount
        assert _get_edit(loaded_db, bli.id) is None
    finally:
        loaded_db.rollback()
        loaded_db.delete(loaded_db.get(BudgetLineItemChangeRequest, change_request.id))
        loaded_db.commit()
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_grant_agreement_rejected_without_changing_amounts(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """A grant's de-obligation edit could never be shown or submitted, so its amounts can't change either."""
    agreement = GrantAgreement(
        name="De-obligation Test Grant",
        agreement_type=AgreementType.GRANT,
        project_id=test_project.id,
        agreement_reason=AgreementReason.NEW_REQ,
        project_officer_id=SYSTEM_OWNER_USER_ID,
    )
    loaded_db.add(agreement)
    loaded_db.flush()
    agreement.team_members.append(loaded_db.get(User, BASIC_USER_ID))
    loaded_db.add(
        ProcurementAction(
            agreement_id=agreement.id, status=ProcurementActionStatus.AWARDED, award_type=AwardType.NEW_AWARD
        )
    )
    bli = GrantBudgetLineItem(
        agreement_id=agreement.id,
        line_description="De-obligation test grant BLI",
        amount=Decimal("500000.00"),
        can_id=test_can.id,
        date_needed=datetime.date(2043, 1, 1),
        status=BudgetLineItemStatus.OBLIGATED,
        proc_shop_fee_percentage=0,
        created_by=SYSTEM_OWNER_USER_ID,
    )
    loaded_db.add(bli)
    loaded_db.commit()
    try:
        assert agreement.is_awarded
        response = _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00)
        assert response.status_code == 400, response.json
        assert "agreement_type" in response.json["errors"]
        loaded_db.expire_all()
        line = loaded_db.get(BudgetLineItem, bli.id)
        assert line.amount == Decimal("500000.00")
        assert not line.total_de_obligated_amount
        assert (
            loaded_db.scalars(
                select(ContractModificationEdit).where(ContractModificationEdit.budget_line_item_id == bli.id)
            ).all()
            == []
        )
    finally:
        loaded_db.rollback()
        loaded_db.execute(text("DELETE FROM procurement_action WHERE agreement_id = :id"), {"id": agreement.id})
        loaded_db.delete(loaded_db.get(BudgetLineItem, bli.id))
        loaded_db.commit()
        loaded_db.delete(loaded_db.get(GrantAgreement, agreement.id))
        loaded_db.commit()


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


def test_approving_a_de_obligation_request_doesnt_change_amounts(
    modified_loe_enabled,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
):
    """OPS-6672: the Division Director approves starting the modification's procurement; the
    de-obligation already applied when it was saved."""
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
        assert bli.amount == Decimal("400000.00")
        assert bli.status == BudgetLineItemStatus.OBLIGATED
        assert bli.original_obligated_amount == Decimal("500000.00")
        assert bli.total_de_obligated_to_date == Decimal("100000.00")

        edit = loaded_db.get(ContractModificationEdit, edit_id)
        assert edit.agreement_mod_id == request.agreement_mod_id
        assert float(edit.new_value) == 100000.00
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
    """A line reduced to $0 remains Obligated through approval."""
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


def test_approving_a_mixed_request_executes_budget_lines_without_changing_amounts(
    modified_loe_enabled,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
):
    """Approval moves Planned lines to Executing; the de-obligation riding along keeps the amount
    it was saved with (OPS-6672)."""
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
        assert loaded_db.get(ContractBudgetLineItem, planned.id).amount == Decimal("50000.00")
        assert _get_edit(loaded_db, bli.id) is None  # attached to the mod, no longer pending
        assert loaded_db.get(ContractBudgetLineItem, bli.id).amount == Decimal("400000.00")
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_a_request_emptied_by_a_correction_cant_be_approved(
    modified_loe_enabled,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
):
    """A de-obligation corrected to $0 while its request is with the Director removes the edit
    (OPS-6672 review). A request left with nothing in it isn't approved into an empty mod."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="EMPTY")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        mod_request_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 0).status_code == 200

        response = _review_mod(division_director_auth_client, mod_request_id, "APPROVE")
        assert response.status_code == 400, response.json

        loaded_db.expire_all()
        assert loaded_db.scalars(select(AgreementMod).where(AgreementMod.agreement_id == agreement.id)).all() == []
        assert (
            loaded_db.get(ContractModificationRequest, mod_request_id).status
            == ContractModificationRequestStatus.IN_REVIEW
        )
        assert loaded_db.get(ContractBudgetLineItem, bli.id).amount == Decimal("500000.00")
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_approval_refuses_when_an_edit_is_removed_while_it_runs(
    modified_loe_enabled,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
    monkeypatch,
):
    """A $0 correction that lands after approval read the request's edits removes the edit before
    approval moves it into the new mod. Approval refuses instead of starting an empty mod."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="RACE")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        mod_request_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]

        attach = ContractModificationEditService.attach_pending_edits_to_mod

        def correction_lands_first(self, agreement_id, agreement_mod_id, edit_ids):
            # What a concurrent $0 correction committing at this point leaves in the database.
            self.db_session.execute(
                text("DELETE FROM contract_modification_edit WHERE id = ANY(:ids)"), {"ids": edit_ids}
            )
            return attach(self, agreement_id, agreement_mod_id, edit_ids)

        monkeypatch.setattr(ContractModificationEditService, "attach_pending_edits_to_mod", correction_lands_first)

        response = _review_mod(division_director_auth_client, mod_request_id, "APPROVE")
        assert response.status_code == 400, response.json
        assert "action" in response.json["errors"]

        loaded_db.expire_all()
        assert loaded_db.scalars(select(AgreementMod).where(AgreementMod.agreement_id == agreement.id)).all() == []
        assert (
            loaded_db.scalars(
                select(DefaultProcurementTracker).where(DefaultProcurementTracker.agreement_id == agreement.id)
            ).all()
            == []
        )
        assert (
            loaded_db.get(ContractModificationRequest, mod_request_id).status
            == ContractModificationRequestStatus.IN_REVIEW
        )
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_save_refused_while_a_legacy_de_obligation_is_still_pending(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """Before migration 7a1e5c9d3b20 runs, a line can still have a de-obligation the old code saved
    without moving the line. This code would read it as applied (a $0 clear would give back money
    never taken off), so the save is refused and nothing changes."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="LEGACY")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    loaded_db.execute(text("ALTER TABLE ops.budget_line_item ADD COLUMN requested_de_obligation_amount NUMERIC"))
    loaded_db.commit()
    try:
        loaded_db.execute(
            text("UPDATE ops.budget_line_item SET requested_de_obligation_amount = 100000 WHERE id = :id"),
            {"id": bli.id},
        )
        loaded_db.commit()

        for amount in (0, 50000.00):
            response = _submit_de_obligation(basic_user_auth_client, bli.id, amount)
            assert response.status_code == 400, response.json
            # Names the line, since one save can send several de-obligations.
            assert f"Budget line {bli.id} " in response.json["errors"]["requested_de_obligation_amount"]

        loaded_db.expire_all()
        line = loaded_db.get(BudgetLineItem, bli.id)
        assert line.amount == Decimal("500000.00")
        assert line.total_de_obligated_amount == Decimal("0")
        assert _get_edit(loaded_db, bli.id) is None
    finally:
        loaded_db.rollback()
        loaded_db.execute(text("ALTER TABLE ops.budget_line_item DROP COLUMN requested_de_obligation_amount"))
        loaded_db.commit()
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_a_save_that_loaded_the_agreement_before_an_approval_doesnt_apply_it_twice(
    modified_loe_enabled,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
    monkeypatch,
):
    """A re-save that read the agreement while its approval was still running would see no mod in
    procurement, take the edit the approval attached for a new one, and subtract it again. The save
    locks the agreement (as approval does) and re-reads its mods, so it corrects the edit in the mod."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="STALE")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        mod_request_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]
        assert _review_mod(division_director_auth_client, mod_request_id, "APPROVE").status_code == 200

        get_budget_line_item = BudgetLineItemService._get_budget_line_item

        def loaded_before_the_approval(self, id):
            budget_line_item = get_budget_line_item(self, id)
            # What the session holds if it loaded these before the approval committed.
            set_committed_value(budget_line_item.agreement, "procurement_trackers", [])
            return budget_line_item

        monkeypatch.setattr(BudgetLineItemService, "_get_budget_line_item", loaded_before_the_approval)

        response = _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00)
        assert response.status_code == 200, response.json

        loaded_db.expire_all()
        line = loaded_db.get(BudgetLineItem, bli.id)
        assert line.amount == Decimal("400000.00")
        assert line.total_de_obligated_amount == Decimal("100000.00")
        edits = loaded_db.scalars(
            select(ContractModificationEdit).where(ContractModificationEdit.budget_line_item_id == bli.id)
        ).all()
        assert len(edits) == 1
        assert edits[0].agreement_mod_id is not None
    finally:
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
    """The submitter is notified, with any reviewer notes, and the decision appears in the
    agreement history. The approval applies nothing, so its history no longer describes a
    de-obligation; the save's own history entry does (OPS-6672)."""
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
        assert "The procurement process has started." in history.history_message
        assert "de-obligated" not in history.history_message
    finally:
        loaded_db.rollback()
        loaded_db.execute(text("DELETE FROM agreement_history WHERE agreement_id_record = :id"), {"id": agreement.id})
        loaded_db.commit()
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_removing_a_de_obligation_after_a_superuser_correction_keeps_the_can_funding(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """A $0 correction gives back exactly what was de-obligated, so a superuser change to the
    amount in between survives and the CAN's funding doesn't move (OPS-6672 review)."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="CORRECTED")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        # The superuser correction, written directly: $400,000 -> $450,000.
        loaded_db.get(ContractBudgetLineItem, bli.id).amount = Decimal("450000.00")
        loaded_db.commit()
        loaded_db.expire_all()
        funding_before = loaded_db.get(ContractBudgetLineItem, bli.id).can_funding_amount

        assert _submit_de_obligation(basic_user_auth_client, bli.id, 0).status_code == 200

        loaded_db.expire_all()
        bli = loaded_db.get(ContractBudgetLineItem, bli.id)
        assert bli.amount == Decimal("550000.00")
        assert bli.total_de_obligated_amount == Decimal("0.00")
        assert bli.can_funding_amount == funding_before
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_can_funding_summary_unchanged_by_saves_corrections_and_approval(
    modified_loe_enabled,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
):
    """A CAN's balance is the same before and after a de-obligation is saved, corrected and
    approved -- the original obligated amount remains deducted, and no funds are returned to it."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="CANBAL")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        before = calculate_can_funding(loaded_db.get(CAN, test_can.id))

        def funding_now():
            loaded_db.expire_all()
            return calculate_can_funding(loaded_db.get(CAN, test_can.id))

        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        assert funding_now() == before
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 250000.00).status_code == 200
        assert funding_now() == before
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 75000.00).status_code == 200
        assert funding_now() == before

        mod_request_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]
        response = _review_mod(division_director_auth_client, mod_request_id, "APPROVE")
        assert response.status_code == 200, response.json
        assert funding_now() == before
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


def test_correcting_while_the_modification_is_in_review_keeps_the_edit_in_the_request(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """A de-obligation can be corrected while its request is with the Division Director; the
    request keeps the same edit, corrected in place (OPS-6672)."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="R")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        mod_request_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]
        edit_id = _get_edit(loaded_db, bli.id).id

        response = _submit_de_obligation(basic_user_auth_client, bli.id, 150000.00)
        assert response.status_code == 200, response.json

        loaded_db.expire_all()
        request = loaded_db.get(ContractModificationRequest, mod_request_id)
        assert [edit.id for edit in request.edits] == [edit_id]
        assert float(request.edits[0].new_value) == 150000.00
        assert loaded_db.get(ContractBudgetLineItem, bli.id).amount == Decimal("350000.00")
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_declining_a_de_obligation_request_keeps_it_applied_and_pending(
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

        # A decline neither undoes the de-obligation nor applies anything else: it stays applied.
        loaded_db.expire_all()
        bli = loaded_db.get(ContractBudgetLineItem, bli.id)
        assert bli.amount == Decimal("400000.00")
        assert bli.total_de_obligated_amount == Decimal("100000.00")

        notification = loaded_db.scalars(
            select(ContractModificationRequestNotification).where(
                ContractModificationRequestNotification.contract_modification_request_id == mod_request_id,
                ContractModificationRequestNotification.recipient_id == BASIC_USER_ID,
            )
        ).one()
        assert notification.message == "Your Contract Modification has been declined by your Division Director."
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_editing_a_declined_de_obligation_to_zero_reverts_it(
    modified_loe_enabled,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
):
    """After a decline the de-obligation stays applied; a $0 edit is the way to give it back."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="DECLINEZERO")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        mod_request_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]
        assert _review_mod(division_director_auth_client, mod_request_id, "DECLINE").status_code == 200

        response = _submit_de_obligation(basic_user_auth_client, bli.id, 0)
        assert response.status_code == 200, response.json

        loaded_db.expire_all()
        bli = loaded_db.get(ContractBudgetLineItem, bli.id)
        assert bli.amount == Decimal("500000.00")
        assert bli.total_de_obligated_amount == Decimal("0.00")
        assert _get_edit(loaded_db, bli.id) is None
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def _complete_active_mod(loaded_db, agreement_id):
    """Finish the agreement's contract mod in procurement, as its tracker completing with an
    approved award would, so a new one can start (OPS-6513)."""
    tracker = loaded_db.scalars(
        select(DefaultProcurementTracker).where(
            DefaultProcurementTracker.agreement_id == agreement_id,
            DefaultProcurementTracker.status == ProcurementTrackerStatus.ACTIVE,
        )
    ).one()
    tracker.get_step(ProcurementTrackerStepType.AWARD).award_approval_status = "APPROVED"
    tracker.status = ProcurementTrackerStatus.COMPLETED
    loaded_db.commit()


def _active_tracker(loaded_db, agreement_id):
    return loaded_db.scalars(
        select(DefaultProcurementTracker).where(
            DefaultProcurementTracker.agreement_id == agreement_id,
            DefaultProcurementTracker.status == ProcurementTrackerStatus.ACTIVE,
        )
    ).one()


def test_a_second_de_obligation_shows_the_true_original_and_running_total_not_the_remaining_amount(
    modified_loe_enabled,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
):
    """A de-obligation in a later modification starts a new edit, capped at what remains; its
    snapshots still show the line's true original and the running total before it."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="SECOND")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        first_mod_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]
        assert _review_mod(division_director_auth_client, first_mod_id, "APPROVE").status_code == 200
        _complete_active_mod(loaded_db, agreement.id)

        # The first mod is finished, so this is a new edit, capped at the $400,000 that remains.
        over_cap = _submit_de_obligation(basic_user_auth_client, bli.id, 400000.01)
        assert over_cap.status_code == 400, over_cap.json
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 50000.00).status_code == 200
        # A new modification's first save starts from 0, not from the last mod's $100,000 (OPS-6674).
        assert _de_obligation_events(loaded_db, bli.id)[-1].event_details["previous_de_obligation_amount"] == 0.0
        second_mod_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]

        pending = division_director_auth_client.get(url_for("api.contract-modification-requests-pending-review")).json[
            "data"
        ]
        second_request = next(r for r in pending if r["id"] == second_mod_id)
        de_obligation_edit = next(e for e in second_request["edits"] if e["modification_type"] == "DE_OBLIGATION")
        assert de_obligation_edit["old_value"] == 400000.0  # the amount before THIS modification
        assert de_obligation_edit["budget_line_original_obligated_amount"] == 500000.0  # the true original
        assert de_obligation_edit["budget_line_total_de_obligated_to_date"] == 100000.0  # before this edit

        submit_history = loaded_db.scalars(
            select(AgreementHistory)
            .where(
                AgreementHistory.agreement_id == agreement.id,
                AgreementHistory.budget_line_id == bli.id,
                AgreementHistory.history_title.startswith("Change to Amount (de-obligate"),
            )
            .order_by(AgreementHistory.id.desc())
            .limit(1)
        ).one()
        # The second mod's first save is measured from $0, not from the first mod's $100,000, so it
        # starts a new de-obligation.
        assert submit_history.history_title == "Change to Amount (de-obligate)"
        assert f"de-obligated $50,000.00 from BL {bli.id} making the new total $350,000.00" in (
            submit_history.history_message
        )

        response = _review_mod(division_director_auth_client, second_mod_id, "APPROVE", reviewer_notes="Second round")
        assert response.status_code == 200, response.json

        loaded_db.expire_all()
        bli = loaded_db.get(ContractBudgetLineItem, bli.id)
        assert bli.amount == Decimal("350000.00")
        assert bli.original_obligated_amount == Decimal("500000.00")
        assert bli.total_de_obligated_to_date == Decimal("150000.00")
    finally:
        loaded_db.rollback()
        loaded_db.execute(text("DELETE FROM agreement_history WHERE agreement_id_record = :id"), {"id": agreement.id})
        loaded_db.commit()
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_a_de_obligation_saved_while_a_mod_is_in_procurement_joins_it_until_pre_award(
    modified_loe_enabled,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
):
    """Saved while a modification is in procurement, a de-obligation joins it, can be corrected in
    place there, and can't be saved once the mod's Pre-Award approval is requested (OPS-6672)."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="JOIN")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    other, other_sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED, sc_number=2)
    try:
        # Start a mod with a de-obligation on the other line.
        assert _submit_de_obligation(basic_user_auth_client, other.id, 10000.00).status_code == 200
        mod_request_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]
        assert _review_mod(division_director_auth_client, mod_request_id, "APPROVE").status_code == 200
        loaded_db.expire_all()
        agreement_mod_id = loaded_db.get(ContractModificationRequest, mod_request_id).agreement_mod_id

        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        loaded_db.expire_all()
        edit = loaded_db.scalars(
            select(ContractModificationEdit).where(ContractModificationEdit.budget_line_item_id == bli.id)
        ).one()
        assert edit.agreement_mod_id == agreement_mod_id

        # A correction updates that same edit, still in the mod.
        response = _submit_de_obligation(basic_user_auth_client, bli.id, 120000.00)
        assert response.status_code == 200, response.json
        assert response.json["requested_de_obligation_amount"] == 120000.00
        loaded_db.expire_all()
        edits = loaded_db.scalars(
            select(ContractModificationEdit).where(ContractModificationEdit.budget_line_item_id == bli.id)
        ).all()
        assert [(e.id, e.agreement_mod_id, float(e.new_value)) for e in edits] == [
            (edit.id, agreement_mod_id, 120000.0)
        ]
        assert loaded_db.get(ContractBudgetLineItem, bli.id).amount == Decimal("380000.00")
        # The join's FOR UPDATE refresh must not flush the correction early (autoflush is off),
        # or the before_commit history hook would miss it.
        amount_changes = [
            r.changes["amount"]
            for r in loaded_db.scalars(
                select(OpsDBHistory)
                .where(
                    OpsDBHistory.row_key == str(bli.id),
                    OpsDBHistory.class_name == type(bli).__name__,
                    OpsDBHistory.event_type == OpsDBHistoryType.UPDATED,
                )
                .order_by(OpsDBHistory.id)
            ).all()
            if "amount" in (r.changes or {})
        ]
        assert amount_changes == [{"old": 500000.0, "new": 400000.0}, {"old": 400000.0, "new": 380000.0}]

        # Once Pre-Award approval is requested, the agreement is locked and the mod is final.
        pre_award = _active_tracker(loaded_db, agreement.id).get_step(ProcurementTrackerStepType.PRE_AWARD)
        pre_award.pre_award_approval_requested = True
        loaded_db.commit()
        locked = _submit_de_obligation(basic_user_auth_client, bli.id, 130000.00)
        assert locked.status_code == 400, locked.json
        loaded_db.expire_all()
        assert loaded_db.get(ContractBudgetLineItem, bli.id).amount == Decimal("380000.00")
    finally:
        _cleanup(loaded_db, agreement.id, other.id, other_sc)
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_after_award_approval_a_save_leaves_the_frozen_mods_edit_and_starts_a_new_one(
    modified_loe_enabled,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
):
    """Once the mod's Pre-Award is completed and its Award approved, the agreement unlocks while the
    tracker stays ACTIVE. The mod is frozen: a save leaves its edit as it is and starts a new
    pending edit, capped at what remains, that doesn't join the mod (OPS-6672)."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="FROZEN")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
        mod_request_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]
        assert _review_mod(division_director_auth_client, mod_request_id, "APPROVE").status_code == 200
        loaded_db.expire_all()
        agreement_mod_id = loaded_db.get(ContractModificationRequest, mod_request_id).agreement_mod_id
        frozen_edit = loaded_db.scalars(
            select(ContractModificationEdit).where(ContractModificationEdit.budget_line_item_id == bli.id)
        ).one()
        assert frozen_edit.agreement_mod_id == agreement_mod_id

        tracker = _active_tracker(loaded_db, agreement.id)
        tracker.get_step(ProcurementTrackerStepType.PRE_AWARD).status = ProcurementTrackerStepStatus.COMPLETED
        tracker.get_step(ProcurementTrackerStepType.AWARD).award_approval_status = "APPROVED"
        loaded_db.commit()

        over_cap = _submit_de_obligation(basic_user_auth_client, bli.id, 400000.01)
        assert over_cap.status_code == 400, over_cap.json
        response = _submit_de_obligation(basic_user_auth_client, bli.id, 50000.00)
        assert response.status_code == 200, response.json
        assert response.json["requested_de_obligation_amount"] == 50000.00
        assert response.json["amount"] == 350000.00

        loaded_db.expire_all()
        edits = loaded_db.scalars(
            select(ContractModificationEdit)
            .where(ContractModificationEdit.budget_line_item_id == bli.id)
            .order_by(ContractModificationEdit.id)
        ).all()
        assert [(e.id, e.agreement_mod_id, float(e.new_value)) for e in edits] == [
            (frozen_edit.id, agreement_mod_id, 100000.0),
            (edits[1].id, None, 50000.0),
        ]
        assert float(edits[1].old_value) == 400000.0
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)
