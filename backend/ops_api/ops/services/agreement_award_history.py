"""Service for the Award & Modification History tab.

Aggregates award/modification data for a single Contract or AA agreement into a
flat list of records, one per procurement action. The initial award appears as soon as
the Budget Team approves it — the COR need not have completed the final (AWARD) step,
and the tracker need not be COMPLETED. A contract mod appears from the Division
Director's approval, with the edits it batched (OPS-6513); its award fields stay empty
until its award is approved. Data is stitched together from these models:

- ``ProcurementAction`` — one row per award/mod cycle (award/contract totals, award date).
- ``ProcurementTracker`` / ``DefaultProcurementTrackerStep`` — the AWARD step carries
  vendor + award amount/date, plus the per-cycle Modification # / Purchase Order # /
  Task Order # the COR entered at step 6 (OPS-5892); the PRE_AWARD step carries
  requisition number/approval date.
- ``AgreementMod`` — modification number and approval date (null for the initial award).
- ``ContractModificationEdit`` — the edits attached to a contract mod.
- ``ContractAgreement`` / ``AaAgreement`` — agreement-level ``po_number`` /
  ``task_order_number`` / ``contract_number`` (single value repeated across every row).

Where the AWARD step and the agreement/mod both carry a value (Modification #, PO #,
Task Order #), the step wins — see ``_prefer_step_value``.

``original_obligated_amount`` / ``total_de_obligated_to_date`` (OPS-6489) are de-obligation-only:
AC27 requires those two figures stay viewable on "the modification record" for any mod that
de-obligates funds, summed across that mod's own ``DE_OBLIGATION`` edits -- see
``_de_obligation_totals_by_mod``. Every other mod leaves them ``null``.
"""

from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from typing import NamedTuple, Optional

from flask import current_app
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from models import (
    DEFAULT_AWARD_MODIFICATION_NUMBER,
    Agreement,
    AgreementType,
    AwardType,
    BudgetLineItem,
    BudgetLineItemStatus,
    ContractModificationEdit,
    ContractModificationRequest,
    ContractModificationRequestStatus,
    ModificationEditType,
    ProcurementAction,
    ProcurementTracker,
    ProcurementTrackerStepType,
)
from models.procurement_workflow import AWARD_APPROVED_STATUS
from models.utils.fiscal_year import date_to_fiscal_year
from ops_api.ops.schemas.contract_modification_edits import ContractModificationEditSchema
from ops_api.ops.services.ops_service import ResourceNotFoundError, ValidationError
from ops_api.ops.utils.contract_modification_edits_helpers import net_mod_edits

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


def build_fiscal_year_label(action_date: Optional[date], is_modification: bool) -> str:
    """Build the accordion header label for an award/mod cycle.

    Examples: ``"FY 2024 Award"``, ``"FY 2025 Contract Modification (03/01/2025)"``. When the
    cycle has no date the fiscal year and date are dropped (``"Award"`` /
    ``"Contract Modification"``).
    """
    if action_date is None:
        return "Contract Modification" if is_modification else "Award"
    fiscal_year = f"FY {date_to_fiscal_year(action_date)}"
    if is_modification:
        return f"{fiscal_year} Contract Modification ({action_date:%m/%d/%Y})"
    return f"{fiscal_year} Award"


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
            (initial award, then modifications chronologically).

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

        # Map each procurement action to the tracker its history entry comes from.
        trackers_by_action = self._history_trackers_by_action(agreement_id)
        if not trackers_by_action:
            return []

        actions = self.db_session.scalars(
            select(ProcurementAction)
            .where(
                ProcurementAction.agreement_id == agreement_id,
                ProcurementAction.id.in_(trackers_by_action.keys()),
            )
            .options(selectinload(ProcurementAction.agreement_mod))
        ).all()
        agreement_mod_ids = [action.agreement_mod_id for action in actions if action.agreement_mod_id]
        edits_by_mod = self._edits_by_mod(agreement_mod_ids)
        obligated_to_date = self._obligated_to_date_by_action(agreement_id, actions)
        de_obligation_totals_by_mod = self._de_obligation_totals_by_mod(agreement_mod_ids)

        entries = [
            self._build_record(
                action=action,
                tracker=trackers_by_action[action.id],
                po_number=po_number,
                task_order_number=task_order_number,
                contract_number=contract_number,
                edits=edits_by_mod.get(action.agreement_mod_id, []),
                obligated_to_date=obligated_to_date.get(action.id),
                de_obligation_totals=de_obligation_totals_by_mod.get(action.agreement_mod_id),
            )
            for action in actions
        ]

        # Oldest-first: initial award, then modifications in chronological order.
        # Undated cycles sort to the end; the initial award (not a mod) wins ties.
        entries.sort(key=lambda entry: (entry.sort_date or date.max, entry.is_modification))
        return [entry.record for entry in entries]

    def _history_trackers_by_action(self, agreement_id: int) -> dict[int, ProcurementTracker]:
        """Return a map of procurement_action_id -> the tracker its history entry comes from.

        The initial award (and any legacy cycle) is included as soon as its AWARD step's
        ``award_approval_status`` is ``"APPROVED"``; the tracker does NOT need to be COMPLETED
        (i.e. the COR need not have completed the final step). A contract mod is included from
        the Division Director's approval, so its batched edits show while it is in procurement
        (OPS-6513); its award fields stay empty until the award is approved.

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

        contract_mod_action_ids = set(
            self.db_session.scalars(
                select(ProcurementAction.id).where(
                    ProcurementAction.agreement_id == agreement_id,
                    ProcurementAction.award_type == AwardType.MODIFICATION,
                    ProcurementAction.agreement_mod_id.isnot(None),
                )
            ).all()
        )

        by_action: dict[int, ProcurementTracker] = {}
        for tracker in trackers:
            award_step = tracker.get_step(ProcurementTrackerStepType.AWARD)
            # award_approval_status lives on the DefaultProcurementTrackerStep subclass;
            # getattr keeps this safe for any non-default step type.
            award_approved = getattr(award_step, "award_approval_status", None) == AWARD_APPROVED_STATUS
            if not award_approved and tracker.procurement_action not in contract_mod_action_ids:
                continue
            by_action.setdefault(tracker.procurement_action, tracker)
        return by_action

    def _obligated_to_date_by_action(self, agreement_id: int, actions) -> dict[int, Decimal]:
        """Return procurement_action_id -> the total (amount plus fees) obligated on the agreement
        through that award (OPS-6513), for each action whose award has an obligation date.

        Counts every Obligated budget line on the agreement except those a modification awarded after
        this one obligated: a contract mod, or a legacy modification cycle from the data import (a
        MODIFICATION action with no AgreementMod). The initial award's lines aren't always linked to
        its action, so any other Obligated line counts from the initial award on, including one on a
        modification action with no award date (its obligation predates OPS). OBE lines are left out.
        An action not yet awarded has no entry (TBD).

        A de-obligation (OPS-6489) reduces a line's live ``amount`` in place, so a later de-obligation
        on a line this action already counted would otherwise shrink this *earlier* action's total
        retroactively -- the same figure a reviewer already approved would silently change after the
        fact. ``_de_obligation_corrections_by_line`` adds each such delta (with fees) back in for every
        action awarded before that de-obligation was approved, so each action's total stays what it
        was as of its own award.
        """

        def award_order(action):
            # Same order as the history: by award date, the initial award before a modification on the
            # same day, then by id.
            return (action.date_awarded_obligated, action.award_type == AwardType.MODIFICATION, action.id)

        # Modifications whose award has a date: their lines count only from that award on.
        dated_modifications = {
            action.id: action
            for action in self.db_session.scalars(
                select(ProcurementAction).where(
                    ProcurementAction.agreement_id == agreement_id,
                    ProcurementAction.award_type == AwardType.MODIFICATION,
                    ProcurementAction.date_awarded_obligated.isnot(None),
                )
            ).all()
        }
        obligated_lines = self.db_session.scalars(
            select(BudgetLineItem).where(
                BudgetLineItem.agreement_id == agreement_id,
                BudgetLineItem.status == BudgetLineItemStatus.OBLIGATED,
                BudgetLineItem.is_obe.isnot(True),
            )
        ).all()
        corrections_by_line = self._de_obligation_corrections_by_line(agreement_id)

        totals = {}
        for action in actions:
            if action.date_awarded_obligated is None:
                continue
            total = Decimal("0")
            for line in obligated_lines:
                modification = dated_modifications.get(line.procurement_action_id)
                if modification is not None and award_order(modification) > award_order(action):
                    continue
                line_total = line.total
                for approved_on, delta in corrections_by_line.get(line.id, []):
                    if approved_on > action.date_awarded_obligated:
                        line_total += delta
                total += line_total
            totals[action.id] = total.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        return totals

    def _de_obligation_corrections_by_line(self, agreement_id: int) -> dict[int, list[tuple[date, Decimal]]]:
        """Return budget_line_item_id -> a list of (approved_on, amount-plus-fees) corrections,
        one per approved ``DE_OBLIGATION`` edit on that line -- the amount ``_obligated_to_date_by_action``
        must add back to any action awarded before that edit's own approval (see its docstring).

        ``approved_on`` is the approving ``ContractModificationRequest.reviewed_on`` -- the moment
        ``_apply_de_obligation_edits`` actually reduced the line's live ``amount`` -- not the edit's
        own ``requested_on`` (the request's *submit* time, which can predate its approval by however
        long it sat in review). A request can bundle more than one edit, and a line can be
        de-obligated more than once by separate requests over time, so this is keyed by line, not by
        mod -- unlike ``_de_obligation_totals_by_mod``, which only ever needs one mod's own edits.
        """
        requests = self.db_session.scalars(
            select(ContractModificationRequest)
            .where(
                ContractModificationRequest.agreement_id == agreement_id,
                ContractModificationRequest.status == ContractModificationRequestStatus.APPROVED,
            )
            .options(selectinload(ContractModificationRequest.edits))
        ).all()
        corrections: dict[int, list[tuple[date, Decimal]]] = {}
        for request in requests:
            if request.reviewed_on is None:
                continue
            approved_on = request.reviewed_on.date()
            for edit in request.edits:
                if edit.modification_type != ModificationEditType.DE_OBLIGATION or edit.budget_line_item_id is None:
                    continue
                corrections.setdefault(edit.budget_line_item_id, []).append((approved_on, _to_decimal(edit.new_value)))
        # Multiply each raw delta by (1 + fee rate) once per line, not once per edit -- the rate is
        # the same for every de-obligation on a given line.
        if not corrections:
            return corrections
        lines_by_id = self._lines_by_id(agreement_id)
        for line_id, deltas in corrections.items():
            line = lines_by_id.get(line_id)
            fee_rate = self._fee_rate_fraction(line) if line is not None else Decimal("0")
            corrections[line_id] = [(approved_on, delta * (Decimal("1") + fee_rate)) for approved_on, delta in deltas]
        return corrections

    def _lines_by_id(self, agreement_id: int) -> dict[int, BudgetLineItem]:
        """Every budget line on the agreement, keyed by id -- shared by
        ``_de_obligation_corrections_by_line``'s fee-rate lookup so it doesn't query per edit."""
        return {
            line.id: line
            for line in self.db_session.scalars(
                select(BudgetLineItem).where(BudgetLineItem.agreement_id == agreement_id)
            ).all()
        }

    @staticmethod
    def _fee_rate_fraction(line: BudgetLineItem) -> Decimal:
        """The line's fee rate as a fraction (e.g. ``Decimal("0.05")`` for 5%), resolved the same
        way as ``BudgetLineItem.fees`` (a locked-in ``procurement_shop_fee_id`` first, else the
        agreement's current procurement shop fee) but without going through the line's current
        ``amount``. ``fees`` derives the dollar amount from ``amount``, which is exactly what a
        repeated de-obligation (OPS-6489) can reduce to $0 (AC6) -- at that point ``fees`` reads as
        $0 regardless of the real rate, so it can't be divided back out to recover it."""
        if line.procurement_shop_fee_id:
            return (line.procurement_shop_fee.fee or Decimal("0")) / Decimal("100")
        if line.agreement and line.agreement.procurement_shop:
            fee_obj = line.agreement.procurement_shop.current_fee
            return (fee_obj.fee if fee_obj else Decimal("0")) / Decimal("100")
        return Decimal("0")

    def _edits_by_mod(self, agreement_mod_ids: list[int]) -> dict[int, list[dict]]:
        """Return each mod's edits, collapsed to what changed (see ``net_mod_edits``), as the
        edit cards' JSON: From comes from the first row, everything else from the latest."""
        if not agreement_mod_ids:
            return {}
        edits = self.db_session.scalars(
            select(ContractModificationEdit)
            .where(ContractModificationEdit.agreement_mod_id.in_(agreement_mod_ids))
            .options(selectinload(ContractModificationEdit.requested_by))
            .order_by(ContractModificationEdit.requested_on, ContractModificationEdit.id)
        ).all()
        rows_by_mod: dict[int, list] = {}
        for edit in edits:
            rows_by_mod.setdefault(edit.agreement_mod_id, []).append(edit)

        schema = ContractModificationEditSchema()
        result: dict[int, list[dict]] = {}
        for agreement_mod_id, rows in rows_by_mod.items():
            dumped = []
            for first, latest in net_mod_edits(rows):
                edit = schema.dump(latest)
                if first is not latest:
                    first_dump = schema.dump(first)
                    edit["old_value"] = first_dump["old_value"]
                    edit["old_display_name"] = first_dump["old_display_name"]
                dumped.append(edit)
            result[agreement_mod_id] = dumped
        return result

    def _de_obligation_totals_by_mod(self, agreement_mod_ids: list[int]) -> dict[int, tuple[Decimal, Decimal]]:
        """Return agreement_mod_id -> (original_obligated_amount, total_de_obligated_to_date),
        summed across that mod's own ``DE_OBLIGATION`` edits -- the two figures AC27 requires
        stay viewable on "the modification record" (OPS-6489). A mod with no de-obligation
        edits has no entry here (``null`` on the record).

        Always the edit's own submit-time snapshot, never the budget line's current (live)
        hybrid properties: a later approval on the same line changes those going forward, which
        would retroactively change what an earlier, already-decided mod's record shows -- same
        reasoning as ``_de_obligations_applied`` (ops/resources/contract_modification_edits.py).

        A mod can batch more than one approved request against the *same* budget line while it
        stays in procurement (OPS-6513 joins); each approval re-takes its snapshot from the
        line's live state right before applying its own delta, so a later edit's snapshot
        already includes every earlier edit on that line. Summing every edit would double-count
        -- only the latest edit per (mod, budget line) is kept, then summed across distinct
        lines.
        """
        if not agreement_mod_ids:
            return {}
        edits = self.db_session.scalars(
            select(ContractModificationEdit)
            .where(
                ContractModificationEdit.agreement_mod_id.in_(agreement_mod_ids),
                ContractModificationEdit.modification_type == ModificationEditType.DE_OBLIGATION,
            )
            .order_by(ContractModificationEdit.requested_on, ContractModificationEdit.id)
        ).all()
        latest_by_mod_and_line: dict[tuple[int, Optional[int]], ContractModificationEdit] = {}
        for edit in edits:
            latest_by_mod_and_line[(edit.agreement_mod_id, edit.budget_line_item_id)] = edit

        original_by_mod: dict[int, Decimal] = {}
        de_obligated_by_mod: dict[int, Decimal] = {}
        for (mod_id, _budget_line_item_id), edit in latest_by_mod_and_line.items():
            original_by_mod[mod_id] = original_by_mod.get(mod_id, Decimal("0")) + (
                edit.budget_line_original_obligated_amount
                if edit.budget_line_original_obligated_amount is not None
                else _to_decimal(edit.old_value)
            )
            de_obligated_by_mod[mod_id] = (
                de_obligated_by_mod.get(mod_id, Decimal("0"))
                + (edit.budget_line_total_de_obligated_to_date or Decimal("0"))
                + _to_decimal(edit.new_value)
            )
        return {mod_id: (original_by_mod[mod_id], de_obligated_by_mod[mod_id]) for mod_id in original_by_mod}

    def _build_record(
        self,
        action: ProcurementAction,
        tracker: ProcurementTracker,
        po_number: Optional[str],
        task_order_number: Optional[str],
        contract_number: Optional[str],
        edits: list[dict],
        obligated_to_date: Optional[Decimal] = None,
        de_obligation_totals: Optional[tuple[Decimal, Decimal]] = None,
    ) -> _AwardHistoryEntry:
        pre_award_step = tracker.get_step(ProcurementTrackerStepType.PRE_AWARD)
        # A contract mod's entry shows before its award is approved (OPS-6513). Until then its award
        # step only holds the COR's request (or a declined one), so none of it is shown as the mod's.
        award_step = tracker.get_step(ProcurementTrackerStepType.AWARD)
        if getattr(award_step, "award_approval_status", None) != AWARD_APPROVED_STATUS:
            award_step = None
        vendor = award_step.award_vendor if award_step else None

        is_modification = action.agreement_mod_id is not None
        mod = action.agreement_mod
        mod_number = mod.number if mod else None
        # The award/obligation date drives the displayed "Award Date". A contract mod's
        # entry shows from the Division Director's approval (OPS-6513), before it has one,
        # so until then its label and sort order use the approval date (AgreementMod.mod_date).
        action_date = action.date_awarded_obligated
        label_date = action_date or (mod.mod_date if is_modification and mod else None)

        # OPS-5892: step 6 captures Modification # / Purchase Order # / Task Order # per
        # award cycle, so those beat the agreement-level (and AgreementMod) fallbacks —
        # see _prefer_step_value. getattr keeps this safe for a non-default step type,
        # matching _history_trackers_by_action, and for award_step being None.
        step_mod_number = getattr(award_step, "award_modification_number", None)
        step_po_number = getattr(award_step, "award_purchase_order_number", None)
        step_task_order_number = getattr(award_step, "award_task_order_number", None)

        original_obligated_amount, total_de_obligated_to_date = de_obligation_totals or (None, None)

        record = {
            "fiscal_year_label": build_fiscal_year_label(label_date, is_modification),
            # Whether this entry is a contract mod's, not the initial award (OPS-6513).
            "is_modification": is_modification,
            "award_date": action_date,
            "award_amount": award_step.award_amount if award_step else None,
            "contract_total": action.agreement_total,
            # Everything obligated on the agreement through this award, fees included (OPS-6513).
            "obligated_to_date": obligated_to_date,
            # De-obligation-only (OPS-6489): null for every other mod type / the initial award.
            "original_obligated_amount": original_obligated_amount,
            "total_de_obligated_to_date": total_de_obligated_to_date,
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
            # A contract mod's edits, collapsed to what changed (OPS-6513); empty for the award.
            "edits": edits,
            # Internal sort keys, stripped before returning.
            "_sort_date": label_date,
            "_is_modification": is_modification,
        }
        return _AwardHistoryEntry(sort_date=label_date, is_modification=is_modification, record=record)
