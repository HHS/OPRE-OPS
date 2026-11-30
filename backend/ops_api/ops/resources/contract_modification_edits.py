"""API resources for contract modifications on Awarded agreements (Award & Modifications tab)."""

from typing import Type

from flask import Response, current_app, request
from flask_jwt_extended import get_current_user
from sqlalchemy import select

from models import (
    PROJECT_OFFICER_EDIT_FIELD,
    Agreement,
    BudgetLineItem,
    ContractModificationRequest,
    ContractModificationRequestStatus,
    ModificationEditType,
    OpsEventType,
    ServicesComponentChangeRequest,
)
from models.base import BaseModel
from ops_api.ops.auth.auth_types import Permission, PermissionType
from ops_api.ops.auth.decorators import is_authorized
from ops_api.ops.base_views import BaseItemAPI, BaseListAPI
from ops_api.ops.schemas.contract_modification_edits import (
    ContractModificationEditSchema,
    ContractModificationRequestSchema,
    ReviewContractModificationRequestSchema,
    SubmitContractModificationRequestSchema,
)
from ops_api.ops.services.contract_modification_edits import ContractModificationEditService
from ops_api.ops.services.contract_modification_requests import ContractModificationRequestService, mod_type
from ops_api.ops.utils.errors import error_simulator
from ops_api.ops.utils.events import OpsEventHandler
from ops_api.ops.utils.response import make_response_with_headers


def _services_components_added(edits: list[dict]) -> list[str]:
    """Names of the Services Components added by the given serialized edits, for history (OPS-6440)."""
    return [edit["new_value"] for edit in edits if edit["field"] == ServicesComponentChangeRequest.create_field_name]


def _project_officer_change(edits: list[dict]) -> dict | None:
    """The COR change among the given serialized edits, for history (#3269)."""
    for edit in edits:
        if edit["field"] == PROJECT_OFFICER_EDIT_FIELD:
            return {"old": edit["old_value"], "new": edit["new_value"]}
    return None


def _prime_de_obligation_budget_lines(session, edits: list) -> None:
    """Warms the session identity map with every DE_OBLIGATION edit's budget line in one query
    (OPS-6489), so ContractModificationEditSchema's per-edit ``Session.get()`` calls -- there's no
    FK/relationship to eager-load, by design -- hit the identity map instead of issuing one query
    per edit when the caller then dumps these edits."""
    bli_ids = {
        edit.budget_line_item_id
        for edit in edits
        if edit.modification_type == ModificationEditType.DE_OBLIGATION and edit.budget_line_item_id is not None
    }
    if bli_ids:
        session.scalars(select(BudgetLineItem).where(BudgetLineItem.id.in_(bli_ids))).all()


def _de_obligations_applied(edits: list[dict]) -> list[dict]:
    """Per-line original/requested/cumulative de-obligation amounts among the given serialized
    edits, for history and the submitter notification (OPS-6489). ``original_amount`` is the
    budget line's true lifetime original (not the edit's own old_value, which for a second or
    later de-obligation of the same line is only the amount left after the prior approval)."""
    return [
        {
            "budget_line_item_id": edit["budget_line_item_id"],
            "original_amount": (
                edit["budget_line_original_obligated_amount"]
                if edit["budget_line_original_obligated_amount"] is not None
                else edit["old_value"]
            ),
            "requested_amount": edit["new_value"],
            "total_de_obligated_to_date": edit["budget_line_total_de_obligated_to_date"],
        }
        for edit in edits
        if edit["modification_type"] == "DE_OBLIGATION"
    ]


class AgreementContractModificationEditsAPI(BaseItemAPI):
    """Pending edits on an Awarded agreement that require a contract modification."""

    def __init__(self, model: Type[BaseModel] = Agreement):
        super().__init__(model)

    @error_simulator
    @is_authorized(PermissionType.GET, Permission.AGREEMENT)
    def get(self, id: int) -> Response:
        """
        GET /agreements/<int:id>/contract-modification-edits/

        Returns the approved edits not yet attached to a contract modification, latest per
        (budget line, field), oldest first, shaped as ``{"data": [ {edit}, ... ]}``. Edits in
        the contract modification that is in review have ``in_review`` true.

        Raises:
            ResourceNotFoundError: The agreement doesn't exist (404).
            ValidationError: The agreement is not a Contract or AA agreement (400).
        """
        edits = ContractModificationEditService(current_app.db_session).get_pending_for_agreement(id)
        in_review_ids = ContractModificationRequestService(current_app.db_session).get_in_review_edit_ids(id)
        _prime_de_obligation_budget_lines(current_app.db_session, edits)
        data = ContractModificationEditSchema(many=True).dump(edits)
        for edit in data:
            edit["in_review"] = edit["id"] in in_review_ids
        return make_response_with_headers({"data": data})


class AgreementContractModificationsAPI(BaseItemAPI):
    """An agreement's contract modification requests."""

    def __init__(self, model: Type[BaseModel] = Agreement):
        super().__init__(model)

    @error_simulator
    @is_authorized(PermissionType.GET, Permission.AGREEMENT)
    def get(self, id: int) -> Response:
        """
        GET /agreements/<int:id>/contract-modifications/

        Returns the agreement's contract modification requests, newest first, shaped as
        ``{"data": [ {request}, ... ]}``. The request that is in review has ``can_review`` true
        when the current user may approve/decline it.
        """
        service = ContractModificationRequestService(current_app.db_session)
        requests = service.get_for_agreement(id)
        _prime_de_obligation_budget_lines(current_app.db_session, [edit for r in requests for edit in r.edits])
        data = ContractModificationRequestSchema(many=True).dump(requests)
        user = get_current_user()
        for dumped, mod_request in zip(data, requests):
            dumped["can_review"] = mod_request.status == ContractModificationRequestStatus.IN_REVIEW and (
                service.can_review(mod_request, user)
            )
        return make_response_with_headers({"data": data})

    @error_simulator
    @is_authorized(PermissionType.POST, Permission.AGREEMENT)
    def post(self, id: int) -> Response:
        """
        POST /agreements/<int:id>/contract-modifications/

        Sends the agreement's pending edits, plus the selected Planned budget lines to execute,
        to the Division Director for approval.

        Raises:
            ResourceNotFoundError: The agreement doesn't exist (404).
            AuthorizationError: The user is not associated with the agreement (403).
            ValidationError: A modification is already in review, nothing to modify, an
                ineligible budget line, not Awarded, not Contract/AA, or disabled (400).
        """
        with OpsEventHandler(OpsEventType.START_CONTRACT_MODIFICATION) as meta:
            payload = SubmitContractModificationRequestSchema().load(request.json or {})
            mod_request = ContractModificationRequestService(current_app.db_session).submit(
                id,
                budget_line_item_ids=payload["budget_line_item_ids"],
                requestor_notes=payload["requestor_notes"],
            )

            _prime_de_obligation_budget_lines(current_app.db_session, mod_request.edits)
            data = ContractModificationRequestSchema().dump(mod_request)
            meta.metadata.update(
                {
                    "agreement_id": id,
                    "contract_modification_request_id": mod_request.id,
                    "contract_modification_edit_ids": [edit["id"] for edit in data["edits"]],
                    "services_components_added": _services_components_added(data["edits"]),
                    "project_officer_change": _project_officer_change(data["edits"]),
                    "budget_line_item_ids": data["budget_line_item_ids"],
                }
            )
            return make_response_with_headers(data, 201)


class ContractModificationRequestsPendingReviewAPI(BaseListAPI):
    """Contract modification requests pending the current user's review, across all agreements (#6546)."""

    def __init__(self, model: Type[BaseModel] = ContractModificationRequest):
        super().__init__(model)

    @error_simulator
    @is_authorized(PermissionType.GET, Permission.AGREEMENT)
    def get(self) -> Response:
        """
        GET /contract-modification-requests/pending-review/

        Returns every IN_REVIEW contract modification request the current user may
        approve/decline, newest first, shaped as ``{"data": [ {request}, ... ]}``. ``can_review``
        is true on every row (the query is already scoped to requests this user can review), and
        ``modification_type`` ("MODIFIED_LOE" | "ADMIN" | "AS_IS" | "DE_OBLIGATION") is set for display.
        """
        service = ContractModificationRequestService(current_app.db_session)
        requests = service.get_pending_for_user(get_current_user())
        _prime_de_obligation_budget_lines(current_app.db_session, [edit for r in requests for edit in r.edits])
        data = ContractModificationRequestSchema(many=True).dump(requests)
        for dumped, mod_request in zip(data, requests):
            dumped["can_review"] = True
            dumped["modification_type"] = mod_type(mod_request).name
        return make_response_with_headers({"data": data})


class ContractModificationRequestItemAPI(BaseItemAPI):
    """Division Director review of a contract modification request."""

    # PATCH only: the inherited GET has no agreement-level permission check.
    methods = ["PATCH"]

    def __init__(self, model: Type[BaseModel] = ContractModificationRequest):
        super().__init__(model)

    @error_simulator
    @is_authorized(PermissionType.PATCH, Permission.CHANGE_REQUEST)
    def patch(self, id: int) -> Response:
        """
        PATCH /contract-modification-requests/<int:id>/

        Body: ``{"action": "APPROVE" | "DECLINE", "reviewer_notes": str | null}``. Approval
        creates the modification, attaches the edits and executes the selected budget lines. A
        decline returns Modified LOE edits to pending, and undoes a COR change (removing its card).

        Raises:
            ResourceNotFoundError: The request doesn't exist (404).
            AuthorizationError: The user is not a Division Director for the agreement (403).
            ValidationError: Already reviewed, a budget line is no longer Planned, or disabled (400).
        """
        with OpsEventHandler(OpsEventType.REVIEW_CONTRACT_MODIFICATION) as meta:
            payload = ReviewContractModificationRequestSchema().load(request.json or {})
            service = ContractModificationRequestService(current_app.db_session)
            mod_request = service.review(id, payload["action"], payload["reviewer_notes"])

            _prime_de_obligation_budget_lines(current_app.db_session, mod_request.edits)
            data = ContractModificationRequestSchema().dump(mod_request)
            meta.metadata.update(
                {
                    "agreement_id": mod_request.agreement_id,
                    "contract_modification_request_id": mod_request.id,
                    "status": mod_request.status.name,
                    "agreement_mod_id": mod_request.agreement_mod_id,
                    "requested_by_user_id": mod_request.created_by,
                    "contract_modification_edit_ids": [edit["id"] for edit in data["edits"]],
                    "services_components_added": _services_components_added(data["edits"]),
                    # A declined COR change is no longer among the edits: the decline removed it.
                    "project_officer_change": _project_officer_change(data["edits"])
                    or service.declined_project_officer_change,
                    "project_officer_revert": service.project_officer_revert,
                    # Empty on a decline: the edits are still pending, nothing was applied (OPS-6489).
                    "de_obligations_applied": (
                        _de_obligations_applied(data["edits"]) if mod_request.status.name == "APPROVED" else []
                    ),
                    "budget_line_item_ids": data["budget_line_item_ids"],
                    "reviewer_notes": mod_request.reviewer_notes,
                }
            )
            return make_response_with_headers(data, 200)
