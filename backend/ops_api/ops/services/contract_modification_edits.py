"""Service for "Edits That Require a Contract Modification" on the Award & Modifications tab.

Once an Agreement is Awarded, a money/time edit made in OPS (a "Modified Level of Effort", or an
"Agreement PoP" change for a Services Component add/delete/period change) still has to be carried
into the actual contract via a Contract Modification. Most edits (budget line amount/CAN/Obligate
By, Draft -> Planned, delete, Services Component add/delete) apply directly when saved and are
recorded here with no approver (OPS-3072/OPS-3268: DD approval is needed only to execute a Planned
budget line, via contract_modification_requests.py). A legacy change request approved before that
change shipped is still recorded on approval.
"""

import functools
from datetime import datetime
from decimal import Decimal
from typing import Optional

from flask import current_app
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload

from models import (
    DE_OBLIGATION_AMOUNT_FIELD,
    PROJECT_OFFICER_EDIT_FIELD,
    Agreement,
    AgreementMod,
    BudgetLineItem,
    ChangeRequestStatus,
    ChangeRequestType,
    ContractModificationEdit,
    ContractModificationRequest,
    ContractModificationRequestStatus,
    ModificationEditType,
    ModType,
    OpsDBHistoryType,
    ServicesComponent,
    ServicesComponentChangeRequest,
    User,
)
from models.procurement_tracker import ProcurementTracker, ProcurementTrackerStep, ProcurementTrackerStepType
from models.procurement_workflow import active_contract_mod, contract_mod_is_frozen, skipped_step_types_for_mod
from models.utils import add_obj_to_db_history
from ops_api.ops.services.agreement_award_history import _SUPPORTED_AGREEMENT_TYPES
from ops_api.ops.services.ops_service import ResourceNotFoundError, ValidationError
from ops_api.ops.utils.budget_line_items_helpers import agreement_tracks_contract_modifications
from ops_api.ops.utils.contract_modification_edits_helpers import edit_target

SC_ADDITION_IN_MODIFICATION_MESSAGE = (
    "This Services Component's addition is in a contract modification that is in review, "
    "so it can't be deleted until the modification is approved or declined."
)
COR_CHANGE_IN_MODIFICATION_MESSAGE = (
    "The COR change is in a contract modification that is in review, "
    "so the COR can't be changed until the modification is approved or declined."
)


def tracks_cor_changes(agreement: Agreement) -> bool:
    """Whether a COR change on this agreement is tracked as an "Edit That Requires a Contract
    Modification" (OPS-3153): an Awarded Contract or AA agreement with ENABLE_MODIFIED_LOE_EDITS on.
    Shared by the save path and the agreement's lock message, so the two can't drift apart."""
    return agreement.agreement_type in _SUPPORTED_AGREEMENT_TYPES and agreement_tracks_contract_modifications(agreement)


SC_IN_REVIEW_MODIFICATION_MESSAGE = (
    "This Services Component has edits in a contract modification that is in review, so it can't be "
    "changed until the modification is approved or declined."
)

# Services Component fields whose direct edits on an Awarded agreement are tracked (OPS-3268), as
# Agreement PoP edits (OPS-6714): its period of performance, one card per field (PoP-Start / PoP-End).
SERVICES_COMPONENT_TRACKED_FIELDS = ("period_start", "period_end")

BLI_IN_REVIEW_MODIFICATION_MESSAGE = (
    "This budget line is in a contract modification that is in review, so it can't be changed "
    "until the modification is approved or declined."
)


def _iso_or_none(value):
    """A date as the ISO string stored in old_value/new_value (JSON); other values unchanged."""
    return value.isoformat() if hasattr(value, "isoformat") else value


def _joins_active_contract_mod(agreement_id_of):
    """Run ``join_active_contract_mod`` after the decorated record method succeeds (OPS-6513).

    ``agreement_id_of`` takes the method's first argument (the change request, budget line,
    Services Component or agreement) and returns its agreement's id.
    """

    def decorator(method):
        @functools.wraps(method)
        def wrapper(self, target, *args, **kwargs):
            result = method(self, target, *args, **kwargs)
            self.join_active_contract_mod(agreement_id_of(target))
            return result

        return wrapper

    return decorator


def mod_type_for_edits(edits, has_budget_lines: bool) -> ModType:
    """A contract mod's type from its edits and whether it executes budget lines.

    As-is for pure budget-line execution (#1008) -- including a de-obligation riding along with
    budget lines to execute and no other edit -- Admin when only Admin Changes such as a COR change
    ride along (#3269), Modified LOE when any Modified LOE edit does (#3072), and De-obligation when
    the mod is de-obligation edits only, with no budget lines (OPS-6489). Agreement PoP when a
    Services Component add, delete or period-of-performance edit rides along and no Modified LOE
    edit does (OPS-6714): it outranks Admin, and a Modified LOE edit outranks it, so a mod goes
    through the most tracker steps any of its edits needs. A de-obligation riding along with a
    Modified LOE/Agreement PoP/Admin edit doesn't change the type. A mod in procurement is retyped
    over every edit that joined it since (OPS-6513).
    """
    other_edits = []
    has_de_obligation = False
    for edit in edits:
        if edit.modification_type == ModificationEditType.DE_OBLIGATION:
            has_de_obligation = True
        else:
            other_edits.append(edit)
    if not other_edits:
        if has_de_obligation and not has_budget_lines:
            return ModType.DE_OBLIGATION
        return ModType.AS_IS
    other_types = {edit.modification_type for edit in other_edits}
    if other_types <= {ModificationEditType.ADMIN_CHANGE}:
        return ModType.ADMIN
    if other_types <= {ModificationEditType.ADMIN_CHANGE, ModificationEditType.AGREEMENT_POP}:
        return ModType.AGREEMENT_POP
    return ModType.MODIFIED_LOE


class ContractModificationEditService:
    def __init__(self, db_session=None):
        self.db_session = db_session or current_app.db_session

    @_joins_active_contract_mod(lambda change_request: change_request.agreement_id)
    def create_from_approved_change_request(self, change_request) -> Optional[ContractModificationEdit]:
        """Record an approved change request that requires a contract modification.

        Adds the row to the session without committing, so it commits (or rolls back)
        together with the change request approval. Must be called before an approved
        delete removes the budget line (and, by cascade, the change request).

        Returns None when the change request doesn't qualify.
        """
        if not current_app.config.get("ENABLE_MODIFIED_LOE_EDITS", False):
            return None
        if change_request.change_request_type not in (
            ChangeRequestType.BUDGET_LINE_ITEM_CHANGE_REQUEST,
            ChangeRequestType.SERVICES_COMPONENT_CHANGE_REQUEST,
        ):
            return None
        if change_request.status != ChangeRequestStatus.APPROVED:
            return None
        # The snapshot already excludes status changes other than Draft->Planned.
        if not change_request.requires_contract_modification:
            return None

        # Each budget line change request carries exactly one field (add_bli_change_requests
        # creates one per field; a delete request carries the "delete" sentinel). A Services
        # Component request carries "services_component_create".
        field = next(iter(change_request.requested_change_data))
        diff = (change_request.requested_change_diff or {}).get(field, {})
        budget_line_item_id = getattr(change_request, "budget_line_item_id", None)
        old_value, new_value = diff.get("old"), diff.get("new")

        if budget_line_item_id is not None:
            pending = self._pending_for_budget_line(budget_line_item_id, None if field == "delete" else field)
            if pending and field != "delete":
                # Merge into the line's pending edit to the same field, the same as
                # record_direct_edit. Nothing is flushed here (the session isn't autoflushed), so
                # the before_commit audit hooks still see the change (updated_by, OpsDBHistory).
                edit = pending[0]
                self._merge_into_pending(pending, new_value, None)
                if edit in self.db_session.deleted:  # The change netted to nothing.
                    return None
                edit.change_request_id = change_request.id
                edit.requested_by_id = change_request.created_by
                edit.requested_on = change_request.created_on
                edit.approved_by_id = change_request.reviewed_by_id
                edit.approved_on = change_request.reviewed_on
                return edit
            if pending:
                # A delete replaces the line's other pending edits; its From is the awarded amount.
                # The "delete" row has its own index key, so no flush is needed before inserting it.
                old_value = next((edit.old_value for edit in pending if edit.field == "amount"), old_value)
                for edit in pending:
                    self.db_session.delete(edit)

        edit = ContractModificationEdit(
            agreement_id=change_request.agreement_id,
            # A Services Component request (an "Add SC") changes only the period of performance.
            modification_type=(
                ModificationEditType.MODIFIED_LOE
                if budget_line_item_id is not None
                else ModificationEditType.AGREEMENT_POP
            ),
            change_request_id=change_request.id,
            budget_line_item_id=budget_line_item_id,
            services_component_id=getattr(change_request, "services_component_id", None),
            field=field,
            old_value=old_value,
            new_value=new_value,
            requested_by_id=change_request.created_by,
            requested_on=change_request.created_on,
            approved_by_id=change_request.reviewed_by_id,
            approved_on=change_request.reviewed_on,
        )
        self.db_session.add(edit)
        return edit

    @_joins_active_contract_mod(lambda budget_line_item: budget_line_item.agreement_id)
    def record_direct_edit(self, budget_line_item, field: str, old_value, new_value, user_id: int) -> None:
        """Record an edit applied directly on an Awarded agreement, with no change request.

        Merges with the budget line's pending edits to the same field, so the card shows the
        awarded value as From and the latest value as To, and drops the edit when the change nets
        to nothing (so a modification never carries an edit the list doesn't show). ``old_value``
        and ``new_value`` must be in the format change requests snapshot
        (``PATCHRequestBodySchema(only=[field]).dump``). Flushes (but does not commit), so a
        concurrent duplicate save (double-click/retry) fails fast on
        ``ix_contract_modification_edit_one_pending_bli_field`` instead of silently orphaning a
        pending row.
        """
        if not self._merge_into_pending(self._pending_for_budget_line(budget_line_item.id, field), new_value, user_id):
            if old_value == new_value:
                return
            self._add_direct_edit(
                budget_line_item.agreement_id, budget_line_item.id, None, field, old_value, new_value, user_id
            )
        self._record_history_before_flush(user_id)
        try:
            self.db_session.flush()
        except IntegrityError:
            # ix_contract_modification_edit_one_pending_bli_field: a concurrent save on the same
            # field won. The caller rolls back the session.
            raise ValidationError(
                {field: ["Another change to this field was saved at the same time. Refresh and try again."]}
            ) from None

    @_joins_active_contract_mod(lambda budget_line_item: budget_line_item.agreement_id)
    def record_de_obligation_request(self, budget_line_item: BudgetLineItem, requested_amount, user_id: int) -> None:
        """Apply and record a de-obligation on an Obligated budget line, as soon as it's saved (OPS-6672).

        ``requested_amount`` is the line's de-obligated amount in its current modification (the
        delta from the line's amount before that modification), not the resulting amount. The line
        has one editable de-obligation edit per modification -- pending, or in the agreement's
        contract mod in procurement until that mod is frozen at Pre-Award (``_current_de_obligation_edit``).
        A repeat save corrects that edit in place (keeping its id, so a request in review keeps it)
        and applies only the difference; 0 (or None) gives the whole amount back and removes the
        edit and its card. Once the mod is frozen its edit is final, and a later save starts a new
        edit, capped at what remains.

        ``amount`` and ``total_de_obligated_amount`` always move by the same cent-rounded delta, in
        both directions, so ``can_funding_amount`` (what the CAN counts) never changes. The edit's
        ``budget_line_total_de_obligated_to_date`` snapshot is the total de-obligated *before* this
        edit, carried across corrections like ``old_value`` (the amount before this modification),
        because history adds ``new_value`` on top of it. Joins the active contract mod (OPS-6513).
        Does not commit; the caller locks the budget line row first (``submit_de_obligation``).
        """
        edit = self._current_de_obligation_edit(budget_line_item)
        applied = Decimal(str(edit.new_value)) if edit is not None else Decimal("0")
        target = Decimal(str(requested_amount or 0)).quantize(Decimal("0.01"))
        delta = target - applied
        budget_line_item.amount = (budget_line_item.amount or Decimal("0")) - delta
        budget_line_item.total_de_obligated_amount = (
            budget_line_item.total_de_obligated_amount or Decimal("0")
        ) + delta

        if edit is not None:
            # The before_commit history hook only sees columns still dirty at commit, which the
            # bundle's per-item flush (``submit_de_obligation_bundle``) clears early -- record the
            # line's amount change (and stamp updated_by) and flush right after, same as the
            # new-edit branch below, so the before_commit hook never also sees (and re-records)
            # the same still-dirty columns at the real commit.
            budget_line_item.updated_by = user_id
            if not target:
                self.db_session.delete(edit)
                self._record_history_before_flush(user_id)
                self.db_session.flush()
                return
            # old_value/new_value are JSONB: floats, never Decimal, same as record_direct_edit's values.
            edit.new_value = float(target)
            # The amount before this modification, from the live line: a superuser may have changed
            # the amount since the first save, and the card shows old_value -> old_value - new_value.
            edit.old_value = float(budget_line_item.amount + target)
            edit.requested_by_id = user_id
            edit.requested_on = datetime.now()  # a Python value: the history hook serializes it pre-flush
            edit.updated_by = user_id
            edit.budget_line_original_obligated_amount = budget_line_item.original_obligated_amount
            self._record_history_before_flush(user_id)
            self.db_session.flush()
            return
        if not target:
            return
        before = budget_line_item.total_de_obligated_amount - target
        self._add_direct_edit(
            budget_line_item.agreement_id,
            budget_line_item.id,
            None,
            DE_OBLIGATION_AMOUNT_FIELD,
            float(budget_line_item.amount + target),
            float(target),
            user_id,
            modification_type=ModificationEditType.DE_OBLIGATION,
            # Stored on the edit, not looked up from the budget line when read (OPS-6489 review):
            # the line may be deleted later, same reasoning as services_component_display_name
            # (see ContractModificationEdit's docstring).
            budget_line_original_obligated_amount=budget_line_item.original_obligated_amount,
            budget_line_total_de_obligated_to_date=float(before),
        )
        # The before_commit history hook only sees columns still dirty at commit, so record the
        # line's amount change before this flush clears it. The same hook stamps updated_by, so
        # set it here too.
        budget_line_item.updated_by = user_id
        user = self.db_session.get(User, user_id)
        self.db_session.add_all(add_obj_to_db_history([budget_line_item], OpsDBHistoryType.UPDATED, user))
        try:
            self.db_session.flush()
        except IntegrityError:
            # ix_contract_modification_edit_one_pending_bli_field: a concurrent save on the same
            # field won. The caller rolls back the session.
            raise ValidationError(
                {
                    DE_OBLIGATION_AMOUNT_FIELD: [
                        "Another de-obligation on this budget line was saved at the same time. Refresh and try again."
                    ]
                }
            ) from None

    def lock_active_contract_mod(self, agreement):
        """The agreement's contract mod in procurement (``active_contract_mod``), with its tracker
        and Pre-Award step locked FOR UPDATE and re-read, so a Pre-Award request either is already
        visible or waits for this transaction. None when there isn't one."""
        active = active_contract_mod(agreement) if agreement is not None else None
        if active is not None:
            tracker = active[1]
            self.db_session.refresh(tracker, with_for_update=True)
            pre_award = tracker.get_step(ProcurementTrackerStepType.PRE_AWARD)
            if pre_award is not None:
                self.db_session.refresh(pre_award, with_for_update=True)
        return active

    def _current_de_obligation_edit(self, budget_line_item: BudgetLineItem) -> Optional[ContractModificationEdit]:
        """The line's editable de-obligation edit: pending, or in the agreement's contract mod in
        procurement that isn't frozen at Pre-Award yet (OPS-6672). None when there isn't one."""
        return self.current_de_obligation_edits([budget_line_item.id]).get(budget_line_item.id)

    def current_de_obligation_edits(self, budget_line_item_ids: list[int]) -> dict[int, ContractModificationEdit]:
        """The editable de-obligation edit of each given budget line (see ``_current_de_obligation_edit``),
        keyed by budget line id, in two queries whatever the number of lines."""
        if not budget_line_item_ids:
            return {}
        edits = self.db_session.scalars(
            select(ContractModificationEdit)
            .where(
                ContractModificationEdit.budget_line_item_id.in_(budget_line_item_ids),
                ContractModificationEdit.services_component_id.is_(None),
                ContractModificationEdit.field == DE_OBLIGATION_AMOUNT_FIELD,
            )
            .order_by(ContractModificationEdit.requested_on, ContractModificationEdit.id)
        ).all()
        if not edits:
            return {}
        open_mod_ids = set()
        agreement_ids = {edit.agreement_id for edit in edits if edit.agreement_mod_id is not None}
        if agreement_ids:
            for agreement in self.db_session.scalars(select(Agreement).where(Agreement.id.in_(agreement_ids))).all():
                active = active_contract_mod(agreement)
                if active is not None and not contract_mod_is_frozen(active[1]):
                    open_mod_ids.add(active[0].agreement_mod_id)
        current = {}
        for edit in edits:
            if edit.agreement_mod_id is None or edit.agreement_mod_id in open_mod_ids:
                current[edit.budget_line_item_id] = edit
        return current

    @_joins_active_contract_mod(lambda budget_line_item: budget_line_item.agreement_id)
    def record_direct_delete(self, budget_line_item, old_amount, user_id: int) -> None:
        """Record a budget line deleted directly on an Awarded agreement. Call before the delete.

        A budget line that only went Draft -> Planned after the award was never on the contract, so
        its pending edits are dropped and no delete is recorded. Otherwise the line's other pending
        edits are replaced by the delete, whose From is the awarded amount. Flushes (but does not
        commit) so a concurrent duplicate delete (double-click/retry) fails fast on
        ``ix_contract_modification_edit_one_pending_bli_field`` instead of surfacing as an
        unhandled 500, the same as ``record_direct_edit``.
        """
        pending = self._pending_for_budget_line(budget_line_item.id)
        for edit in pending:
            self.db_session.delete(edit)
        if any(edit.field == "status" and edit.old_value == "DRAFT" for edit in pending):
            return
        if pending:
            # Flush the deletes first: the unit of work otherwise flushes the new row's INSERT
            # before these DELETEs, tripping the unique index on a merge that is actually fine.
            self.db_session.flush()
        awarded_amount = next((edit.old_value for edit in pending if edit.field == "amount"), old_amount)
        self._add_direct_edit(
            budget_line_item.agreement_id, budget_line_item.id, None, "delete", awarded_amount, "Deleted", user_id
        )
        try:
            self.db_session.flush()
        except IntegrityError:
            # ix_contract_modification_edit_one_pending_bli_field: a concurrent delete won.
            # The caller rolls back the session.
            raise ValidationError(
                {
                    "budget_line_item": [
                        "Another change to this budget line was saved at the same time. Refresh and try again."
                    ]
                }
            ) from None

    @_joins_active_contract_mod(lambda services_component: services_component.agreement_id)
    def record_services_component_add(self, services_component: ServicesComponent, user_id: int) -> None:
        """Record a Services Component added directly on an Awarded agreement. Does not commit."""
        self._add_direct_edit(
            services_component.agreement_id,
            None,
            services_component.id,
            ServicesComponentChangeRequest.create_field_name,
            None,
            services_component.display_name,
            user_id,
            modification_type=ModificationEditType.AGREEMENT_POP,
        )

    @_joins_active_contract_mod(lambda services_component: services_component.agreement_id)
    def record_services_component_edit(
        self, services_component: ServicesComponent, field: str, old_value, new_value, user_id: int
    ) -> None:
        """Record a Services Component period-of-performance edit applied directly on an Awarded
        agreement (OPS-3268). Dates are stored as ISO strings.

        Merges with the SC's pending edit to the same field and drops the edit when it nets to
        nothing, the same as ``record_direct_edit``. An SC added after the award (still carrying
        its pending "Add SC" edit) was never on the contract, so nothing is recorded. Flushes (but
        does not commit), so a concurrent duplicate save fails fast on
        ``ix_contract_modification_edit_one_pending_sc_field``.
        """
        if self._pending_services_component_additions(services_component.id):
            return
        old_value, new_value = _iso_or_none(old_value), _iso_or_none(new_value)
        pending = self._pending_for_services_component(services_component.id, field)
        if not self._merge_into_pending(pending, new_value, user_id):
            if old_value == new_value:
                return
            self._add_direct_edit(
                services_component.agreement_id,
                None,
                services_component.id,
                field,
                old_value,
                new_value,
                user_id,
                modification_type=ModificationEditType.AGREEMENT_POP,
                services_component_display_name=services_component.display_name,
            )
        self._record_history_before_flush(user_id)
        try:
            self.db_session.flush()
        except IntegrityError:
            # ix_contract_modification_edit_one_pending_sc_field: a concurrent save on the same
            # field won. The caller rolls back the session.
            raise ValidationError(
                {field: ["Another change to this field was saved at the same time. Refresh and try again."]}
            ) from None

    def has_pending_services_component_edit(self, services_component_id: int, field: str) -> bool:
        """Whether the SC has a pending (not yet in a modification) edit to ``field``."""
        return bool(self._pending_for_services_component(services_component_id, field))

    def services_component_in_review_modification(self, services_component_id: int) -> bool:
        """Whether any of the SC's edits are in a contract modification request that is in review.
        They are what the Division Director is reviewing, so the SC can't be changed until the
        request is approved or declined. Not gated by ENABLE_MODIFIED_LOE_EDITS: the flag only stops
        new requests (see ContractModificationRequestService.submit()), so a request already in
        review stays locked until it is resolved (#6585)."""
        return (
            self.db_session.scalar(
                select(ContractModificationRequest.id)
                .join(ContractModificationRequest.edits)
                .where(
                    ContractModificationEdit.services_component_id == services_component_id,
                    ContractModificationEdit.budget_line_item_id.is_(None),
                    ContractModificationRequest.status == ContractModificationRequestStatus.IN_REVIEW,
                )
                .limit(1)
            )
            is not None
        )

    @_joins_active_contract_mod(lambda services_component: services_component.agreement_id)
    def record_services_component_delete(self, services_component: ServicesComponent, user_id: int) -> None:
        """Record a Services Component deleted directly on an Awarded agreement. Call before the
        delete. If the SC still has a pending "Add SC" edit, it was added after the award and never
        made it onto the contract, so the add is discarded and nothing is recorded (net zero, like
        a budget line made Planned only after the award). The SC's pending period-of-performance
        edits are replaced by the delete. Does not commit."""
        if self.discard_pending_services_component_addition(services_component.id):
            return
        self.discard_pending_services_component_edits(services_component.id)
        self._add_direct_edit(
            services_component.agreement_id,
            None,
            services_component.id,
            "delete",
            services_component.display_name,
            "Deleted",
            user_id,
            modification_type=ModificationEditType.AGREEMENT_POP,
        )

    def _merge_into_pending(self, pending: list[ContractModificationEdit], new_value, user_id: Optional[int]) -> bool:
        """Merge a new edit into the pending edit to the same field, if there is one: update it in
        place to the new To (its From stays the awarded value), or remove it when the change nets
        to nothing. Returns whether there was one to merge into.

        Updated in place rather than deleted and re-inserted, which needed a flush between the two
        (or the INSERT trips the one-pending-per-field index). A direct edit (``user_id`` given)
        sets ``updated_by`` and the requester here, and drops the edit's change request and
        approval: it's no longer the value that was requested or approved. On the approval path
        (``user_id`` None) the caller sets those, and the before_commit hook sets ``updated_by``.
        """
        if not pending:
            return False
        edit, *extras = pending
        for extra in extras:  # Only possible for rows from before the unique index existed.
            self.db_session.delete(extra)
        if edit.old_value == new_value:
            self.db_session.delete(edit)
            return True
        edit.new_value = new_value
        if user_id is not None:
            edit.requested_by_id = user_id
            # A Python value, not func.now(): the before_commit history hook serializes this row
            # before it's flushed, and a SQL expression can't be serialized.
            edit.requested_on = datetime.now()
            edit.updated_by = user_id
            edit.change_request_id = None
            edit.approved_by_id = None
            edit.approved_on = None
        return True

    def _record_history_before_flush(self, user_id: int) -> None:
        """Write the OpsDBHistory rows of the merged/removed edits and the rows they apply to,
        before the next flush sends them.

        The before_commit hook records only rows still dirty or deleted at commit, and stamps
        their updated_by (``handle_create_update_by_attrs``) -- so it misses a row flushed before
        then (here, or by the edit bundle's services). New rows are recorded by the after_flush
        hook. Call just before a flush. Covers every model ``join_active_contract_mod`` can dirty
        besides the edit itself -- the mod's own type (AgreementMod) and its tracker's steps
        (ProcurementTracker, ProcurementTrackerStep) -- so a de-obligation bundle line that joins
        an active mod doesn't leave those rows with no history and a stale updated_by (OPS-6552
        review).
        """
        session = self.db_session
        user = session.get(User, user_id)
        tracked_types = (
            ContractModificationEdit,
            BudgetLineItem,
            AgreementMod,
            ProcurementTracker,
            ProcurementTrackerStep,
        )
        for row in session.dirty:
            if isinstance(row, tracked_types):
                row.updated_by = user_id
        for rows, event_type in (
            (session.dirty, OpsDBHistoryType.UPDATED),
            (session.deleted, OpsDBHistoryType.DELETED),
        ):
            tracked = [row for row in rows if isinstance(row, tracked_types)]
            session.add_all(add_obj_to_db_history(tracked, event_type, user))

    def _add_direct_edit(
        self,
        agreement_id: int,
        budget_line_item_id: Optional[int],
        services_component_id: Optional[int],
        field: str,
        old_value,
        new_value,
        user_id: int,
        modification_type: ModificationEditType = ModificationEditType.MODIFIED_LOE,
        services_component_display_name: Optional[str] = None,
        budget_line_original_obligated_amount=None,
        budget_line_total_de_obligated_to_date=None,
    ) -> None:
        self.db_session.add(
            ContractModificationEdit(
                services_component_display_name=services_component_display_name,
                agreement_id=agreement_id,
                modification_type=modification_type,
                budget_line_item_id=budget_line_item_id,
                services_component_id=services_component_id,
                field=field,
                old_value=old_value,
                new_value=new_value,
                requested_by_id=user_id,
                requested_on=func.now(),
                # Set here: rows flushed inside the edit bundle leave session.new before the
                # created_by/updated_by hook (handle_create_update_by_attrs) runs at commit.
                created_by=user_id,
                updated_by=user_id,
                budget_line_original_obligated_amount=budget_line_original_obligated_amount,
                budget_line_total_de_obligated_to_date=budget_line_total_de_obligated_to_date,
            )
        )

    def _pending_for_budget_line(self, budget_line_item_id: int, field: Optional[str] = None):
        """The budget line's pending edits (optionally to one field), oldest first."""
        query = select(ContractModificationEdit).where(
            ContractModificationEdit.budget_line_item_id == budget_line_item_id,
            ContractModificationEdit.services_component_id.is_(None),
            ContractModificationEdit.agreement_mod_id.is_(None),
        )
        if field is not None:
            query = query.where(ContractModificationEdit.field == field)
        return list(
            self.db_session.scalars(
                query.order_by(ContractModificationEdit.requested_on, ContractModificationEdit.id)
            ).all()
        )

    def _pending_for_services_component(self, services_component_id: int, field: Optional[str] = None):
        """The SC's own pending edits (optionally to one field), oldest first."""
        query = select(ContractModificationEdit).where(
            ContractModificationEdit.services_component_id == services_component_id,
            ContractModificationEdit.budget_line_item_id.is_(None),
            ContractModificationEdit.agreement_mod_id.is_(None),
        )
        if field is not None:
            query = query.where(ContractModificationEdit.field == field)
        return list(
            self.db_session.scalars(
                query.order_by(ContractModificationEdit.requested_on, ContractModificationEdit.id)
            ).all()
        )

    def budget_line_in_review_modification(self, budget_line_item_id: int) -> bool:
        """Whether the budget line is selected to execute in, or has edits in, a contract
        modification request that is in review. Its edits and selection are what the Division
        Director is reviewing, so it can't be changed until the request is approved or declined."""
        return budget_line_item_id in self.budget_line_ids_in_review_modification([budget_line_item_id])

    def budget_line_ids_in_review_modification(self, budget_line_item_ids: list[int]) -> set[int]:
        """The given budget lines that are in a contract modification request in review (see
        ``budget_line_in_review_modification``), in two queries whatever the number of lines. Not gated
        by ENABLE_MODIFIED_LOE_EDITS, like ``services_component_in_review_modification`` (#6585)."""
        if not budget_line_item_ids:
            return set()
        selected = self.db_session.scalars(
            select(BudgetLineItem.id)
            .select_from(ContractModificationRequest)
            .join(ContractModificationRequest.budget_line_items)
            .where(
                BudgetLineItem.id.in_(budget_line_item_ids),
                ContractModificationRequest.status == ContractModificationRequestStatus.IN_REVIEW,
            )
        ).all()
        with_edits = self.db_session.scalars(
            select(ContractModificationEdit.budget_line_item_id)
            .select_from(ContractModificationRequest)
            .join(ContractModificationRequest.edits)
            .where(
                ContractModificationEdit.budget_line_item_id.in_(budget_line_item_ids),
                ContractModificationEdit.services_component_id.is_(None),
                ContractModificationRequest.status == ContractModificationRequestStatus.IN_REVIEW,
            )
        ).all()
        return set(selected) | set(with_edits)

    def get_pending_for_agreement(self, agreement_id: int) -> list[ContractModificationEdit]:
        """Return the agreement's edits not yet attached to a started modification, oldest first.

        Only the latest edit per (budget line, field) is returned, since the budget line's current
        value is what goes into the modification; a deleted budget line shows only its delete.
        Superseded rows are kept and still attach to the modification when it starts.
        """
        self._get_supported_agreement(agreement_id)
        pending = self.db_session.scalars(self._pending_query(agreement_id)).all()
        return self._latest_per_budget_line_field(pending)

    @staticmethod
    def _latest_per_budget_line_field(edits) -> list[ContractModificationEdit]:
        """Collapse oldest-first edits to the latest per (budget line, field), keeping list order."""
        latest = {}
        deleted = set()
        for edit in edits:
            target = edit_target(edit)
            if edit.field == "delete":
                deleted.add(target)
            key = (target, edit.field)
            # re-insert so the edit sorts by its latest occurrence
            latest.pop(key, None)
            latest[key] = edit
        return [edit for (target, field), edit in latest.items() if not (target in deleted and field != "delete")]

    def attach_pending_edits_to_mod(self, agreement_id: int, agreement_mod_id: int, edit_ids: list[int]) -> int:
        """Attach the given pending edits on the agreement to the given modification.

        Only ``edit_ids`` are attached, so an edit approved after the caller read the pending
        list isn't swept into the modification without being reported. Does not commit.
        Returns the number of edits attached.
        """
        agreement_mod = self.db_session.get(AgreementMod, agreement_mod_id)
        if agreement_mod is None:
            raise ResourceNotFoundError("AgreementMod", agreement_mod_id)
        if agreement_mod.agreement_id != agreement_id:
            raise ValidationError({"agreement_mod_id": "The modification does not belong to this agreement."})

        result = self.db_session.execute(
            update(ContractModificationEdit)
            .where(
                ContractModificationEdit.id.in_(edit_ids),
                ContractModificationEdit.agreement_id == agreement_id,
                ContractModificationEdit.agreement_mod_id.is_(None),
            )
            .values(agreement_mod_id=agreement_mod_id)
            .execution_options(synchronize_session="fetch")
        )
        return result.rowcount

    def join_active_contract_mod(self, agreement_id: int) -> None:
        """Add the agreement's pending edits to its contract mod in procurement (OPS-6513).

        While a contract mod is in procurement, Start Modification is disabled, and an edit that
        needs a modification goes straight into that mod, up until its Pre-Award approval is
        requested (after that the agreement is locked, and anything that still gets recorded waits
        for the next mod). The mod's type is recomputed over all its edits, and the tracker steps
        the new type needs come back from SKIPPED (``ProcurementTracker.unskip_steps``).

        Call after recording an edit, before the commit. Picks up edits not yet flushed, and
        doesn't flush. Does nothing when the agreement has no contract mod in procurement.
        """
        session = self.db_session
        # Locked, so a Pre-Award request can't land between this check and the join.
        active = self.lock_active_contract_mod(session.get(Agreement, agreement_id))
        if active is None:
            return
        action, tracker = active
        if contract_mod_is_frozen(tracker):
            return
        agreement_mod = action.agreement_mod

        with session.no_autoflush:
            flushed = session.scalars(
                select(ContractModificationEdit).where(
                    ContractModificationEdit.agreement_id == agreement_id,
                    (ContractModificationEdit.agreement_mod_id.is_(None))
                    | (ContractModificationEdit.agreement_mod_id == agreement_mod.id),
                )
            ).all()
        unflushed = [
            row for row in session.new if isinstance(row, ContractModificationEdit) and row.agreement_id == agreement_id
        ]
        candidates = {id(row): row for row in [*flushed, *unflushed] if row not in session.deleted}.values()

        mod_edits = []
        for edit in candidates:
            if edit.agreement_mod_id is None:
                edit.agreement_mod_id = agreement_mod.id
            if edit.agreement_mod_id == agreement_mod.id:
                mod_edits.append(edit)

        old_mod_type = agreement_mod.mod_type
        new_mod_type = mod_type_for_edits(mod_edits, bool(action.budget_line_items))
        if new_mod_type != old_mod_type:
            agreement_mod.mod_type = new_mod_type
            tracker.unskip_steps(skipped_step_types_for_mod(old_mod_type) - skipped_step_types_for_mod(new_mod_type))

    def discard_pending_services_component_addition(self, services_component_id: int) -> bool:
        """Remove the pending "Add SC" edit of a Services Component being deleted (OPS-6440).

        Otherwise the edit stays pending and goes into the next modification for an SC that no
        longer exists. If the edit is in a contract modification in review, removing it would
        change what the Division Director is reviewing, so the delete is rejected instead.
        Does not commit. Returns whether a pending "Add SC" edit was found and discarded.
        """
        edits = self._pending_services_component_additions(services_component_id)
        if not edits:
            return False
        in_review_request_id = self.db_session.scalar(
            select(ContractModificationRequest.id)
            .join(ContractModificationRequest.edits)
            .where(
                ContractModificationEdit.id.in_([edit.id for edit in edits]),
                ContractModificationRequest.status == ContractModificationRequestStatus.IN_REVIEW,
            )
            .limit(1)
        )
        if in_review_request_id is not None:
            raise ValidationError({"services_component": [SC_ADDITION_IN_MODIFICATION_MESSAGE]})
        for edit in edits:
            self.db_session.delete(edit)
        # Its period-of-performance edits (if any) go with it: the SC was never on the contract.
        self.discard_pending_services_component_edits(services_component_id)
        return True

    def discard_pending_services_component_edits(self, services_component_id: int) -> None:
        """Remove the SC's pending period-of-performance edits, e.g. when it is deleted: they'd
        otherwise go into the next modification for an SC that no longer exists. Does not commit."""
        for edit in self._pending_for_services_component(services_component_id):
            if edit.field in SERVICES_COMPONENT_TRACKED_FIELDS:
                self.db_session.delete(edit)

    def _pending_services_component_additions(self, services_component_id: int) -> list[ContractModificationEdit]:
        """The SC's pending "Add SC" edits: set when it was added after the award."""
        return list(
            self.db_session.scalars(
                select(ContractModificationEdit).where(
                    ContractModificationEdit.services_component_id == services_component_id,
                    ContractModificationEdit.field == ServicesComponentChangeRequest.create_field_name,
                    ContractModificationEdit.agreement_mod_id.is_(None),
                )
            ).all()
        )

    @_joins_active_contract_mod(lambda agreement: agreement.id)
    def record_project_officer_change(
        self,
        agreement: Agreement,
        old_project_officer_id: Optional[int],
        new_project_officer_id: int,
        user: User,
        cleared_alternate_project_officer_id: Optional[int] = None,
    ) -> None:
        """Track a COR change on an Awarded agreement as an ADMIN_CHANGE edit (OPS-3153, #3269).

        The COR change itself is applied by the caller; this records that the contract still
        needs a modification for it. There is one card per agreement showing the net change, from
        the COR on the contract to the current COR: a further change updates its To, and changing
        back to the COR on the contract removes it. ``cleared_alternate_project_officer_id`` is the
        Alternate COR this save cleared by promoting it; the card keeps the first one, so changing
        back to the COR on the contract can put it back (``alternate_to_restore_on_change_back``).
        Does not commit.

        A card in a modification that is in review is never changed here: the COR is locked
        until the modification is approved or declined (``check_project_officer_change_not_in_review``).
        """
        pending = self._pending_project_officer_edit(agreement.id)
        if pending is not None:
            if pending.old_value == new_project_officer_id:
                self.db_session.delete(pending)
                self.db_session.flush()
                return
            pending.new_value = new_project_officer_id
            pending.requested_by_id = user.id
            pending.requested_on = func.now()
            if pending.cleared_alternate_project_officer_id is None:
                pending.cleared_alternate_project_officer_id = cleared_alternate_project_officer_id
            self.db_session.flush()
            return

        edit = ContractModificationEdit(
            agreement_id=agreement.id,
            modification_type=ModificationEditType.ADMIN_CHANGE,
            field=PROJECT_OFFICER_EDIT_FIELD,
            old_value=old_project_officer_id,
            new_value=new_project_officer_id,
            requested_by_id=user.id,
            requested_on=func.now(),
            cleared_alternate_project_officer_id=cleared_alternate_project_officer_id,
        )
        self.db_session.add(edit)
        try:
            self.db_session.flush()
        except IntegrityError:
            # ix_contract_modification_edit_one_pending_cor_change: a concurrent save won.
            # The caller rolls back the session.
            raise ValidationError(
                {"project_officer_id": ["Another COR change was saved at the same time. Refresh and try again."]}
            ) from None

    def alternate_to_restore_on_change_back(
        self, agreement_id: int, new_project_officer_id: Optional[int]
    ) -> Optional[int]:
        """The Alternate COR to put back when a save changes the COR back to the COR on the contract.

        Changing back removes the agreement's pending COR card (``record_project_officer_change``).
        If the change cleared the Alternate COR by promoting it, it's restored. Returns None when
        there's nothing to restore.
        """
        pending = self._pending_project_officer_edit(agreement_id)
        if pending is None or pending.old_value != new_project_officer_id:
            return None
        return pending.cleared_alternate_project_officer_id

    def project_officer_locked_message(self, agreement_id: int) -> Optional[str]:
        """Why the COR can't be changed right now, or None (#3269): the pending COR change is in
        a contract modification in review, and changing it would change what the Division
        Director is reviewing."""
        in_review_request_id = self.db_session.scalar(
            select(ContractModificationRequest.id)
            .join(ContractModificationRequest.edits)
            .where(
                ContractModificationEdit.agreement_id == agreement_id,
                ContractModificationEdit.modification_type == ModificationEditType.ADMIN_CHANGE,
                ContractModificationEdit.field == PROJECT_OFFICER_EDIT_FIELD,
                ContractModificationEdit.agreement_mod_id.is_(None),
                ContractModificationRequest.status == ContractModificationRequestStatus.IN_REVIEW,
            )
            .limit(1)
        )
        return COR_CHANGE_IN_MODIFICATION_MESSAGE if in_review_request_id is not None else None

    def check_project_officer_change_not_in_review(self, agreement_id: int) -> None:
        """Reject a COR change while :meth:`project_officer_locked_message` says it's locked.

        Locks the pending COR card first, when there is one. Sending a contract modification to
        approval locks the same row, so a save and a send are serialized: the save sees the card
        in review once the send has committed, rather than changing it under the Division Director.
        With no card yet there is nothing to lock or change; a new card just waits for the next
        modification.
        """
        self._pending_project_officer_edit(agreement_id)
        message = self.project_officer_locked_message(agreement_id)
        if message:
            raise ValidationError({"project_officer_id": [message]})

    def _pending_project_officer_edit(self, agreement_id: int) -> Optional[ContractModificationEdit]:
        """The agreement's pending COR change, locked for update."""
        query = (
            select(ContractModificationEdit)
            .where(
                ContractModificationEdit.agreement_id == agreement_id,
                ContractModificationEdit.modification_type == ModificationEditType.ADMIN_CHANGE,
                ContractModificationEdit.field == PROJECT_OFFICER_EDIT_FIELD,
                ContractModificationEdit.agreement_mod_id.is_(None),
            )
            .with_for_update()
        )
        return self.db_session.scalars(query).first()

    def _get_supported_agreement(self, agreement_id: int) -> Agreement:
        agreement = self.db_session.get(Agreement, agreement_id)
        if agreement is None:
            raise ResourceNotFoundError("Agreement", agreement_id)
        if agreement.agreement_type not in _SUPPORTED_AGREEMENT_TYPES:
            raise ValidationError(
                {"agreement_type": "Contract modifications are only available for Contract and AA agreements."}
            )
        return agreement

    @staticmethod
    def _pending_query(agreement_id: int):
        return (
            select(ContractModificationEdit)
            .options(selectinload(ContractModificationEdit.requested_by))
            .where(
                ContractModificationEdit.agreement_id == agreement_id,
                ContractModificationEdit.agreement_mod_id.is_(None),
            )
            .order_by(ContractModificationEdit.requested_on, ContractModificationEdit.id)
        )
