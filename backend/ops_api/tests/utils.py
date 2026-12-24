import datetime

from flask import url_for
from sqlalchemy import select, text

from models import (
    AgreementMod,
    AgreementReason,
    AgreementType,
    AwardType,
    ContractAgreement,
    ContractBudgetLineItem,
    ContractModificationEdit,
    ContractType,
    DefaultProcurementTracker,
    DefaultProcurementTrackerStep,
    ProcurementAction,
    ProcurementActionStatus,
    ProcurementTracker,
    ProcurementTrackerStatus,
    ProcurementTrackerStepStatus,
    ProcurementTrackerStepType,
    ServicesComponent,
    User,
)

SYSTEM_OWNER_USER_ID = 503
BASIC_USER_ID = 521


def cleanup_award_history(loaded_db, agreement, vendor=None):
    """Delete committed award-history data for an agreement in FK-safe order.

    Trackers reference procurement actions; actions reference agreement mods, so
    they must be removed in that order. Deleting a tracker cascades its steps.
    """
    loaded_db.rollback()
    for tracker in loaded_db.scalars(
        select(ProcurementTracker).where(ProcurementTracker.agreement_id == agreement.id)
    ).all():
        loaded_db.delete(tracker)
    loaded_db.flush()
    for action in loaded_db.scalars(
        select(ProcurementAction).where(ProcurementAction.agreement_id == agreement.id)
    ).all():
        loaded_db.delete(action)
    loaded_db.flush()
    # A mod's edits go first: deleting the mod would SET NULL them into the pending-only unique
    # indexes, which a mod that batched several requests (OPS-6513) can violate.
    for edit in loaded_db.scalars(
        select(ContractModificationEdit).where(ContractModificationEdit.agreement_id == agreement.id)
    ).all():
        loaded_db.delete(edit)
    loaded_db.flush()
    for mod in loaded_db.scalars(select(AgreementMod).where(AgreementMod.agreement_id == agreement.id)).all():
        loaded_db.delete(mod)
    loaded_db.delete(agreement)
    if vendor is not None:
        loaded_db.delete(vendor)
    loaded_db.commit()


def make_awarded_tracker(
    loaded_db,
    agreement_id,
    action_id,
    *,
    vendor=None,
    award_amount=None,
    award_date=None,
    requisition_number=None,
    requisition_approved_date=None,
    tracker_status=ProcurementTrackerStatus.COMPLETED,
    award_step_status=ProcurementTrackerStepStatus.COMPLETED,
    award_approval_status="APPROVED",
    award_approval_responded_date=None,
    award_modification_number=None,
    award_purchase_order_number=None,
    award_task_order_number=None,
):
    """Create a tracker linked to a procurement action, with AWARD + PRE_AWARD steps.

    Defaults to a COMPLETED tracker whose AWARD step has been Budget-Team-approved —
    the state the award-history tab surfaces. Override ``tracker_status`` /
    ``award_step_status`` / ``award_approval_status`` to exercise the gating (e.g. an
    in-progress tracker whose award is already approved, or a tracker whose award has
    not yet been approved).

    ``award_approval_responded_date`` is server-set in production (never client-supplied
    -- see ``procurement_tracker_steps.py``) to the real date the Budget Team approved;
    pass it explicitly to test a tracker approved on a different date than its
    ``award_date``/``date_awarded_obligated`` (OPS-6489 follow-up).

    The ``award_modification_number`` / ``award_purchase_order_number`` /
    ``award_task_order_number`` kwargs are the step-6 fields (OPS-5892); they default to
    None, i.e. a step saved before those fields existed.
    """
    tracker = DefaultProcurementTracker(
        agreement_id=agreement_id,
        status=tracker_status,
        procurement_action=action_id,
        active_step_number=6,
    )
    loaded_db.add(tracker)
    loaded_db.flush()

    pre_award_step = DefaultProcurementTrackerStep(
        procurement_tracker=tracker,
        step_number=5,
        step_type=ProcurementTrackerStepType.PRE_AWARD,
        status=ProcurementTrackerStepStatus.COMPLETED,
        pre_award_requisition_number=requisition_number,
        pre_award_requisition_approved_date=requisition_approved_date,
    )
    award_step = DefaultProcurementTrackerStep(
        procurement_tracker=tracker,
        step_number=6,
        step_type=ProcurementTrackerStepType.AWARD,
        status=award_step_status,
        award_approval_status=award_approval_status,
        award_approval_responded_date=award_approval_responded_date,
        award_vendor_id=vendor.id if vendor else None,
        award_amount=award_amount,
        award_date=award_date,
        award_modification_number=award_modification_number,
        award_purchase_order_number=award_purchase_order_number,
        award_task_order_number=award_task_order_number,
    )
    loaded_db.add_all([pre_award_step, award_step])
    loaded_db.flush()
    return tracker


def de_obligation_url(bli_id):
    return url_for("api.budget-line-item-de-obligation", id=bli_id)


def submit_de_obligation(client, bli_id, requested_amount, **kwargs):
    """POST a de-obligation request on an Obligated budget line (OPS-6488)."""
    body = {} if requested_amount is None else {"requested_amount": str(requested_amount)}
    return client.post(de_obligation_url(bli_id), json=body, **kwargs)


def de_obligation_bundle_url():
    return url_for("api.budget-line-item-de-obligation-bundle")


def submit_de_obligation_bundle(client, items, **kwargs):
    """POST multiple de-obligation requests atomically (OPS-6552).

    ``items`` is a list of ``{"id": <bli_id>, "requested_amount": <float|None>}`` (and
    optionally ``line_description``).
    """
    return client.post(de_obligation_bundle_url(), json={"de_obligations": items}, **kwargs)


def submit_contract_modification(client, agreement_id, **body):
    """POST the agreement's pending edits (plus any selected budget lines) for review."""
    return client.post(url_for("api.agreements-contract-modifications", id=agreement_id), json=body)


def review_contract_modification(client, request_id, action="APPROVE", **body):
    """PATCH a Division Director's APPROVE/DECLINE decision on a contract modification request."""
    return client.patch(
        url_for("api.contract-modification-requests-item", id=request_id), json={"action": action, **body}
    )


def make_contract_agreement(loaded_db, test_project, *, awarded: bool, name_suffix: str):
    """A minimal Awarded (or not) ContractAgreement for de-obligation/contract-modification
    tests. ``awarded=True`` adds a bare AWARDED ProcurementAction (no tracker) -- just
    enough for ``Agreement.is_awarded``, not enough to appear on the Award & Modifications
    tab (see ``make_awarded_tracker`` above for that)."""
    agreement = ContractAgreement(
        name=f"De-obligation Test Agreement {name_suffix}",
        contract_number=f"CTDEOB{name_suffix}",
        contract_type=ContractType.FIRM_FIXED_PRICE,
        agreement_type=AgreementType.CONTRACT,
        project_id=test_project.id,
        product_service_code_id=2,
        description="Agreement for the OPS-6488/OPS-6489 de-obligation tests",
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


def make_contract_bli(loaded_db, agreement, test_can, status, amount=500000.00, sc_number=1):
    """A ContractBudgetLineItem (and its own ServicesComponent) for de-obligation tests.

    ``sc_number`` defaults to 1; pass a distinct value for a second budget line on the
    same agreement -- ServicesComponent has a unique (agreement_id, number) constraint.
    """
    sc = ServicesComponent(agreement_id=agreement.id, number=sc_number, optional=False)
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


def delete_mods_and_procurement_records(loaded_db, agreement_id):
    """Delete an agreement's mods with their procurement actions and trackers (OPS-6513), in FK order."""
    params = {"id": agreement_id}
    loaded_db.execute(text("UPDATE budget_line_item SET procurement_action_id = NULL WHERE agreement_id = :id"), params)
    trackers = "(SELECT id FROM procurement_tracker WHERE agreement_id = :id)"
    loaded_db.execute(text(f"DELETE FROM procurement_tracker_step WHERE procurement_tracker_id IN {trackers}"), params)
    loaded_db.execute(text(f"DELETE FROM default_procurement_tracker WHERE id IN {trackers}"), params)
    loaded_db.execute(text("DELETE FROM procurement_tracker WHERE agreement_id = :id"), params)
    loaded_db.execute(text("DELETE FROM procurement_action WHERE agreement_id = :id"), params)
    # A mod that other requests joined (OPS-6513) can hold two rows for one budget line field;
    # deleting it would SET NULL both into the pending-only unique index, so drop them first.
    loaded_db.execute(
        text(
            "DELETE FROM contract_modification_edit WHERE agreement_mod_id IN "
            "(SELECT id FROM agreement_mod WHERE agreement_id = :id)"
        ),
        params,
    )
    loaded_db.execute(text("DELETE FROM agreement_mod WHERE agreement_id = :id"), params)


def cleanup_de_obligation_agreement(loaded_db, agreement_id, bli_id, sc):
    """Delete a ``make_contract_agreement``/``make_contract_bli`` fixture and everything a
    de-obligation/contract-modification test may have created on top of it."""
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


def remove_keys(d: dict, keys: list[str]):
    """
    Recursively remove keys from a dictionary.
    """
    if isinstance(d, dict):
        for key in keys:
            d.pop(key, None)
        for value in d.values():
            remove_keys(value, keys)
    elif isinstance(d, list):
        for item in d:
            remove_keys(item, keys)


class DummyContextManager:
    def __init__(self):
        self.metadata = {}

    def __enter__(self):
        return self

    def __exit__(self):
        print("No Op")
