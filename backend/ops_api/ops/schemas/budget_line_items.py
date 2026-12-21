from __future__ import annotations

import typing

from marshmallow import EXCLUDE, Schema, ValidationError, fields, validates_schema
from marshmallow.experimental.context import Context
from marshmallow.validate import Length

from models import AgreementType, BudgetLineItemStatus, BudgetLineSortCondition, ProjectType
from ops_api.ops.schemas.change_requests import GenericChangeRequestResponseSchema
from ops_api.ops.schemas.clins import CLINSchema  # noqa: F401 - imported for Marshmallow registry
from ops_api.ops.schemas.grant_number import GrantNumberSchema  # noqa: F401 - imported for Marshmallow registry
from ops_api.ops.schemas.pagination import PaginationListSchema


def is_blank(value) -> bool:
    if isinstance(value, str):
        return (not value) or (value and len(value.strip()) == 0)
    else:
        return not value


class ContextDict(typing.TypedDict):
    id: int
    method: str


def get_context_value(key: str) -> typing.Any:
    """Get a value from the context dictionary."""
    context_dict = Context[ContextDict].get(default={"method": None, "id": None})
    return context_dict.get(key)


class RequestBodySchema(Schema):
    """
    Base schema for request bodies related to budget line items.

    services_component_id and clin_id are optional fields (based on type) and so do not have load_default=None

    requestor_notes isn't a field in the model, but is used on a potential change request generated as a side effect.
    """

    class Meta:
        unknown = EXCLUDE  # Exclude unknown fields

    status = fields.Enum(
        BudgetLineItemStatus,
        allow_none=True,
        load_default=None,
        by_value=True,
    )
    line_description = fields.Str(allow_none=True, load_default=None)
    can_id = fields.Int(allow_none=True, load_default=None)
    amount = fields.Float(allow_none=True, load_default=None)
    date_needed = fields.Date(allow_none=True, load_default=None)
    comments = fields.Str(allow_none=True, load_default=None)
    proc_shop_fee_percentage = fields.Float(allow_none=True, load_default=None)
    services_component_id = fields.Int(allow_none=True)
    grant_number_id = fields.Int(allow_none=True)
    clin_id = fields.Int(allow_none=True)
    requestor_notes = fields.Str(allow_none=True)


class POSTRequestBodySchema(RequestBodySchema):
    agreement_id = fields.Int(required=True)


class PATCHRequestBodySchema(RequestBodySchema):
    agreement_id = fields.Int(dump_default=None, allow_none=True, required=False)


class PUTRequestBodySchema(RequestBodySchema):
    agreement_id = fields.Int(required=True)
    services_component_id = fields.Int(allow_none=True, load_default=None)
    grant_number_id = fields.Int(allow_none=True, load_default=None)
    clin_id = fields.Int(allow_none=True, load_default=None)


class DeObligationRequestSchema(Schema):
    """Submit (or clear) a de-obligation request on an Obligated budget line (OPS-6488).

    `requested_amount` is the amount to de-obligate (the delta), not the resulting net amount.
    Omitted, null, or 0 clears a pending de-obligation instead of submitting one.
    `line_description`, the one other field editable on an Obligated line, applies right away
    when present; omitted leaves the description unchanged.
    """

    requested_amount = fields.Float(allow_none=True, load_default=None)
    line_description = fields.Str(allow_none=True, validate=Length(max=150))


class DeObligationBundleItemSchema(Schema):
    """One budget line's de-obligation request within a bundle (OPS-6552). Same fields as
    ``DeObligationRequestSchema`` plus the target line's id."""

    id = fields.Integer(required=True)
    requested_amount = fields.Float(allow_none=True, load_default=None)
    line_description = fields.Str(allow_none=True, validate=Length(max=150))


class DeObligationBundleRequestSchema(Schema):
    """Submit de-obligation requests on multiple budget lines atomically (OPS-6552): every
    item is applied, or (on any failure) none are -- kept as its own endpoint, separate from
    ``AgreementEditBundleRequestSchema``, since Obligated lines are never editable through the
    generic agreement/BLI bundle."""

    de_obligations = fields.List(
        fields.Nested(DeObligationBundleItemSchema),
        required=True,
        validate=Length(min=1, max=50, error="de_obligations must contain between 1 and 50 items"),
    )


class NestedBudgetLineItemRequestSchema(RequestBodySchema):
    """
    Schema for budget line items nested in agreement creation requests.

    This schema is used when creating budget line items as part of an atomic
    agreement creation (POST /agreements with nested budget_line_items array).

    Key differences from POSTRequestBodySchema:
    - agreement_id is EXCLUDED (will be set programmatically by service layer)
    - services_component_ref is ADDED for referencing SCs created in same request

    Budget line items can reference services components in two ways:
    1. services_component_id: Reference to an existing services component
    2. services_component_ref: Reference to a services component being created
       in the same request (matched against the 'ref' field on services components)

    Grant budget line items reference a grant number the same two ways, via
    grant_number_id / grant_number_ref (matched against the 'ref' on grant_numbers).

    A budget line item links to at most one grouping concept: provide only one of
    {services_component_id, services_component_ref, grant_number_id, grant_number_ref}.
    """

    # New field for referencing services components being created in same request
    services_component_ref = fields.Str(
        allow_none=True,
        load_default=None,
        metadata={
            "description": "Reference to a services component being created in the same request. "
            "Matched against the 'ref' field in the services_components array. "
            "Cannot be used with services_component_id."
        },
    )

    # Grant analog: reference a grant number being created in the same request
    grant_number_ref = fields.Str(
        allow_none=True,
        load_default=None,
        metadata={
            "description": "Reference to a grant number being created in the same request. "
            "Matched against the 'ref' field in the grant_numbers array. "
            "Cannot be used with grant_number_id."
        },
    )

    @validates_schema
    def validate_grouping_reference(self, data, **kwargs):
        """
        Validate the grouping link for a nested budget line item:
        - services_component_id and services_component_ref are mutually exclusive,
        - grant_number_id and grant_number_ref are mutually exclusive,
        - a services component link and a grant number link cannot both be present.

        Raises:
            ValidationError: If any of the above are violated.
        """
        has_sc_id = data.get("services_component_id") is not None
        has_sc_ref = data.get("services_component_ref") is not None
        has_gn_id = data.get("grant_number_id") is not None
        has_gn_ref = data.get("grant_number_ref") is not None

        if has_sc_id and has_sc_ref:
            raise ValidationError(
                "Cannot specify both services_component_id and services_component_ref. "
                "Use services_component_id to reference an existing services component, "
                "or services_component_ref to reference one being created in this request.",
                field_name="services_component_ref",
            )

        if has_gn_id and has_gn_ref:
            raise ValidationError(
                "Cannot specify both grant_number_id and grant_number_ref. "
                "Use grant_number_id to reference an existing grant number, "
                "or grant_number_ref to reference one being created in this request.",
                field_name="grant_number_ref",
            )

        if (has_sc_id or has_sc_ref) and (has_gn_id or has_gn_ref):
            raise ValidationError(
                "A budget line item cannot link to both a services component and a grant number.",
                field_name="grant_number_ref",
            )


class MetaSchema(Schema):
    class Meta:
        unknown = EXCLUDE  # Exclude unknown fields

    limit = fields.Integer(load_default=None, dump_default=None, required=False)
    offset = fields.Integer(load_default=None, dump_default=None, required=False)
    number_of_pages = fields.Integer(load_default=None, dump_default=None, required=False)
    total_count = fields.Integer(load_default=None, dump_default=None, required=False)
    query_parameters = fields.String(load_default=None, dump_default=None, required=False)
    total_amount = fields.Float(load_default=None, dump_default=None, required=False)
    total_draft_amount = fields.Float(load_default=None, dump_default=None, required=False)
    total_planned_amount = fields.Float(load_default=None, dump_default=None, required=False)
    total_in_execution_amount = fields.Float(load_default=None, dump_default=None, required=False)
    total_obligated_amount = fields.Float(load_default=None, dump_default=None, required=False)
    total_overcome_by_events_amount = fields.Float(load_default=None, dump_default=None, required=False)
    isEditable = fields.Bool(dump_default=False, required=True)
    isDeletable = fields.Bool(dump_default=False, load_default=False, required=False)
    lockedMessage = fields.Str(allow_none=True, dump_default=None, load_default=None, required=False)
    inReviewModification = fields.Bool(dump_default=False, load_default=False, required=False)


class QueryParametersSchema(PaginationListSchema):
    class Meta:
        unknown = EXCLUDE  # Exclude unknown fields

    fiscal_year = fields.List(fields.Integer(), required=False)
    budget_line_status = fields.List(fields.String(), required=False)
    portfolio = fields.List(fields.Integer(), required=False)
    can_id = fields.List(fields.Integer(), required=False)
    agreement_id = fields.List(fields.Integer(), required=False)
    status = fields.List(fields.String(), required=False)
    only_my = fields.List(fields.Boolean(), required=False)
    include_fees = fields.List(fields.Boolean(), required=False)
    sort_conditions = fields.List(fields.Enum(BudgetLineSortCondition), required=False)
    sort_descending = fields.List(fields.Boolean(), required=False)
    enable_obe = fields.List(fields.Boolean(), required=False, load_default=[False], dump_default=[False])
    budget_line_total_min = fields.List(fields.Float(), required=False)
    budget_line_total_max = fields.List(fields.Float(), required=False)
    agreement_type = fields.List(fields.String(), required=False)
    agreement_name = fields.List(fields.String(), required=False)
    can_active_period = fields.List(fields.String(), required=False)
    division = fields.List(fields.Integer(), required=False)
    cor_id = fields.List(fields.Integer(), required=False)


class BudgetLineItemsBatchRequestSchema(Schema):
    class Meta:
        unknown = EXCLUDE  # Exclude unknown fields

    ids = fields.List(
        fields.Integer(),
        required=True,
        validate=Length(min=1, max=50, error="ids must contain between 1 and 50 items"),
    )


class BLIFiltersQueryParametersSchema(Schema):
    only_my = fields.List(fields.Boolean(), required=False)
    enable_obe = fields.List(fields.Boolean(), required=False, load_default=[False], dump_default=[False])


class BLITeamMembersSchema(Schema):
    class Meta:
        unknown = EXCLUDE  # Exclude unknown fields

    id = fields.Int(required=True)
    full_name = fields.Str(load_default=None, dump_default=None, allow_none=True)
    email = fields.Str(load_default=None, dump_default=None, allow_none=True)


class PortfolioTeamLeadersSchema(Schema):
    class Meta:
        unknown = EXCLUDE  # Exclude unknown fields

    id = fields.Int(required=True)
    full_name = fields.Str(dump_default=None, load_default=None, allow_none=True)
    email = fields.Str(dump_default=None, load_default=None, allow_none=True)


class DivisionSchema(Schema):
    id = fields.Integer(required=True)
    name = fields.String(allow_none=True)
    abbreviation = fields.String(required=True)
    division_director_id = fields.Integer(required=True)
    deputy_division_director_id = fields.Integer(required=True)
    created_by = fields.Integer(allow_none=True)
    updated_by = fields.Integer(allow_none=True)
    created_on = fields.DateTime(format="%Y-%m-%dT%H:%M:%S.%fZ", allow_none=True)
    updated_on = fields.DateTime(format="%Y-%m-%dT%H:%M:%S.%fZ", allow_none=True)


class PortfolioBLISchema(Schema):
    division_id = fields.Int(required=True)
    division = fields.Nested(DivisionSchema(), load_default=[], dump_default=[])


class BudgetLineItemCANSchema(Schema):
    id = fields.Int(required=True)
    portfolio = fields.Nested(PortfolioBLISchema())
    display_name = fields.Str(required=True)
    number = fields.Str(required=True)
    description = fields.Str(required=True)
    nick_name = fields.Str(required=True)
    active_period = fields.Int(required=True)
    funding_method = fields.String(allow_none=True)
    funding_frequency = fields.String(allow_none=True)
    funding_type = fields.String(allow_none=True)
    portfolio_id = fields.Int(required=True)
    expiration_date = fields.Int(required=True)
    appropriation_date = fields.Int(required=True)


class SimpleProjectSchema(Schema):
    id = fields.Int(required=True)
    title = fields.Str(required=True)
    project_type = fields.Enum(ProjectType, by_value=False, allow_none=True)


class SimpleAgreementSchema(Schema):
    id = fields.Integer(required=True)
    agreement_type = fields.String(allow_none=False)
    name = fields.String(allow_none=False)
    nick_name = fields.String(allow_none=True)
    display_name = fields.String(dump_only=True)
    awarding_entity_id = fields.Integer(allow_none=True)
    project = fields.Nested(SimpleProjectSchema, required=True)
    procurement_shop = fields.Nested(
        "ops_api.ops.schemas.procurement_shops.ProcurementShopSchema",
        only=("id", "name", "abbr", "current_fee"),
        allow_none=True,
    )
    award_type = fields.String(allow_none=True, dump_default=None)
    vendor = fields.Method("get_vendor_name", dump_default=None)

    def get_vendor_name(self, obj):
        vendor = getattr(obj, "vendor", None)
        return vendor.name if vendor and hasattr(vendor, "name") else None


class BudgetLineItemResponseSchema(Schema):
    class Meta:
        unknown = EXCLUDE  # Exclude unknown fields

    id = fields.Int(required=True)
    budget_line_item_type = fields.Enum(
        AgreementType,
        required=True,
        allow_none=False,
    )
    agreement_id = fields.Int(required=True)
    can = fields.Nested(BudgetLineItemCANSchema(), required=True)
    can_id = fields.Int(required=True)
    services_component_id = fields.Int(load_default=None, dump_default=None, allow_none=True)
    # grant_number_id is only set on grant BLIs; contract/other BLIs dump null.
    # grant_number is nested so the frontend can group by grant number (its `number`)
    # after refetch without a second lookup.
    grant_number_id = fields.Int(load_default=None, dump_default=None, allow_none=True)
    grant_number = fields.Nested(
        "ops_api.ops.schemas.grant_number.GrantNumberSchema",
        load_default=None,
        dump_default=None,
        allow_none=True,
    )
    clin_id = fields.Int(load_default=None, dump_default=None, allow_none=True)
    clin = fields.Nested("ops_api.ops.schemas.clins.CLINSchema", load_default=None, dump_default=None, allow_none=True)
    amount = fields.Float(required=True)
    total = fields.Float(required=True)
    # Pending, unapproved de-obligation request (OPS-6488): null when there is none.
    # `amount` stays the real/original obligated amount; `net_amount` is `amount` minus this.
    requested_de_obligation_amount = fields.Float(load_default=None, dump_default=None, allow_none=True)
    net_amount = fields.Float(required=True)
    # Set once an approved de-obligation (OPS-6489) has reduced `amount`: the amount before any
    # de-obligation, and how much has been de-obligated across every approval to date. Both null
    # (and 0, respectively) when the line has never had a de-obligation approved.
    original_obligated_amount = fields.Float(load_default=None, dump_default=None, allow_none=True)
    total_de_obligated_to_date = fields.Float(dump_default=0, allow_none=False)
    line_description = fields.Str(required=True)
    status = fields.Enum(BudgetLineItemStatus, required=True, by_value=True)
    is_obe = fields.Bool(required=True)
    comments = fields.Str(load_default=None, dump_default=None, allow_none=True)
    proc_shop_fee_percentage = fields.Float(load_default=None, dump_default=None, allow_none=True)
    date_needed = fields.Date(required=True)
    portfolio_id = fields.Int(load_default=None, dump_default=None, allow_none=True)
    fiscal_year = fields.Int(load_default=None, dump_default=None, allow_none=True)
    team_members = fields.Nested(
        BLITeamMembersSchema,
        many=True,
        load_default=None,
        dump_default=None,
        allow_none=True,
    )
    portfolio_team_leaders = fields.Nested(
        PortfolioTeamLeadersSchema,
        many=True,
        load_default=None,
        dump_default=None,
        allow_none=True,
    )
    in_review = fields.Bool(required=True)
    change_requests_in_review = fields.Nested(
        GenericChangeRequestResponseSchema,
        many=True,
        load_default=None,
        dump_default=None,
        allow_none=True,
    )
    agreement = fields.Nested(SimpleAgreementSchema, required=True)
    procurement_shop_fee = fields.Nested(
        "ops_api.ops.schemas.procurement_shops.ProcurementShopFeeSchema",
        required=True,
        allow_none=True,
    )
    fees = fields.Float(required=True)
    procurement_shop_fee_id = fields.Int(allow_none=True, required=False)
    created_by = fields.Int(required=True)
    updated_by = fields.Int(required=True)
    created_on = fields.DateTime(required=True)
    updated_on = fields.DateTime(required=True)

    _meta = fields.Nested(MetaSchema, required=True)


class BudgetLineItemCANListSchema(Schema):
    """Minimal CAN schema for list responses - only fields actually used by UI."""

    id = fields.Int(required=True)
    display_name = fields.Str(required=True)
    number = fields.Str(required=True)
    portfolio_id = fields.Int(required=True)


class BudgetLineItemListResponseSchema(BudgetLineItemResponseSchema):
    """
    Schema for list responses optimized for performance.

    Differences from BudgetLineItemResponseSchema:
    - `in_review` and `change_requests_in_review` are batch-loaded and injected after
    - `team_members` excluded (only used for server-side "my items" filter)
    - `portfolio_team_leaders` excluded (never used in UI)
    - `can` uses minimal schema (UI only needs id, display_name, number, portfolio_id)
    """

    # Override these fields to not serialize from model properties (batch-loaded instead)
    in_review = fields.Bool(load_only=True, dump_default=False)
    change_requests_in_review = fields.List(fields.Dict(), load_only=True, dump_default=None)

    # Exclude unused fields
    team_members = fields.List(fields.Dict(), load_only=True, dump_default=None)
    portfolio_team_leaders = fields.List(fields.Dict(), load_only=True, dump_default=None)

    # Use minimal CAN schema
    can = fields.Nested(BudgetLineItemCANListSchema(), required=True)


class BudgetLineItemListFilterOptionResponseSchema(Schema):
    fiscal_years = fields.List(fields.Int(), required=True)
    statuses = fields.List(fields.String(), required=True)
    portfolios = fields.List(fields.Dict(keys=fields.String(), values=fields.Raw()), required=True)
    budget_line_total_range = fields.Dict(keys=fields.String(), values=fields.Float(), required=True)
    agreement_types = fields.List(fields.String(), required=True)
    agreement_names = fields.List(fields.Dict(keys=fields.String(), values=fields.Raw()), required=True)
    can_active_periods = fields.List(fields.Int(), required=True)
    cor_divisions = fields.List(fields.Dict(keys=fields.String(), values=fields.Raw()), required=True)
    cors = fields.List(fields.Dict(keys=fields.String(), values=fields.Raw()), required=True)
