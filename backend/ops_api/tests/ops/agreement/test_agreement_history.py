from datetime import datetime, timedelta
from types import SimpleNamespace

from sqlalchemy import select

from models import (
    AgreementHistory,
    AgreementHistoryType,
    BudgetLineItem,
    DefaultProcurementTracker,
    OpsEvent,
    OpsEventStatus,
    OpsEventType,
)
from models.agreement_history import (
    add_history_events,
    create_agreement_update_history_event,
    create_services_component_history_event,
    get_aln_display_name,
    get_project_display_name,
)
from ops_api.ops.services.agreement_messages import agreement_history_trigger
from ops_api.ops.utils.users import get_sys_user

test_user_id = 503
test_user_name = "Amelia Popham"

timestamp = datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def test_update_agreement_agreement_history_trigger(loaded_db, app_ctx):
    next_agreement_history_ops_event = loaded_db.get(OpsEvent, 32)
    agreement_history_trigger(next_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    new_agreement_history_item = agreement_history_list[agreement_history_count - 1]
    new_agreement_history_item_2 = agreement_history_list[agreement_history_count - 2]

    assert new_agreement_history_item.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert new_agreement_history_item.history_title == "Change to Description"
    assert (
        new_agreement_history_item.history_message
        == "Changes made to the OPRE budget spreadsheet changed the Agreement Description."
    )
    assert new_agreement_history_item_2.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert new_agreement_history_item_2.history_title == "Change to Agreement Title"
    assert (
        new_agreement_history_item_2.history_message
        == "Changes made to the OPRE budget spreadsheet changed the agreement title from Interoperability "
        "Initiatives to Interoperability Initiatives Test."
    )

    next_agreement_history_ops_event_2 = loaded_db.get(OpsEvent, 33)
    agreement_history_trigger(next_agreement_history_ops_event_2, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries

    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event_2.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)

    agreement_service_requirement_type_change = agreement_history_list[agreement_history_count - 1]
    product_service_code_change = agreement_history_list[agreement_history_count - 2]
    agreement_reason_change = agreement_history_list[agreement_history_count - 3]
    contract_type_change = agreement_history_list[agreement_history_count - 4]
    vendor_change = agreement_history_list[agreement_history_count - 5]

    assert agreement_service_requirement_type_change.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert agreement_service_requirement_type_change.history_title == "Change to Service Requirement Type"
    assert (
        agreement_service_requirement_type_change.history_message
        == "Changes made to the OPRE budget spreadsheet changed the service requirement type from "
        "Non-Severable to Severable."
    )
    assert product_service_code_change.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert product_service_code_change.history_title == "Change to Product Service Code"
    assert (
        product_service_code_change.history_message
        == "Changes made to the OPRE budget spreadsheet changed the product service code from Other "
        "Scientific and Technical Consulting Services to Convention and Trade Shows."
    )

    assert agreement_reason_change.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert agreement_reason_change.history_title == "Change to Reason for Agreement"
    assert (
        agreement_reason_change.history_message
        == "Changes made to the OPRE budget spreadsheet changed the Reason for Agreement from New "
        "Requirement to Recompete and set the Incumbent to Vendor 3."
    )

    assert contract_type_change.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert contract_type_change.history_title == "Change to Contract Type"
    assert (
        contract_type_change.history_message
        == "Changes made to the OPRE budget spreadsheet changed the contract type from Labor Hour to "
        "Cost Plus Fixed Fee."
    )

    assert vendor_change.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert vendor_change.history_title == "Change to Vendor"
    assert (
        vendor_change.history_message
        == "Changes made to the OPRE budget spreadsheet changed the vendor from Vendor 3 to Vendor 1."
    )


def test_agreement_nickname_change_history_trigger(loaded_db, app_ctx):
    next_agreement_history_ops_event = loaded_db.get(OpsEvent, 70)
    agreement_history_trigger(next_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    assert len(agreement_history_list) == 1
    assert agreement_history_list[0].history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert agreement_history_list[0].history_title == "Change to Agreement Nickname"
    assert (
        agreement_history_list[0].history_message == "User Demo changed the Agreement Nickname from TBD to Inter Init."
    )


def test_agreement_project_change_history_trigger(loaded_db, app_ctx):
    ops_event = loaded_db.get(OpsEvent, 72)
    agreement_history_trigger(ops_event, loaded_db)

    loaded_db.flush()
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    assert len(agreement_history_list) == 1
    assert agreement_history_list[0].history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert agreement_history_list[0].history_title == "Change to Project"
    assert (
        agreement_history_list[0].history_message
        == "User Demo changed the project from Annual Performance Plans and Reports (APP)"
        " to Human Services Interoperability Support (HSS)."
    )


def test_update_add_remove_team_member_history_trigger(loaded_db, app_ctx):
    next_agreement_history_ops_event = loaded_db.get(OpsEvent, 34)
    agreement_history_trigger(next_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    new_agreement_history_item = agreement_history_list[agreement_history_count - 1]
    new_agreement_history_item_2 = agreement_history_list[agreement_history_count - 2]
    new_agreement_history_item_3 = agreement_history_list[agreement_history_count - 3]

    assert new_agreement_history_item.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert new_agreement_history_item.history_title == "Change to Team Members"
    assert new_agreement_history_item.history_message == "System Admin removed team member Niki Denmark."
    assert new_agreement_history_item_2.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert new_agreement_history_item_2.history_title == "Change to Team Members"
    assert new_agreement_history_item_2.history_message == "System Admin added team member Amare Beza."
    assert new_agreement_history_item_3.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert new_agreement_history_item_3.history_title == "Change to Team Members"
    assert new_agreement_history_item_3.history_message == "System Admin added team member Dave Director."


def test_update_bli_status_change_history_trigger(loaded_db, app_ctx):
    next_agreement_history_ops_event = loaded_db.get(OpsEvent, 35)
    agreement_history_trigger(next_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    new_agreement_history_item = agreement_history_list[agreement_history_count - 1]

    assert new_agreement_history_item.history_type == AgreementHistoryType.CHANGE_REQUEST_CREATED
    assert new_agreement_history_item.history_title == "Status Change to Executing In Review"
    assert (
        new_agreement_history_item.history_message
        == "System Owner requested a status change on BL 15007 from Planned to Executing and it's currently "
        "In Review for approval."
    )


def test_update_bli_properties_change_history_trigger(loaded_db, app_ctx):
    next_agreement_history_ops_event = loaded_db.get(OpsEvent, 36)
    agreement_history_trigger(next_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    new_agreement_history_item = agreement_history_list[agreement_history_count - 1]

    assert new_agreement_history_item.history_type == AgreementHistoryType.CHANGE_REQUEST_CREATED
    assert new_agreement_history_item.history_title == "Budget Change to CAN In Review"
    assert (
        new_agreement_history_item.history_message
        == "System Owner requested a budget change on BL 15008 from CAN G99XXX8 to CAN G99SHARED and it's "
        "currently In Review for approval."
    )

    amount_change_history_ops_event = loaded_db.get(OpsEvent, 37)
    agreement_history_trigger(amount_change_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == amount_change_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    new_agreement_history_item = agreement_history_list[agreement_history_count - 1]

    assert new_agreement_history_item.history_type == AgreementHistoryType.CHANGE_REQUEST_CREATED
    assert new_agreement_history_item.history_title == "Budget Change to Amount In Review"
    assert (
        new_agreement_history_item.history_message
        == "System Owner requested a budget change on BL 15007 from $700,000.00 to $800,000.00 and it's "
        "currently In Review for approval."
    )

    obligated_by_change_history_ops_event = loaded_db.get(OpsEvent, 38)
    agreement_history_trigger(obligated_by_change_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == obligated_by_change_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    new_agreement_history_item = agreement_history_list[agreement_history_count - 1]

    assert new_agreement_history_item.history_type == AgreementHistoryType.CHANGE_REQUEST_CREATED
    assert new_agreement_history_item.history_title == "Budget Change to Obligate By In Review"
    assert (
        new_agreement_history_item.history_message
        == "System Owner requested a budget change on BL 15007 from Obligate By on 06/13/2043 to 07/13/2043 "
        "and it's currently In Review for approval."
    )


def test_agreement_history_change_request_approve_deny(loaded_db):
    next_agreement_history_ops_event = loaded_db.get(OpsEvent, 39)
    agreement_history_trigger(next_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    new_agreement_history_item = agreement_history_list[agreement_history_count - 1]

    assert new_agreement_history_item.history_type == AgreementHistoryType.CHANGE_REQUEST_UPDATED
    assert new_agreement_history_item.history_title == "Status Change to Executing Approved"
    assert (
        new_agreement_history_item.history_message
        == "Director Derrek approved the status change on BL 15007 from Planned to Executing as requested "
        "by System Owner."
    )

    can_agreement_history_ops_event = loaded_db.get(OpsEvent, 40)
    agreement_history_trigger(can_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == can_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    can_agreement_history_item = agreement_history_list[agreement_history_count - 1]

    assert can_agreement_history_item.history_type == AgreementHistoryType.CHANGE_REQUEST_UPDATED
    assert can_agreement_history_item.history_title == "Budget Change to CAN Declined"
    assert (
        can_agreement_history_item.history_message
        == "Dave Director declined the budget change on BL 15008 from CAN G99XXX8 to CAN G99SHARED as "
        "requested by System Owner."
    )

    can_agreement_history_ops_event = loaded_db.get(OpsEvent, 41)
    agreement_history_trigger(can_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == can_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    can_agreement_history_item = agreement_history_list[agreement_history_count - 1]

    assert can_agreement_history_item.history_type == AgreementHistoryType.CHANGE_REQUEST_UPDATED
    assert can_agreement_history_item.history_title == "Budget Change to Amount Approved"
    assert (
        can_agreement_history_item.history_message
        == "Director Derrek approved the budget change on BL 15007 from $700,000.00 to $800,000.00 as "
        "requested by System Owner."
    )

    can_agreement_history_ops_event = loaded_db.get(OpsEvent, 42)
    agreement_history_trigger(can_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == can_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    can_agreement_history_item = agreement_history_list[agreement_history_count - 1]

    assert can_agreement_history_item.history_type == AgreementHistoryType.CHANGE_REQUEST_UPDATED
    assert can_agreement_history_item.history_title == "Budget Change to Obligate By Approved"
    assert (
        can_agreement_history_item.history_message
        == "Director Derrek approved the budget change on BL 15007 from Obligate By on 06/13/2043 to "
        "07/13/2043 as requested by System Owner."
    )


def test_proc_shop_change_requests(loaded_db, app_ctx):
    proc_shop_agreement_history_ops_event = loaded_db.get(OpsEvent, 43)
    agreement_history_trigger(proc_shop_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == proc_shop_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    proc_shop_change_request = agreement_history_list[agreement_history_count - 1]

    assert proc_shop_change_request.history_type == AgreementHistoryType.CHANGE_REQUEST_CREATED
    assert proc_shop_change_request.history_title == "Change to Procurement Shop In Review"
    assert (
        proc_shop_change_request.history_message
        == "System Owner requested a change on the Procurement Shop from GCS to IBC and it's currently "
        "In Review for approval. This would change the fee rate from 0% to 4.80% and the fee total from "
        "$0.00 to $48,000.00."
    )

    proc_shop_agreement_history_ops_event = loaded_db.get(OpsEvent, 44)
    agreement_history_trigger(proc_shop_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries

    proc_shop_change_request = loaded_db.scalar(
        select(AgreementHistory)
        .where(AgreementHistory.ops_event_id == proc_shop_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id.desc())
        .limit(1)
    )

    assert proc_shop_change_request.history_type == AgreementHistoryType.CHANGE_REQUEST_UPDATED
    assert proc_shop_change_request.history_title == "Change to Procurement Shop Approved"
    assert (
        proc_shop_change_request.history_message
        == "Director Derrek approved the change on the Procurement Shop from GCS to IBC as requested "
        "by System Owner. This changes the fee rate from 0% to 4.80% and the fee total from $0.00 to "
        "$48,000.00."
    )

    proc_shop_agreement_history_ops_event = loaded_db.get(OpsEvent, 45)
    agreement_history_trigger(proc_shop_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries

    proc_shop_change_request = loaded_db.scalar(
        select(AgreementHistory)
        .where(AgreementHistory.ops_event_id == proc_shop_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id.desc())
        .limit(1)
    )

    assert proc_shop_change_request.history_type == AgreementHistoryType.CHANGE_REQUEST_UPDATED
    assert proc_shop_change_request.history_title == "Change to Procurement Shop Declined"
    assert (
        proc_shop_change_request.history_message
        == "Director Derrek declined the change on the Procurement Shop from GCS to IBC as requested "
        "by System Owner."
    )


def test_proc_shop_updates(loaded_db, app_ctx):
    # Test changes to procurement shop that don't require change requests
    proc_shop_agreement_history_ops_event = loaded_db.get(OpsEvent, 46)
    agreement_history_trigger(proc_shop_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == proc_shop_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    proc_shop_change_request = agreement_history_list[agreement_history_count - 1]

    assert proc_shop_change_request.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert proc_shop_change_request.history_title == "Change to Procurement Shop"
    assert (
        proc_shop_change_request.history_message
        == "Changes made to the OPRE budget spreadsheet changed the Procurement Shop from NIH to IBC. "
        "This changes the fee rate from 0.50% to 4.80% and the fee total from $0.00 to $0.00."
    )


def test_proc_shop_fee_changes(loaded_db, app_ctx):
    # Test changes to procurement shop that don't require change requests
    proc_shop_agreement_history_ops_event = loaded_db.get(OpsEvent, 47)
    agreement_history_trigger(proc_shop_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == proc_shop_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    proc_shop_change_request = agreement_history_list[agreement_history_count - 1]

    assert proc_shop_change_request.history_type == AgreementHistoryType.PROCUREMENT_SHOP_UPDATED
    assert proc_shop_change_request.history_title == "Change to Procurement Shop Fee Rate"
    assert (
        proc_shop_change_request.history_message == "Steve Tekell changed the current fee rate for GCS from 0% to 6.0%."
    )


def test_proc_shop_change_with_none_amount_budget_line(loaded_db, app_ctx):
    """A procurement shop change must not crash when a budget line has a None amount."""
    from models import ContractAgreement, ContractBudgetLineItem
    from models.agreements import AgreementType
    from models.budget_line_items import BudgetLineItemStatus

    sys_user = get_sys_user(loaded_db)

    agreement = ContractAgreement(
        name="None Amount Fee Regression",
        agreement_type=AgreementType.CONTRACT,
        awarding_entity_id=3,  # NIH (seeded)
    )
    loaded_db.add(agreement)
    loaded_db.flush()

    bli = ContractBudgetLineItem(
        agreement_id=agreement.id,
        amount=None,  # the exact condition that previously raised TypeError
        status=BudgetLineItemStatus.DRAFT,
    )
    loaded_db.add(bli)
    loaded_db.flush()

    # Fire the awarding_entity_id branch directly (proc shop 3 -> None).
    history_item = create_agreement_update_history_event(
        "awarding_entity_id",
        3,
        None,
        sys_user,
        timestamp,
        agreement.id,
        None,
        loaded_db,
        sys_user,
    )

    assert history_item is not None
    assert history_item.history_title == "Change to Procurement Shop"
    # None amount is treated as 0, so the fee total is $0.00 rather than crashing.
    assert "fee total from $0.00 to $0.00" in history_item.history_message


def test_agreement_history_create_bli(loaded_db, app_ctx):
    next_agreement_history_ops_event = loaded_db.get(OpsEvent, 48)
    agreement_history_trigger(next_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    new_agreement_history_item = agreement_history_list[agreement_history_count - 1]

    assert new_agreement_history_item.history_type == AgreementHistoryType.BUDGET_LINE_ITEM_CREATED
    assert new_agreement_history_item.history_title == "New Budget Line Added"
    assert new_agreement_history_item.history_message == "Steve Tekell added a new budget line 16041."


def test_agreement_history_create_agreement(loaded_db, app_ctx):
    next_agreement_history_ops_event = loaded_db.get(OpsEvent, 49)
    agreement_history_trigger(next_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    new_agreement_history_item = agreement_history_list[agreement_history_count - 1]

    assert new_agreement_history_item.history_type == AgreementHistoryType.AGREEMENT_CREATED
    assert new_agreement_history_item.history_title == "Agreement Created"
    assert new_agreement_history_item.history_message == "Agreement created by Steve Tekell."


def test_agreement_history_services_components(loaded_db, app_ctx):
    next_agreement_history_ops_event = loaded_db.get(OpsEvent, 50)
    agreement_history_trigger(next_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    new_agreement_history_item = agreement_history_list[agreement_history_count - 1]

    assert new_agreement_history_item.history_type == AgreementHistoryType.SERVICE_COMPONENT_CREATED
    assert new_agreement_history_item.history_title == "New Services Component Added"
    assert (
        new_agreement_history_item.history_message
        == "Changes made to the OPRE budget spreadsheet added new services component OSC3."
    )

    next_agreement_history_ops_event = loaded_db.get(OpsEvent, 51)
    agreement_history_trigger(next_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    new_agreement_history_item = agreement_history_list[agreement_history_count - 1]

    assert new_agreement_history_item.history_type == AgreementHistoryType.SERVICE_COMPONENT_DELETED
    assert new_agreement_history_item.history_title == "Services Component Deleted"
    assert (
        new_agreement_history_item.history_message
        == "Changes made to the OPRE budget spreadsheet deleted services component OSC4."
    )

    next_agreement_history_ops_event = loaded_db.get(OpsEvent, 52)
    agreement_history_trigger(next_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    first_agreement_item = agreement_history_list[agreement_history_count - 1]
    second_agreement_item = agreement_history_list[agreement_history_count - 2]
    third_agreement_item = agreement_history_list[agreement_history_count - 3]
    fourth_agreement_item = agreement_history_list[agreement_history_count - 4]

    assert first_agreement_item.history_type == AgreementHistoryType.SERVICE_COMPONENT_UPDATED
    assert first_agreement_item.history_title == "Change to Services Component"
    assert (
        first_agreement_item.history_message
        == "Changes made to the OPRE budget spreadsheet changed the description for Services Component SC22."
    )

    assert second_agreement_item.history_type == AgreementHistoryType.SERVICE_COMPONENT_UPDATED
    assert second_agreement_item.history_title == "Change to Services Component"
    assert (
        second_agreement_item.history_message
        == "Changes made to the OPRE budget spreadsheet changed the Period of Performance - End date for "
        "Services Component SC22 from 06/30/2024 to 07/15/2054."
    )

    assert third_agreement_item.history_type == AgreementHistoryType.SERVICE_COMPONENT_UPDATED
    assert third_agreement_item.history_title == "Change to Services Component"
    assert (
        third_agreement_item.history_message
        == "Changes made to the OPRE budget spreadsheet changed the Optional Services Component 22 to "
        "Services Component 22."
    )

    assert fourth_agreement_item.history_type == AgreementHistoryType.SERVICE_COMPONENT_UPDATED
    assert fourth_agreement_item.history_title == "Change to Services Component"
    assert (
        fourth_agreement_item.history_message
        == "Changes made to the OPRE budget spreadsheet changed the component number for Services Component "
        "SC22 from 99 to 22."
    )


def test_services_component_period_change_with_none_value():
    """Regression: a period_start/period_end change where the old or new value is None/empty
    must not raise NameError. Previously the empty branch left old_date/new_date unassigned
    while the f-string referenced them unconditionally, silently dropping SC history."""
    event = SimpleNamespace(
        id=999,
        created_on=datetime(2026, 1, 2, 3, 4, 5),
        event_details={
            "services_component_updates": {
                "sc_display_name": "SC1",
                "owner_id": 1,
                "changes": {
                    "period_start": {"old_value": None, "new_value": "2025-01-01"},
                    "period_end": {"old_value": "2024-06-30", "new_value": ""},
                },
            }
        },
    )
    event_user = SimpleNamespace(full_name="Amelia Popham")
    session = SimpleNamespace(get=lambda cls, pk: None)

    history_events = create_services_component_history_event(
        event, event_user, system_user_created_event=False, session=session
    )

    messages = [h.history_message for h in history_events]
    assert len(messages) == 2
    assert any("from None to 01/01/2025" in m for m in messages)
    assert any("from 06/30/2024 to None" in m for m in messages)


def test_agreement_history_bli_deletion(loaded_db, app_ctx):
    next_agreement_history_ops_event = loaded_db.get(OpsEvent, 64)
    agreement_history_trigger(next_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    new_agreement_history_item = agreement_history_list[agreement_history_count - 1]

    assert new_agreement_history_item.history_type == AgreementHistoryType.BUDGET_LINE_ITEM_DELETED
    assert new_agreement_history_item.history_title == "Budget Line Deleted"
    assert new_agreement_history_item.history_message == "Steve Tekell deleted the BL 16044."


def test_agreement_history_draft_bli_change(loaded_db, app_ctx):
    # 5 total events to test for
    next_agreement_history_ops_event = loaded_db.get(OpsEvent, 63)
    agreement_history_trigger(next_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    new_agreement_history_item = agreement_history_list[agreement_history_count - 1]

    assert new_agreement_history_item.history_type == AgreementHistoryType.BUDGET_LINE_ITEM_UPDATED
    assert new_agreement_history_item.history_title == "Change to Services Component"
    assert (
        new_agreement_history_item.history_message
        == "Steve Tekell changed the services component for BL 16043 from SC1 to SC2."
    )

    new_agreement_history_item = agreement_history_list[agreement_history_count - 2]

    assert new_agreement_history_item.history_type == AgreementHistoryType.BUDGET_LINE_ITEM_UPDATED
    assert new_agreement_history_item.history_title == "Change to Line Description"
    assert new_agreement_history_item.history_message == "Steve Tekell changed the line description for BL 16043."

    new_agreement_history_item = agreement_history_list[agreement_history_count - 3]

    assert new_agreement_history_item.history_type == AgreementHistoryType.BUDGET_LINE_ITEM_UPDATED
    assert new_agreement_history_item.history_title == "Change to Obligate By"
    assert (
        new_agreement_history_item.history_message
        == "Steve Tekell changed the Obligate By date for BL 16043 from 09/24/2025 to 09/26/2025."
    )

    new_agreement_history_item = agreement_history_list[agreement_history_count - 4]

    assert new_agreement_history_item.history_type == AgreementHistoryType.BUDGET_LINE_ITEM_UPDATED
    assert new_agreement_history_item.history_title == "Change to CAN"
    assert (
        new_agreement_history_item.history_message
        == "Steve Tekell changed the CAN for BL 16043 from CAN G1183CE to CAN G990136."
    )

    new_agreement_history_item = agreement_history_list[agreement_history_count - 5]

    assert new_agreement_history_item.history_type == AgreementHistoryType.BUDGET_LINE_ITEM_UPDATED
    assert new_agreement_history_item.history_title == "Change to Amount"
    assert (
        new_agreement_history_item.history_message
        == "Steve Tekell changed the amount for BL 16043 from $12,345.00 to $23,435.00."
    )


def test_agreement_history_direct_draft_to_planned_status_change(loaded_db, app_ctx):
    """A directly-applied Draft->Planned status change (SKIP_CR_FOR_DRAFT_PLANNED) must
    still produce a BUDGET_LINE_ITEM_UPDATED history entry, even though it bypasses the
    change-request path."""
    bli = loaded_db.get(BudgetLineItem, 16043)
    assert bli is not None

    ops_event = OpsEvent(
        event_type=OpsEventType.UPDATE_BLI,
        event_status=OpsEventStatus.SUCCESS,
        created_by=test_user_id,
        event_details={
            "bli": bli.to_dict(),
            "bli_updates": {
                "owner_id": bli.agreement_id,
                "updated_by": test_user_id,
                "changes": {
                    "status": {
                        "old_value": "DRAFT",
                        "new_value": "PLANNED",
                    }
                },
            },
        },
    )
    loaded_db.add(ops_event)
    loaded_db.flush()

    agreement_history_trigger(ops_event, loaded_db)
    loaded_db.flush()

    history_item = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == ops_event.id)
        .order_by(AgreementHistory.id)
        .all()[-1]
    )

    assert history_item.history_type == AgreementHistoryType.BUDGET_LINE_ITEM_UPDATED
    assert history_item.history_title == "Change to Budget Line Status"
    assert (
        history_item.history_message
        == f"{test_user_name} changed the budget line status on BL 16043 from Draft to Planned."
    )


def test_agreement_history_cor_and_reason_changes(loaded_db, app_ctx):
    # 5 total events to test for
    next_agreement_history_ops_event = loaded_db.get(OpsEvent, 65)
    agreement_history_trigger(next_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    new_agreement_history_item = agreement_history_list[agreement_history_count - 1]

    assert new_agreement_history_item.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert new_agreement_history_item.history_title == "Change to Alternate COR"
    assert (
        new_agreement_history_item.history_message == "Steve Tekell changed the Alternate COR from TBD to Amy Madigan."
    )

    new_agreement_history_item = agreement_history_list[agreement_history_count - 2]

    assert new_agreement_history_item.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert new_agreement_history_item.history_title == "Change to COR"
    assert new_agreement_history_item.history_message == "Steve Tekell changed the COR from Amelia Popham to TBD."

    new_agreement_history_item = agreement_history_list[agreement_history_count - 3]

    assert new_agreement_history_item.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert new_agreement_history_item.history_title == "Change to Reason for Agreement"
    assert (
        new_agreement_history_item.history_message
        == "Steve Tekell changed the Reason for Agreement from New Requirement to Recompete and set the Incumbent to Vendor 3."
    )


def test_agreement_history_agreement_agency_changes(loaded_db, app_ctx):
    # 5 total events to test for
    next_agreement_history_ops_event = loaded_db.get(OpsEvent, 66)
    agreement_history_trigger(next_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    new_agreement_history_item = agreement_history_list[agreement_history_count - 1]

    assert new_agreement_history_item.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert new_agreement_history_item.history_title == "Change to Requesting Agency"
    assert (
        new_agreement_history_item.history_message
        == "Steve Tekell changed the Requesting Agency from Administration for Children and Families to Requesting Agency Inc."
    )

    new_agreement_history_item = agreement_history_list[agreement_history_count - 2]

    assert new_agreement_history_item.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert new_agreement_history_item.history_title == "Change to Servicing Agency"
    assert (
        new_agreement_history_item.history_message
        == "Steve Tekell changed the Servicing Agency from Another Federal Agency to Servicing Federal Agency."
    )


def test_agreement_history_research_methodologies_and_special_topics(loaded_db, app_ctx):
    # clean up existing AgreementHistory entries before this test
    loaded_db.query(AgreementHistory).delete()
    loaded_db.flush()

    # 4 total events to test for
    next_agreement_history_ops_event = loaded_db.get(OpsEvent, 67)
    agreement_history_trigger(next_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    new_agreement_history_item = agreement_history_list[agreement_history_count - 1]

    assert new_agreement_history_item.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert new_agreement_history_item.history_title == "Change to Research Methodologies"
    assert new_agreement_history_item.history_message == "Steve Tekell removed Research Methodology Impact Study."

    new_agreement_history_item = agreement_history_list[agreement_history_count - 2]

    assert new_agreement_history_item.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert new_agreement_history_item.history_title == "Change to Research Methodologies"
    assert (
        new_agreement_history_item.history_message == "Steve Tekell added Research Methodology Knowledge Development."
    )

    new_agreement_history_item = agreement_history_list[agreement_history_count - 3]

    assert new_agreement_history_item.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert new_agreement_history_item.history_title == "Change to Special Topic/Population Studied"
    assert (
        new_agreement_history_item.history_message
        == "Steve Tekell removed Special Topic/Population Studied Special Topic 1."
    )

    new_agreement_history_item = agreement_history_list[agreement_history_count - 4]

    assert new_agreement_history_item.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert new_agreement_history_item.history_title == "Change to Special Topic/Population Studied"
    assert (
        new_agreement_history_item.history_message
        == "Steve Tekell added Special Topic/Population Studied Special Topic 3."
    )


def test_agreement_history_acquisition_planning_step(loaded_db, app_ctx):
    # clean up existing AgreementHistory entries before this test
    loaded_db.query(AgreementHistory).delete()
    loaded_db.flush()

    next_agreement_history_ops_event = loaded_db.get(OpsEvent, 68)
    agreement_history_trigger(next_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    new_agreement_history_item = agreement_history_list[agreement_history_count - 1]

    assert new_agreement_history_item.history_type == AgreementHistoryType.PROCUREMENT_TRACKER_STEP_UPDATED
    assert new_agreement_history_item.history_title == "Acquisition Planning Completed"
    assert (
        new_agreement_history_item.history_message
        == "User Demo completed step 1 of the Procurement Tracker. The pre-solicitation package has been drafted and sent to the Procurement Shop for review."
    )


def test_agreement_history_pre_solicitation_step(loaded_db, app_ctx):
    # clean up existing AgreementHistory entries before this test
    loaded_db.query(AgreementHistory).delete()
    loaded_db.flush()

    next_agreement_history_ops_event = loaded_db.get(OpsEvent, 69)
    agreement_history_trigger(next_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    new_agreement_history_item = agreement_history_list[agreement_history_count - 1]

    assert new_agreement_history_item.history_type == AgreementHistoryType.PROCUREMENT_TRACKER_STEP_UPDATED
    assert new_agreement_history_item.history_title == "Pre-Solicitation Completed"
    assert (
        new_agreement_history_item.history_message
        == "User Demo completed step 2 of the Procurement Tracker. The pre-solicitation package has been finalized with the Procurement Shop and uploaded on the Documents Tab."
    )


def test_agreement_history_solicitation_step(loaded_db, app_ctx):
    # clean up existing AgreementHistory entries before this test
    loaded_db.query(AgreementHistory).delete()
    loaded_db.flush()

    next_agreement_history_ops_event = loaded_db.get(OpsEvent, 71)
    agreement_history_trigger(next_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    new_agreement_history_item = agreement_history_list[agreement_history_count - 1]

    assert new_agreement_history_item.history_type == AgreementHistoryType.PROCUREMENT_TRACKER_STEP_UPDATED
    assert new_agreement_history_item.history_title == "Solicitation Completed"
    assert (
        new_agreement_history_item.history_message
        == "User Demo completed step 3 of the Procurement Tracker. The solicitation has been closed to vendors and evaluations can start."
    )


def test_agreement_history_evaluation_step(loaded_db, app_ctx):
    # clean up existing AgreementHistory entries before this test
    loaded_db.query(AgreementHistory).delete()
    loaded_db.flush()

    next_agreement_history_ops_event = loaded_db.get(OpsEvent, 73)
    agreement_history_trigger(next_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    new_agreement_history_item = agreement_history_list[agreement_history_count - 1]

    assert new_agreement_history_item.history_type == AgreementHistoryType.PROCUREMENT_TRACKER_STEP_UPDATED
    assert new_agreement_history_item.history_title == "Evaluation Completed"
    assert (
        new_agreement_history_item.history_message
        == "User Demo completed step 4 of the Procurement Tracker. The evaluations are complete and OPRE has internally selected a vendor."
    )


def test_agreement_history_pre_award_step(loaded_db, app_ctx):
    # clean up existing AgreementHistory entries before this test
    loaded_db.query(AgreementHistory).delete()
    loaded_db.flush()

    next_agreement_history_ops_event = loaded_db.get(OpsEvent, 74)
    agreement_history_trigger(next_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    # Filter for history items created by this specific ops event
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )
    agreement_history_count = len(agreement_history_list)
    new_agreement_history_item = agreement_history_list[agreement_history_count - 1]

    assert new_agreement_history_item.history_type == AgreementHistoryType.PROCUREMENT_TRACKER_STEP_UPDATED
    assert new_agreement_history_item.history_title == "Pre-Award Completed"
    assert (
        new_agreement_history_item.history_message
        == "User Demo completed step 5 of the Procurement Tracker. Pre-Award Approval was received and the Final Consensus Memo was sent to the HHS Consolidated Acquisition Solution (HCAS)."
    )


def test_agreement_history_pre_award_approval_requested(loaded_db, app_ctx):
    """Test that pre-award approval request creates history with Division Director reference."""
    # clean up existing AgreementHistory entries before this test
    loaded_db.query(AgreementHistory).delete()
    loaded_db.flush()

    # Create a mock OpsEvent for pre-award approval request
    from models import User

    requester = loaded_db.get(User, 503)  # Amelia Popham
    assert requester is not None, "Requester user (ID 503) not found in database"

    # Store ID to use after commits
    requester_id = requester.id

    # Create a ProcurementTracker for testing (let DB auto-assign ID)
    tracker = DefaultProcurementTracker(
        agreement_id=1,  # Use existing test agreement
        created_by=requester_id,
    )
    loaded_db.add(tracker)
    loaded_db.flush()  # Flush to get ID
    tracker_id = tracker.id
    loaded_db.commit()

    # Create event with approval_requested change
    ops_event = OpsEvent(
        event_type=OpsEventType.UPDATE_PROCUREMENT_TRACKER_STEP,
        event_status=OpsEventStatus.SUCCESS,
        created_by=requester_id,
        event_details={
            "procurement_tracker_step": {
                "id": 17,
                "procurement_tracker_id": tracker_id,
                "step_type": "PRE_AWARD",
                "step_number": 5,
                "status": "ACTIVE",
                "approval_requested": True,
                "approval_requested_by": requester_id,
                "approval_status": None,
            },
            "procurement_tracker_step_updates": {
                "owner_id": 1,
                "updated_by": requester_id,
                "changes": {
                    "approval_requested": {
                        "old_value": False,
                        "new_value": True,
                    }
                },
            },
        },
    )
    loaded_db.add(ops_event)
    loaded_db.flush()  # Flush to assign ID but don't commit yet

    # Capture the event ID and created_by before commit
    event_id = ops_event.id
    expected_created_by = ops_event.created_by
    assert expected_created_by is not None, "ops_event.created_by should not be None before commit"

    loaded_db.commit()

    # Re-query the event from the database instead of refreshing
    # Refresh might have issues with the session state
    ops_event = loaded_db.query(OpsEvent).filter(OpsEvent.id == event_id).one()

    # Verify created_by is set in the re-queried event
    assert (
        ops_event.created_by is not None
    ), f"ops_event.created_by should not be None after commit, expected {expected_created_by}"

    # Re-fetch users to ensure they're in the session before calling the trigger
    # This is necessary because the trigger uses session.get() which relies on the identity map
    loaded_db.query(User).filter(User.id.in_([503, 521, 99999])).all()

    # Get tracker from database
    tracker = loaded_db.query(DefaultProcurementTracker).filter(DefaultProcurementTracker.id == tracker_id).one()

    # Trigger history creation
    agreement_history_trigger(ops_event, loaded_db)
    loaded_db.commit()

    # Verify history was created
    history_items = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )

    assert len(history_items) == 1
    history_item = history_items[0]

    assert history_item.history_type == AgreementHistoryType.PROCUREMENT_TRACKER_STEP_UPDATED
    assert history_item.history_title == "Pre-Award Approval Requested"
    assert history_item.agreement_id == tracker.agreement_id
    assert history_item.history_message == "Amelia Popham requested pre-award approval from the Division Director."


def test_agreement_history_pre_award_approval_approved(loaded_db, app_ctx):
    """Test that pre-award approval creates history with requester name."""
    # clean up existing AgreementHistory entries before this test
    loaded_db.query(AgreementHistory).delete()
    loaded_db.flush()

    # Create a mock OpsEvent for pre-award approval
    from models import User

    # Use existing test users
    requester = loaded_db.get(User, 503)  # Amelia Popham
    approver = loaded_db.get(User, 521)  # User Demo
    assert requester is not None, "Requester user (ID 503) not found in database"
    assert approver is not None, "Approver user (ID 521) not found in database"

    # Store IDs to use after commits
    requester_id = requester.id
    approver_id = approver.id

    # Create a ProcurementTracker for testing (let DB auto-assign ID)
    tracker = DefaultProcurementTracker(
        agreement_id=1,  # Use existing test agreement
        created_by=approver_id,
    )
    loaded_db.add(tracker)
    loaded_db.commit()
    loaded_db.refresh(tracker)  # Get the auto-assigned ID

    # Create event with approval_status change
    ops_event = OpsEvent(
        event_type=OpsEventType.UPDATE_PROCUREMENT_TRACKER_STEP,
        event_status=OpsEventStatus.SUCCESS,
        created_by=approver_id,
        event_details={
            "procurement_tracker_step": {
                "id": 17,
                "procurement_tracker_id": tracker.id,
                "step_type": "PRE_AWARD",
                "step_number": 5,
                "status": "ACTIVE",
                "approval_requested": True,
                "approval_requested_by": requester_id,
                "approval_status": "APPROVED",
                "approval_responded_by": approver_id,
            },
            "procurement_tracker_step_updates": {
                "owner_id": 1,
                "updated_by": approver_id,
                "changes": {
                    "approval_status": {
                        "old_value": None,
                        "new_value": "APPROVED",
                    }
                },
            },
        },
    )
    loaded_db.add(ops_event)
    loaded_db.flush()  # Flush to assign ID but don't commit yet

    # Capture the event ID and created_by before commit
    event_id = ops_event.id
    expected_created_by = ops_event.created_by
    assert expected_created_by is not None, "ops_event.created_by should not be None before commit"

    loaded_db.commit()

    # Re-query the event from the database instead of refreshing
    # Refresh might have issues with the session state
    ops_event = loaded_db.query(OpsEvent).filter(OpsEvent.id == event_id).one()

    # Verify created_by is set in the re-queried event
    assert (
        ops_event.created_by is not None
    ), f"ops_event.created_by should not be None after commit, expected {expected_created_by}"

    # Re-fetch users to ensure they're in the session before calling the trigger
    # This is necessary because the trigger uses session.get() which relies on the identity map
    loaded_db.query(User).filter(User.id.in_([503, 521, 99999])).all()

    # Trigger history creation
    agreement_history_trigger(ops_event, loaded_db)
    loaded_db.commit()

    # Verify history was created
    history_items = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )

    assert len(history_items) == 1
    history_item = history_items[0]

    assert history_item.history_type == AgreementHistoryType.PROCUREMENT_TRACKER_STEP_UPDATED
    assert history_item.history_title == "Pre-Award Approved & Requisition Started"
    assert history_item.agreement_id == tracker.agreement_id
    assert (
        history_item.history_message
        == "Director User approved this agreement for pre-award as requested by Amelia Popham. "
        "Next, the Budget Team will submit the requisition and then the COR will be notified to upload the "
        "Final Consensus Memo to the HHS Consolidated Acquisition Solution (HCAS)."
    )


def test_agreement_history_pre_award_approval_declined(loaded_db, app_ctx):
    """Test that pre-award decline creates history with requester name."""
    # clean up existing AgreementHistory entries before this test
    loaded_db.query(AgreementHistory).delete()
    loaded_db.flush()

    # Create a mock OpsEvent for pre-award decline
    from models import User

    # Use existing test users
    requester = loaded_db.get(User, 503)  # Amelia Popham
    decliner = loaded_db.get(User, 521)  # User Demo
    assert requester is not None, "Requester user (ID 503) not found in database"
    assert decliner is not None, "Decliner user (ID 521) not found in database"

    # Store IDs to use after commits
    requester_id = requester.id
    decliner_id = decliner.id

    # Create a ProcurementTracker for testing (let DB auto-assign ID)
    tracker = DefaultProcurementTracker(
        agreement_id=1,  # Use existing test agreement
        created_by=decliner_id,
    )
    loaded_db.add(tracker)
    loaded_db.commit()
    loaded_db.refresh(tracker)  # Get the auto-assigned ID

    # Create event with approval_status change to DECLINED
    ops_event = OpsEvent(
        event_type=OpsEventType.UPDATE_PROCUREMENT_TRACKER_STEP,
        event_status=OpsEventStatus.SUCCESS,
        created_by=decliner_id,
        event_details={
            "procurement_tracker_step": {
                "id": 17,
                "procurement_tracker_id": tracker.id,
                "step_type": "PRE_AWARD",
                "step_number": 5,
                "status": "ACTIVE",
                "approval_requested": True,
                "approval_requested_by": requester_id,
                "approval_status": "DECLINED",
                "approval_responded_by": decliner_id,
            },
            "procurement_tracker_step_updates": {
                "owner_id": 1,
                "updated_by": decliner_id,
                "changes": {
                    "approval_status": {
                        "old_value": None,
                        "new_value": "DECLINED",
                    }
                },
            },
        },
    )
    loaded_db.add(ops_event)
    loaded_db.flush()  # Flush to assign ID but don't commit yet

    # Capture the event ID and created_by before commit
    event_id = ops_event.id
    expected_created_by = ops_event.created_by
    assert expected_created_by is not None, "ops_event.created_by should not be None before commit"

    loaded_db.commit()

    # Re-query the event from the database instead of refreshing
    # Refresh might have issues with the session state
    ops_event = loaded_db.query(OpsEvent).filter(OpsEvent.id == event_id).one()

    # Verify created_by is set in the re-queried event
    assert (
        ops_event.created_by is not None
    ), f"ops_event.created_by should not be None after commit, expected {expected_created_by}"

    # Re-fetch users to ensure they're in the session before calling the trigger
    # This is necessary because the trigger uses session.get() which relies on the identity map
    loaded_db.query(User).filter(User.id.in_([503, 521, 99999])).all()

    # Trigger history creation
    agreement_history_trigger(ops_event, loaded_db)
    loaded_db.commit()

    # Verify history was created
    history_items = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )

    assert len(history_items) == 1
    history_item = history_items[0]

    assert history_item.history_type == AgreementHistoryType.PROCUREMENT_TRACKER_STEP_UPDATED
    assert history_item.history_title == "Pre-Award Declined"
    assert history_item.agreement_id == tracker.agreement_id
    assert (
        history_item.history_message
        == "Director User declined this agreement for pre-award as requested by Amelia Popham."
    )


def test_agreement_history_pre_award_approval_unknown_requester(loaded_db, app_ctx):
    """Test that pre-award approval handles missing requester with Unknown User fallback."""
    # clean up existing AgreementHistory entries before this test
    loaded_db.query(AgreementHistory).delete()
    loaded_db.flush()

    # Create a mock OpsEvent with non-existent requester
    from models import User

    approver = loaded_db.get(User, 521)  # User Demo
    non_existent_user_id = 99999
    assert approver is not None, "Approver user (ID 521) not found in database"

    # Store ID to use after commits
    approver_id = approver.id

    # Create a ProcurementTracker for testing (let DB auto-assign ID)
    tracker = DefaultProcurementTracker(
        agreement_id=1,  # Use existing test agreement
        created_by=approver_id,
    )
    loaded_db.add(tracker)
    loaded_db.commit()
    loaded_db.refresh(tracker)  # Get the auto-assigned ID

    # Create event with approval_status change and non-existent requester
    ops_event = OpsEvent(
        event_type=OpsEventType.UPDATE_PROCUREMENT_TRACKER_STEP,
        event_status=OpsEventStatus.SUCCESS,
        created_by=approver_id,
        event_details={
            "procurement_tracker_step": {
                "id": 17,
                "procurement_tracker_id": tracker.id,
                "step_type": "PRE_AWARD",
                "step_number": 5,
                "status": "ACTIVE",
                "approval_requested": True,
                "approval_requested_by": non_existent_user_id,
                "approval_status": "APPROVED",
                "approval_responded_by": approver_id,
            },
            "procurement_tracker_step_updates": {
                "owner_id": 1,
                "updated_by": approver_id,
                "changes": {
                    "approval_status": {
                        "old_value": None,
                        "new_value": "APPROVED",
                    }
                },
            },
        },
    )
    loaded_db.add(ops_event)
    loaded_db.flush()  # Flush to assign ID but don't commit yet

    # Capture the event ID and created_by before commit
    event_id = ops_event.id
    expected_created_by = ops_event.created_by
    assert expected_created_by is not None, "ops_event.created_by should not be None before commit"

    loaded_db.commit()

    # Re-query the event from the database instead of refreshing
    # Refresh might have issues with the session state
    ops_event = loaded_db.query(OpsEvent).filter(OpsEvent.id == event_id).one()

    # Verify created_by is set in the re-queried event
    assert (
        ops_event.created_by is not None
    ), f"ops_event.created_by should not be None after commit, expected {expected_created_by}"

    # Re-fetch users to ensure they're in the session before calling the trigger
    # This is necessary because the trigger uses session.get() which relies on the identity map
    loaded_db.query(User).filter(User.id.in_([503, 521, 99999])).all()

    # Trigger history creation
    agreement_history_trigger(ops_event, loaded_db)
    loaded_db.commit()

    # Verify history was created with "Unknown User"
    history_items = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )

    assert len(history_items) == 1
    history_item = history_items[0]

    assert history_item.history_type == AgreementHistoryType.PROCUREMENT_TRACKER_STEP_UPDATED
    assert history_item.history_title == "Pre-Award Approved & Requisition Started"
    assert history_item.agreement_id == tracker.agreement_id
    assert "Unknown User" in history_item.history_message
    assert (
        history_item.history_message
        == "Director User approved this agreement for pre-award as requested by Unknown User. "
        "Next, the Budget Team will submit the requisition and then the COR will be notified to upload the "
        "Final Consensus Memo to the HHS Consolidated Acquisition Solution (HCAS)."
    )


def test_agreement_history_nofo_number_and_funding_period_changes(loaded_db, app_ctx):
    # clean up existing AgreementHistory entries before this test
    loaded_db.query(AgreementHistory).delete()
    loaded_db.flush()

    next_agreement_history_ops_event = loaded_db.get(OpsEvent, 76)
    agreement_history_trigger(next_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )

    assert len(agreement_history_list) == 2

    nofo_history_item = agreement_history_list[0]
    assert nofo_history_item.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert nofo_history_item.history_title == "Change to NOFO Number"
    assert nofo_history_item.history_message == "Steve Tekell changed the NOFO Number from None to NOFO-2026-01."

    funding_period_history_item = agreement_history_list[1]
    assert funding_period_history_item.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert funding_period_history_item.history_title == "Change to Grant Funding Period"
    assert (
        funding_period_history_item.history_message
        == "Steve Tekell changed the Grant Funding Period from 12 months to 18 months."
    )


def test_agreement_history_aln_numbers_added_and_removed(loaded_db, app_ctx):
    # clean up existing AgreementHistory entries before this test
    loaded_db.query(AgreementHistory).delete()
    loaded_db.flush()

    next_agreement_history_ops_event = loaded_db.get(OpsEvent, 77)
    agreement_history_trigger(next_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )

    assert len(agreement_history_list) == 2

    added_history_item = agreement_history_list[0]
    assert added_history_item.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert added_history_item.history_title == "Change to ALN Numbers"
    assert added_history_item.history_message == "Steve Tekell added ALN Number 93.320 (MIECHV)."

    removed_history_item = agreement_history_list[1]
    assert removed_history_item.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert removed_history_item.history_title == "Change to ALN Numbers"
    assert removed_history_item.history_message == "Steve Tekell removed ALN Number 93.086 (HMRF)."


def test_agreement_history_fpo_and_project_specialist_changes_on_grant(loaded_db, app_ctx):
    # clean up existing AgreementHistory entries before this test
    loaded_db.query(AgreementHistory).delete()
    loaded_db.flush()

    next_agreement_history_ops_event = loaded_db.get(OpsEvent, 78)
    agreement_history_trigger(next_agreement_history_ops_event, loaded_db)

    loaded_db.flush()  # Ensure items are visible to queries
    agreement_history_list = (
        loaded_db.query(AgreementHistory)
        .where(AgreementHistory.ops_event_id == next_agreement_history_ops_event.id)
        .order_by(AgreementHistory.id)
        .all()
    )

    assert len(agreement_history_list) == 2

    fpo_history_item = agreement_history_list[0]
    assert fpo_history_item.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert fpo_history_item.history_title == "Change to FPO"
    assert fpo_history_item.history_message == "Steve Tekell changed the FPO from Chris Fortunato to Dave Director."

    project_specialist_history_item = agreement_history_list[1]
    assert project_specialist_history_item.history_type == AgreementHistoryType.AGREEMENT_UPDATED
    assert project_specialist_history_item.history_title == "Change to Project Specialist"
    assert (
        project_specialist_history_item.history_message
        == "Steve Tekell changed the Project Specialist from TBD to Amy Madigan."
    )


def test_add_history_events_prevents_duplicates_in_same_batch(loaded_db):
    """Test that add_history_events prevents duplicate events in the same batch."""
    event1 = AgreementHistory(
        agreement_id=1,
        agreement_id_record=1,
        ops_event_id=None,  # NULL to avoid FK constraint
        history_title="Test Event",
        history_message="This is a test message",
        timestamp=timestamp,
        history_type=AgreementHistoryType.AGREEMENT_CREATED,
    )

    event2 = AgreementHistory(
        agreement_id=1,
        agreement_id_record=1,
        ops_event_id=None,  # NULL to avoid FK constraint
        history_title="Test Event",
        history_message="This is a test message",
        timestamp=timestamp,
        history_type=AgreementHistoryType.AGREEMENT_CREATED,
    )

    # Get initial count
    initial_count = loaded_db.query(AgreementHistory).filter(AgreementHistory.agreement_id_record == 1).count()

    # Add both events in the same batch
    add_history_events([event1, event2], loaded_db)
    loaded_db.flush()

    # Check that only one was added (duplicate detected)
    final_count = loaded_db.query(AgreementHistory).filter(AgreementHistory.agreement_id_record == 1).count()

    assert final_count == initial_count + 1, "Should only add one event, duplicate should be prevented"


def test_add_history_events_prevents_duplicates_from_database(loaded_db, app_ctx):
    """Test that add_history_events prevents duplicates that already exist in the database."""
    # Add first event
    event1 = AgreementHistory(
        agreement_id=1,
        agreement_id_record=1,
        history_title="Test Event DB",
        history_message="This is a test message for DB dedup",
        timestamp=timestamp,
        history_type=AgreementHistoryType.AGREEMENT_UPDATED,
    )

    add_history_events([event1], loaded_db)
    loaded_db.commit()

    initial_count = loaded_db.query(AgreementHistory).filter(AgreementHistory.agreement_id_record == 1).count()

    # Try to add duplicate
    event2 = AgreementHistory(
        agreement_id=1,
        agreement_id_record=1,
        history_title="Test Event DB",
        history_message="This is a test message for DB dedup",
        timestamp=timestamp,
        history_type=AgreementHistoryType.AGREEMENT_UPDATED,
    )

    add_history_events([event2], loaded_db)
    loaded_db.flush()

    final_count = loaded_db.query(AgreementHistory).filter(AgreementHistory.agreement_id_record == 1).count()

    assert final_count == initial_count, "Should not add duplicate that exists in DB"


def test_add_history_events_allows_different_messages(loaded_db, app_ctx):
    """Test that events with different messages are not considered duplicates."""
    event1 = AgreementHistory(
        agreement_id=1,
        agreement_id_record=1,
        history_title="Test Event",
        history_message="Message 1",
        timestamp=timestamp,
        history_type=AgreementHistoryType.AGREEMENT_UPDATED,
    )

    event2 = AgreementHistory(
        agreement_id=1,
        agreement_id_record=1,
        history_title="Test Event",
        history_message="Message 2",  # Different message
        timestamp=timestamp,
        history_type=AgreementHistoryType.AGREEMENT_UPDATED,
    )

    initial_count = loaded_db.query(AgreementHistory).filter(AgreementHistory.agreement_id_record == 1).count()

    add_history_events([event1, event2], loaded_db)
    loaded_db.flush()

    final_count = loaded_db.query(AgreementHistory).filter(AgreementHistory.agreement_id_record == 1).count()

    assert final_count == initial_count + 2, "Should add both events with different messages"


def test_add_history_events_allows_different_types(loaded_db, app_ctx):
    """Test that events with different types are not considered duplicates."""
    event1 = AgreementHistory(
        agreement_id=1,
        agreement_id_record=1,
        history_title="Test Event",
        history_message="Same message",
        timestamp=timestamp,
        history_type=AgreementHistoryType.AGREEMENT_CREATED,  # Different type
    )

    event2 = AgreementHistory(
        agreement_id=1,
        agreement_id_record=1,
        history_title="Test Event",
        history_message="Same message",
        timestamp=timestamp,
        history_type=AgreementHistoryType.AGREEMENT_UPDATED,  # Different type
    )

    initial_count = loaded_db.query(AgreementHistory).filter(AgreementHistory.agreement_id_record == 1).count()

    add_history_events([event1, event2], loaded_db)
    loaded_db.flush()

    final_count = loaded_db.query(AgreementHistory).filter(AgreementHistory.agreement_id_record == 1).count()

    assert final_count == initial_count + 2, "Should add both events with different types"


def test_add_history_events_allows_events_outside_time_window(loaded_db, app_ctx):
    """Test that events outside the 1-minute time window are not considered duplicates."""
    base_time = datetime.utcnow()
    timestamp1 = base_time.strftime("%Y-%m-%dT%H:%M:%S.%fZ")
    # Event 2 minutes later (outside 1-minute window)
    timestamp2 = (base_time + timedelta(minutes=2)).strftime("%Y-%m-%dT%H:%M:%S.%fZ")

    event1 = AgreementHistory(
        agreement_id=1,
        agreement_id_record=1,
        history_title="Test Event",
        history_message="Same message",
        timestamp=timestamp1,
        history_type=AgreementHistoryType.AGREEMENT_UPDATED,
    )

    event2 = AgreementHistory(
        agreement_id=1,
        agreement_id_record=1,
        history_title="Test Event",
        history_message="Same message",
        timestamp=timestamp2,
        history_type=AgreementHistoryType.AGREEMENT_UPDATED,
    )

    initial_count = loaded_db.query(AgreementHistory).filter(AgreementHistory.agreement_id_record == 1).count()

    add_history_events([event1, event2], loaded_db)
    loaded_db.flush()

    final_count = loaded_db.query(AgreementHistory).filter(AgreementHistory.agreement_id_record == 1).count()

    assert final_count == initial_count + 2, "Should add both events outside time window"


def test_add_history_events_keeps_matching_entries_from_different_ops_events(loaded_db, app_ctx):
    """Two saves are two entries even when their messages match within a minute (OPS-6674),
    for example an amount changed A->B, back to A, then to B again."""

    event_1 = OpsEvent(event_type=OpsEventType.UPDATE_BLI, event_status=OpsEventStatus.SUCCESS, event_details={})
    event_2 = OpsEvent(event_type=OpsEventType.UPDATE_BLI, event_status=OpsEventStatus.SUCCESS, event_details={})
    loaded_db.add_all([event_1, event_2])
    loaded_db.commit()

    entries = [
        AgreementHistory(
            agreement_id=1,
            agreement_id_record=1,
            ops_event_id=ops_event.id,
            history_title="Change to Amount",
            history_message="Same message",
            timestamp=timestamp,
            history_type=AgreementHistoryType.BUDGET_LINE_ITEM_UPDATED,
        )
        for ops_event in (event_1, event_2)
    ]

    initial_count = loaded_db.query(AgreementHistory).filter(AgreementHistory.agreement_id_record == 1).count()

    add_history_events(entries, loaded_db)
    loaded_db.flush()

    final_count = loaded_db.query(AgreementHistory).filter(AgreementHistory.agreement_id_record == 1).count()
    assert final_count == initial_count + 2, "Each event's entry should be kept"

    loaded_db.rollback()
    loaded_db.delete(loaded_db.get(OpsEvent, event_1.id))
    loaded_db.delete(loaded_db.get(OpsEvent, event_2.id))
    loaded_db.commit()


def test_add_history_events_drops_a_repeat_from_the_same_ops_event(loaded_db, app_ctx):
    """The same event handled twice still writes one entry."""

    ops_event = OpsEvent(event_type=OpsEventType.UPDATE_BLI, event_status=OpsEventStatus.SUCCESS, event_details={})
    loaded_db.add(ops_event)
    loaded_db.commit()

    entries = [
        AgreementHistory(
            agreement_id=1,
            agreement_id_record=1,
            ops_event_id=ops_event.id,
            history_title="Change to Amount",
            history_message="Same message",
            timestamp=timestamp,
            history_type=AgreementHistoryType.BUDGET_LINE_ITEM_UPDATED,
        )
        for _ in range(2)
    ]

    initial_count = loaded_db.query(AgreementHistory).filter(AgreementHistory.agreement_id_record == 1).count()

    add_history_events(entries, loaded_db)
    loaded_db.flush()

    final_count = loaded_db.query(AgreementHistory).filter(AgreementHistory.agreement_id_record == 1).count()
    assert final_count == initial_count + 1, "A repeat from the same event should be dropped"

    loaded_db.rollback()
    loaded_db.delete(loaded_db.get(OpsEvent, ops_event.id))
    loaded_db.commit()


class TestGetProjectDisplayName:
    def test_returns_none_string_when_project_is_none(self):
        assert get_project_display_name(None) == "None"

    def test_returns_title_when_no_short_title(self):
        class FakeProject:
            title = "Child Welfare Research"
            short_title = None

        assert get_project_display_name(FakeProject()) == "Child Welfare Research"

    def test_returns_title_with_short_title(self):
        class FakeProject:
            title = "Child Welfare Research"
            short_title = "CWR"

        assert get_project_display_name(FakeProject()) == "Child Welfare Research (CWR)"

    def test_returns_title_when_short_title_is_empty_string(self):
        class FakeProject:
            title = "Child Welfare Research"
            short_title = ""

        assert get_project_display_name(FakeProject()) == "Child Welfare Research"


class TestGetAlnDisplayName:
    def test_returns_number_with_description_when_known(self):
        assert get_aln_display_name("93.086") == "93.086 (HMRF)"

    def test_returns_bare_number_when_unknown(self):
        assert get_aln_display_name("99.999") == "99.999"


class TestAgreementHistoryAPI:
    def test_get_agreement_history_returns_wrapped_response(self, auth_client, mocker):
        mock_results = [
            AgreementHistory(
                agreement_id=1,
                agreement_id_record=1,
                ops_event_id=1,
                history_title="Agreement Created",
                history_message="Agreement created by Test User.",
                timestamp="2025-01-01T00:00:00.000000Z",
                history_type=AgreementHistoryType.AGREEMENT_CREATED,
            )
        ]
        mock_metadata = {"count": 1, "limit": 10, "offset": 0}
        mocker.patch(
            "ops_api.ops.services.agreement_history.AgreementHistoryService.get",
            return_value=(mock_results, mock_metadata),
        )

        response = auth_client.get("/api/v1/agreements/1/history/")
        assert response.status_code == 200
        assert len(response.json["data"]) == 1
        assert response.json["count"] == 1
        assert response.json["limit"] == 10
        assert response.json["offset"] == 0
        assert response.json["data"][0]["history_title"] == "Agreement Created"

    def test_get_agreement_history_empty_returns_200_not_404(self, auth_client, mocker):
        mocker.patch(
            "ops_api.ops.services.agreement_history.AgreementHistoryService.get",
            return_value=([], {"count": 0, "limit": 10, "offset": 0}),
        )

        response = auth_client.get("/api/v1/agreements/1/history/")
        assert response.status_code == 200
        assert response.json["data"] == []
        assert response.json["count"] == 0

    def test_get_agreement_history_offset_beyond_total(self, auth_client, mocker):
        mocker.patch(
            "ops_api.ops.services.agreement_history.AgreementHistoryService.get",
            return_value=([], {"count": 5, "limit": 10, "offset": 100}),
        )

        response = auth_client.get("/api/v1/agreements/1/history/?limit=10&offset=100")
        assert response.status_code == 200
        assert response.json["data"] == []
        assert response.json["count"] == 5
        assert response.json["offset"] == 100

    def test_get_agreement_history_respects_limit_and_offset_params(self, auth_client, mocker):
        mock_results = [
            AgreementHistory(
                agreement_id=1,
                agreement_id_record=1,
                ops_event_id=2,
                history_title="Agreement Updated",
                history_message="Agreement updated.",
                timestamp="2025-01-02T00:00:00.000000Z",
                history_type=AgreementHistoryType.AGREEMENT_UPDATED,
            )
        ]
        mocker.patch(
            "ops_api.ops.services.agreement_history.AgreementHistoryService.get",
            return_value=(mock_results, {"count": 20, "limit": 5, "offset": 10}),
        )

        response = auth_client.get("/api/v1/agreements/1/history/?limit=5&offset=10")
        assert response.status_code == 200
        assert response.json["count"] == 20
        assert response.json["limit"] == 5
        assert response.json["offset"] == 10
