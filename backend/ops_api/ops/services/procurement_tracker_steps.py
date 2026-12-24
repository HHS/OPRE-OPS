"""Service for procurement tracker step operations."""

from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Dict, Optional, Tuple

from flask import current_app
from loguru import logger
from sqlalchemy import Select, and_, func, or_, select
from sqlalchemy.orm import selectinload

from models import (
    Agreement,
    AwardType,
    DefaultProcurementTrackerStep,
    OpsEvent,
    OpsEventStatus,
    OpsEventType,
    ProcurementAction,
    ProcurementActionStatus,
    ProcurementTracker,
    ProcurementTrackerStatus,
    ProcurementTrackerStep,
    ProcurementTrackerStepStatus,
    ProcurementTrackerStepType,
    User,
)
from models.budget_line_items import BudgetLineItemStatus
from models.procurement_workflow import AWARD_APPROVED_STATUS
from models.utils import generate_events_update
from ops_api.ops.services.notification_constants import AwardNotificationTitle, PreAwardNotificationTitle
from ops_api.ops.services.ops_service import ResourceNotFoundError
from ops_api.ops.validation.procurement_tracker_steps_validator import ProcurementTrackerStepsValidator


def escape_markdown(text: str) -> str:
    """
    Escape Markdown metacharacters for safe plain-text display.

    Ensures user-supplied text is displayed literally in both plain-text
    and ReactMarkdown contexts, preventing unintended formatting or links.

    Args:
        text: The text to escape

    Returns:
        Text with Markdown metacharacters escaped
    """
    # Escape backslash first to prevent double-escaping
    text = text.replace("\\", "\\\\")
    # Escape Markdown syntax characters
    text = text.replace("*", "\\*")  # Bold/italic
    text = text.replace("_", "\\_")  # Italic/bold
    text = text.replace("[", "\\[")  # Links
    text = text.replace("]", "\\]")
    text = text.replace("`", "\\`")  # Code
    text = text.replace("#", "\\#")  # Headers
    text = text.replace("+", "\\+")  # Lists
    text = text.replace("-", "\\-")  # Lists
    text = text.replace("!", "\\!")  # Images
    return text


# Action types whose award approval marks the action AWARDED: the initial award, and a contract
# mod's own procurement cycle (OPS-6513).
_AWARDABLE_ACTION_TYPES = frozenset({AwardType.NEW_AWARD, AwardType.MODIFICATION})

# (agreement column, AWARD step column) pairs copied onto the agreement on award approval.
_AWARD_STEP_FIELDS_COPIED_TO_AGREEMENT = (
    ("contract_number", "award_contract_number"),
    ("po_number", "award_purchase_order_number"),
    ("task_order_number", "award_task_order_number"),
)


def _is_contract_mod_action(procurement_action: ProcurementAction | None) -> bool:
    """A MODIFICATION action created by a Division Director's contract mod approval."""
    return (
        procurement_action is not None
        and procurement_action.award_type == AwardType.MODIFICATION
        and procurement_action.agreement_mod_id is not None
    )


class ProcurementTrackerStepService:
    """Service for procurement tracker step operations."""

    def __init__(self, db_session=None):
        """
        Initialize ProcurementTrackerStepService with a database session.

        Args:
            db_session: SQLAlchemy session. If None, uses current_app.db_session
        """
        self.db_session = db_session or current_app.db_session

    def get(self, id: int) -> ProcurementTrackerStep:
        """
        Get an individual procurement tracker step by id.

        Args:
            id: The procurement tracker step ID

        Returns:
            ProcurementTrackerStep object

        Raises:
            ResourceNotFoundError: If procurement tracker step doesn't exist
        """
        # Use with_polymorphic to enable loading of subclass relationships
        from sqlalchemy.orm import with_polymorphic

        poly = with_polymorphic(ProcurementTrackerStep, [DefaultProcurementTrackerStep])

        stmt = (
            select(poly)
            .where(poly.id == id)
            .options(
                selectinload(poly.procurement_tracker),
                # Load all user relationships that may be serialized
                selectinload(poly.DefaultProcurementTrackerStep.acquisition_planning_completed_by_user),
                selectinload(poly.DefaultProcurementTrackerStep.pre_solicitation_completed_by_user),
                selectinload(poly.DefaultProcurementTrackerStep.solicitation_completed_by_user),
                selectinload(poly.DefaultProcurementTrackerStep.evaluation_completed_by_user),
                selectinload(poly.DefaultProcurementTrackerStep.pre_award_completed_by_user),
                selectinload(poly.DefaultProcurementTrackerStep.pre_award_requested_by_user),
                selectinload(poly.DefaultProcurementTrackerStep.pre_award_approval_responded_by_user),
                selectinload(poly.DefaultProcurementTrackerStep.pre_award_requisition_approved_by_user),
                selectinload(poly.DefaultProcurementTrackerStep.award_completed_by_user),
                selectinload(poly.DefaultProcurementTrackerStep.award_approval_requested_by_user),
                selectinload(poly.DefaultProcurementTrackerStep.award_approval_responded_by_user),
                selectinload(poly.DefaultProcurementTrackerStep.award_vendor),
            )
        )
        step = self.db_session.scalar(stmt)

        if step:
            return step
        else:
            raise ResourceNotFoundError("ProcurementTrackerStep", id)

    def update(  # noqa: C901
        self, id: int, data: Dict[str, Any], current_user: User
    ) -> Tuple[ProcurementTrackerStep, int]:
        """
        Update a procurement tracker step.

        Args:
            id: The procurement tracker step ID
            data: Dictionary of fields to update

        Returns:
            Tuple of (updated ProcurementTrackerStep object, HTTP status code)

        Raises:
            ResourceNotFoundError: If procurement tracker step doesn't exist
        """
        logger.debug(f"Updating procurement tracker step {id} with data: {data}")

        step = self.get(id)
        validator = ProcurementTrackerStepsValidator()
        validator.update_validators_for_step(step, data)
        validator.validate_step(
            procurement_tracker_step=step,
            user=current_user,
            updated_fields=data,
            db_session=self.db_session,
        )
        # Capture old state of approval fields before any modifications
        # Used to detect state transitions for notification logic
        old_approval_requested = step.pre_award_approval_requested
        old_approval_status = step.pre_award_approval_status
        old_requisition_approved_by = step.pre_award_requisition_approved_by
        # AWARD step captures (OPS-2280)
        old_award_approval_requested = step.award_approval_requested
        old_award_approval_status = step.award_approval_status
        # Map API field names to model field names for step-specific fields
        field_mapping = {
            "acquisition_planning": {
                "task_completed_by": "acquisition_planning_task_completed_by",
                "date_completed": "acquisition_planning_date_completed",
                "notes": "acquisition_planning_notes",
            },
            "pre_solicitation": {
                "task_completed_by": "pre_solicitation_task_completed_by",
                "date_completed": "pre_solicitation_date_completed",
                "notes": "pre_solicitation_notes",
                "target_completion_date": "pre_solicitation_target_completion_date",
                "draft_solicitation_date": "pre_solicitation_draft_solicitation_date",
            },
            "solicitation": {
                "task_completed_by": "solicitation_task_completed_by",
                "date_completed": "solicitation_date_completed",
                "notes": "solicitation_notes",
                "solicitation_period_start_date": "solicitation_period_start_date",
                "solicitation_period_end_date": "solicitation_period_end_date",
            },
            "evaluation": {
                "task_completed_by": "evaluation_task_completed_by",
                "date_completed": "evaluation_date_completed",
                "notes": "evaluation_notes",
                "target_completion_date": "evaluation_target_completion_date",
            },
            "pre_award": {
                "task_completed_by": "pre_award_task_completed_by",
                "date_completed": "pre_award_date_completed",
                "notes": "pre_award_notes",
                "target_completion_date": "pre_award_target_completion_date",
                "approval_requested": "pre_award_approval_requested",
                "approval_requested_date": "pre_award_approval_requested_date",
                "approval_requested_by": "pre_award_approval_requested_by",
                "requestor_notes": "pre_award_requestor_notes",
                "approval_status": "pre_award_approval_status",
                "approval_responded_by": "pre_award_approval_responded_by",
                "approval_responded_date": "pre_award_approval_responded_date",
                "reviewer_notes": "pre_award_approval_reviewer_notes",
                # Budget team requisition fields (user-provided only)
                "requisition_number": "pre_award_requisition_number",
                "requisition_date": "pre_award_requisition_date",
                # requisition_approved_by and requisition_approved_date are SERVER-CONTROLLED
            },
            "award": {
                "task_completed_by": "award_task_completed_by",
                "date_completed": "award_date_completed",
                "notes": "award_notes",
                "target_completion_date": "award_target_completion_date",
                "approval_requested": "award_approval_requested",
                "approval_requested_date": "award_approval_requested_date",
                "approval_requested_by": "award_approval_requested_by",
                "requestor_notes": "award_requestor_notes",
                "approval_status": "award_approval_status",
                "approval_responded_by": "award_approval_responded_by",
                "approval_responded_date": "award_approval_responded_date",
                "reviewer_notes": "award_approval_reviewer_notes",
                # OPS-1640: Award vendor and contract information fields
                "vendor_id": "award_vendor_id",
                "contract_number": "award_contract_number",
                "award_amount": "award_amount",
                "award_date": "award_date",
                # OPS-5892: additional award fields
                "agreement_title": "award_agreement_title",
                "modification_number": "award_modification_number",
                "purchase_order_number": "award_purchase_order_number",
                "task_order_number": "award_task_order_number",
            },
        }

        if step.step_type == ProcurementTrackerStepType.ACQUISITION_PLANNING:
            active_mapping = field_mapping["acquisition_planning"]
        elif step.step_type == ProcurementTrackerStepType.PRE_SOLICITATION:
            active_mapping = field_mapping["pre_solicitation"]
        elif step.step_type == ProcurementTrackerStepType.SOLICITATION:
            active_mapping = field_mapping["solicitation"]
        elif step.step_type == ProcurementTrackerStepType.EVALUATION:
            active_mapping = field_mapping["evaluation"]
        elif step.step_type == ProcurementTrackerStepType.PRE_AWARD:
            active_mapping = field_mapping["pre_award"]
        elif step.step_type == ProcurementTrackerStepType.AWARD:
            active_mapping = field_mapping["award"]
        else:
            active_mapping = {}

        # Server-control requisition approval audit fields
        # Must be checked BEFORE field mapping, since we need to detect the transition
        if step.step_type == ProcurementTrackerStepType.PRE_AWARD:
            self._handle_requisition_approval(step, data, current_user)

        # Pop request-only fields before field update loop (not model fields)
        data.pop("is_draft", None)
        obligated_date = data.pop("obligated_date", None)

        # Update fields
        for key, value in data.items():
            # Use mapped field name if it exists, otherwise use the original key
            model_field = active_mapping.get(key, None)

            if model_field and hasattr(step, model_field):
                setattr(step, model_field, value)
                logger.debug(f"Set {model_field} = {value}")
            elif hasattr(step, key):
                # For fields that do not need to be mapped
                setattr(step, key, value)
            else:
                logger.warning(f"Field {model_field} does not exist on ProcurementTrackerStep")

        # Always set approval_requested_by to current user when approval is requested
        # This is server-controlled and never accepted from the client
        # Determine field prefix based on step type
        approval_prefix = None
        if step.step_type == ProcurementTrackerStepType.PRE_AWARD:
            approval_prefix = "pre_award_"
        elif step.step_type == ProcurementTrackerStepType.AWARD:
            approval_prefix = "award_"

        if approval_prefix and data.get("approval_requested") is True:
            # Clear previous response fields to allow new review cycle (e.g., after decline)
            setattr(step, f"{approval_prefix}approval_status", None)
            setattr(step, f"{approval_prefix}approval_responded_by", None)
            setattr(step, f"{approval_prefix}approval_responded_date", None)
            setattr(step, f"{approval_prefix}approval_reviewer_notes", None)
            logger.debug(f"Cleared previous {approval_prefix}approval response fields for new request")

            setattr(step, f"{approval_prefix}approval_requested_by", current_user.id)
            logger.debug(f"Set {approval_prefix}approval_requested_by = {current_user.id} (server-controlled)")

        # Always set approval_responded_by and date when approval_status is set
        # These are server-controlled and never accepted from the client
        if approval_prefix and data.get("approval_status") in ["APPROVED", "DECLINED"]:
            setattr(step, f"{approval_prefix}approval_responded_by", current_user.id)
            setattr(step, f"{approval_prefix}approval_responded_date", date.today())
            logger.debug(
                f"Set {approval_prefix}approval_responded_by = {current_user.id}, "
                f"{approval_prefix}approval_responded_date = {date.today()} (server-controlled)"
            )

        # Handle COMPLETED status
        self._advance_active_step_if_needed(step, data, current_user)

        # Flush to get IDs without committing (keeps transaction open)
        self.db_session.flush()

        # Handle approval notifications in same transaction
        self._handle_approval_notifications(
            step,
            data,
            current_user,
            old_approval_requested=old_approval_requested,
            old_approval_status=old_approval_status,
            old_requisition_approved_by=old_requisition_approved_by,
        )

        # Handle award-specific side effects (OPS-2280)
        if step.step_type == ProcurementTrackerStepType.AWARD:
            new_award_status = data.get("approval_status")
            self._handle_award_approval(step, new_award_status, obligated_date, current_user)
            self._handle_award_approval_notifications(
                step=step,
                data=data,
                current_user=current_user,
                old_award_approval_requested=old_award_approval_requested,
                old_award_approval_status=old_award_approval_status,
            )

        # Commit once after all operations (atomic transaction)
        self.db_session.commit()

        # Re-fetch with all relationships loaded using with_polymorphic
        from sqlalchemy.orm import with_polymorphic

        poly = with_polymorphic(ProcurementTrackerStep, [DefaultProcurementTrackerStep])

        stmt_reload = (
            select(poly)
            .where(poly.id == step.id)
            .options(
                selectinload(poly.procurement_tracker),
                # Load all user relationships that may be serialized
                selectinload(poly.DefaultProcurementTrackerStep.acquisition_planning_completed_by_user),
                selectinload(poly.DefaultProcurementTrackerStep.pre_solicitation_completed_by_user),
                selectinload(poly.DefaultProcurementTrackerStep.solicitation_completed_by_user),
                selectinload(poly.DefaultProcurementTrackerStep.evaluation_completed_by_user),
                selectinload(poly.DefaultProcurementTrackerStep.pre_award_completed_by_user),
                selectinload(poly.DefaultProcurementTrackerStep.pre_award_requested_by_user),
                selectinload(poly.DefaultProcurementTrackerStep.pre_award_approval_responded_by_user),
                selectinload(poly.DefaultProcurementTrackerStep.pre_award_requisition_approved_by_user),
                selectinload(poly.DefaultProcurementTrackerStep.award_completed_by_user),
                selectinload(poly.DefaultProcurementTrackerStep.award_approval_requested_by_user),
                selectinload(poly.DefaultProcurementTrackerStep.award_approval_responded_by_user),
                selectinload(poly.DefaultProcurementTrackerStep.award_vendor),
            )
        )
        step = self.db_session.scalar(stmt_reload)

        logger.debug(f"Successfully updated procurement tracker step {id}")

        return step, 200

    def _advance_active_step_if_needed(self, step, data, current_user: User):
        if data.get("status") == ProcurementTrackerStepStatus.COMPLETED or (
            isinstance(data.get("status"), str) and data.get("status") == "COMPLETED"
        ):
            # Set step_completed_date to today
            step.step_completed_date = date.today()
            logger.debug(f"Set step_completed_date to {date.today()}")

            # Get the procurement tracker and all its steps
            procurement_tracker = step.procurement_tracker

            # Capture old state before making changes
            old_tracker_dict = procurement_tracker.to_dict()
            tracker_modified = False

            all_steps = sorted(procurement_tracker.steps, key=lambda s: s.step_number)

            # The next step this cycle needs: SKIPPED steps (e.g. 2-4 on an As-Is contract mod,
            # OPS-6513) are jumped over, so completing step 1 there activates step 5.
            next_step = next(
                (
                    s
                    for s in all_steps
                    if s.step_number > step.step_number and s.status != ProcurementTrackerStepStatus.SKIPPED
                ),
                None,
            )

            # Check if this is not the final step
            if next_step:
                procurement_tracker.active_step_number = next_step.step_number
                tracker_modified = True
                logger.debug(f"Set active_step_number to {procurement_tracker.active_step_number}")

                next_step.step_start_date = date.today()
                next_step.status = ProcurementTrackerStepStatus.ACTIVE
                logger.debug(f"Set next step (step {next_step.step_number}) step_start_date to {date.today()}")
                logger.debug(f"Set next step (step {next_step.step_number}) status to ACTIVE")
            else:
                logger.debug("This is the final step; marking procurement tracker as completed.")
                procurement_tracker.status = ProcurementTrackerStatus.COMPLETED
                tracker_modified = True

                if procurement_tracker.procurement_action:
                    procurement_action = self.db_session.get(ProcurementAction, procurement_tracker.procurement_action)
                    if procurement_action and procurement_action.award_type in _AWARDABLE_ACTION_TYPES:
                        # Only mark AWARDED on step completion if Budget Team has already approved
                        # (award_approval_status == AWARD_APPROVED_STATUS). If approval is still pending,
                        # the agreement will be awarded when Budget Team approves via _handle_award_approval.
                        if procurement_action.status == ProcurementActionStatus.AWARDED:
                            logger.debug(
                                "Procurement action already AWARDED by budget team approval — skipping on step completion"
                            )
                        elif (
                            isinstance(step, DefaultProcurementTrackerStep)
                            and step.award_approval_status == AWARD_APPROVED_STATUS
                        ):
                            procurement_action.status = ProcurementActionStatus.AWARDED
                            # Normally unreachable: award approval (_handle_award_approval) already sets
                            # status=AWARDED and date_awarded_obligated together, so the AWARDED guard above
                            # short-circuits this branch. This only fires in a legacy/edge ordering where
                            # approval_status is APPROVED but the action was never marked AWARDED and no date
                            # was recorded — fall back to today so the action is not left without a date.
                            if procurement_action.date_awarded_obligated is None:
                                procurement_action.date_awarded_obligated = date.today()
                                logger.debug(
                                    f"Set procurement action status to AWARDED and award_date to {date.today()}"
                                )
                        else:
                            logger.debug(
                                "Skipping AWARDED status on step completion — award approval not yet granted by Budget Team"
                            )

            # Create UPDATE_PROCUREMENT_TRACKER event if tracker was modified
            if tracker_modified:
                self._create_update_procurement_tracker_event(procurement_tracker, old_tracker_dict, current_user)

    def _create_update_procurement_tracker_event(
        self, procurement_tracker, old_tracker_dict: dict, current_user: User
    ) -> None:
        """
        Create an UPDATE_PROCUREMENT_TRACKER event for tracker changes.

        Args:
            procurement_tracker: The updated ProcurementTracker instance
            old_tracker_dict: Dictionary of the tracker's state before update
            current_user: User making the update
        """
        # Generate event updates comparing old and new state
        events_update = generate_events_update(
            old_tracker_dict, procurement_tracker.to_dict(), procurement_tracker.agreement_id, current_user.id
        )

        # Create the event
        event = OpsEvent(
            event_type=OpsEventType.UPDATE_PROCUREMENT_TRACKER,
            event_status=OpsEventStatus.SUCCESS,
            created_by=current_user.id,
            event_details={
                "procurement_tracker_updates": events_update,
                "procurement_tracker": procurement_tracker.to_dict(),
            },
        )
        self.db_session.add(event)
        logger.debug(
            f"Created UPDATE_PROCUREMENT_TRACKER event for tracker {procurement_tracker.id} "
            f"(agreement {procurement_tracker.agreement_id})"
        )

    def _handle_requisition_approval(self, step, data, current_user):
        """
        Detect when requisition is being approved and auto-set audit fields.

        Budget team approves by providing requisition_number and requisition_date.
        Approval triggers when BOTH fields are present AND is_draft flag is not True.

        When is_draft=True, the update is treated as a partial save and approval logic is skipped.
        This allows users to save requisition # and date separately without triggering approval.

        Args:
            step: The ProcurementTrackerStep being updated
            data: The update data dictionary
            current_user: User making the update
        """
        # Check if requisition fields are being modified
        requisition_fields_present = "requisition_number" in data or "requisition_date" in data

        # Enforce BUDGET_TEAM authorization for any requisition field modification
        if requisition_fields_present:
            from ops_api.ops.services.ops_service import AuthorizationError

            user_role_names = [role.name for role in current_user.roles]
            if "BUDGET_TEAM" not in user_role_names and "SYSTEM_OWNER" not in user_role_names:
                raise AuthorizationError(
                    f"User {current_user.id} does not have BUDGET_TEAM or SYSTEM_OWNER role required for requisition entry",
                    "ProcurementTrackerStep",
                )

        # Skip approval logic for draft saves
        is_draft_save = data.get("is_draft", False)
        if is_draft_save:
            logger.debug("Draft save detected (is_draft=True), skipping approval logic")
            return

        # Check if not already approved
        if step.pre_award_requisition_approved_by is not None:
            return  # Already approved, nothing to do

        # Get field values from update data or existing step
        new_requisition_number = data.get("requisition_number")
        new_requisition_date = data.get("requisition_date")

        # Determine if both fields will be present after this update
        requisition_number_present = new_requisition_number is not None or step.pre_award_requisition_number is not None
        requisition_date_present = new_requisition_date is not None or step.pre_award_requisition_date is not None

        # Trigger approval if EITHER field is being set in this update AND both fields will be present
        requisition_being_approved = (
            (new_requisition_number is not None or new_requisition_date is not None)  # Either field being set
            and requisition_number_present
            and requisition_date_present
        )

        if requisition_being_approved:
            # Verify BUDGET_TEAM or SYSTEM_OWNER role authorization
            from ops_api.ops.services.ops_service import AuthorizationError

            user_role_names = [role.name for role in current_user.roles]
            if "BUDGET_TEAM" not in user_role_names and "SYSTEM_OWNER" not in user_role_names:
                raise AuthorizationError(
                    f"User {current_user.id} does not have BUDGET_TEAM or SYSTEM_OWNER role required for requisition approval",
                    "ProcurementTrackerStep",
                )

            # Server-control: Set approval audit trail
            step.pre_award_requisition_approved_by = current_user.id
            step.pre_award_requisition_approved_date = date.today()
            logger.debug(
                f"Auto-set requisition approval audit: approved_by={current_user.id}, approved_date={date.today()}"
            )

    def _handle_approval_notifications(
        self,
        step: ProcurementTrackerStep,
        data: Dict[str, Any],
        current_user: User,
        old_approval_requested: Optional[bool] = None,
        old_approval_status: Optional[str] = None,
        old_requisition_approved_by: Optional[int] = None,
    ) -> None:
        """
        Send notifications when approval is requested or responded to.

        Only sends notifications when state TRANSITIONS occur:
        - Approval request: when pre_award_approval_requested changes from False/None → True
        - Approval response: when pre_award_approval_status changes to APPROVED/DECLINED for first time
        - Budget team requisition: when pre_award_requisition_approved_by changes from None → user_id

        Args:
            step: The updated procurement tracker step
            data: The update data
            current_user: User making the update
            old_approval_requested: Previous value of pre_award_approval_requested before update
            old_approval_status: Previous value of pre_award_approval_status before update
            old_requisition_approved_by: Previous value of pre_award_requisition_approved_by before update
        """
        # AWARD steps have their own notification handler (_handle_award_approval_notifications)
        if step.step_type == ProcurementTrackerStepType.AWARD:
            return

        from models import NotificationType
        from ops_api.ops.services.notifications import NotificationService

        notification_service = NotificationService(self.db_session)
        agreement = step.procurement_tracker.agreement

        # Case 1: Approval was just requested - notify reviewers
        # Only send if approval_requested changed from False/None → True
        new_approval_requested = data.get("approval_requested") is True and step.pre_award_approval_requested
        approval_request_transitioned = new_approval_requested and (
            old_approval_requested is None or old_approval_requested is False
        )
        if approval_request_transitioned:
            recipient_ids = self._get_approval_reviewers(agreement)

            fe_url = current_app.config.get("OPS_FRONTEND_URL", "http://localhost:3000")
            review_url = f"{fe_url}/agreements/{agreement.id}/review-pre-award"

            for recipient_id in recipient_ids:
                notification_service.create(
                    {
                        "title": PreAwardNotificationTitle.APPROVAL_REQUEST,
                        "message": (
                            f"A pre-award approval has been requested for Agreement {agreement.display_name}. "
                            f"Please review and respond.\n\n[Review Request]({review_url})"
                        ),
                        "is_read": False,
                        "recipient_id": recipient_id,
                        "notification_type": NotificationType.PRE_AWARD_APPROVAL_NOTIFICATION,
                        "procurement_tracker_step_id": step.id,
                    },
                    commit=False,
                )
            logger.debug(f"Created {len(recipient_ids)} pre-award approval request notifications")

        # Case 2: Approval was approved/declined
        # Only send if approval_status changed from None → APPROVED/DECLINED
        new_approval_status = data.get("approval_status")
        approval_response_transitioned = new_approval_status in ["APPROVED", "DECLINED"] and old_approval_status is None

        if approval_response_transitioned:
            if new_approval_status == "APPROVED":
                # DD approved - notify BUDGET_TEAM members (not requester)
                self._notify_budget_team_for_requisition_review(step, agreement, current_user, notification_service)

                # Dismiss the DD's "in review" notification now that they've responded
                self._dismiss_notifications_by_title(
                    PreAwardNotificationTitle.APPROVAL_REQUEST, step.id, "'in review' notifications after DD approval"
                )

            elif new_approval_status == "DECLINED":
                # DD declined - notify requester (existing behavior)
                self._notify_requester_of_decline(step, agreement, current_user, notification_service)

                # Only dismiss "in review" notification when DD declines (requester needs to see it until budget team approves)
                self._dismiss_notifications_by_title(
                    PreAwardNotificationTitle.APPROVAL_REQUEST, step.id, "'in review' notifications after decline"
                )

        # Case 3: Budget Team Requisition Approval
        # Only send if requisition_approved_by changed from None → {user_id}
        new_requisition_approved_by = step.pre_award_requisition_approved_by
        requisition_approval_transitioned = (
            new_requisition_approved_by is not None and old_requisition_approved_by is None
        )

        if requisition_approval_transitioned:
            # Budget team approved requisition - notify original requester
            if step.pre_award_approval_requested_by:
                title, message = self._requisition_approved_title_and_message(step)

                # Include Director's approval notes if they exist
                if step.pre_award_approval_reviewer_notes and step.pre_award_approval_reviewer_notes.strip():
                    reviewer_notes_text = step.pre_award_approval_reviewer_notes.strip()
                    # Escape Markdown metacharacters to ensure notes display literally
                    reviewer_notes_text = escape_markdown(reviewer_notes_text)
                    message += f"\n\n**Notes:** {reviewer_notes_text}"

                notification_service.create(
                    {
                        "title": title,
                        "message": message,
                        "is_read": False,
                        "recipient_id": step.pre_award_approval_requested_by,
                        "notification_type": NotificationType.PRE_AWARD_APPROVAL_NOTIFICATION,
                        "procurement_tracker_step_id": step.id,
                    },
                    commit=False,
                )
                logger.debug("Created pre-award requisition approved notification for original requester")

            # Auto-dismiss budget team requisition review notifications
            self._dismiss_notifications_by_title(
                PreAwardNotificationTitle.BUDGET_TEAM_REVIEW_REQUIRED,
                step.id,
                "budget team requisition review notifications",
            )

            # Also dismiss the original "in review" notification for requester (workflow complete)
            self._dismiss_notifications_by_title(
                PreAwardNotificationTitle.APPROVAL_REQUEST,
                step.id,
                "'in review' notification for requester after budget team approval",
            )

    def _notify_budget_team_for_requisition_review(self, step, agreement, current_user, notification_service):
        """Notify budget team members that DD has approved and requisition review is required."""
        from sqlalchemy import select

        from models import NotificationType, User
        from models.users import Role

        # Get all budget team members
        budget_team_query = select(User.id).join(User.roles).where(Role.name == "BUDGET_TEAM")
        budget_team_ids = self.db_session.execute(budget_team_query).scalars().all()

        fe_url = current_app.config.get("OPS_FRONTEND_URL", "http://localhost:3000")
        # TODO (PR3/PR4): This URL points to budget requisition review page to be implemented
        review_url = f"{fe_url}/agreements/{agreement.id}/review-budget-requisition"

        # Fetch requester user object to include their name in the notification
        requester = self.db_session.get(User, step.pre_award_approval_requested_by)
        requester_name = requester.full_name if requester else "Unknown User"

        message = (
            f"{current_user.full_name} approved the agreement for pre-award as requested by {requester_name} "
            f"and it is now ready for the Budget Team to submit the requisition.\n\n[Review Agreement]({review_url})"
        )

        # Send notification to each budget team member
        for budget_team_id in budget_team_ids:
            notification_service.create(
                {
                    "title": PreAwardNotificationTitle.BUDGET_TEAM_REVIEW_REQUIRED,
                    "message": message,
                    "is_read": False,
                    "recipient_id": budget_team_id,
                    "notification_type": NotificationType.PRE_AWARD_APPROVAL_NOTIFICATION,
                    "procurement_tracker_step_id": step.id,
                },
                commit=False,
            )
        logger.debug(f"Created budget team requisition review notifications for {len(budget_team_ids)} members")

    def _requisition_approved_title_and_message(self, step) -> tuple[str, str]:
        """The requester's Pre-Award approved alert: a contract mod's has its own copy (OPS-6513)."""
        if self._is_contract_mod_step(step):
            return (
                PreAwardNotificationTitle.MOD_REQUISITION_APPROVED,
                "This agreement modification has been approved for Pre-Award. The Division Director has "
                "approved and the Budget Team has submitted the requisition. Please continue your progress "
                "in the Procurement Tracker.",
            )
        return (
            PreAwardNotificationTitle.REQUISITION_APPROVED,
            "This agreement has been approved for Pre-Award. The Division Director has approved and the "
            "Budget Team has submitted the requisition. Please upload the Final Consensus Memo to the HHS "
            "Consolidated Acquisition Solution (HCAS), and continue your progress in the Procurement Tracker.",
        )

    def _is_contract_mod_step(self, step) -> bool:
        """Whether the step belongs to a contract mod's tracker (OPS-6513)."""
        action_id = step.procurement_tracker.procurement_action if step.procurement_tracker else None
        return _is_contract_mod_action(self.db_session.get(ProcurementAction, action_id) if action_id else None)

    def _award_approved_title_and_message(self, step, agreement, current_user) -> tuple[str, str]:
        """The Award approved alert: a contract mod's has its own copy (OPS-6513)."""
        if self._is_contract_mod_step(step):
            return (
                AwardNotificationTitle.MOD_APPROVED,
                f"The modification award for Agreement {agreement.display_name} has been approved by "
                f"{current_user.full_name}.",
            )
        return (
            AwardNotificationTitle.APPROVED,
            f"The award for Agreement {agreement.display_name} has been approved by {current_user.full_name}.",
        )

    def _notify_requester_of_decline(self, step, agreement, current_user, notification_service):
        """Notify requester that their pre-award approval request was declined."""
        from models import NotificationType

        if step.pre_award_approval_requested_by:
            if self._is_contract_mod_step(step):
                title = PreAwardNotificationTitle.MOD_APPROVAL_DECLINED
                message = (
                    "This agreement modification has been declined for Pre-Award. "
                    "Please make any necessary changes and resubmit for approval."
                )
            else:
                title = PreAwardNotificationTitle.APPROVAL_DECLINED
                message = (
                    "This agreement has been declined for Pre-Award. "
                    "Please do not upload the Final Consensus Memo to the HHS Consolidated Acquisition Solution (HCAS) "
                    "until changes have been made and re-submitted for approval."
                )
            if step.pre_award_approval_reviewer_notes and step.pre_award_approval_reviewer_notes.strip():
                reviewer_notes_text = step.pre_award_approval_reviewer_notes.strip()
                # Escape Markdown metacharacters to ensure notes display literally in both
                # SimpleAlert (plain text) and NotificationCenter/LogItem (ReactMarkdown).
                # Prevents user-supplied markdown from rendering as formatting or clickable links.
                reviewer_notes_text = escape_markdown(reviewer_notes_text)
                message += f"\n\n**Notes:** {reviewer_notes_text}"

            notification_service.create(
                {
                    "title": title,
                    "message": message,
                    "is_read": False,
                    "recipient_id": step.pre_award_approval_requested_by,
                    "notification_type": NotificationType.PRE_AWARD_APPROVAL_NOTIFICATION,
                    "procurement_tracker_step_id": step.id,
                },
                commit=False,
            )
            logger.debug("Created pre-award approval declined notification for submitter")

    def _get_approval_reviewers(self, agreement) -> set[int]:
        """
        Get user IDs who can approve pre-award requests.

        Returns IDs of Division Directors, Deputy Division Directors, and System Owners.
        NOTE: BUDGET_TEAM is explicitly excluded here - they are notified separately
        AFTER director approval (see _notify_budget_team_for_requisition_review).

        Args:
            agreement: The agreement to get reviewers for

        Returns:
            Set of user IDs authorized to review
        """
        from models import Role
        from ops_api.ops.utils.agreements_helpers import get_pre_award_notification_directors_for_agreement

        reviewer_ids = set()

        # Get division directors via PLANNED/IN_EXECUTION BLIs only — those are the BLIs
        # being submitted for pre-award approval.
        directors, deputies = get_pre_award_notification_directors_for_agreement(agreement)
        reviewer_ids.update(directors)
        reviewer_ids.update(deputies)

        # Get SYSTEM_OWNER users (BUDGET_TEAM excluded - they are notified after DD approval)
        role_based_users = (
            self.db_session.execute(select(User.id).where(User.roles.any(Role.name == "SYSTEM_OWNER"))).scalars().all()
        )
        reviewer_ids.update(role_based_users)

        return reviewer_ids

    def _dismiss_notifications_by_title(self, title: str, step_id: int, log_message: str) -> None:
        """
        Dismiss all unread notifications with given title for a step.

        Args:
            title: Notification title to match
            step_id: Procurement tracker step ID
            log_message: Descriptive message for logging
        """
        from sqlalchemy import and_, update

        from models import AwardApprovalNotification, PreAwardApprovalNotification

        # Dismiss from whichever notification table holds records with this title + step
        for notification_model in (PreAwardApprovalNotification, AwardApprovalNotification):
            dismiss_result = self.db_session.execute(
                update(notification_model)
                .where(
                    and_(
                        notification_model.title == title,
                        notification_model.is_read.is_(False),
                        notification_model.procurement_tracker_step_id == step_id,
                    )
                )
                .values(is_read=True)
            )
            if dismiss_result.rowcount:
                logger.debug(
                    f"Auto-dismissed {dismiss_result.rowcount} {log_message} from {notification_model.__name__}"
                )

    def _apply_agreement_filter(self, stmt: Select[tuple[ProcurementTrackerStep]], agreement_id: list[int] | int):
        """Apply agreement_id filter to the query."""
        if agreement_id:
            from models import ProcurementTracker

            agreement_ids = agreement_id if isinstance(agreement_id, list) else [agreement_id]
            # Use join and where clause to filter by agreement_id through the relationship
            stmt = stmt.join(ProcurementTrackerStep.procurement_tracker).where(
                ProcurementTracker.agreement_id.in_(agreement_ids)
            )
        return stmt

    def _apply_pagination(
        self, stmt: Select[tuple[ProcurementTrackerStep]], limit: list[int] | int, offset: list[int] | int
    ):
        """Apply pagination to the query."""
        if limit is not None:
            limit_value = limit[0] if isinstance(limit, list) else limit
            stmt = stmt.limit(limit_value)

        if offset is not None:
            offset_value = offset[0] if isinstance(offset, list) else offset
            stmt = stmt.offset(offset_value)

        return stmt

    def get_list(
        self,
        agreement_id: Optional[list[int]] = None,
        limit: Optional[list[int] | int] = None,
        offset: Optional[list[int] | int] = None,
    ) -> tuple[list[ProcurementTrackerStep], dict[str, int]]:
        """
        Get a list of procurement tracker steps with optional filtering and pagination.

        Args:
            agreement_id: Filter by agreement IDs
            limit: Maximum number of results
            offset: Number of results to skip

        Returns:
            Tuple of (list of ProcurementTrackerStep objects, metadata dict with count/limit/offset)
        """
        # Build base query with eager loading
        stmt = select(ProcurementTrackerStep).options(
            selectinload(ProcurementTrackerStep.procurement_tracker),
        )

        # Extract pagination values
        limit_value = limit[0] if limit and isinstance(limit, list) else (limit or 10)
        offset_value = offset[0] if offset and isinstance(offset, list) else (offset or 0)

        # Apply filters
        stmt = self._apply_agreement_filter(stmt, agreement_id)

        # Get total count before pagination
        count_stmt = select(func.count()).select_from(stmt.subquery())
        total_count = self.db_session.scalar(count_stmt) or 0

        # Apply pagination
        stmt = self._apply_pagination(stmt, limit, offset)

        # Execute query
        results = self.db_session.execute(stmt).scalars().all()

        metadata = {
            "count": total_count,
            "limit": limit_value,
            "offset": offset_value,
        }

        return list(results), metadata

    def get_pending_approvals_for_user(self, user_id: int) -> list[ProcurementTrackerStep]:
        """
        Get all pending pre-award approval requests that a user can review.

        Args:
            user_id: The user ID to check permissions for

        Returns:
            List of ProcurementTrackerStep objects with pending approvals
        """
        from sqlalchemy import and_, or_

        from models import (
            CAN,
            Agreement,
            BudgetLineItem,
            DefaultProcurementTrackerStep,
            Division,
            Portfolio,
            ProcurementTracker,
        )

        # Get user roles first
        user = self.db_session.get(User, user_id)
        if not user:
            return []

        user_role_names = [role.name for role in user.roles]

        # Build base query for steps with pending pre-award approvals
        # Use DefaultProcurementTrackerStep since pre_award_approval_requested is on the subclass
        stmt = (
            select(DefaultProcurementTrackerStep)
            .join(DefaultProcurementTrackerStep.procurement_tracker)
            .join(ProcurementTracker.agreement)
            .options(
                selectinload(DefaultProcurementTrackerStep.procurement_tracker).selectinload(
                    ProcurementTracker.agreement
                ),
            )
            .where(
                and_(
                    DefaultProcurementTrackerStep.step_type == ProcurementTrackerStepType.PRE_AWARD,
                    DefaultProcurementTrackerStep.pre_award_approval_requested.is_(True),
                    or_(
                        DefaultProcurementTrackerStep.pre_award_approval_status.is_(None),
                        DefaultProcurementTrackerStep.pre_award_approval_status == "PENDING",
                    ),
                )
            )
        )

        # If user is SYSTEM_OWNER, they can see all pending approvals
        # NOTE: BUDGET_TEAM is excluded here - they use get_pending_requisitions_for_user() instead
        if "SYSTEM_OWNER" in user_role_names:
            results = self.db_session.execute(stmt.distinct()).scalars().all()
            return list(results)

        # For REVIEWER_APPROVER role or division directors/deputies, filter by division
        if "REVIEWER_APPROVER" in user_role_names:
            # Add joins to reach division table
            stmt = (
                stmt.outerjoin(Agreement.budget_line_items)
                .outerjoin(BudgetLineItem.can)
                .outerjoin(CAN.portfolio)
                .outerjoin(Portfolio.division)
                .where(
                    or_(
                        Division.division_director_id == user_id,
                        Division.deputy_division_director_id == user_id,
                    )
                )
            )
            results = self.db_session.execute(stmt.distinct()).scalars().all()
            return list(results)

        # For all other users, allow access when they are the division director/deputy
        # for the related agreement. This keeps the pending approvals list aligned
        # with reviewer notification recipients.
        stmt = (
            stmt.outerjoin(Agreement.budget_line_items)
            .outerjoin(BudgetLineItem.can)
            .outerjoin(CAN.portfolio)
            .outerjoin(Portfolio.division)
            .where(
                or_(
                    Division.division_director_id == user_id,
                    Division.deputy_division_director_id == user_id,
                )
            )
        )
        results = self.db_session.execute(stmt.distinct()).scalars().all()
        return list(results)

    def get_pending_requisitions_for_user(self, user_id: int) -> list[ProcurementTrackerStep]:
        """
        Get all pending budget team requisition reviews for a user.

        Returns steps where:
        - DD has approved (approval_status = 'APPROVED')
        - Budget team hasn't approved requisition yet (requisition_approved_by IS NULL)
        - User has BUDGET_TEAM role

        Args:
            user_id: The user ID to check permissions for

        Returns:
            List of ProcurementTrackerStep objects with pending requisitions
        """
        # Get user roles
        user = self.db_session.get(User, user_id)
        if not user:
            return []

        user_role_names = [role.name for role in user.roles]

        # Only BUDGET_TEAM members see these
        if "BUDGET_TEAM" not in user_role_names:
            return []

        # Query for steps awaiting budget team requisition entry
        # Check approval status, not field emptiness (supports draft saves)
        stmt = (
            select(DefaultProcurementTrackerStep)
            .join(DefaultProcurementTrackerStep.procurement_tracker)
            .join(ProcurementTracker.agreement)
            .options(
                selectinload(DefaultProcurementTrackerStep.procurement_tracker)
                .selectinload(ProcurementTracker.agreement)
                .selectinload(Agreement.budget_line_items),
            )
            .where(
                and_(
                    DefaultProcurementTrackerStep.step_type == ProcurementTrackerStepType.PRE_AWARD,
                    DefaultProcurementTrackerStep.pre_award_approval_status == "APPROVED",
                    DefaultProcurementTrackerStep.pre_award_requisition_approved_by.is_(None),
                )
            )
            .order_by(DefaultProcurementTrackerStep.pre_award_approval_responded_date.desc())
        )

        return list(self.db_session.scalars(stmt).all())

    @staticmethod
    def _apply_proposed_agreement_title(step, agreement):
        """Apply the proposed agreement title (entered during the award request) to the agreement.

        Called on award approval, after which edits to the name through the agreement service are
        blocked by awarded-agreement immutability (OPS-5892).

        This writes ``agreement.name`` directly rather than going through ``AgreementsService.update()``
        on purpose:

        - It must land in the same transaction as the rest of the approval (BLI transitions,
          ProcurementAction status). ``AgreementsService.update()`` commits, which would split the
          approval into two commits and leave a partially-approved state reachable on failure.
        - ``AgreementsService.update()`` expects a full agreement update payload (including
          ``agreement_cls``) and runs the whole AgreementValidator, so an unrelated pre-existing
          agreement-level validation failure would block a valid award approval.
        - ``ContractAgreement.immutable_awarded_fields`` includes ``name``, but
          ``ImmutableAwardedFieldsRule`` is only registered on the AgreementsService update path and
          not in the Step 6 validator chain, so nothing rejects this write. Do not assume ordering
          protects it: a single PATCH carrying both ``status: COMPLETED`` and
          ``approval_status: APPROVED`` runs ``_advance_active_step_if_needed`` first, which can
          already have marked the ProcurementAction AWARDED — so ``agreement.is_awarded`` may be
          True by the time this runs. The name is the field the COR is being asked to finalize at
          this step, so it has to stay writable here; routing this through
          ``AgreementsService.update()`` would start getting it rejected. Pinned by
          test_step_6_proposed_agreement_title.py::test_name_is_written_even_though_it_is_an_immutable_awarded_field.

        Row-level auditing is unaffected — ``OpsDBHistory`` tracks the change via SQLAlchemy events.
        """
        proposed_title = getattr(step, "award_agreement_title", None)
        if proposed_title and proposed_title.strip():
            agreement.name = proposed_title.strip()
            logger.debug(f"Applied proposed award title to agreement {agreement.id} via award approval")

    @staticmethod
    def _apply_award_data_to_agreement(step, agreement, procurement_action):
        """Copy the approved AWARD step's contract #, PO #, task order # and vendor onto the agreement.

        Called on award approval (initial award and contract mods) so the agreement-level fields match
        what the Budget Team approved. Blank step values are skipped: they never clear an existing
        agreement value. The vendor is only written by the initial award, because it is locked once
        awarded. Written directly for the same reasons as ``_apply_proposed_agreement_title``.
        """
        for agreement_field, step_field in _AWARD_STEP_FIELDS_COPIED_TO_AGREEMENT:
            value = getattr(step, step_field)
            if value and value.strip():
                setattr(agreement, agreement_field, value.strip())
        if step.award_vendor_id and not _is_contract_mod_action(procurement_action):
            agreement.vendor_id = step.award_vendor_id

    # Numeric(12, 2) → 10 integer digits. BudgetLineItem.amount is itself Numeric(12, 2),
    # so a handful of large lines can exceed the column. Exceeding it must cost us the
    # snapshot, never the award (see _snapshot_agreement_total).
    _AGREEMENT_TOTAL_MAX = Decimal("9999999999.99")

    @staticmethod
    def _snapshot_agreement_total(procurement_action: ProcurementAction, agreement: Agreement) -> None:
        """
        Capture the agreement's dollar total onto the procurement action, once.

        Write-once by design: a point-in-time snapshot of every non-DRAFT budget line
        (amount + fees) at the moment of award, surfaced as "Contract Total" on the
        Awards & Modifications tab. Never recomputed — later BLI edits must not
        retroactively change what was awarded.

        Note the deliberate name collision: Agreement.agreement_total is the *live*
        computed property; ProcurementAction.agreement_total is this frozen snapshot.
        """
        if procurement_action.agreement_total is not None:
            logger.debug(
                f"ProcurementAction {procurement_action.id} already has agreement_total "
                f"{procurement_action.agreement_total} — leaving the existing snapshot untouched"
            )
            return

        # Quantize explicitly rather than letting Numeric(12, 2) round implicitly on INSERT:
        # BudgetLineItem.fees is (fee_rate / 100) * amount, which routinely yields sub-cent
        # values (e.g. 4.8% of $1,000.33 = $48.01584), so the raw sum can carry 4+ decimals.
        total = agreement.agreement_total.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

        # A zero snapshot is indistinguishable to a reader from "we know it was $0", and
        # formatCurrency renders it "$0". Leaving NULL keeps the field honest ("TBD") and,
        # critically, still correctable — write-once would otherwise make $0 permanent.
        if total == 0:
            logger.warning(
                f"Agreement {agreement.id} has a zero non-DRAFT total at award; "
                f"leaving ProcurementAction {procurement_action.id}.agreement_total NULL"
            )
            return

        # Overflow must not abort the award. db_session.commit() covers the whole award
        # transaction (BLI obligations, status, date, notifications), and the resource's
        # patch has no try/except — so a DataError here would roll ALL of that back and
        # return a 500, silently un-awarding the agreement.
        if total > ProcurementTrackerStepService._AGREEMENT_TOTAL_MAX:
            logger.error(
                f"agreement_total {total} exceeds Numeric(12, 2) for ProcurementAction "
                f"{procurement_action.id}; skipping snapshot to protect the award transaction"
            )
            return

        procurement_action.agreement_total = total
        logger.debug(f"Snapshotted agreement_total {total} onto ProcurementAction {procurement_action.id}")

    def _snapshot_obligated_to_date(self, procurement_action: ProcurementAction, agreement: Agreement) -> None:
        """
        Capture everything currently obligated on the agreement (amount plus fees) onto the
        procurement action, once -- "Obligated to Date" on the Award & Modifications tab
        (OPS-6489).

        Write-once, exactly like ``_snapshot_agreement_total``: taken live, at the moment of
        award approval, so a later de-obligation (which reduces a budget line's ``amount`` in
        place) can never retroactively change what an earlier, already-approved award showed.
        A live re-query at read time can't tell "obligated before this award" from "obligated
        after, then de-obligated back down" -- the two look identical. No later mod can exist yet
        to have carved any budget line out of this scope (OPS-6513 blocks starting a new mod
        while an earlier one's own award is still unapproved), so every currently Obligated,
        non-OBE line on the agreement belongs to this action's total.

        Summed in Python over the already-loaded ``agreement.budget_line_items`` (mirroring
        ``_snapshot_agreement_total``), not a fresh SQL query: the session runs with
        autoflush disabled (``ops/db.py``), so a SQL aggregate here would still see the
        pre-transition status for any line ``_handle_award_approval`` just flipped
        IN_EXECUTION → OBLIGATED a few lines above, in the same uncommitted transaction.
        """
        if procurement_action.obligated_to_date is not None:
            logger.debug(
                f"ProcurementAction {procurement_action.id} already has obligated_to_date "
                f"{procurement_action.obligated_to_date} — leaving the existing snapshot untouched"
            )
            return

        obligated_lines = [
            bli
            for bli in agreement.budget_line_items
            if bli.status == BudgetLineItemStatus.OBLIGATED and not bli.is_obe
        ]

        # Unlike _snapshot_agreement_total's $0, a $0 here is not ambiguous: a fully
        # de-obligated line stays Obligated at $0 by design (AC6, _apply_de_obligation_edits),
        # so "an Obligated line exists and nets to $0" is a known value, not "we don't know
        # yet" -- only the absence of any Obligated line at all means TBD.
        if not obligated_lines:
            logger.warning(
                f"Agreement {agreement.id} has no Obligated budget lines at award; "
                f"leaving ProcurementAction {procurement_action.id}.obligated_to_date NULL"
            )
            return

        total = sum((bli.total for bli in obligated_lines), Decimal("0")).quantize(
            Decimal("0.01"), rounding=ROUND_HALF_UP
        )
        if total > ProcurementTrackerStepService._AGREEMENT_TOTAL_MAX:
            logger.error(
                f"obligated_to_date {total} exceeds Numeric(12, 2) for ProcurementAction "
                f"{procurement_action.id}; skipping snapshot to protect the award transaction"
            )
            return

        procurement_action.obligated_to_date = total
        logger.debug(f"Snapshotted obligated_to_date {total} onto ProcurementAction {procurement_action.id}")

    @staticmethod
    def _budget_lines_awarded_by(procurement_action: ProcurementAction | None, agreement: Agreement) -> list:
        """A contract mod's award obligates only the budget lines that mod executed (OPS-6513);
        another cycle's Executing lines on the same agreement aren't part of it. The initial
        award covers the whole agreement."""
        if _is_contract_mod_action(procurement_action):
            return procurement_action.budget_line_items
        return agreement.budget_line_items

    @staticmethod
    def _record_mod_number(procurement_action: ProcurementAction | None, step) -> None:
        """A contract mod's number is the Modification # entered on its AWARD step (OPS-6513)."""
        if not _is_contract_mod_action(procurement_action) or procurement_action.agreement_mod is None:
            return
        modification_number = getattr(step, "award_modification_number", None)
        if modification_number:
            procurement_action.agreement_mod.number = modification_number

    def _handle_award_approval(self, step, approval_status, obligated_date, current_user):
        """
        Apply BLI transitions and mark procurement action AWARDED when award is approved.

        When approval_status == AWARD_APPROVED_STATUS:
        - IN_EXECUTION BLIs → OBLIGATED (date_needed set to the provided obligated_date)
        - Sets procurement_action.date_awarded_obligated if not already set
        - Marks procurement_action status as AWARDED

        Args:
            step: The ProcurementTrackerStep being updated
            approval_status: The new award approval status string
            obligated_date: Date to set on IN_EXECUTION BLIs. Required on approval
                (enforced by AwardApprovalObligatedDateRequiredRule); never defaulted to today.
            current_user: User making the update
        """
        if approval_status != AWARD_APPROVED_STATUS:
            return

        # The obligated date is required on award approval (enforced by
        # AwardApprovalObligatedDateRequiredRule) and must never be assumed to be today —
        # it is generally first documented in another system.
        agreement = step.procurement_tracker.agreement

        # OPS-5892: apply the proposed agreement title exactly at approval.
        self._apply_proposed_agreement_title(step, agreement)

        procurement_action = None
        if step.procurement_tracker.procurement_action:
            procurement_action = self.db_session.get(ProcurementAction, step.procurement_tracker.procurement_action)

        self._apply_award_data_to_agreement(step, agreement, procurement_action)

        for bli in self._budget_lines_awarded_by(procurement_action, agreement):
            if bli.status == BudgetLineItemStatus.IN_EXECUTION:
                bli.status = BudgetLineItemStatus.OBLIGATED
                # Defense-in-depth: the validator guarantees obligated_date on the production
                # path, but guard here so a direct/internal call with None never nulls date_needed.
                if obligated_date is not None:
                    bli.date_needed = obligated_date
                logger.debug(f"Transitioned BLI {bli.id} IN_EXECUTION → OBLIGATED")

        self._record_mod_number(procurement_action, step)

        # Set procurement action date and status — for the initial award and for contract mods
        # (consistent with _advance_active_step_if_needed)
        if procurement_action is not None:
            if procurement_action.award_type in _AWARDABLE_ACTION_TYPES:
                # Require an obligated_date before marking AWARDED — an action must never be
                # AWARDED without a recorded obligation date. The production path is guarded by
                # AwardApprovalObligatedDateRequiredRule; this couples the service method
                # itself so direct/internal callers cannot produce an inconsistent state.
                if obligated_date is not None:
                    if procurement_action.date_awarded_obligated is None:
                        procurement_action.date_awarded_obligated = obligated_date
                        logger.debug(
                            f"Set date_awarded_obligated to {procurement_action.date_awarded_obligated} via award approval"
                        )
                    procurement_action.status = ProcurementActionStatus.AWARDED
                    logger.debug("Marked procurement action as AWARDED via award approval")
                    self._snapshot_agreement_total(procurement_action, agreement)
                    self._snapshot_obligated_to_date(procurement_action, agreement)

    def _handle_award_approval_notifications(
        self,
        step,
        data,
        current_user,
        old_award_approval_requested=None,
        old_award_approval_status=None,
    ):
        """
        Send notifications when award approval is requested or approved.

        Case 1 (approval requested): sends notification to BT users.
        Case 2 (approved): sends notification to broader team (requester + POs + team members + BT).

        Args:
            step: The updated procurement tracker step
            data: The update data
            current_user: User making the update
            old_award_approval_requested: Previous value of award_approval_requested before update
            old_award_approval_status: Previous value of award_approval_status before update
        """
        from models import NotificationType
        from ops_api.ops.services.notifications import NotificationService

        notification_service = NotificationService(self.db_session)
        agreement = step.procurement_tracker.agreement

        # Case 1: Award approval was just requested — notify Budget Team
        new_award_approval_requested = data.get("approval_requested") is True and step.award_approval_requested
        award_request_transitioned = new_award_approval_requested and (
            old_award_approval_requested is None or old_award_approval_requested is False
        )

        if award_request_transitioned:
            budget_team_ids = self._get_budget_team_user_ids()

            fe_url = current_app.config.get("OPS_FRONTEND_URL", "http://localhost:3000")
            review_url = f"{fe_url}/agreements/{agreement.id}/review-award"

            for recipient_id in budget_team_ids:
                notification_service.create(
                    {
                        "title": AwardNotificationTitle.APPROVAL_REQUEST,
                        "message": (
                            f"An award approval has been requested for Agreement {agreement.display_name}. "
                            f"Please review and respond.\n\n[Review Request]({review_url})"
                        ),
                        "is_read": False,
                        "recipient_id": recipient_id,
                        "notification_type": NotificationType.AWARD_APPROVAL_NOTIFICATION,
                        "procurement_tracker_step_id": step.id,
                    },
                    commit=False,
                )
            logger.debug(f"Created {len(budget_team_ids)} award approval request notifications for Budget Team")

        # Case 2: Award was approved — notify requester + broader team
        new_award_status = data.get("approval_status")
        award_approved_transitioned = new_award_status == AWARD_APPROVED_STATUS and old_award_approval_status in (
            None,
            "PENDING",
        )

        if award_approved_transitioned:
            recipient_ids = self._get_award_approval_notification_recipients(agreement, step)
            title, message = self._award_approved_title_and_message(step, agreement, current_user)

            for recipient_id in recipient_ids:
                notification_service.create(
                    {
                        "title": title,
                        "message": message,
                        "is_read": False,
                        "recipient_id": recipient_id,
                        "notification_type": NotificationType.AWARD_APPROVAL_NOTIFICATION,
                        "procurement_tracker_step_id": step.id,
                    },
                    commit=False,
                )
            logger.debug(f"Created {len(recipient_ids)} award approved notifications")

            # Dismiss the original "Award Approval Request" notifications now that BT has responded
            self._dismiss_notifications_by_title(
                AwardNotificationTitle.APPROVAL_REQUEST,
                step.id,
                "award approval request notifications after BT approval",
            )

    def _get_budget_team_user_ids(self) -> list[int]:
        """
        Get user IDs of all BUDGET_TEAM members.

        Returns:
            List of user IDs with the BUDGET_TEAM role
        """
        from models.users import Role

        budget_team_query = select(User.id).join(User.roles).where(Role.name == "BUDGET_TEAM")
        return list(self.db_session.execute(budget_team_query).scalars().all())

    def _get_award_approval_notification_recipients(self, agreement, step) -> set[int]:
        """
        Build recipient set from requester + project officers + team members + Budget Team.

        Args:
            agreement: The agreement associated with the step
            step: The ProcurementTrackerStep

        Returns:
            Set of user IDs to notify
        """
        recipient_ids = set()

        # Include the original requester
        if step.award_approval_requested_by:
            recipient_ids.add(step.award_approval_requested_by)

        # Include project officers
        if agreement.project_officer_id:
            recipient_ids.add(agreement.project_officer_id)
        if agreement.alternate_project_officer_id:
            recipient_ids.add(agreement.alternate_project_officer_id)

        # Include team members
        for member in agreement.team_members or []:
            recipient_ids.add(member.id)

        # Include all Budget Team members
        budget_team_ids = self._get_budget_team_user_ids()
        recipient_ids.update(budget_team_ids)

        return recipient_ids

    def get_pending_award_approvals_for_user(self, user_id: int) -> list[ProcurementTrackerStep]:
        """
        Get all pending award approval requests that a user can review.

        Returns steps where:
        - award_approval_requested = True
        - award_approval_status is None or PENDING
        - User has BUDGET_TEAM or SYSTEM_OWNER role

        Args:
            user_id: The user ID to check permissions for

        Returns:
            List of ProcurementTrackerStep objects with pending award approvals
        """
        user = self.db_session.get(User, user_id)
        if not user:
            return []

        user_role_names = [role.name for role in user.roles]

        # Only BUDGET_TEAM and SYSTEM_OWNER members see these
        if "BUDGET_TEAM" not in user_role_names and "SYSTEM_OWNER" not in user_role_names:
            return []

        from models import ProcurementTracker

        stmt = (
            select(DefaultProcurementTrackerStep)
            .join(DefaultProcurementTrackerStep.procurement_tracker)
            .join(ProcurementTracker.agreement)
            .options(
                selectinload(DefaultProcurementTrackerStep.procurement_tracker).selectinload(
                    ProcurementTracker.agreement
                ),
            )
            .where(
                and_(
                    DefaultProcurementTrackerStep.step_type == ProcurementTrackerStepType.AWARD,
                    DefaultProcurementTrackerStep.award_approval_requested.is_(True),
                    or_(
                        DefaultProcurementTrackerStep.award_approval_status.is_(None),
                        DefaultProcurementTrackerStep.award_approval_status == "PENDING",
                    ),
                )
            )
        )

        return list(self.db_session.scalars(stmt).all())
