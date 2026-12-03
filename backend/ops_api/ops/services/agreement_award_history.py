"""Service for the Award & Modification History tab.

Aggregates award/modification data for a single Contract or AA agreement into a
flat list of records, one per procurement action whose award has been approved by
the Budget Team (initial award plus each approved modification). A cycle appears as
soon as the Budget Team approves its award — the COR need not have completed the
final (AWARD) step, and the tracker need not be COMPLETED. Data is stitched together
from four models:

- ``ProcurementAction`` — one row per award/mod cycle (award/contract totals, award date).
- ``ProcurementTracker`` / ``DefaultProcurementTrackerStep`` — the AWARD step carries
  vendor + award amount/date, plus the per-cycle Modification # / Purchase Order # /
  Task Order # the COR entered at step 6 (OPS-5892); the PRE_AWARD step carries
  requisition number/approval date.
- ``AgreementMod`` — modification number (null for the initial award).
- ``ContractAgreement`` / ``AaAgreement`` — agreement-level ``po_number`` /
  ``task_order_number`` / ``contract_number`` (single value repeated across every row).

Where the AWARD step and the agreement/mod both carry a value (Modification #, PO #,
Task Order #), the step wins — see ``_prefer_step_value``.

Pending modification records (OPS-6489 follow-up)
---------------------------------------------------
A modification approved through ``ContractModificationRequestService._approve()`` only ever
sets ``ContractModificationRequest.agreement_mod_id`` — it never creates or links a
``ProcurementAction``, for any mod type. So a modification approved this way has no formal
Modification # ("P00002") and would otherwise never appear in this list at all.

For a **de-obligation** modification specifically (OPS-6489's own scope), this service adds a
synthetic "Pending" record once the request is ``APPROVED`` and its ``AgreementMod`` has not
(yet) been picked up by a real ``ProcurementAction`` — see ``_pending_de_obligation_records``.
This is the de-obligation record's only home: the line's details (``BudgetLineItem``) and the
agreement history already show the original/cumulative amounts, but neither is "the
modification record" the issue's AC asks for. The equivalent gap for other mod types (Modified
LOE, Admin, As-Is) is real but out of scope here.

Its "Modification Date" / "Modification Amount" / "Modification #" fields stay null (TBD):
those describe the formal award, which only exists once a mod goes through the Procurement
Tracker (still being developed for de-obligation) and gets a real ``ProcurementAction``. Only
the de-obligation-specific fields AC27 asks for — Original Obligated Amount / Total
De-obligated to Date / Obligated to Date — are populated, from the edit's own snapshot.
"""

from datetime import date
from decimal import Decimal
from typing import NamedTuple, Optional

from flask import current_app
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from models import (
    DEFAULT_AWARD_MODIFICATION_NUMBER,
    Agreement,
    AgreementType,
    ContractModificationRequest,
    ContractModificationRequestStatus,
    ModificationEditType,
    ModType,
    ProcurementAction,
    ProcurementTracker,
    ProcurementTrackerStepType,
)
from models.procurement_workflow import AWARD_APPROVED_STATUS
from models.utils.fiscal_year import date_to_fiscal_year
from ops_api.ops.services.ops_service import ResourceNotFoundError, ValidationError

# Agreement types that expose po_number / task_order_number / contract_number and
# are in scope for this tab. Reading those attributes on any other subtype raises
# AttributeError, so this check is load-bearing, not just a scoping nicety.
# Mirrored on the frontend by isContractOrAaAgreement in helpers/agreement.helpers.js;
# keep both in sync.
_SUPPORTED_AGREEMENT_TYPES = (AgreementType.CONTRACT, AgreementType.AA)


def _to_decimal(value: Optional[object]) -> Decimal:
    """Coerce a ``ContractModificationEdit.old_value``/``new_value`` (JSONB, so a plain
    Python float/int/str on read) to ``Decimal`` -- adding a bare float to a ``Decimal``
    (e.g. a snapshot column, which is ``Numeric``) raises ``TypeError``."""
    if value is None:
        return Decimal("0")
    return Decimal(str(value))


# The accordion title for a synthesized Pending record (OPS-6489 follow-up) -- deliberately not
# FY-prefixed like a real cycle's label; the user asked for exactly this placeholder, nothing
# else. The record's own "Modification #" field is null (TBD), not this label: the record's
# state is "Pending", but that field itself genuinely has no value yet.
PENDING_MODIFICATION_LABEL = "Pending"


def _prefer_step_value(step_value: Optional[str], fallback: Optional[str]) -> Optional[str]:
    """Return the AWARD step's value for a field, falling back when it is empty.

    The step values (OPS-5892) are captured per award cycle by the COR at step 6 and
    approved as-entered by the Budget Team, so they describe *this* award. The fallbacks
    do not: the agreement-level ``po_number`` / ``task_order_number`` columns hold one
    value shared by every cycle, only ever written by the legacy MAPS import, so on an
    imported agreement they can predate the award being displayed.

    Blank/whitespace-only step values count as absent — the columns are free-form
    ``String`` with no NOT NULL or CHECK constraint, and a step saved before OPS-5892
    has them NULL.
    """
    if step_value and step_value.strip():
        return step_value.strip()
    return fallback


def build_fiscal_year_label(action_date: Optional[date], is_modification: bool, mod_number: Optional[str]) -> str:
    """Build the accordion header label for an award/mod cycle.

    Examples: ``"FY 2024 Award"``, ``"FY 2025 Mod 1"``. ``mod_number`` is the
    ``AgreementMod.number`` string, which already reads like ``"Mod 1"``. When the
    cycle has no date the ``"FY {year}"`` prefix is dropped (``"Award"`` /
    ``"Mod 1"``). When a modification has no number, ``"Mod"`` is used on its own.
    """
    if is_modification:
        base = mod_number if mod_number else "Mod"
    else:
        base = "Award"

    if action_date is None:
        return base
    return f"FY {date_to_fiscal_year(action_date)} {base}"


class _AwardHistoryEntry(NamedTuple):
    """A built record paired with its sort key, kept out of the serialized dict."""

    sort_date: Optional[date]
    is_modification: bool
    record: dict


class AgreementAwardHistoryService:
    """Aggregates award/modification history for a Contract or AA agreement."""

    def __init__(self, db_session=None):
        self.db_session = db_session or current_app.db_session

    def get_award_history(self, agreement_id: int) -> list[dict]:
        """Return the flat award/modification history for an agreement.

        Args:
            agreement_id: The agreement ID.

        Returns:
            A list of flat record dicts (see module docstring), ordered oldest-first
            (initial award, then modifications chronologically, then any pending
            de-obligation records interleaved by their own approval date).

        Raises:
            ResourceNotFoundError: The agreement does not exist.
            ValidationError: The agreement is not a Contract or AA agreement.
        """
        agreement = self.db_session.get(Agreement, agreement_id)
        if agreement is None:
            raise ResourceNotFoundError("Agreement", agreement_id)

        if agreement.agreement_type not in _SUPPORTED_AGREEMENT_TYPES:
            raise ValidationError(
                {"agreement_type": ("Award & Modification history is only available for Contract and AA agreements.")}
            )

        # Agreement-level fields resolve directly off the polymorphic instance —
        # SQLAlchemy returns a live ContractAgreement/AaAgreement, so these "just work".
        # They are the same value on every accordion (see Decision 1 in the story).
        # po_number/task_order_number are now only the fallback for a cycle whose AWARD
        # step has no step-6 value of its own (OPS-5892); contract_number has no
        # step-level counterpart and always comes from here.
        po_number = agreement.po_number
        task_order_number = agreement.task_order_number
        contract_number = agreement.contract_number

        # Map each procurement action to the tracker whose award the Budget Team
        # has approved (if any).
        approved_trackers_by_action = self._approved_trackers_by_action(agreement_id)

        actions_by_id: dict[int, ProcurementAction] = {}
        entries: list[_AwardHistoryEntry] = []
        if approved_trackers_by_action:
            actions = self.db_session.scalars(
                select(ProcurementAction)
                .where(
                    ProcurementAction.agreement_id == agreement_id,
                    ProcurementAction.id.in_(approved_trackers_by_action.keys()),
                )
                .options(selectinload(ProcurementAction.agreement_mod))
            ).all()
            actions_by_id = {action.id: action for action in actions}
            entries = [
                self._build_record(
                    action=action,
                    tracker=approved_trackers_by_action[action.id],
                    po_number=po_number,
                    task_order_number=task_order_number,
                    contract_number=contract_number,
                )
                for action in actions
            ]

        entries.extend(self._pending_de_obligation_records(agreement, approved_trackers_by_action, actions_by_id))

        # Oldest-first: initial award, then modifications (and pending de-obligation
        # records) in chronological order. Undated cycles sort to the end; the initial
        # award (not a mod) wins ties.
        entries.sort(key=lambda entry: (entry.sort_date or date.max, entry.is_modification))
        return [entry.record for entry in entries]

    def _approved_trackers_by_action(self, agreement_id: int) -> dict[int, ProcurementTracker]:
        """Return a map of procurement_action_id -> the tracker whose AWARD step the
        Budget Team has approved, for the agreement.

        A cycle is included as soon as its AWARD step's ``award_approval_status`` is
        ``"APPROVED"``; the tracker does NOT need to be COMPLETED (i.e. the COR need not
        have completed the final step). Trackers with no approved AWARD step are skipped.

        If more than one approved tracker ever points at the same action (no DB
        constraint rules this out), the most recently updated tracker is kept, with
        id as a tie-break — deterministic rather than whatever order Postgres happens
        to return.
        """
        trackers = self.db_session.scalars(
            select(ProcurementTracker)
            .where(
                ProcurementTracker.agreement_id == agreement_id,
                ProcurementTracker.procurement_action.isnot(None),
            )
            .order_by(ProcurementTracker.updated_on.desc(), ProcurementTracker.id.desc())
            # So _build_record's vendor lookups don't trigger a query per record.
            .options(ProcurementTracker.steps_with_award_vendor_option())
        ).all()

        by_action: dict[int, ProcurementTracker] = {}
        for tracker in trackers:
            award_step = tracker.get_step(ProcurementTrackerStepType.AWARD)
            # award_approval_status lives on the DefaultProcurementTrackerStep subclass;
            # getattr keeps this safe for any non-default step type.
            if getattr(award_step, "award_approval_status", None) != AWARD_APPROVED_STATUS:
                continue
            by_action.setdefault(tracker.procurement_action, tracker)
        return by_action

    def _tracker_as_of(
        self,
        approved_trackers_by_action: dict[int, ProcurementTracker],
        actions_by_id: dict[int, ProcurementAction],
        as_of: Optional[date],
    ) -> Optional[ProcurementTracker]:
        """The agreement's most recently award-dated approved tracker that existed on or
        before ``as_of``, for a Pending de-obligation record's Requisition # /
        Requisition Approval Date -- a de-obligation modification doesn't create its own
        tracker, but the agreement still has one from its original award or last real
        modification as of when the de-obligation was decided.

        ``as_of`` must be the de-obligation request's own ``reviewed_on`` date, not
        "now": picking the overall-latest tracker at render time let an unrelated, LATER
        modification silently change an already-decided Pending record's requisition info
        after the fact (OPS-6489 follow-up review finding) -- the same drift already fixed
        for this record's money fields via snapshot columns.

        A candidate must ALSO have been actually approved by ``as_of`` -- checked via
        ``award_approval_responded_date``, which the service sets to the real response
        date server-side and never accepts from the client
        (``procurement_tracker_steps.py``). Filtering on ``date_awarded_obligated`` alone
        is not enough: that field is deliberately NOT assumed to be the current date
        (``AwardApprovalObligatedDateRequiredRule``'s own docstring) because it is
        "generally first documented in another system", so a tracker approved AFTER the
        de-obligation but carrying an earlier (and possibly backdated) obligation date
        would otherwise wrongly pass (OPS-6489 follow-up review finding). Undated actions
        are ranked lowest (never preferred over a dated one) rather than excluded, same
        convention as the main record sort.
        """
        candidates: dict[int, ProcurementAction] = {}
        for action_id, action in actions_by_id.items():
            tracker = approved_trackers_by_action.get(action_id)
            if tracker is None:
                continue
            if as_of is not None:
                if action.date_awarded_obligated is not None and action.date_awarded_obligated > as_of:
                    continue
                award_step = tracker.get_step(ProcurementTrackerStepType.AWARD)
                responded_date = getattr(award_step, "award_approval_responded_date", None)
                if responded_date is not None and responded_date > as_of:
                    continue
            candidates[action_id] = action
        if not candidates:
            return None
        latest_action_id = max(
            candidates, key=lambda action_id: candidates[action_id].date_awarded_obligated or date.min
        )
        return approved_trackers_by_action[latest_action_id]

    def _pending_de_obligation_records(
        self,
        agreement: Agreement,
        approved_trackers_by_action: dict[int, ProcurementTracker],
        actions_by_id: dict[int, ProcurementAction],
    ) -> list[_AwardHistoryEntry]:
        """Build a "Pending" record for each approved de-obligation-only
        ``ContractModificationRequest`` whose ``AgreementMod`` hasn't (yet) been picked
        up by a real ``ProcurementAction`` -- see the module docstring."""
        requests = self.db_session.scalars(
            select(ContractModificationRequest)
            .where(
                ContractModificationRequest.agreement_id == agreement.id,
                ContractModificationRequest.status == ContractModificationRequestStatus.APPROVED,
                ContractModificationRequest.agreement_mod_id.isnot(None),
            )
            .options(
                selectinload(ContractModificationRequest.edits),
                # Eager-load the already-classified mod_type below, or it's a lazy (N+1)
                # query per request.
                selectinload(ContractModificationRequest.agreement_mod),
            )
            # The final sort below truncates reviewed_on to a bare date, so two requests
            # approved the same day tie on sort_date; ordering by the full timestamp (and id
            # as a last-resort tiebreak) here makes Python's stable sort put them in approval
            # order instead of whatever order Postgres happens to return with no ORDER BY
            # (PR 6617 review).
            .order_by(ContractModificationRequest.reviewed_on, ContractModificationRequest.id)
        ).all()

        # AgreementMod.mod_type, not a fresh mod_type(request) call: that reads
        # request.edits/budget_line_items live, so a mixed (de-obligation + execute)
        # request that already classified as AS_IS at approval time could get silently
        # reclassified as DE_OBLIGATION later if its executed budget line is deleted
        # afterward (contract_mod_request_budget_lines cascades on that FK) -- the
        # persisted classification from _approve() can't drift like that (PR 6617 review).
        de_obligation_requests = [
            request for request in requests if request.agreement_mod.mod_type == ModType.DE_OBLIGATION
        ]
        if not de_obligation_requests:
            return []

        candidate_mod_ids = {request.agreement_mod_id for request in de_obligation_requests}
        numbered_mod_ids = set(
            self.db_session.scalars(
                select(ProcurementAction.agreement_mod_id).where(
                    ProcurementAction.agreement_mod_id.in_(candidate_mod_ids)
                )
            ).all()
        )
        unnumbered_requests = [
            request for request in de_obligation_requests if request.agreement_mod_id not in numbered_mod_ids
        ]
        if not unnumbered_requests:
            return []

        return [
            self._build_pending_de_obligation_record(
                request,
                agreement,
                self._tracker_as_of(
                    approved_trackers_by_action,
                    actions_by_id,
                    request.reviewed_on.date() if request.reviewed_on else None,
                ),
            )
            for request in unnumbered_requests
        ]

    def _build_pending_de_obligation_record(
        self,
        request: ContractModificationRequest,
        agreement: Agreement,
        tracker: Optional[ProcurementTracker],
    ) -> _AwardHistoryEntry:
        pre_award_step = tracker.get_step(ProcurementTrackerStepType.PRE_AWARD) if tracker else None
        de_obligation_edits = [
            edit for edit in request.edits if edit.modification_type == ModificationEditType.DE_OBLIGATION
        ]

        original_obligated_amount = Decimal("0")
        total_de_obligated_to_date = Decimal("0")
        for edit in de_obligation_edits:
            # Always the submit-time snapshot on the edit itself, never the budget line's
            # current (live) hybrid properties: a later approval on this same line changes
            # those going forward, which would retroactively change what THIS already-decided
            # request's own record shows (OPS-6489 follow-up review finding). The snapshot is
            # the true as-of-this-approval figure regardless of what happens to the line
            # afterward (deleted, or de-obligated again) -- same reasoning as
            # _de_obligations_applied (ops/resources/contract_modification_edits.py).
            original_obligated_amount += (
                edit.budget_line_original_obligated_amount
                if edit.budget_line_original_obligated_amount is not None
                else _to_decimal(edit.old_value)
            )
            total_de_obligated_to_date += (edit.budget_line_total_de_obligated_to_date or Decimal("0")) + _to_decimal(
                edit.new_value
            )
        obligated_to_date = original_obligated_amount - total_de_obligated_to_date
        # The request's own approval date/amount, used only to sort this record among the
        # others (below) -- never displayed as "Modification Date"/"Modification Amount":
        # those fields describe the formal award via the Procurement Tracker, which a
        # de-obligation modification doesn't go through (still being developed), so they stay
        # TBD here rather than showing this approval-time stand-in as if it were that.
        sort_date = request.reviewed_on.date() if request.reviewed_on else None

        record = {
            "fiscal_year_label": PENDING_MODIFICATION_LABEL,
            "is_modification": True,
            "award_date": None,
            "award_amount": None,
            "obligated_to_date": obligated_to_date,
            "original_obligated_amount": original_obligated_amount,
            "total_de_obligated_to_date": total_de_obligated_to_date,
            # request.agreement_total_at_approval is a snapshot taken at approval time
            # (ContractModificationRequestService._approve()); never the live
            # agreement.applied_agreement_total, which keeps changing as later requests are
            # approved, contradicting this record's own (also snapshot-based)
            # original/total-de-obligated amounts (OPS-6489 follow-up review finding). Falls
            # back to the live total only for a request approved before this column existed.
            "contract_total": (
                request.agreement_total_at_approval
                if request.agreement_total_at_approval is not None
                else agreement.applied_agreement_total
            ),
            "contract_number": agreement.contract_number,
            # Null, not PENDING_MODIFICATION_LABEL: the record's own state is "Pending" (the
            # accordion title), but this field genuinely has no value yet, same as any other
            # not-yet-known field -- the frontend's existing NO_DATA ("TBD") fallback applies.
            "modification_number": None,
            "requisition_approval_date": (
                pre_award_step.pre_award_requisition_approved_date if pre_award_step else None
            ),
            "requisition_number": pre_award_step.pre_award_requisition_number if pre_award_step else None,
            "vendor_name": None,
            "vendor_unique_entity_id": None,
            "vendor_type": None,
            "purchase_order_number": agreement.po_number,
            "task_order_number": agreement.task_order_number,
        }
        return _AwardHistoryEntry(sort_date=sort_date, is_modification=True, record=record)

    def _build_record(
        self,
        action: ProcurementAction,
        tracker: ProcurementTracker,
        po_number: Optional[str],
        task_order_number: Optional[str],
        contract_number: Optional[str],
    ) -> _AwardHistoryEntry:
        award_step = tracker.get_step(ProcurementTrackerStepType.AWARD)
        pre_award_step = tracker.get_step(ProcurementTrackerStepType.PRE_AWARD)
        vendor = award_step.award_vendor if award_step else None

        is_modification = action.agreement_mod_id is not None
        mod = action.agreement_mod
        mod_number = mod.number if mod else None
        # A single canonical date drives both the label and the displayed "Award Date"
        # field, so they can't diverge. AgreementMod.mod_date is not used here: it's an
        # independent, nullable field that isn't guaranteed to match the action's own
        # award/obligation date.
        action_date = action.date_awarded_obligated

        # OPS-5892: step 6 captures Modification # / Purchase Order # / Task Order # per
        # award cycle, so those beat the agreement-level (and AgreementMod) fallbacks —
        # see _prefer_step_value. getattr keeps this safe for a non-default step type,
        # matching _approved_trackers_by_action, and for award_step being None.
        step_mod_number = getattr(award_step, "award_modification_number", None)
        step_po_number = getattr(award_step, "award_purchase_order_number", None)
        step_task_order_number = getattr(award_step, "award_task_order_number", None)

        record = {
            # The header stays on AgreementMod.number: it is the prose cycle label
            # ("Mod 1"), whereas the step value is the modification number off the signed
            # award ("P00001"), which does not read as a header. They are allowed to differ.
            "fiscal_year_label": build_fiscal_year_label(action_date, is_modification, mod_number),
            "is_modification": is_modification,
            "award_date": action_date,
            "award_amount": award_step.award_amount if award_step else None,
            "contract_total": action.agreement_total,
            # Non-de-obligation records have no distinct "obligated to date" concept yet;
            # mirror the running contract total so the field is always populated.
            "obligated_to_date": action.agreement_total,
            "original_obligated_amount": None,
            "total_de_obligated_to_date": None,
            "contract_number": contract_number,
            "modification_number": _prefer_step_value(
                step_mod_number,
                mod_number if is_modification else DEFAULT_AWARD_MODIFICATION_NUMBER,
            ),
            "requisition_approval_date": (
                pre_award_step.pre_award_requisition_approved_date if pre_award_step else None
            ),
            "requisition_number": pre_award_step.pre_award_requisition_number if pre_award_step else None,
            "vendor_name": vendor.name if vendor else None,
            "vendor_unique_entity_id": vendor.duns if vendor else None,
            "vendor_type": vendor.vendor_type if vendor else None,
            "purchase_order_number": _prefer_step_value(step_po_number, po_number),
            "task_order_number": _prefer_step_value(step_task_order_number, task_order_number),
            # Internal sort keys, not part of the schema.
            "_sort_date": action_date,
            "_is_modification": is_modification,
        }
        return _AwardHistoryEntry(sort_date=action_date, is_modification=is_modification, record=record)
