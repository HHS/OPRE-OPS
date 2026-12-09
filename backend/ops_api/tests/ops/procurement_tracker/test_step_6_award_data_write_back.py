"""Tests for copying the approved AWARD step's contract #, PO #, task order # and vendor onto the agreement.

Covers ``ProcurementTrackerStepService._apply_award_data_to_agreement`` and its call site in
``_handle_award_approval``: Budget Team approval writes the step-6 values to the agreement, so every
screen that reads the agreement-level fields shows the awarded values.
"""

from datetime import date

import pytest

from models import AgreementMod, AgreementType, ModType, User, Vendor
from models.agreements import ContractAgreement
from models.procurement_action import AwardType, ProcurementAction, ProcurementActionStatus
from models.procurement_tracker import (
    DefaultProcurementTracker,
    DefaultProcurementTrackerStep,
    ProcurementTrackerStatus,
    ProcurementTrackerStepStatus,
    ProcurementTrackerStepType,
)
from models.services_components import CLIN
from ops_api.ops.services.procurement_tracker_steps import ProcurementTrackerStepService

OBLIGATED_DATE = date(2024, 9, 30)


@pytest.fixture
def award_step_awaiting_approval(app_ctx, loaded_db):
    """A Contract agreement holding old (MAPS-style) values, with an AWARD step awaiting Budget Team approval.

    The step carries different values, so the tests can tell a copy from the original.
    """
    old_vendor = Vendor(name="Write-back old vendor", duns="111222333")
    new_vendor = Vendor(name="Write-back new vendor", duns="444555666")
    loaded_db.add_all([old_vendor, new_vendor])
    loaded_db.flush()

    agreement = ContractAgreement(
        name="Award data write-back agreement",
        agreement_type=AgreementType.CONTRACT,
        project_id=1000,
        vendor_id=old_vendor.id,
        contract_number="OLD-CONTRACT",
        po_number="OLD-PO",
        task_order_number="OLD-TO",
    )
    loaded_db.add(agreement)
    loaded_db.flush()

    loaded_db.add(CLIN(agreement_id=agreement.id, number=2101, name="CLIN for write-back tests"))

    procurement_action = ProcurementAction(
        agreement_id=agreement.id,
        award_type=AwardType.NEW_AWARD,
        status=ProcurementActionStatus.IN_PROCESS,
    )
    loaded_db.add(procurement_action)
    loaded_db.flush()

    tracker = DefaultProcurementTracker(
        agreement_id=agreement.id,
        status=ProcurementTrackerStatus.ACTIVE,
        active_step_number=6,
        procurement_action=procurement_action.id,
    )
    loaded_db.add(tracker)
    loaded_db.flush()

    step = DefaultProcurementTrackerStep(
        procurement_tracker=tracker,
        step_number=6,
        step_type=ProcurementTrackerStepType.AWARD,
        status=ProcurementTrackerStepStatus.ACTIVE,
        award_approval_requested=True,
        award_approval_requested_by=500,
        award_approval_requested_date=date.today(),
        award_approval_status=None,  # Budget Team has not responded yet
        award_vendor_id=new_vendor.id,
        award_contract_number="  NEW-CONTRACT  ",
        award_purchase_order_number="NEW-PO",
        award_task_order_number="NEW-TO",
    )
    loaded_db.add(step)
    loaded_db.commit()

    # No manual cleanup needed — the loaded_db SAVEPOINT rollback handles it
    return {
        "tracker": tracker,
        "step": step,
        "agreement": agreement,
        "procurement_action": procurement_action,
        "new_vendor": new_vendor,
        "old_vendor": old_vendor,
    }


def test_award_approval_copies_award_data_to_agreement(
    budget_team_auth_client, loaded_db, award_step_awaiting_approval
):
    """Approval overwrites the agreement's contract #, PO #, task order # and vendor with the step's (trimmed) values."""
    step = award_step_awaiting_approval["step"]
    agreement = award_step_awaiting_approval["agreement"]

    response = budget_team_auth_client.patch(
        f"/api/v1/procurement-tracker-steps/{step.id}",
        json={"approval_status": "APPROVED", "obligated_date": OBLIGATED_DATE.isoformat()},
    )
    assert response.status_code == 200

    loaded_db.refresh(agreement)
    assert agreement.contract_number == "NEW-CONTRACT"
    assert agreement.po_number == "NEW-PO"
    assert agreement.task_order_number == "NEW-TO"
    assert agreement.vendor_id == award_step_awaiting_approval["new_vendor"].id


def test_award_data_saved_without_approval_leaves_agreement_unchanged(
    budget_team_auth_client, loaded_db, award_step_awaiting_approval
):
    """Saving step values without an approval must not touch the agreement."""
    step = award_step_awaiting_approval["step"]
    agreement = award_step_awaiting_approval["agreement"]

    response = budget_team_auth_client.patch(
        f"/api/v1/procurement-tracker-steps/{step.id}",
        json={"purchase_order_number": "TYPED-PO"},
    )
    assert response.status_code == 200

    loaded_db.refresh(step)
    loaded_db.refresh(agreement)
    assert step.award_purchase_order_number == "TYPED-PO"
    assert agreement.po_number == "OLD-PO"


@pytest.mark.parametrize("blank", [None, "", "   "])
def test_blank_award_data_leaves_agreement_values_unchanged(loaded_db, award_step_awaiting_approval, blank):
    """A blank step value — e.g. a contract mod whose step 6 left PO # empty — never clears the agreement value."""
    step = award_step_awaiting_approval["step"]
    agreement = award_step_awaiting_approval["agreement"]
    step.award_contract_number = blank
    step.award_purchase_order_number = blank
    step.award_task_order_number = blank
    step.award_vendor_id = None

    ProcurementTrackerStepService._apply_award_data_to_agreement(
        step, agreement, award_step_awaiting_approval["procurement_action"]
    )

    assert agreement.contract_number == "OLD-CONTRACT"
    assert agreement.po_number == "OLD-PO"
    assert agreement.task_order_number == "OLD-TO"
    assert agreement.vendor_id == award_step_awaiting_approval["old_vendor"].id


def test_contract_mod_approval_copies_filled_numbers_but_not_vendor(loaded_db, award_step_awaiting_approval):
    """A contract mod's approval copies the non-blank numbers, never the awarded agreement's vendor.

    A blank number (PO #) is skipped without stopping the numbers after it (task order #), and never
    clears the agreement's value. ``vendor`` is locked after award, and the mod step-6 form doesn't
    pre-fill it, so a different pick on a mod must not change the agreement. Driven through
    ``_handle_award_approval`` so the tracker's mod action is what reaches the helper.
    """
    step = award_step_awaiting_approval["step"]
    tracker = award_step_awaiting_approval["tracker"]
    agreement = award_step_awaiting_approval["agreement"]
    mod = AgreementMod(agreement_id=agreement.id, mod_type=ModType.ADMIN)
    loaded_db.add(mod)
    loaded_db.flush()
    mod_action = ProcurementAction(
        agreement_id=agreement.id,
        award_type=AwardType.MODIFICATION,
        agreement_mod_id=mod.id,
        status=ProcurementActionStatus.IN_PROCESS,
    )
    loaded_db.add(mod_action)
    loaded_db.flush()
    tracker.procurement_action = mod_action.id
    step.award_purchase_order_number = None
    loaded_db.flush()

    ProcurementTrackerStepService(loaded_db)._handle_award_approval(
        step, "APPROVED", OBLIGATED_DATE, loaded_db.get(User, 523)
    )

    assert agreement.contract_number == "NEW-CONTRACT"
    assert agreement.po_number == "OLD-PO"
    assert agreement.task_order_number == "NEW-TO"
    assert agreement.vendor_id == award_step_awaiting_approval["old_vendor"].id
