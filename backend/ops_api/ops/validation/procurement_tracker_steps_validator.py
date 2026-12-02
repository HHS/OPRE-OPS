"""Procurement tracker orchestrator."""

from typing import Any, Dict, List

from sqlalchemy.orm import Session

from models import ProcurementTrackerStep, ProcurementTrackerStepType, User
from ops_api.ops.validation.base import ValidationRule
from ops_api.ops.validation.context import ValidationContext


class ProcurementTrackerStepsValidator:
    """
    Orchestrates validation of procurement tracker update requests.

    Uses the Strategy pattern to execute a configurable list of validation rules.
    """

    def __init__(self, validators: List[ValidationRule] = None):
        """
        Initialize the validator.

        Args:
            validators: Optional list of validation rules to execute.
                       If None, uses default validators.
        """
        self.validators = validators or self._get_default_validators()

    def _get_default_validators(self) -> List[ValidationRule]:
        """
        Get the default set of validation rules for procurement tracker steps updates.

        Returns:
            List of validation rules in execution order
        """
        from ops_api.ops.validation.rules.procurement_tracker_step import (
            AcquisitionPlanningRequiredFieldsRule,
            CompletedByUpdateAuthorizationRule,
            CompletionAuthorizationRule,
            NoUpdatingCompletedProcurementStepRule,
            ResourceExistsRule,
            UserAssociationRule,
        )

        return [
            ResourceExistsRule(),
            UserAssociationRule(),
            CompletedByUpdateAuthorizationRule(),
            NoUpdatingCompletedProcurementStepRule(),
            AcquisitionPlanningRequiredFieldsRule(),
            CompletionAuthorizationRule(),
        ]

    def update_validators_for_step(self, procurement_tracker_step: ProcurementTrackerStep, data: dict = None) -> None:
        """
        Update the list of validators based on the procurement tracker step's current state.

        This allows us to have dynamic validation logic depending on the step type or status.

        Args:
            procurement_tracker_step: The procurement tracker step being validated
        """
        self.validators = self._get_validators(procurement_tracker_step, data)

    def _get_validators(
        self, procurement_tracker_step: ProcurementTrackerStep, data: dict = None
    ) -> List[ValidationRule]:
        """
        Get the list of validators to execute based on the procurement tracker step's current state.

        For example, if the step is already completed, we may want to skip certain validators.

        Args:
            procurement_tracker_step: The procurement tracker step being validated
        """
        # Note: AwardApprovalRequiredRule removed - COR should be able to complete Step 6 before approval
        from ops_api.ops.validation.rules.procurement_tracker_step import (
            AcquisitionPlanningRequiredFieldsRule,
            AwardAgreementDataRequiredRule,
            AwardApprovalObligatedDateRequiredRule,
            AwardApprovalResponseAuthorizationRule,
            AwardApprovalResponseValidationRule,
            AwardCompletionRequiredFieldsRule,
            CompletedByUpdateAuthorizationRule,
            ContractModAwardNotBaseRule,
            EvaluationCompletionRequiredFieldsRule,
            ModificationNumberNotUsedRule,
            NoBLIsInReviewForApprovalRequestRule,
            NoFutureCompletionDateUpdateValidationRule,
            NoPastTargetCompletionDateUpdateRule,
            NoUpdatingCompletedProcurementStepRule,
            PreAwardApprovalRequestAuthorizationRule,
            PreAwardApprovalResponseAuthorizationRule,
            PreAwardApprovalResponseValidationRule,
            PreAwardCompletionRequiredFieldsRule,
            PreSolicitationCompletionRequiredFieldsRule,
            ResourceExistsRule,
            SolicitationPeriodDateOrderRule,
            Step4CompletionRequiredForApprovalRequestRule,
            UserAssociationRule,
        )

        if procurement_tracker_step.step_type == ProcurementTrackerStepType.ACQUISITION_PLANNING:
            return [
                ResourceExistsRule(),
                UserAssociationRule(),
                CompletedByUpdateAuthorizationRule(),
                NoUpdatingCompletedProcurementStepRule(),
                AcquisitionPlanningRequiredFieldsRule(),
                NoFutureCompletionDateUpdateValidationRule(),
            ]
        elif procurement_tracker_step.step_type == ProcurementTrackerStepType.PRE_SOLICITATION:
            return [
                ResourceExistsRule(),
                UserAssociationRule(),
                PreSolicitationCompletionRequiredFieldsRule(),
                CompletedByUpdateAuthorizationRule(),
                NoUpdatingCompletedProcurementStepRule(),
                NoFutureCompletionDateUpdateValidationRule(),
                NoPastTargetCompletionDateUpdateRule(),
            ]

        elif procurement_tracker_step.step_type == ProcurementTrackerStepType.SOLICITATION:
            return [
                ResourceExistsRule(),
                UserAssociationRule(),
                CompletedByUpdateAuthorizationRule(),
                NoUpdatingCompletedProcurementStepRule(),
                NoFutureCompletionDateUpdateValidationRule(),
                SolicitationPeriodDateOrderRule(),
            ]
        elif procurement_tracker_step.step_type == ProcurementTrackerStepType.EVALUATION:
            return [
                ResourceExistsRule(),
                UserAssociationRule(),
                EvaluationCompletionRequiredFieldsRule(),
                CompletedByUpdateAuthorizationRule(),
                NoUpdatingCompletedProcurementStepRule(),
                NoFutureCompletionDateUpdateValidationRule(),
                NoPastTargetCompletionDateUpdateRule(),
            ]
        elif procurement_tracker_step.step_type == ProcurementTrackerStepType.PRE_AWARD:
            return [
                ResourceExistsRule(),
                UserAssociationRule(),
                PreAwardApprovalRequestAuthorizationRule(),
                NoBLIsInReviewForApprovalRequestRule(),
                Step4CompletionRequiredForApprovalRequestRule(),
                PreAwardApprovalResponseAuthorizationRule(),
                PreAwardApprovalResponseValidationRule(),
                PreAwardCompletionRequiredFieldsRule(),
                CompletedByUpdateAuthorizationRule(),
                NoUpdatingCompletedProcurementStepRule(),
                NoFutureCompletionDateUpdateValidationRule(),
                NoPastTargetCompletionDateUpdateRule(),
            ]
        elif procurement_tracker_step.step_type == ProcurementTrackerStepType.AWARD:
            return [
                ResourceExistsRule(),
                UserAssociationRule(),
                AwardAgreementDataRequiredRule(),
                AwardApprovalResponseAuthorizationRule(),
                AwardApprovalResponseValidationRule(),
                AwardApprovalObligatedDateRequiredRule(),
                ContractModAwardNotBaseRule(),
                ModificationNumberNotUsedRule(),
                AwardCompletionRequiredFieldsRule(),
                CompletedByUpdateAuthorizationRule(),
                NoUpdatingCompletedProcurementStepRule(),
                NoFutureCompletionDateUpdateValidationRule(),
                NoPastTargetCompletionDateUpdateRule(),
            ]
        else:
            return self._get_default_validators()

    def validate_step(
        self,
        procurement_tracker_step: ProcurementTrackerStep,
        user: User,
        updated_fields: Dict[str, Any],
        db_session: Session,
    ) -> None:
        """
        Execute all validation rules in sequence.

        Args:
            procurement_tracker: The procurement tracker being validated
            user: The user making the request
            updated_fields: Dictionary of fields being updated
            db_session: Database session for queries

        Raises:
            ValidationError: If any validation fails
            ResourceNotFoundError: If resource not found
            AuthorizationError: If authorization fails
        """
        # Create validation context
        context = ValidationContext(user=user, updated_fields=updated_fields, db_session=db_session)

        # Execute all validators
        for validator in self.validators:
            validator.validate(procurement_tracker_step, context)

    def add_validator(self, validator: ValidationRule) -> None:
        """Add a validation rule to the validator."""
        self.validators.append(validator)

    def remove_validator(self, validator_class: type) -> None:
        """Remove a validation rule by class type."""
        self.validators = [v for v in self.validators if not isinstance(v, validator_class)]
