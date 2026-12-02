"""
Shared procurement workflow logic.

Provides the domain operations for creating and linking ProcurementAction,
ProcurementTracker, and BudgetLineItem records when budget lines transition
to IN_EXECUTION status.

Used by:
- data_tools backfill script
- data_tools spreadsheet ingest
- ops_api event handler
"""

from datetime import date
from typing import TYPE_CHECKING, Optional

from loguru import logger
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from models.agreements import AgreementMod, ModType
from models.budget_line_items import BudgetLineItem, BudgetLineItemStatus
from models.events import OpsEvent, OpsEventStatus, OpsEventType
from models.procurement_action import AwardType, ProcurementAction, ProcurementActionStatus
from models.procurement_tracker import (
    DefaultProcurementTracker,
    ProcurementTracker,
    ProcurementTrackerStatus,
    ProcurementTrackerStepStatus,
    ProcurementTrackerStepType,
)

if TYPE_CHECKING:
    from models.agreements import Agreement

__all__ = [
    "AWARD_APPROVED_STATUS",
    "has_obligated_blis",
    "get_earliest_obligated_fiscal_year",
    "get_earliest_obligated_date_needed",
    "link_blis_to_action",
    "get_or_create_procurement_records_for_new_award",
    "get_or_create_procurement_records_for_modification",
    "create_procurement_records_for_contract_mod",
    "skipped_step_types_for_mod",
    "active_contract_mod",
    "contract_mod_award_unapproved",
    "contract_mod_is_frozen",
    "other_procurement_cycle_active",
    "join_contract_mod",
]

# The AWARD step's award_approval_status value that marks a Budget Team award
# approval. Stored as a free-form String(20) column, so the literal is the contract —
# shared with ops_api's AgreementAwardHistoryService and ProcurementTrackerStepService.
AWARD_APPROVED_STATUS = "APPROVED"


# ---------------------------------------------------------------------------
# Query helpers
# ---------------------------------------------------------------------------


def has_obligated_blis(session: Session, agreement_id: int) -> bool:
    """Check if an agreement has any OBLIGATED budget line items."""
    return (
        session.execute(
            select(BudgetLineItem.id)
            .where(BudgetLineItem.agreement_id == agreement_id)
            .where(BudgetLineItem.status == BudgetLineItemStatus.OBLIGATED)
            .limit(1)
        ).scalar_one_or_none()
        is not None
    )


def get_earliest_obligated_fiscal_year(session: Session, agreement_id: int) -> Optional[int]:
    """Get the earliest fiscal year among OBLIGATED BLIs for an agreement."""
    result = session.execute(
        select(func.min(BudgetLineItem.fiscal_year))
        .where(BudgetLineItem.agreement_id == agreement_id)
        .where(BudgetLineItem.status == BudgetLineItemStatus.OBLIGATED)
    ).scalar_one_or_none()

    return int(result) if result is not None else None


def get_earliest_obligated_date_needed(session: Session, agreement_id: int) -> Optional[date]:
    """Get the earliest date_needed among OBLIGATED BLIs for an agreement."""
    return session.execute(
        select(func.min(BudgetLineItem.date_needed))
        .where(BudgetLineItem.agreement_id == agreement_id)
        .where(BudgetLineItem.status == BudgetLineItemStatus.OBLIGATED)
    ).scalar_one_or_none()


# ---------------------------------------------------------------------------
# BLI linking
# ---------------------------------------------------------------------------


def link_blis_to_action(
    session: Session,
    agreement: "Agreement",
    procurement_action: ProcurementAction,
    bli_status: BudgetLineItemStatus,
    fiscal_year: Optional[int] = None,
) -> int:
    """
    Link unlinked BLIs of the given status to a ProcurementAction.
    Optionally filter by fiscal year. Returns count of newly linked BLIs.
    """
    query = (
        select(BudgetLineItem)
        .where(BudgetLineItem.agreement_id == agreement.id)
        .where(BudgetLineItem.status == bli_status)
        .where(BudgetLineItem.procurement_action_id.is_(None))
    )

    if fiscal_year is not None:
        query = query.where(BudgetLineItem.fiscal_year == fiscal_year)

    unlinked_blis = session.execute(query).scalars().all()

    linked_count = 0
    for bli in unlinked_blis:
        bli.procurement_action_id = procurement_action.id
        linked_count += 1

    if linked_count:
        fy_msg = f" (FY {fiscal_year})" if fiscal_year else ""
        logger.info(
            f"Linked {linked_count} {bli_status.name} BLI(s){fy_msg} to "
            f"ProcurementAction {procurement_action.id} ({procurement_action.award_type.name}) "
            f"for Agreement {agreement.id} ('{agreement.name}')"
        )

    return linked_count


# ---------------------------------------------------------------------------
# Attribute syncing
# ---------------------------------------------------------------------------


_TERMINAL_ACTION_STATUSES = frozenset(
    {
        ProcurementActionStatus.AWARDED,
        ProcurementActionStatus.CERTIFIED,
        ProcurementActionStatus.CANCELLED,
    }
)


def _sync_procurement_shop(action: ProcurementAction, agreement: "Agreement") -> None:
    """Sync procurement_shop_id from agreement.awarding_entity_id if they diverged.

    Skips the sync when the action is in a terminal status (AWARDED, CERTIFIED,
    CANCELLED) — completed actions should retain their original shop.
    """
    if action.status in _TERMINAL_ACTION_STATUSES:
        return

    if action.procurement_shop_id != agreement.awarding_entity_id and agreement.awarding_entity_id is not None:
        old_shop_id = action.procurement_shop_id
        action.procurement_shop_id = agreement.awarding_entity_id
        logger.info(
            f"Updated ProcurementAction {action.id} procurement_shop_id "
            f"from {old_shop_id} to {agreement.awarding_entity_id} "
            f"for Agreement {agreement.id} ('{agreement.name}')"
        )


# ---------------------------------------------------------------------------
# OpsEvent creation
# ---------------------------------------------------------------------------


def _create_action_event(
    session: Session,
    action: ProcurementAction,
    created_by: Optional[int] = None,
    source: Optional[str] = None,
) -> None:
    """Create a CREATE_PROCUREMENT_ACTION OpsEvent."""
    event_details = {
        "agreement_id": action.agreement_id,
        "action_id": action.id,
        "status": action.status.name,
        "award_type": action.award_type.name,
    }
    if source:
        event_details["message"] = f"{source}: created {action.award_type.name} action"

    session.add(
        OpsEvent(
            event_type=OpsEventType.CREATE_PROCUREMENT_ACTION,
            event_status=OpsEventStatus.SUCCESS,
            created_by=created_by,
            event_details=event_details,
        )
    )


def _create_tracker_event(
    session: Session,
    tracker: DefaultProcurementTracker,
    created_by: Optional[int] = None,
    source: Optional[str] = None,
    award_type_label: Optional[str] = None,
) -> None:
    """Create a CREATE_PROCUREMENT_TRACKER OpsEvent."""
    event_details = {
        "agreement_id": tracker.agreement_id,
        "tracker_id": tracker.id,
        "procurement_action_id": tracker.procurement_action,
        "status": tracker.status.name,
        "active_step_number": tracker.active_step_number,
    }
    if source:
        type_str = f" {award_type_label}" if award_type_label else ""
        event_details["message"] = f"{source}: created{type_str} tracker for agreement {tracker.agreement_id}"

    session.add(
        OpsEvent(
            event_type=OpsEventType.CREATE_PROCUREMENT_TRACKER,
            event_status=OpsEventStatus.SUCCESS,
            created_by=created_by,
            event_details=event_details,
        )
    )


# ---------------------------------------------------------------------------
# High-level workflow operations
# ---------------------------------------------------------------------------


def get_or_create_procurement_records_for_new_award(
    session: Session,
    agreement: "Agreement",
    created_by: Optional[int] = None,
    action_status: ProcurementActionStatus = ProcurementActionStatus.PLANNED,
    tracker_status: ProcurementTrackerStatus = ProcurementTrackerStatus.ACTIVE,
    date_awarded_obligated: Optional[date] = None,
    source: Optional[str] = None,
    include_terminal: bool = False,
    promote_on_order_flip: bool = True,
) -> tuple[ProcurementAction, DefaultProcurementTracker, bool, bool]:
    """
    Get or create a NEW_AWARD ProcurementAction and tracker for the agreement.
    Syncs procurement_shop_id. Creates audit OpsEvents for new records.

    Pass ``include_terminal=True`` to match actions/trackers in terminal statuses
    (e.g. for backfill of historical data).

    Pass ``promote_on_order_flip=False`` to disable promoting an existing
    not-yet-AWARDED action/tracker (and splitting its unobligated BLIs to a
    MODIFICATION action) when ``action_status=AWARDED`` is passed for an action that
    already exists. That promotion exists specifically to resolve the "order flip" case
    (an OBLIGATED BLI processed after an earlier IN_EXECUTION BLI already created a
    PLANNED action) — callers passing AWARDED for a different reason, against an
    existing action, should opt out so it isn't triggered implicitly.

    Returns (action, tracker, action_created, tracker_created).
    """
    action, action_created = ProcurementAction.get_or_create_for_agreement(
        session,
        agreement,
        award_type=AwardType.NEW_AWARD,
        status=action_status,
        date_awarded_obligated=date_awarded_obligated,
        created_by=created_by,
        include_terminal=include_terminal,
    )

    if action_created:
        _create_action_event(session, action, created_by=created_by, source=source)
    else:
        _sync_procurement_shop(action, agreement)

        # Promote an existing, not-yet-AWARDED action when this call represents an
        # OBLIGATED BLI arriving after an earlier IN_EXECUTION BLI already created a
        # PLANNED action for the same agreement — otherwise the action is stuck at
        # PLANNED forever, since get_or_create_for_agreement never updates the status
        # of a pre-existing action.
        if (
            promote_on_order_flip
            and action_status == ProcurementActionStatus.AWARDED
            and action.status not in _TERMINAL_ACTION_STATUSES
        ):
            action.status = ProcurementActionStatus.AWARDED
            if date_awarded_obligated is not None and action.date_awarded_obligated is None:
                action.date_awarded_obligated = date_awarded_obligated
            logger.info(
                f"Promoted ProcurementAction {action.id} to AWARDED for Agreement {agreement.id} "
                f"({agreement.name!r}) — a later-processed OBLIGATED BLI resolved an action "
                "that an earlier IN_EXECUTION BLI had already created as PLANNED"
            )
            # The earlier IN_EXECUTION BLI's own has_obligated_blis() check said "not a
            # mod" because no OBLIGATED BLI existed yet at that time — so it landed on
            # this NEW_AWARD action. Now that this action is being promoted to AWARDED,
            # any BLI still on it that isn't OBLIGATED is still in progress and must move
            # to its own MODIFICATION action, so the result matches what processing the
            # same two BLIs in the opposite order would have produced (an AWARDED
            # NEW_AWARD plus a MODIFICATION in process), regardless of import order.
            _split_unobligated_blis_to_modification(session, agreement, action, created_by, source)

    tracker, tracker_created, needs_step_setup = DefaultProcurementTracker.get_or_create_for_action(
        session,
        agreement_id=agreement.id,
        procurement_action_id=action.id,
        status=tracker_status,
        created_by=created_by,
        award_type_label=AwardType.NEW_AWARD.name,
        include_inactive=include_terminal,
    )

    # Set step statuses for adopted/newly-created trackers, and promote an already-linked
    # tracker that is still sitting untouched at step 1 — covering the same already-linked
    # "order flip" case as the action promotion above (an earlier IN_EXECUTION BLI created
    # the tracker before a later-processed OBLIGATED BLI arrives for the same agreement).
    #
    # An already-linked tracker whose active_step_number is already past 1 has real
    # progress behind it: ProcurementTrackerStepService only advances active_step_number
    # (and stamps step_completed_date) when a step is genuinely completed through the app,
    # and activate_first_step() never touches it. mark_completed() unconditionally
    # overwrites every step's status/dates and jumps active_step_number to the end, so it
    # must never run against that real history — only against a tracker this call is
    # itself responsible for completing (new, adopted, or still at its untouched initial
    # state).
    # This must happen *before* the event is created so that the event
    # captures the final active_step_number and step statuses.
    #
    # active_step_number <= 1 alone isn't enough: a user can fill in real step-1 data
    # (notes, completed-by, completed date) without ever advancing past it, since
    # active_step_number only moves on step *completion*. Check the step-1 fields
    # themselves so that in-progress data is never silently overwritten.
    step_1 = tracker.get_step(ProcurementTrackerStepType.ACQUISITION_PLANNING)
    step_1_has_data = step_1 is not None and (
        step_1.acquisition_planning_notes
        or step_1.acquisition_planning_date_completed
        or step_1.acquisition_planning_task_completed_by
    )
    tracker_is_untouched = (
        tracker.active_step_number <= 1 and tracker.status != ProcurementTrackerStatus.COMPLETED and not step_1_has_data
    )
    if tracker_status == ProcurementTrackerStatus.COMPLETED:
        if needs_step_setup or tracker_is_untouched:
            tracker.mark_completed(completed_date=date_awarded_obligated)
            # mark_completed() only flips step statuses/dates — it does not approve
            # the award. The Awards and Modifications tab gates on
            # award_approval_status == AWARD_APPROVED_STATUS, not tracker/step status (see
            # AgreementAwardHistoryService), so a COMPLETED tracker needs its AWARD step
            # explicitly approved or it will silently never appear there.
            award_step = tracker.get_step(ProcurementTrackerStepType.AWARD)
            if award_step and award_step.award_approval_status is None:
                award_step.award_approval_status = AWARD_APPROVED_STATUS
                award_step.award_date = date_awarded_obligated
                award_step.award_vendor_id = getattr(agreement, "vendor_id", None)
    elif needs_step_setup:
        tracker.activate_first_step()

    if tracker_created:
        _create_tracker_event(
            session, tracker, created_by=created_by, source=source, award_type_label=AwardType.NEW_AWARD.name
        )

    return action, tracker, action_created, tracker_created


def _split_unobligated_blis_to_modification(
    session: Session,
    agreement: "Agreement",
    new_award_action: ProcurementAction,
    created_by: Optional[int],
    source: Optional[str],
) -> None:
    """
    Move any BLI still linked to ``new_award_action`` that is not OBLIGATED onto a
    MODIFICATION action/tracker instead.

    Only called when ``new_award_action`` is being promoted to AWARDED (the "order
    flip" case): an earlier IN_EXECUTION BLI linked to this action before any OBLIGATED
    BLI existed for the agreement, so its own has_obligated_blis() check correctly said
    "not a mod" at the time. Without this, that still-in-progress BLI would be stranded
    on a now-AWARDED/COMPLETED NEW_AWARD cycle instead of its own in-process
    MODIFICATION — a different result than if the two BLIs had been processed in the
    opposite order.
    """
    unobligated_blis = (
        session.execute(
            select(BudgetLineItem).where(
                BudgetLineItem.procurement_action_id == new_award_action.id,
                BudgetLineItem.status != BudgetLineItemStatus.OBLIGATED,
            )
        )
        .scalars()
        .all()
    )

    if not unobligated_blis:
        return

    mod_action, _, _, _ = get_or_create_procurement_records_for_modification(
        session, agreement, created_by=created_by, source=source
    )

    for bli in unobligated_blis:
        bli.procurement_action_id = mod_action.id

    logger.info(
        f"Moved {len(unobligated_blis)} non-OBLIGATED BLI(s) from newly-AWARDED "
        f"ProcurementAction {new_award_action.id} to MODIFICATION ProcurementAction "
        f"{mod_action.id} for Agreement {agreement.id} ({agreement.name!r}) — order-flip split"
    )


def get_or_create_procurement_records_for_modification(
    session: Session,
    agreement: "Agreement",
    created_by: Optional[int] = None,
    source: Optional[str] = None,
) -> tuple[ProcurementAction, DefaultProcurementTracker, bool, bool]:
    """
    Get or create a MODIFICATION ProcurementAction and ACTIVE tracker.

    Returns (action, tracker, action_created, tracker_created).
    """
    action, action_created = ProcurementAction.get_or_create_for_agreement(
        session,
        agreement,
        award_type=AwardType.MODIFICATION,
        status=ProcurementActionStatus.PLANNED,
        created_by=created_by,
    )

    if action_created:
        _create_action_event(session, action, created_by=created_by, source=source)
    else:
        _sync_procurement_shop(action, agreement)

    tracker, tracker_created, needs_step_setup = DefaultProcurementTracker.get_or_create_for_action(
        session,
        agreement_id=agreement.id,
        procurement_action_id=action.id,
        status=ProcurementTrackerStatus.ACTIVE,
        created_by=created_by,
        award_type_label=AwardType.MODIFICATION.name,
    )

    # Step setup before event creation so the event captures final state.
    if needs_step_setup:
        tracker.activate_first_step()

    if tracker_created:
        _create_tracker_event(
            session, tracker, created_by=created_by, source=source, award_type_label=AwardType.MODIFICATION.name
        )

    return action, tracker, action_created, tracker_created


# An As-Is mod only moves budget lines from Planned to Executing on the existing award, so it
# skips the solicitation steps (OPS-6513). Every other mod type, including ones added later,
# needs the full tracker.
_AS_IS_SKIPPED_STEP_TYPES = frozenset(
    {
        ProcurementTrackerStepType.PRE_SOLICITATION,
        ProcurementTrackerStepType.SOLICITATION,
        ProcurementTrackerStepType.EVALUATION,
    }
)


def skipped_step_types_for_mod(mod_type: Optional[ModType]) -> frozenset[ProcurementTrackerStepType]:
    """The tracker steps a contract mod of this type doesn't need."""
    return _AS_IS_SKIPPED_STEP_TYPES if mod_type == ModType.AS_IS else frozenset()


def create_procurement_records_for_contract_mod(
    session: Session,
    agreement: "Agreement",
    agreement_mod: AgreementMod,
    budget_line_items: list[BudgetLineItem],
    created_by: Optional[int] = None,
    source: Optional[str] = None,
) -> tuple[ProcurementAction, DefaultProcurementTracker]:
    """
    Create the MODIFICATION ProcurementAction and ACTIVE tracker for a contract mod the
    Division Director just approved, and link the mod's budget lines to the action.

    Only called when the agreement has no active contract mod: an agreement has one contract
    mod in procurement at a time, and a mod approved while one is active joins it instead
    (join_contract_mod). Always creates new records, unlike
    get_or_create_procurement_records_for_modification, which data_tools uses.

    Returns (action, tracker).
    """
    action = ProcurementAction(
        agreement_id=agreement.id,
        agreement_mod_id=agreement_mod.id,
        award_type=AwardType.MODIFICATION,
        status=ProcurementActionStatus.PLANNED,
        procurement_shop_id=agreement.awarding_entity_id,
        created_by=created_by,
    )
    session.add(action)
    session.flush()
    _create_action_event(session, action, created_by=created_by, source=source)

    for budget_line_item in budget_line_items:
        budget_line_item.procurement_action_id = action.id

    tracker = DefaultProcurementTracker.create_with_steps(
        agreement_id=agreement.id,
        skipped_step_types=skipped_step_types_for_mod(agreement_mod.mod_type),
        procurement_action=action.id,
        status=ProcurementTrackerStatus.ACTIVE,
        created_by=created_by,
    )
    session.add(tracker)
    session.flush()
    _create_tracker_event(
        session, tracker, created_by=created_by, source=source, award_type_label=AwardType.MODIFICATION.name
    )
    logger.info(
        f"Created MODIFICATION ProcurementAction {action.id} and tracker {tracker.id} for "
        f"AgreementMod {agreement_mod.id} ({agreement_mod.mod_type.name if agreement_mod.mod_type else None}) "
        f"on Agreement {agreement.id}, linking {len(budget_line_items)} budget line(s)"
    )
    return action, tracker


def active_contract_mod(agreement: "Agreement") -> Optional[tuple[ProcurementAction, ProcurementTracker]]:
    """The agreement's contract mod in procurement: its MODIFICATION action and ACTIVE tracker.

    An agreement has at most one (OPS-6513): a mod approved while one is active joins it. Uses
    the loaded relationships, so it adds no query where those are eager-loaded. Returns None when
    there is none.
    """
    actions = {
        action.id: action
        for action in agreement.procurement_actions
        if action.award_type == AwardType.MODIFICATION and action.agreement_mod_id is not None
    }
    active = [
        tracker
        for tracker in agreement.procurement_trackers
        if tracker.status == ProcurementTrackerStatus.ACTIVE and tracker.procurement_action in actions
    ]
    if not active:
        return None
    if len(active) > 1:
        logger.warning(
            f"Agreement {agreement.id} has {len(active)} active contract mod trackers; using the newest"
        )
    tracker = max(active, key=lambda t: (t.created_on or date.min, t.id or 0))
    return actions[tracker.procurement_action], tracker


def contract_mod_is_frozen(tracker: ProcurementTracker) -> bool:
    """Whether the active contract mod no longer takes new requests: once its Pre-Award approval
    is requested (and not declined) or its Pre-Award step is completed.

    Pre-Award approval signs off on a fixed scope: the Division Director approves these lines and
    amounts, then the Budget Team requisitions that total. Work added after that would be awarded
    and obligated without either covering it, so it waits for the next mod (OPS-6513).
    """
    pre_award = tracker.get_step(ProcurementTrackerStepType.PRE_AWARD)
    if pre_award is None:
        return False
    if pre_award.status == ProcurementTrackerStepStatus.COMPLETED:
        return True
    return bool(pre_award.pre_award_approval_requested) and pre_award.pre_award_approval_status != "DECLINED"


def contract_mod_award_unapproved(agreement: "Agreement") -> bool:
    """Whether one of the agreement's contract mods is waiting on its award approval (OPS-6513): its
    award was requested, or its tracker completed, without the Budget Team approving it.

    A new contract mod can't start until then. Its tracker would become the newest one, and the
    award pages act on the newest tracker, so the earlier mod's award could no longer be approved.
    Uses the loaded relationships.
    """
    mod_action_ids = {
        action.id
        for action in agreement.procurement_actions
        if action.award_type == AwardType.MODIFICATION and action.agreement_mod_id is not None
    }
    for tracker in agreement.procurement_trackers:
        if tracker.procurement_action not in mod_action_ids or tracker.status == ProcurementTrackerStatus.INACTIVE:
            continue
        award_step = tracker.get_step(ProcurementTrackerStepType.AWARD)
        if getattr(award_step, "award_approval_status", None) == AWARD_APPROVED_STATUS:
            continue
        if tracker.status == ProcurementTrackerStatus.COMPLETED or getattr(award_step, "award_approval_requested", False):
            return True
    return False


def other_procurement_cycle_active(agreement: "Agreement") -> bool:
    """Whether the agreement has an ACTIVE procurement tracker that isn't a contract mod's (OPS-6513):
    the initial award's, before its last step is completed, or a modification cycle from the data
    import (a MODIFICATION action with no AgreementMod).

    A new contract mod can't start until that tracker is complete. Its tracker would become the
    newest one, and the Procurement Tracker tab and the approval pages act on the newest tracker, so
    the older cycle's remaining steps, and the obligation of its budget lines, could no longer be
    done. Uses the loaded relationships.
    """
    contract_mod_action_ids = {
        action.id
        for action in agreement.procurement_actions
        if action.award_type == AwardType.MODIFICATION and action.agreement_mod_id is not None
    }
    return any(
        tracker.status == ProcurementTrackerStatus.ACTIVE and tracker.procurement_action not in contract_mod_action_ids
        for tracker in agreement.procurement_trackers
    )


def join_contract_mod(
    session: Session,
    action: ProcurementAction,
    tracker: ProcurementTracker,
    agreement_mod: AgreementMod,
    budget_line_items: list[BudgetLineItem],
    new_mod_type: Optional[ModType],
) -> None:
    """Add a newly approved contract modification's budget lines to the active contract mod, and
    bring back the tracker steps its new type needs (OPS-6513).

    The lines are linked to the mod's procurement action, so its locks and award cover them. When
    the type changes (an As-Is mod taking on admin or Modified LOE work), the steps the old type
    skipped come back. Does not commit.
    """
    for budget_line_item in budget_line_items:
        budget_line_item.procurement_action_id = action.id

    old_mod_type = agreement_mod.mod_type
    if new_mod_type != old_mod_type:
        agreement_mod.mod_type = new_mod_type
        tracker.unskip_steps(skipped_step_types_for_mod(old_mod_type) - skipped_step_types_for_mod(new_mod_type))
    session.flush()
    logger.info(
        f"Joined {len(budget_line_items)} budget line(s) to contract mod AgreementMod {agreement_mod.id} "
        f"(action {action.id}, tracker {tracker.id}); type {old_mod_type} -> {new_mod_type}"
    )
