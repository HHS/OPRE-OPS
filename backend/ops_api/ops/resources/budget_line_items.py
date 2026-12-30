from __future__ import annotations

import math as Math

from flask import Response, current_app, request
from flask_jwt_extended import current_user
from loguru import logger
from marshmallow import ValidationError
from marshmallow.experimental.context import Context

from models import BaseModel, BudgetLineItem, OpsEventType
from models.utils import generate_events_update
from ops_api.ops.auth.auth_types import Permission, PermissionType
from ops_api.ops.auth.decorators import is_authorized
from ops_api.ops.base_views import BaseItemAPI, BaseListAPI
from ops_api.ops.schemas.budget_line_items import (
    BLIFiltersQueryParametersSchema,
    BudgetLineItemListFilterOptionResponseSchema,
    BudgetLineItemListResponseSchema,
    BudgetLineItemResponseSchema,
    BudgetLineItemsBatchRequestSchema,
    DeObligationBundleRequestSchema,
    DeObligationRequestSchema,
    MetaSchema,
    PATCHRequestBodySchema,
    POSTRequestBodySchema,
    PUTRequestBodySchema,
    QueryParametersSchema,
)
from ops_api.ops.schemas.change_requests import GenericChangeRequestResponseSchema
from ops_api.ops.services.budget_line_items import (
    BudgetLineItemService,
    _lock_for_in_review_modification,
    batch_load_change_requests_in_review,
    fill_current_de_obligation_amounts,
    get_change_requests_for_bli,
    get_is_editable_meta_data,
)
from ops_api.ops.services.contract_modification_edits import ContractModificationEditService
from ops_api.ops.services.ops_service import OpsService
from ops_api.ops.utils.agreements_helpers import associated_with_agreement
from ops_api.ops.utils.budget_line_items_helpers import (
    compute_bli_editable,
    compute_bli_is_deletable,
    get_bli_locked_message,
)
from ops_api.ops.utils.events import OpsEventHandler
from ops_api.ops.utils.response import make_response_with_headers
from ops_api.ops.utils.users import is_super_user


class BudgetLineItemsItemAPI(BaseItemAPI):
    def __init__(self, model: BaseModel):
        super().__init__(model)
        self._response_schema = BudgetLineItemResponseSchema()
        self._put_schema = PUTRequestBodySchema()
        self._patch_schema = PATCHRequestBodySchema(partial=True)

    @is_authorized(PermissionType.GET, Permission.BUDGET_LINE_ITEM)
    def get(self, id: int) -> Response:
        service: OpsService[BudgetLineItem] = BudgetLineItemService(current_app.db_session)
        serialized_bli = self._response_schema.dump(service.get(id))
        fill_current_de_obligation_amounts([serialized_bli])

        meta = get_is_editable_meta_data(serialized_bli)
        serialized_bli["_meta"] = meta

        return make_response_with_headers(serialized_bli)

    @is_authorized(
        PermissionType.PUT,
        Permission.BUDGET_LINE_ITEM,
    )
    def put(self, id: int) -> Response:
        with OpsEventHandler(OpsEventType.UPDATE_BLI) as meta:
            with Context({"method": "PUT"}):
                updated_fields = {
                    "method": "PUT",
                    "schema": self._put_schema,
                    "request": request,
                }
                data = self._put_schema.load(request.json)
                service: OpsService[BudgetLineItem] = BudgetLineItemService(current_app.db_session)
                old_bli: BudgetLineItem = service.get(id)
                old_bli_dict = old_bli.to_dict()
                bli, status_code = service.update(id, data | updated_fields)
                events_update = generate_events_update(old_bli_dict, bli.to_dict(), bli.agreement_id, current_user.id)
                meta.metadata.update({"bli_updates": events_update, "bli": bli.to_dict()})
                return make_response_with_headers(self._response_schema.dump(bli), status_code)

    @is_authorized(
        PermissionType.PATCH,
        Permission.BUDGET_LINE_ITEM,
    )
    def patch(self, id: int) -> Response:
        with OpsEventHandler(OpsEventType.UPDATE_BLI) as meta:
            updated_fields = {
                "method": "PATCH",
                "schema": self._patch_schema,
                "request": request,
            }
            data = self._patch_schema.load(request.json)
            service: OpsService[BudgetLineItem] = BudgetLineItemService(current_app.db_session)
            old_bli: BudgetLineItem = service.get(id)
            old_bli_dict = old_bli.to_dict()
            bli, status_code = service.update(id, data | updated_fields)
            events_update = generate_events_update(old_bli_dict, bli.to_dict(), bli.agreement_id, current_user.id)
            meta.metadata.update({"bli_updates": events_update, "bli": bli.to_dict()})
            return make_response_with_headers(self._response_schema.dump(bli), status_code)

    @is_authorized(
        PermissionType.DELETE,
        Permission.BUDGET_LINE_ITEM,
    )
    def delete(self, id: int) -> Response:
        service: OpsService[BudgetLineItem] = BudgetLineItemService(current_app.db_session)
        old_bli: BudgetLineItem = service.get(id)
        old_bli_dict = old_bli.to_dict()

        # Peek at how the delete will be handled so we only emit a DELETE_BLI audit event for an
        # actual hard-delete. A PLANNED/IN_EXECUTION deletion not covered by
        # BudgetLineItemService.is_immediate_delete routes to a change request (202) and emits its
        # own CREATE_CHANGE_REQUEST event inside the service; emitting DELETE_BLI here would write
        # a spurious "Budget Line Deleted" history record on mere request submission.
        is_immediate_delete = BudgetLineItemService.is_immediate_delete(old_bli)

        if is_immediate_delete:
            with OpsEventHandler(OpsEventType.DELETE_BLI) as meta:
                _, status_code, _ = service.delete(id)
                meta.metadata.update({"deleted_bli": old_bli_dict})
                return make_response_with_headers({"message": "BudgetLineItem deleted", "id": id}, status_code)

        _, status_code, _ = service.delete(id)
        return make_response_with_headers(
            {"message": "BudgetLineItem deletion submitted for approval", "id": id}, status_code
        )


class BudgetLineItemDeObligationAPI(BaseItemAPI):
    """Submit (or clear) a de-obligation request on an Obligated budget line (OPS-6488)."""

    def __init__(self, model: BaseModel):
        super().__init__(model)
        self._request_schema = DeObligationRequestSchema()
        self._response_schema = BudgetLineItemResponseSchema()

    @is_authorized(PermissionType.POST, Permission.BUDGET_LINE_ITEM)
    def post(self, id: int) -> Response:
        """
        POST /budget-line-items/<int:id>/de-obligation/

        Body: ``{"requested_amount": "100000.00"}``: the line's de-obligated amount in its current
        modification. It applies to `amount` when saved, and a repeat save corrects it (OPS-6672).
        A `requested_amount` of 0 or omitted gives it back and removes the edit.

        Raises:
            ResourceNotFoundError: The budget line doesn't exist (404).
            AuthorizationError: The user is not associated with the agreement (403).
            ValidationError: The agreement isn't Awarded, the line isn't Obligated, the agreement is
                locked for Pre-Award, the amount is out of range, or contract modifications are
                disabled (400).
        """
        with OpsEventHandler(OpsEventType.SUBMIT_DE_OBLIGATION) as meta:
            data = self._request_schema.load(request.json or {})
            service = BudgetLineItemService(current_app.db_session)
            # Pass line_description only when sent, so an omitted one keeps the current description.
            description = {"line_description": data["line_description"]} if "line_description" in data else {}
            bli, previous_amount = service.submit_de_obligation(id, data["requested_amount"], **description)
            meta.metadata.update(
                {
                    "budget_line_item_id": id,
                    "agreement_id": bli.agreement_id,
                    "requested_de_obligation_amount": data["requested_amount"],
                    # This modification's de-obligated amount before this save: 0 for a new
                    # de-obligation, so history can describe a correction (OPS-6674).
                    "previous_de_obligation_amount": float(previous_amount),
                    # The line's amount after this save, for the history entry's new total.
                    "new_amount": float(bli.amount or 0),
                    # An earlier approved de-obligation already reduced `amount`, so it's the
                    # original only when the line has never been de-obligated.
                    "original_obligated_amount": float(bli.original_obligated_amount or bli.amount or 0),
                }
            )
            serialized_bli = self._response_schema.dump(bli)
            fill_current_de_obligation_amounts([serialized_bli])
            return make_response_with_headers(serialized_bli, 200)


class BudgetLineItemDeObligationBundleAPI(BaseListAPI):
    """Submit de-obligation requests on multiple Obligated budget lines in one transaction (OPS-6552).

    Kept as its own endpoint, separate from ``AgreementEditBundleAPI`` -- Obligated lines are
    never editable through the generic agreement/BLI bundle, so a Budget Lines tab save that
    includes de-obligations fires the agreement edit-bundle first, then this endpoint for the
    de-obligations. Without this, de-obligating several lines in one save could leave some
    applied and others not if one was rejected partway through.
    """

    def __init__(self, model: BaseModel):
        super().__init__(model)
        self._request_schema = DeObligationBundleRequestSchema()
        self._response_schema = BudgetLineItemResponseSchema(many=True)

    @is_authorized(PermissionType.POST, Permission.BUDGET_LINE_ITEM)
    def post(self) -> Response:
        """
        POST /budget-line-items/de-obligation-bundle/

        Body: ``{"de_obligations": [{"id": 1, "requested_amount": "100000.00"}, ...]}``. Applies
        every item in a single DB transaction -- if any item is rejected, none are applied, and
        no history/notification events are emitted for any of them. The rejected attempt itself
        is still recorded as a single FAILED audit event (for accountability), covering every
        item in the bundle, since none of them applied.

        Raises:
            ResourceNotFoundError: A budget line doesn't exist (404).
            AuthorizationError: The user is not associated with one of the lines' agreements (403).
            ValidationError: Any item's agreement isn't Awarded, its line isn't Obligated, it's
                already in a modification that's in review, its amount is out of range, or
                contract modifications are disabled (400).
        """
        data = self._request_schema.load(request.json or {})
        service = BudgetLineItemService(current_app.db_session)
        try:
            bundle_results = service.submit_de_obligation_bundle(data["de_obligations"])
        except Exception:
            # Mirrors BudgetLineItemDeObligationAPI's single-item accountability logging: a
            # rejected bundle still leaves an audit trail, even though (unlike the per-line
            # success events below) nothing in it actually applied, so there's no history to
            # generate from it -- the history trigger skips FAILED-status events.
            with OpsEventHandler(OpsEventType.SUBMIT_DE_OBLIGATION) as meta:
                meta.metadata.update({"de_obligations": data["de_obligations"]})
                raise

        # One event per line, mirroring BudgetLineItemDeObligationAPI's single-item metadata --
        # only reached once the whole bundle has committed.
        for item, (bli, previous_amount) in zip(data["de_obligations"], bundle_results):
            with OpsEventHandler(OpsEventType.SUBMIT_DE_OBLIGATION) as meta:
                meta.metadata.update(
                    {
                        "budget_line_item_id": bli.id,
                        "agreement_id": bli.agreement_id,
                        "requested_de_obligation_amount": item.get("requested_amount"),
                        # This modification's de-obligated amount before this save: 0 for a new
                        # de-obligation, so history can describe a correction (OPS-6674).
                        "previous_de_obligation_amount": float(previous_amount),
                        # The line's amount after this save, for the history entry's new total.
                        "new_amount": float(bli.amount or 0),
                        "original_obligated_amount": float(bli.original_obligated_amount or bli.amount or 0),
                    }
                )

        budget_line_items = [bli for bli, _previous_amount in bundle_results]
        return make_response_with_headers(self._response_schema.dump(budget_line_items), 200)


class BudgetLineItemsListAPI(BaseListAPI):
    def __init__(self, model: BaseModel):
        super().__init__(model)
        self._post_schema = POSTRequestBodySchema()
        self._get_schema = QueryParametersSchema()
        self._response_schema = BudgetLineItemResponseSchema()
        self._response_schema_collection = BudgetLineItemResponseSchema(many=True)

    @is_authorized(PermissionType.GET, Permission.BUDGET_LINE_ITEM)
    def get(self) -> Response:
        request_schema = QueryParametersSchema()
        data = request_schema.load(request.args.to_dict(flat=False))
        logger.debug(f"Query parameters: {request_schema.dump(data)}")

        if len(data.get("limit", None)) != 1 or len(data.get("offset", None)) != 1:
            raise ValidationError("Limit and offset must be single values.")

        service: OpsService[BudgetLineItem] = BudgetLineItemService(current_app.db_session)
        budget_line_items, summary_data = service.get_list(data)

        logger.debug("Serializing results")
        count = summary_data["count"]
        totals = summary_data["totals"]
        limit = data.get("limit", None)[0]
        offset = data.get("offset", None)[0]

        bli_dict = {bli.id: bli for bli in budget_line_items}
        # One query for the page: lines in a contract modification in review are locked (OPS-3268).
        in_review_modification_ids = ContractModificationEditService(
            current_app.db_session
        ).budget_line_ids_in_review_modification(list(bli_dict))
        bli_ids = list(bli_dict.keys())
        agreement_ids = [bli.agreement_id for bli in budget_line_items]
        change_requests_data = batch_load_change_requests_in_review(current_app.db_session, bli_ids, agreement_ids)

        list_schema = BudgetLineItemListResponseSchema(many=True)
        cr_schema = GenericChangeRequestResponseSchema(many=True)
        meta_schema = MetaSchema()
        data_for_meta = {
            "total_count": count,
            "number_of_pages": Math.ceil(count / limit) if limit else 1,
            "limit": limit,
            "offset": offset,
            "query_parameters": request_schema.dump(data),
            "total_amount": totals["total_amount"],
            "total_draft_amount": totals["total_draft_amount"],
            "total_planned_amount": totals["total_planned_amount"],
            "total_in_execution_amount": totals["total_in_execution_amount"],
            "total_obligated_amount": totals["total_obligated_amount"],
            "total_overcome_by_events_amount": totals["total_overcome_by_events_amount"],
        }
        is_budget_team = "BUDGET_TEAM" in (role.name for role in current_user.roles)
        is_super = is_super_user(current_user, current_app)
        user_agreement_associations = {}

        serialized_blis = list_schema.dump(budget_line_items)
        fill_current_de_obligation_amounts(serialized_blis)
        for serialized_bli in serialized_blis:
            bli_id = serialized_bli.get("id")
            agreement_id = serialized_bli.get("agreement_id")
            change_requests = get_change_requests_for_bli(bli_id, agreement_id, change_requests_data)
            in_review = change_requests is not None
            serialized_bli["in_review"] = in_review
            serialized_bli["change_requests_in_review"] = cr_schema.dump(change_requests) if change_requests else None
            serialized_bli["_meta"] = _list_item_meta(
                serialized_bli,
                bli_dict.get(bli_id),
                data_for_meta,
                meta_schema,
                is_budget_team,
                is_super,
                user_agreement_associations,
                in_review_modification_ids,
            )

        logger.debug("Serialization complete")
        return make_response_with_headers(serialized_blis)

    @is_authorized(PermissionType.POST, Permission.BUDGET_LINE_ITEM)
    def post(self) -> Response:
        with OpsEventHandler(OpsEventType.CREATE_BLI) as meta:
            with Context({"method": "POST"}):
                data = self._post_schema.load(request.json)
                service: OpsService[BudgetLineItem] = BudgetLineItemService(current_app.db_session)
                budget_line_item = service.create(data)
                new_bli_dict = self._response_schema.dump(budget_line_item)
                meta.metadata.update({"new_bli": new_bli_dict})
                return make_response_with_headers(new_bli_dict, 201)


def _list_item_meta(
    serialized_bli: dict,
    budget_line_item: BudgetLineItem | None,
    data_for_meta: dict,
    meta_schema: MetaSchema,
    is_budget_team: bool,
    is_super: bool,
    user_agreement_associations: dict,
    in_review_modification_ids: set[int] = frozenset(),
) -> dict:
    """Build _meta for a single BLI in the list response (pagination + isEditable/isDeletable)."""
    meta = meta_schema.dump(data_for_meta)
    in_review = serialized_bli.get("in_review", False)
    if is_budget_team:
        is_associated = True
    elif serialized_bli.get("agreement_id"):
        agreement_id = serialized_bli["agreement_id"]
        if agreement_id not in user_agreement_associations:
            user_agreement_associations[agreement_id] = associated_with_agreement(agreement_id)
        is_associated = user_agreement_associations[agreement_id]
    else:
        is_associated = False

    if is_associated:
        meta["isEditable"] = compute_bli_editable(budget_line_item, in_review, is_super)
        meta["isDeletable"] = compute_bli_is_deletable(budget_line_item, in_review, is_super)
        meta["lockedMessage"] = get_bli_locked_message(budget_line_item, in_review, is_super)
        if serialized_bli.get("id") in in_review_modification_ids:
            _lock_for_in_review_modification(meta)
    else:
        meta["isEditable"] = False
        meta["isDeletable"] = False
        meta["lockedMessage"] = None
    return meta


class BudgetLineItemsBatchAPI(BaseListAPI):
    """
    Bulk-fetch full BudgetLineItem representations for a list of ids in a single request.

    POST (not GET) only because the id list needs to travel in a JSON body rather than a
    query string, which has practical length limits a large portfolio/fiscal-year combo
    can exceed. This is still a read, gated by the same GET permission as the other BLI
    read endpoints. Unknown ids are silently omitted from the response.
    """

    def __init__(self, model: BaseModel):
        super().__init__(model)
        self._request_schema = BudgetLineItemsBatchRequestSchema()
        # List schema: in_review/change_requests_in_review are load_only (batch-loaded and
        # injected below instead), avoiding the per-row lazy-loads BudgetLineItemResponseSchema
        # would trigger by dumping those from the BLI model properties.
        self._response_schema_collection = BudgetLineItemListResponseSchema(many=True)
        self._cr_schema = GenericChangeRequestResponseSchema(many=True)
        self._meta_schema = MetaSchema()

    @is_authorized(PermissionType.GET, Permission.BUDGET_LINE_ITEM)
    def post(self) -> Response:
        data = self._request_schema.load(request.json)

        service: OpsService[BudgetLineItem] = BudgetLineItemService(current_app.db_session)
        budget_line_items = service.get_batch(data["ids"])

        bli_dict = {bli.id: bli for bli in budget_line_items}
        # One query for the page: lines in a contract modification in review are locked (OPS-3268).
        in_review_modification_ids = ContractModificationEditService(
            current_app.db_session
        ).budget_line_ids_in_review_modification(list(bli_dict))
        bli_ids = list(bli_dict.keys())
        agreement_ids = [bli.agreement_id for bli in budget_line_items]
        change_requests_data = batch_load_change_requests_in_review(current_app.db_session, bli_ids, agreement_ids)

        # Computed once per request (not per BLI) and reused via _list_item_meta, same as
        # BudgetLineItemsListAPI.get - avoids a Role lookup and an association check per row.
        is_budget_team = "BUDGET_TEAM" in (role.name for role in current_user.roles)
        is_super = is_super_user(current_user, current_app)
        user_agreement_associations: dict = {}

        serialized_blis = self._response_schema_collection.dump(budget_line_items)
        fill_current_de_obligation_amounts(serialized_blis)
        for serialized_bli in serialized_blis:
            bli_id = serialized_bli.get("id")
            agreement_id = serialized_bli.get("agreement_id")
            change_requests = get_change_requests_for_bli(bli_id, agreement_id, change_requests_data)
            in_review = change_requests is not None
            serialized_bli["in_review"] = in_review
            serialized_bli["change_requests_in_review"] = (
                self._cr_schema.dump(change_requests) if change_requests else None
            )
            serialized_bli["_meta"] = _list_item_meta(
                serialized_bli,
                bli_dict.get(bli_id),
                {},
                self._meta_schema,
                is_budget_team,
                is_super,
                user_agreement_associations,
                in_review_modification_ids,
            )

        return make_response_with_headers(serialized_blis)


class BudgetLineItemsListFilterOptionAPI(BaseItemAPI):
    def __init__(self, model: BaseModel):
        super().__init__(model)
        self._get_schema = BLIFiltersQueryParametersSchema()
        self._response_schema = BudgetLineItemListFilterOptionResponseSchema()

    @is_authorized(PermissionType.GET, Permission.BUDGET_LINE_ITEM)
    def get(self) -> Response:
        request_schema = BLIFiltersQueryParametersSchema()
        data = request_schema.load(request.args.to_dict(flat=False))
        logger.debug(f"Query parameters: {request_schema.dump(data)}")

        service: OpsService[BudgetLineItem] = BudgetLineItemService(current_app.db_session)
        filter_options = service.get_filter_options(data)

        return make_response_with_headers(filter_options)
