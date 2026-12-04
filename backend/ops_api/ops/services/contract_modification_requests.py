"""Contract Modification requests on Awarded agreements (#3268).

The user bundles the agreement's pending "Edits That Require a Contract Modification" with any
Planned budget lines they want to execute, and sends them to the Division Director. Approval
creates the ``AgreementMod``, attaches the edits to it and executes the budget lines; a decline
leaves Modified LOE edits pending, and undoes a COR change and removes its card (#3269). Only one
request per agreement can be in review at a time.

An agreement has one contract mod in procurement at a time (OPS-6513). A request approved while
one is active joins it: its edits attach to that ``AgreementMod`` and its budget lines to that
mod's procurement action and tracker. Joins stop once the active mod's Pre-Award approval is
requested, because that approval covers a fixed scope (see ``contract_mod_is_frozen``).
"""

from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Optional

from flask import current_app
from flask_jwt_extended import get_current_user
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload

from models import (
    PROJECT_OFFICER_EDIT_FIELD,
    AgreementMod,
    BudgetLineItem,
    BudgetLineItemStatus,
    ContractModificationEdit,
    ContractModificationRequest,
    ContractModificationRequestNotification,
    ContractModificationRequestStatus,
    ModificationEditType,
    ModType,
    NotificationType,
    ProcurementTrackerStepType,
    User,
)
from models.procurement_workflow import (
    active_contract_mod,
    contract_mod_award_unapproved,
    contract_mod_is_frozen,
    create_procurement_records_for_contract_mod,
    join_contract_mod,
    other_procurement_cycle_active,
)
from models.utils.fiscal_year import get_current_fiscal_year
from ops_api.ops.services.contract_modification_edits import ContractModificationEditService
from ops_api.ops.services.notifications import NotificationService
from ops_api.ops.services.ops_service import AuthorizationError, ResourceNotFoundError, ValidationError
from ops_api.ops.utils.agreements_helpers import check_user_association, get_division_directors_for_agreement
from ops_api.ops.utils.change_requests_helpers import get_reviewable_agreement_ids_subquery

APPROVE = "APPROVE"
DECLINE = "DECLINE"
_ALREADY_IN_REVIEW = "A contract modification is already in review for this agreement."
_ACTIVE_MOD_FROZEN = (
    "This agreement's current contract modification has been sent for Pre-Award approval, so it can't take new "
    "changes. You can start a new contract modification once its Procurement Tracker is complete."
)
_OTHER_CYCLE_ACTIVE = (
    "This agreement's current Procurement Tracker isn't complete yet. You can start a contract modification "
    "once it is."
)
_MOD_AWARD_UNAPPROVED = (
    "This agreement's last contract modification is waiting for award approval. You can start a new contract "
    "modification once the Budget Team approves its award."
)


class ContractModificationRequestService:
    def __init__(self, db_session=None):
        self.db_session = db_session or current_app.db_session
        self._edit_service = ContractModificationEditService(self.db_session)
        self._notification_service = NotificationService(self.db_session)
        # Set by a decline that reverted a COR change (#3269), for the review event's history:
        # the declined change ({"old", "new"}) and what the revert did.
        self.declined_project_officer_change: Optional[dict] = None
        self.project_officer_revert: Optional[dict] = None
        # Set by an approval that joined the agreement's active contract mod instead of starting
        # one (OPS-6513), for the submitter's notification.
        self.joined_existing_mod = False

    def get_for_agreement(self, agreement_id: int) -> list[ContractModificationRequest]:
        """Return the agreement's contract modification requests, newest first."""
        self._edit_service._get_supported_agreement(agreement_id)
        return list(
            self.db_session.scalars(
                select(ContractModificationRequest)
                .options(
                    selectinload(ContractModificationRequest.edits),
                    selectinload(ContractModificationRequest.budget_line_items),
                )
                .where(ContractModificationRequest.agreement_id == agreement_id)
                .order_by(ContractModificationRequest.created_on.desc(), ContractModificationRequest.id.desc())
            ).all()
        )

    def get_in_review(self, agreement_id: int) -> Optional[ContractModificationRequest]:
        return self.db_session.scalars(self._in_review_query(agreement_id)).first()

    def get_pending_for_user(self, user) -> list[ContractModificationRequest]:
        """IN_REVIEW requests ``user`` may approve/decline, newest first: every one for a
        superuser, otherwise only those on agreements in
        ``get_reviewable_agreement_ids_subquery`` (the division director/deputy scoping already
        used by the ChangeRequest "pending for me" queries — reused here rather than
        re-deriving the BLI→CAN→Portfolio→Division join)."""
        stmt = (
            select(ContractModificationRequest)
            .options(
                selectinload(ContractModificationRequest.edits),
                selectinload(ContractModificationRequest.budget_line_items),
            )
            .where(ContractModificationRequest.status == ContractModificationRequestStatus.IN_REVIEW)
        )
        if not user.is_superuser:
            stmt = stmt.where(
                ContractModificationRequest.agreement_id.in_(get_reviewable_agreement_ids_subquery(user.id))
            )
        return list(
            self.db_session.scalars(
                stmt.order_by(ContractModificationRequest.created_on.desc(), ContractModificationRequest.id.desc())
            )
        )

    def get_in_review_edit_ids(self, agreement_id: int) -> set[int]:
        """Ids of the pending edits included in the agreement's request that is in review."""
        in_review = self.get_in_review(agreement_id)
        return {edit.id for edit in in_review.edits} if in_review else set()

    def submit(
        self,
        agreement_id: int,
        budget_line_item_ids: list[int],
        requestor_notes: Optional[str],
    ) -> ContractModificationRequest:
        """Send the agreement's pending edits, plus the selected Planned budget lines to execute,
        to the Division Director for approval."""
        agreement = self._edit_service._get_supported_agreement(agreement_id)

        user = get_current_user()
        if not (user.is_superuser or check_user_association(agreement, user)):
            raise AuthorizationError(
                f"User is not associated with the agreement {agreement_id}",
                "ContractModificationRequest",
            )

        if not agreement.is_awarded:
            raise ValidationError({"agreement_id": "Only an Awarded agreement can start a contract modification."})

        # Lock the pending rows so two concurrent submissions can't both include them. Every
        # pending edit goes in: Modified LOE edits and Admin Changes such as a COR change (#3269).
        pending_edits = list(
            self.db_session.scalars(self._edit_service._pending_query(agreement_id).with_for_update()).all()
        )
        if self.get_in_review(agreement_id) is not None:
            raise ValidationError({"agreement_id": _ALREADY_IN_REVIEW})
        active = active_contract_mod(agreement)
        if active is not None and contract_mod_is_frozen(active[1]):
            raise ValidationError({"agreement_id": _ACTIVE_MOD_FROZEN})
        if contract_mod_award_unapproved(agreement):
            raise ValidationError({"agreement_id": _MOD_AWARD_UNAPPROVED})
        if other_procurement_cycle_active(agreement):
            raise ValidationError({"agreement_id": _OTHER_CYCLE_ACTIVE})

        budget_line_items = self._get_executable_budget_lines(agreement_id, budget_line_item_ids)
        if not pending_edits and not budget_line_items:
            raise ValidationError(
                {"agreement_id": "Select a budget line to execute, or make an edit that requires a modification."}
            )

        # Checked last: the flag only gates starting a new workflow, never resolving one already
        # in flight, so it must not take precedence over the state/authorization checks above.
        self._check_enabled()

        request = ContractModificationRequest(
            agreement_id=agreement_id,
            status=ContractModificationRequestStatus.IN_REVIEW,
            requestor_notes=requestor_notes,
            # Set here: the flush below takes the row out of session.new before the
            # created_by hook (handle_create_update_by_attrs) runs at commit.
            created_by=user.id,
            # every pending row goes in, including superseded ones, so they attach to the mod together
            edits=pending_edits,
            budget_line_items=budget_line_items,
        )
        self.db_session.add(request)
        try:
            self.db_session.flush()
        except IntegrityError:
            # uq_contract_modification_request_one_in_review: a concurrent submission won
            self.db_session.rollback()
            raise ValidationError({"agreement_id": _ALREADY_IN_REVIEW})

        self._notify_division_directors(request)
        self.db_session.commit()
        return request

    def review(self, request_id: int, action: str, reviewer_notes: Optional[str]) -> ContractModificationRequest:
        """Approve or decline a contract modification request that is in review.

        All-or-nothing: on any error the session is rolled back, so a failed approval leaves no
        modification, no attached edits and no executed budget lines behind. Not gated by
        ENABLE_MODIFIED_LOE_EDITS: that flag only prevents starting a new request (see submit()),
        never resolving one already in flight (#6525).
        """
        if action not in (APPROVE, DECLINE):
            raise ValidationError({"action": "Must be APPROVE or DECLINE."})
        try:
            # Lock the request so two concurrent reviews can't both pass the IN_REVIEW check.
            # Eager-load edits/budget_line_items (as get_for_agreement/get_pending_for_user
            # already do) so the post-commit dump below doesn't lazy-load each collection with
            # its own extra query once the commit expires this instance.
            request = self.db_session.scalars(
                select(ContractModificationRequest)
                .options(
                    selectinload(ContractModificationRequest.edits),
                    selectinload(ContractModificationRequest.budget_line_items),
                )
                .where(ContractModificationRequest.id == request_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            ).first()
            if request is None:
                raise ResourceNotFoundError("ContractModificationRequest", request_id)

            user = get_current_user()
            if not self.can_review(request, user):
                raise AuthorizationError(
                    "User is not authorized to review this contract modification.",
                    "ContractModificationRequest",
                )

            if request.status != ContractModificationRequestStatus.IN_REVIEW:
                raise ValidationError({"status": "This contract modification has already been reviewed."})

            if action == APPROVE:
                self._approve(request, user)
            else:
                self._decline(request)

            request.reviewed_by_id = user.id
            request.reviewed_on = datetime.now(timezone.utc).replace(tzinfo=None)
            request.reviewer_notes = reviewer_notes
            self._close_review_requests(request)
            self._notify_submitter(request)
            self.db_session.commit()
        except Exception:
            self.db_session.rollback()
            raise
        return request

    def _decline(self, request: ContractModificationRequest) -> None:
        """Modified LOE edits go back to pending. A COR change is undone and its card removed
        (#3269): it applied when it was saved, and the contract isn't being modified for it."""
        for edit in list(request.edits):
            if edit.modification_type == ModificationEditType.ADMIN_CHANGE and edit.field == PROJECT_OFFICER_EDIT_FIELD:
                self.declined_project_officer_change = {"old": edit.old_value, "new": edit.new_value}
                request.edits.remove(edit)
                self.project_officer_revert = self._edit_service.revert_project_officer_change(request.agreement, edit)
        request.status = ContractModificationRequestStatus.DECLINED

    def _approve(self, request: ContractModificationRequest, user: User) -> None:
        # Re-run the submit-time checks before writing anything: a budget line may have been
        # executed, edited into review, or moved out of the current FY since the request was sent.
        self._get_executable_budget_lines(
            request.agreement_id, [budget_line_item.id for budget_line_item in request.budget_line_items]
        )
        # The Director reviewed the lines as they were sent; don't execute one that changed since
        # (e.g. an amount change request approved in the meantime).
        changed = [
            f"Budget line {bli.id} changed after this contract modification was sent; decline it and send a new one."
            for bli in request.budget_line_items
            if bli.updated_on and request.created_on and bli.updated_on > request.created_on
        ]
        if changed:
            raise ValidationError({"budget_line_item_ids": changed})

        de_obligation_edits = [
            edit for edit in request.edits if edit.modification_type == ModificationEditType.DE_OBLIGATION
        ]
        # One query for every de-obligation edit's budget line, shared by validate and apply
        # below instead of each fetching it separately.
        de_obligation_budget_lines = self._budget_lines_for_edits(de_obligation_edits)
        # Validated here, before anything is written, so a stale de-obligation (OPS-6489) leaves
        # the request pending exactly like a stale budget line does above.
        self._validate_de_obligation_edits(de_obligation_edits, de_obligation_budget_lines)

        edit_ids = [edit.id for edit in request.edits]
        active = active_contract_mod(request.agreement)
        if active is not None:
            # One contract mod in procurement at a time (OPS-6513): this request joins it.
            action, tracker = active
            # Lock the tracker and its Pre-Award step so a Pre-Award request can't land between
            # this check and the join.
            self.db_session.refresh(tracker, with_for_update=True)
            pre_award = tracker.get_step(ProcurementTrackerStepType.PRE_AWARD)
            if pre_award is not None:
                self.db_session.refresh(pre_award, with_for_update=True)
            if contract_mod_is_frozen(tracker):
                raise ValidationError({"action": _ACTIVE_MOD_FROZEN})
            agreement_mod = action.agreement_mod
            self._edit_service.attach_pending_edits_to_mod(request.agreement_id, agreement_mod.id, edit_ids)
            self._apply_de_obligation_edits(de_obligation_edits, de_obligation_budget_lines)
            self._execute(request)
            mod_edits = self.db_session.scalars(
                select(ContractModificationEdit).where(ContractModificationEdit.agreement_mod_id == agreement_mod.id)
            ).all()
            join_contract_mod(
                self.db_session,
                action,
                tracker,
                agreement_mod,
                list(request.budget_line_items),
                mod_type_for_edits(mod_edits, bool(request.budget_line_items or action.budget_line_items)),
            )
            self.joined_existing_mod = True
        else:
            # Starting a new mod while an earlier one's award still waits on the Budget Team, or while
            # another tracker is still active, would leave that work unreachable (the tracker tab and
            # the approval pages act on the newest tracker).
            if contract_mod_award_unapproved(request.agreement):
                raise ValidationError({"action": _MOD_AWARD_UNAPPROVED})
            if other_procurement_cycle_active(request.agreement):
                raise ValidationError({"action": _OTHER_CYCLE_ACTIVE})
            agreement_mod = AgreementMod(
                agreement_id=request.agreement_id, mod_type=mod_type(request), mod_date=date.today()
            )
            self.db_session.add(agreement_mod)
            self.db_session.flush()
            self._edit_service.attach_pending_edits_to_mod(request.agreement_id, agreement_mod.id, edit_ids)
            self._apply_de_obligation_edits(de_obligation_edits, de_obligation_budget_lines)
            self._execute(request)
            # Approval starts the agreement's contract mod procurement cycle: its Procurement
            # Tracker (OPS-6513).
            create_procurement_records_for_contract_mod(
                self.db_session,
                request.agreement,
                agreement_mod,
                list(request.budget_line_items),
                created_by=user.id,
                source="Contract modification approval",
            )

        request.status = ContractModificationRequestStatus.APPROVED
        request.agreement_mod_id = agreement_mod.id

    @staticmethod
    def _execute(request: ContractModificationRequest) -> None:
        # Set directly: the BLI update and change request paths reject Executing on an Awarded
        # agreement (validate_no_execution_status_change_on_awarded), because this approval is
        # the only way to get there.
        for budget_line_item in request.budget_line_items:
            budget_line_item.status = BudgetLineItemStatus.IN_EXECUTION

    def _budget_lines_for_edits(self, edits: list) -> dict[int, BudgetLineItem]:
        """One query for every edit's budget line, keyed by id -- avoids a round trip per edit
        in ``_validate_de_obligation_edits``/``_apply_de_obligation_edits``."""
        bli_ids = [edit.budget_line_item_id for edit in edits]
        if not bli_ids:
            return {}
        budget_line_items = self.db_session.scalars(select(BudgetLineItem).where(BudgetLineItem.id.in_(bli_ids))).all()
        return {bli.id: bli for bli in budget_line_items}

    def _validate_de_obligation_edits(self, de_obligation_edits: list, budget_lines_by_id: dict) -> None:
        """Re-validate each pending de-obligation's budget line is still Obligated and the
        requested amount still fits its current (possibly already-reduced) amount -- the line may
        have changed since the request was sent, the same risk already checked for executable
        budget lines above."""
        errors = []
        for edit in de_obligation_edits:
            bli = budget_lines_by_id.get(edit.budget_line_item_id)
            if bli is None:
                errors.append(f"Budget line {edit.budget_line_item_id} not found.")
                continue
            if bli.status != BudgetLineItemStatus.OBLIGATED:
                errors.append(f"Budget line {bli.id} is no longer in Obligated status.")
            elif Decimal(str(edit.new_value)) > (bli.amount or Decimal("0")):
                errors.append(f"Budget line {bli.id} no longer has enough obligated to de-obligate this amount.")
        if errors:
            raise ValidationError({"budget_line_item_ids": errors})

    def _apply_de_obligation_edits(self, de_obligation_edits: list, budget_lines_by_id: dict) -> None:
        """Reduce each line's obligated amount by its approved de-obligation (OPS-6489). The line
        stays Obligated even at $0 (AC6). ``total_de_obligated_amount`` only ever accumulates --
        ``can_funding_amount``/``original_obligated_amount`` (models/budget_line_items.py) add it
        back to the live ``amount``, so they stay correct across any later, repeat de-obligation
        of the same line, and even if ``amount`` is changed again for an unrelated reason."""
        for edit in de_obligation_edits:
            bli = budget_lines_by_id[edit.budget_line_item_id]
            # Re-take the request-time snapshot (record_de_obligation_request) from the line as it is
            # now, before reducing it: a superuser may have corrected the amount since the request,
            # and history derives "remaining obligated" from these values.
            edit.old_value = float(bli.amount or 0)
            edit.budget_line_original_obligated_amount = bli.original_obligated_amount
            edit.budget_line_total_de_obligated_to_date = bli.total_de_obligated_to_date
            # One cent-rounded delta for both columns: each rounds to cents on save, so applying a
            # raw sub-cent value to each would change amount + total, which is the CAN's funding.
            delta = Decimal(str(edit.new_value)).quantize(Decimal("0.01"))
            # Keep the edit, and the history built from it, in step with what was applied.
            edit.new_value = float(delta)
            bli.total_de_obligated_amount = (bli.total_de_obligated_amount or Decimal("0")) + delta
            bli.amount = (bli.amount or Decimal("0")) - delta
            bli.requested_de_obligation_amount = None

    def _get_executable_budget_lines(self, agreement_id: int, budget_line_item_ids: list[int]) -> list[BudgetLineItem]:
        """Only Planned, current-FY budget lines not already in review, and not in a Services
        Component whose addition is still awaiting approval (OPS-6440), can be executed."""
        if not budget_line_item_ids:
            return []
        budget_line_items = list(
            self.db_session.scalars(select(BudgetLineItem).where(BudgetLineItem.id.in_(budget_line_item_ids))).all()
        )
        found_ids = {bli.id for bli in budget_line_items}
        errors = [f"Budget line {bli_id} not found." for bli_id in budget_line_item_ids if bli_id not in found_ids]
        current_fiscal_year = get_current_fiscal_year()
        for bli in budget_line_items:
            if bli.agreement_id != agreement_id:
                errors.append(f"Budget line {bli.id} is not on this agreement.")
            elif bli.status != BudgetLineItemStatus.PLANNED:
                errors.append(f"Budget line {bli.id} is not in Planned status.")
            elif bli.fiscal_year != current_fiscal_year:
                errors.append(f"Budget line {bli.id} is not in the current fiscal year.")
            elif bli.in_review:
                errors.append(f"Budget line {bli.id} has changes in review.")
            elif bli.services_component is not None and bli.services_component.awaiting_add_approval:
                errors.append(f"Budget line {bli.id} is in a Services Component that is awaiting approval.")
        if errors:
            raise ValidationError({"budget_line_item_ids": errors})
        return budget_line_items

    def _notify_division_directors(self, request: ContractModificationRequest) -> None:
        directors, deputies = get_division_directors_for_agreement(request.agreement)
        fe_url = current_app.config.get("OPS_FRONTEND_URL")
        # The dedicated Mod Approval review page (OPS-6489), not the Award & Modifications tab --
        # that tab only lists edits not yet attached to a modification, so it can't be used to
        # actually approve/decline this request once it's been submitted.
        link = f"{fe_url}/agreements/{request.agreement_id}/review-modification"
        for recipient_id in set(directors) | set(deputies):
            self._notification_service.create(
                {
                    "contract_modification_request_id": request.id,
                    "title": "Contract Modification Approval Request",
                    "message": (
                        "A Contract Modification has been submitted for your review. "
                        "You can review and approve or decline it from your For Review list. "
                        f"\n\\\n\\\n[Link]({link})"
                    ),
                    "is_read": False,
                    "recipient_id": recipient_id,
                    "notification_type": NotificationType.CONTRACT_MODIFICATION_REQUEST_NOTIFICATION,
                },
                commit=False,
            )

    def _close_review_requests(self, request: ContractModificationRequest) -> None:
        """Mark the Directors' "please review" notifications for this request read. Once reviewed
        they're stale, and they share a notification type with the submitter's outcome
        notification, so left unread they'd show as an Approved / Declined alert."""
        self.db_session.execute(
            update(ContractModificationRequestNotification)
            .where(
                ContractModificationRequestNotification.contract_modification_request_id == request.id,
                ContractModificationRequestNotification.is_read.is_(False),
            )
            .values(is_read=True)
            .execution_options(synchronize_session="fetch")
        )

    def _notify_submitter(self, request: ContractModificationRequest) -> None:
        """Every mod type, de-obligation included, gets the same generic outcome message
        (Figma: the approve/decline alert never names per-line amounts, and reviewer notes are
        never embedded in the message text -- the frontend's `ContractModificationApprovalAlert`
        renders `reviewer_notes` in its own separate "Notes:" block for both outcomes). The
        per-line original/de-obligated/remaining amounts this story's AC9 asks for are shown
        elsewhere instead: the budget line's own details, and the agreement history."""
        approved = request.status == ContractModificationRequestStatus.APPROVED
        self._notification_service.create(
            {
                "contract_modification_request_id": request.id,
                "title": f"Contract Modification {'Approved' if approved else 'Declined'}",
                "message": (
                    (
                        "Your Contract Modification has been successfully approved by your Division Director, "
                        "and added to the contract modification already in procurement."
                        if self.joined_existing_mod
                        else "Your Contract Modification has been successfully approved by your Division Director, "
                        "and the procurement process has started."
                    )
                    if approved
                    else "Your Contract Modification has been declined by your Division Director."
                ),
                "is_read": False,
                "recipient_id": request.created_by,
                "notification_type": NotificationType.CONTRACT_MODIFICATION_REQUEST_NOTIFICATION,
            },
            commit=False,
        )

    @staticmethod
    def can_review(request: ContractModificationRequest, user) -> bool:
        """Whether ``user`` may approve/decline this request: a superuser, or a Division
        Director/deputy for the agreement's divisions. Shared by ``review()`` (the real
        authorization gate) and the agreement's contract-modifications GET (so the frontend
        knows whether to render the Division Director's review controls)."""
        directors, deputies = get_division_directors_for_agreement(request.agreement)
        return bool(user.is_superuser or user.id in directors or user.id in deputies)

    @staticmethod
    def _check_enabled() -> None:
        if not current_app.config.get("ENABLE_MODIFIED_LOE_EDITS", False):
            raise ValidationError({"agreement_id": "Contract modifications are not enabled."})

    @staticmethod
    def _in_review_query(agreement_id: int):
        return (
            select(ContractModificationRequest)
            .options(selectinload(ContractModificationRequest.edits))
            .where(
                ContractModificationRequest.agreement_id == agreement_id,
                ContractModificationRequest.status == ContractModificationRequestStatus.IN_REVIEW,
            )
        )


def mod_type(request: ContractModificationRequest) -> ModType:
    """The type of a mod made from this request alone; see ``mod_type_for_edits``."""
    return mod_type_for_edits(request.edits, bool(request.budget_line_items))


def mod_type_for_edits(edits, has_budget_lines: bool) -> ModType:
    """As-is for pure budget-line execution (#1008) -- including a de-obligation riding along
    with budget lines to execute and no other edit -- Admin when only Admin Changes such as a COR
    change ride along (#3269), Modified LOE when any Modified LOE edit does (#3072), and
    De-obligation when the mod is de-obligation edits only, with no budget lines (OPS-6489). A
    de-obligation riding along with a Modified LOE/Admin edit doesn't change the type. A mod that
    joined later requests (OPS-6513) is typed over all its edits and budget lines."""
    other_edits = []
    has_de_obligation = False
    for edit in edits:
        if edit.modification_type == ModificationEditType.DE_OBLIGATION:
            has_de_obligation = True
        else:
            other_edits.append(edit)
    edits = other_edits
    if not edits:
        if has_de_obligation and not has_budget_lines:
            return ModType.DE_OBLIGATION
        return ModType.AS_IS
    if all(edit.modification_type == ModificationEditType.ADMIN_CHANGE for edit in edits):
        return ModType.ADMIN
    return ModType.MODIFIED_LOE
