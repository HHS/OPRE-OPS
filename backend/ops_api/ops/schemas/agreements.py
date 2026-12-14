from marshmallow import EXCLUDE, Schema, fields, pre_load, validate

from models import (
    AcquisitionType,
    AgreementClassification,
    AgreementReason,
    AgreementSortCondition,
    AgreementType,
    ContractCategory,
    ContractType,
    IAADirectionType,
    ServiceRequirementType,
)
from ops_api.ops.schemas.budget_line_items import (
    BudgetLineItemResponseSchema,
    NestedBudgetLineItemRequestSchema,
)
from ops_api.ops.schemas.change_requests import AgreementChangeRequestResponseSchema
from ops_api.ops.schemas.grant_number import GrantNumberItemResponse, NestedGrantNumberRequestSchema
from ops_api.ops.schemas.pagination import PaginationListSchema, PaginationSchema
from ops_api.ops.schemas.procurement_shops import ProcurementShopSchema
from ops_api.ops.schemas.product_service_code import ProductServiceCodeSchema
from ops_api.ops.schemas.projects import ProjectSchema
from ops_api.ops.schemas.research_methodology import ResearchMethodologySchema
from ops_api.ops.schemas.services_component import NestedServicesComponentRequestSchema
from ops_api.ops.schemas.special_topics import SpecialTopicsSchema
from ops_api.ops.schemas.team_members import TeamMembers


class Vendor(Schema):
    name = fields.String(required=True)


class MetaSchema(Schema):
    class Meta:
        unknown = EXCLUDE  # Exclude unknown fields

    isEditable = fields.Bool(load_default=False, dump_default=False)
    isDeletable = fields.Bool(load_default=False, dump_default=False)
    lockedMessage = fields.Str(allow_none=True, load_default=None, dump_default=None)
    immutable_awarded_fields = fields.List(fields.String(), load_default=None, dump_default=None, required=False)


class AgreementMetaSchema(MetaSchema):
    """
    Agreement-specific extension of MetaSchema. Kept separate from the base ``MetaSchema`` —
    which is also dumped for budget line items (``ops_api.ops.services.budget_line_items.
    get_is_editable_meta_data``) — so ``procurementShopLockedMessage`` and ``isPostPreAwardLocked``
    only ever appear on agreement responses, not leaked onto every budget line item's ``_meta`` as
    an unconditional ``null``/``false`` (OPS-6312).
    """

    procurementShopLockedMessage = fields.Str(allow_none=True, load_default=None, dump_default=None)
    # Why the COR can't be changed: its pending change is in a contract modification in review (#3269).
    projectOfficerLockedMessage = fields.Str(allow_none=True, load_default=None, dump_default=None)
    isPostPreAwardLocked = fields.Bool(load_default=False, dump_default=False)


class AgreementData(Schema):
    """
    Base schema for agreement data, which includes common fields across different agreement types.
    """

    name = fields.String(required=True)
    nick_name = fields.String(allow_none=True)
    agreement_type = fields.Enum(AgreementType, required=True)
    description = fields.String(allow_none=True)
    product_service_code_id = fields.Integer(allow_none=True)
    agreement_reason = fields.Enum(AgreementReason, allow_none=True)
    project_officer_id = fields.Integer(allow_none=True)
    alternate_project_officer_id = fields.Integer(allow_none=True)
    team_members = fields.List(fields.Nested(TeamMembers), allow_none=True)
    project_id = fields.Integer(allow_none=True)
    awarding_entity_id = fields.Integer(allow_none=True)
    notes = fields.String(allow_none=True)
    start_date = fields.Date(allow_none=True)
    end_date = fields.Date(allow_none=True)
    maps_sys_id = fields.Integer(allow_none=True)
    special_topics = fields.List(
        fields.Nested(SpecialTopicsSchema),
        required=False,
        allow_none=True,
        load_default=[],
    )
    research_methodologies = fields.List(
        fields.Nested(ResearchMethodologySchema),
        required=False,
        allow_none=True,
        load_default=[],
    )

    @pre_load
    def normalize_nick_name(self, data, **kwargs):
        if "nick_name" in data and isinstance(data["nick_name"], str):
            data["nick_name"] = data["nick_name"].strip() or None
        return data

    # Nested entities for atomic creation
    budget_line_items = fields.List(
        fields.Nested(NestedBudgetLineItemRequestSchema),
        required=False,
        allow_none=True,
        load_default=[],
        metadata={"description": "Budget line items to create with the agreement"},
    )
    services_components = fields.List(
        fields.Nested(NestedServicesComponentRequestSchema),
        required=False,
        allow_none=True,
        load_default=[],
        metadata={"description": "Services components to create with the agreement"},
    )


class ContractAgreementData(AgreementData):
    contract_number = fields.String(allow_none=True)
    vendor = fields.String(allow_none=True)
    delivered_status = fields.Bool(dump_default=False)
    contract_type = fields.Enum(ContractType, allow_none=True)
    service_requirement_type = fields.Enum(ServiceRequirementType, allow_none=True)
    support_contacts = fields.List(fields.Nested(TeamMembers), allow_none=True)
    task_order_number = fields.String(allow_none=True)
    po_number = fields.String(allow_none=True)
    acquisition_type = fields.Enum(AcquisitionType, allow_none=True)
    contract_category = fields.Enum(ContractCategory, allow_none=True)
    psc_contract_specialist = fields.String(allow_none=True)
    cotr_id = fields.Integer(allow_none=True)


class GrantAgreementData(AgreementData):
    foa = fields.String(allow_none=True)
    nofo_number = fields.String(allow_none=True)
    # awarded_grant_number is intentionally NOT writable here. It represents the ODN
    # assigned during Grant award, which has no real award workflow yet — it's only
    # ever set via direct test/seed fixtures (never through the public create/update
    # API) so an ordinary user can't spoof/duplicate an ODN. It's still exposed for
    # reading on GrantAgreementResponse/GrantListAgreementResponse.
    aln_numbers = fields.List(fields.String(), allow_none=True, load_default=[])
    funding_period_months = fields.Integer(allow_none=True, validate=validate.OneOf([12, 18, 36, 60]))
    # Grant-only nested entity for atomic creation. Lives here (not on the shared AgreementData)
    # because grant_numbers are only meaningful for GRANT agreements.
    grant_numbers = fields.List(
        fields.Nested(NestedGrantNumberRequestSchema),
        required=False,
        allow_none=True,
        load_default=[],
        metadata={"description": "Grant numbers to create with the agreement"},
    )


class DirectAgreementData(AgreementData):
    pass


class IaaAgreementData(AgreementData):
    direction = fields.Enum(IAADirectionType, required=True)
    iaa_customer_agency_id = fields.Integer(allow_none=True)
    opre_poc = fields.String(allow_none=True)
    agency_poc = fields.String(allow_none=True)


class AaAgreementData(ContractAgreementData):
    requesting_agency_id = fields.Integer()
    servicing_agency_id = fields.Integer()
    service_requirement_type = fields.Enum(ServiceRequirementType)


# PostgreSQL cannot compare against NUL; the driver raises ValueError (HTTP 500) otherwise
NO_NUL = validate.Regexp(r"^[^\x00]*$", error="Value must not contain NUL characters")


class AgreementRequestSchema(PaginationListSchema):
    """ "
    Schema used in GET /agreements endpoint to filter agreements.
    """

    class Meta:
        unknown = EXCLUDE

    fiscal_year = fields.List(fields.Integer(), required=False)
    budget_line_status = fields.List(fields.String(), required=False)
    portfolio = fields.List(fields.Integer(), required=False)
    project_id = fields.List(fields.Integer(), required=False)
    agreement_reason = fields.List(fields.String(), required=False)
    contract_number = fields.List(fields.String(validate=NO_NUL), required=False)
    contract_type = fields.List(fields.String(), required=False)
    agreement_type = fields.List(fields.String(), required=False)
    delivered_status = fields.List(fields.String(), required=False)
    awarding_entity_id = fields.List(fields.Integer(), required=False)
    division = fields.List(fields.Integer(), required=False)
    cor_id = fields.List(fields.Integer(), required=False)
    project_officer_id = fields.List(fields.Integer(), required=False)
    alternate_project_officer_id = fields.List(fields.Integer(), required=False)
    nick_name = fields.List(fields.String(validate=NO_NUL), required=False)
    foa = fields.List(fields.String(validate=NO_NUL), required=False)
    odn = fields.List(fields.String(validate=NO_NUL), required=False)
    name = fields.List(fields.String(validate=NO_NUL), required=False)
    search = fields.List(fields.String(validate=NO_NUL), required=False)  # currently an alias for name
    sort_conditions = fields.List(fields.Enum(AgreementSortCondition), required=False)
    sort_descending = fields.List(fields.Boolean(), required=False)
    only_my = fields.List(fields.Boolean(), required=False)
    award_type = fields.List(fields.Enum(AgreementClassification), required=False)
    exact_match = fields.List(fields.Boolean(), required=False, load_default=[True])
    include_procurement = fields.List(fields.Boolean(), required=False, load_default=[False])
    include_budget_lines = fields.List(fields.Boolean(), required=False, load_default=[True])


class AgreementFiltersQueryParametersSchema(Schema):
    """Schema for query parameters on the agreements filter options endpoint."""

    class Meta:
        unknown = EXCLUDE

    only_my = fields.List(fields.Boolean(), required=False, load_default=[])


class FyObligatedMixin:
    """Mixin that computes fy_obligated from schema context."""

    fy_obligated = fields.Method("get_fy_obligated")

    def get_fy_obligated(self, obj):
        context = getattr(self, "context", None) or {}
        fiscal_year = context.get("fiscal_year")
        if fiscal_year is None:
            return None
        result = obj.fy_obligated(fiscal_year)
        return str(result) if result is not None else None


class AgreementResponse(FyObligatedMixin, AgreementData):
    """
    Base Schema used in GET /agreements/{id} endpoint to return detailed agreement information.
    """

    id = fields.Integer(required=True)
    project = fields.Nested(ProjectSchema())
    product_service_code = fields.Nested(ProductServiceCodeSchema)
    budget_line_items = fields.List(fields.Nested(BudgetLineItemResponseSchema), allow_none=True)
    procurement_shop = fields.Nested(ProcurementShopSchema)
    display_name = fields.String(required=True)
    division_directors = fields.List(fields.String(), required=True)
    team_leaders = fields.List(fields.String(), required=True)
    in_review = fields.Bool(required=True)
    is_award_approval_requested = fields.Bool(load_default=False, dump_default=False, required=False)
    is_post_pre_award_locked = fields.Bool(load_default=False, dump_default=False, required=False)
    # A new contract modification can't start yet (OPS-6513): a contract mod is in procurement
    # (from the Division Director's approval), its award awaits the Budget Team, or another
    # tracker is active.
    is_active_contract_mod_locked = fields.Bool(load_default=False, dump_default=False, required=False)
    change_requests_in_review = fields.Nested(
        AgreementChangeRequestResponseSchema,
        many=True,
        dump_default=None,
        allow_none=True,
    )
    authorized_user_ids = fields.List(fields.Integer(), required=True)
    special_topic = fields.Nested(SpecialTopicsSchema)
    is_awarded = fields.Bool(load_default=None, dump_default=None, required=False)
    award_type = fields.String(load_default=None, dump_default=None, required=False, allow_none=True)
    sc_start_date = fields.Date(allow_none=True)
    sc_end_date = fields.Date(allow_none=True)
    agreement_subtotal = fields.Decimal(as_string=True, allow_none=True)
    total_agreement_fees = fields.Decimal(as_string=True, allow_none=True)
    agreement_total = fields.Decimal(as_string=True, allow_none=True)
    lifetime_obligated = fields.Decimal(as_string=True, allow_none=True)
    created_by = fields.Integer(allow_none=True)
    updated_by = fields.Integer(allow_none=True)
    created_on = fields.DateTime(format="%Y-%m-%dT%H:%M:%S.%fZ", allow_none=True)
    updated_on = fields.DateTime(format="%Y-%m-%dT%H:%M:%S.%fZ", allow_none=True)
    _meta = fields.Nested(AgreementMetaSchema, required=True)


class AgreementListResponse(FyObligatedMixin, AgreementData):
    """
    Base Schema used in GET /agreements endpoint to return a list of agreements.
    """

    id = fields.Integer(required=True)
    project = fields.Nested(ProjectSchema())
    product_service_code = fields.Nested(ProductServiceCodeSchema)
    budget_line_items = fields.List(
        fields.Nested(BudgetLineItemResponseSchema, only=["id", "amount", "fees", "status", "is_obe", "fiscal_year"]),
        allow_none=True,
    )
    procurement_shop = fields.Nested(ProcurementShopSchema)
    display_name = fields.String(required=True)
    # The primary COR's display name (full name, else email); None when the agreement has no COR.
    project_officer_name = fields.Method("get_project_officer_name", allow_none=True)
    is_awarded = fields.Bool(load_default=None, dump_default=None, required=False)
    award_type = fields.String(load_default=None, dump_default=None, required=False, allow_none=True)
    sc_start_date = fields.Date(allow_none=True)
    sc_end_date = fields.Date(allow_none=True)
    agreement_subtotal = fields.Decimal(as_string=True, allow_none=True)
    total_agreement_fees = fields.Decimal(as_string=True, allow_none=True)
    agreement_total = fields.Decimal(as_string=True, allow_none=True)
    lifetime_obligated = fields.Decimal(as_string=True, allow_none=True)
    created_by = fields.Integer(allow_none=True)
    updated_by = fields.Integer(allow_none=True)
    created_on = fields.DateTime(format="%Y-%m-%dT%H:%M:%S.%fZ", allow_none=True)
    updated_on = fields.DateTime(format="%Y-%m-%dT%H:%M:%S.%fZ", allow_none=True)
    _meta = fields.Nested(AgreementMetaSchema, required=True)

    def get_project_officer_name(self, agreement):
        return agreement.project_officer.display_name if agreement.project_officer else None


class ContractAgreementResponse(AgreementResponse):
    contract_number = fields.String(allow_none=True)
    vendor_id = fields.Integer(allow_none=True)
    vendor = fields.Pluck("Vendor", "name")
    delivered_status = fields.Bool(load_default=False, dump_default=False)
    contract_type = fields.Enum(ContractType, allow_none=True)
    service_requirement_type = fields.Enum(ServiceRequirementType, allow_none=True)
    support_contacts = fields.List(fields.Nested(TeamMembers), dump_default=[])
    task_order_number = fields.String(allow_none=True)
    po_number = fields.String(allow_none=True)
    acquisition_type = fields.Enum(AcquisitionType, allow_none=True)
    contract_category = fields.Enum(ContractCategory, allow_none=True)
    psc_contract_specialist = fields.String(allow_none=True)
    cotr_id = fields.Integer(allow_none=True)


class ContractListAgreementResponse(AgreementListResponse):
    contract_number = fields.String(allow_none=True)
    vendor_id = fields.Integer(allow_none=True)
    vendor = fields.Pluck("Vendor", "name")
    delivered_status = fields.Bool(load_default=False, dump_default=False)
    contract_type = fields.Enum(ContractType, allow_none=True)
    service_requirement_type = fields.Enum(ServiceRequirementType, allow_none=True)
    support_contacts = fields.List(fields.Nested(TeamMembers), dump_default=[])
    task_order_number = fields.String(allow_none=True)
    po_number = fields.String(allow_none=True)
    acquisition_type = fields.Enum(AcquisitionType, allow_none=True)
    contract_category = fields.Enum(ContractCategory, allow_none=True)
    psc_contract_specialist = fields.String(allow_none=True)
    cotr_id = fields.Integer(allow_none=True)


class GrantAgreementResponse(AgreementResponse):
    foa = fields.String(allow_none=True)
    nofo_number = fields.String(allow_none=True)
    awarded_grant_number = fields.String(allow_none=True)
    aln_numbers = fields.List(fields.String(), allow_none=True)
    funding_period_months = fields.Integer(allow_none=True)
    grant_numbers = fields.List(fields.Nested(GrantNumberItemResponse), dump_only=True)


class GrantListAgreementResponse(AgreementListResponse):
    foa = fields.String(allow_none=True)
    nofo_number = fields.String(allow_none=True)
    awarded_grant_number = fields.String(allow_none=True)
    aln_numbers = fields.List(fields.String(), allow_none=True)
    funding_period_months = fields.Integer(allow_none=True)
    grant_numbers = fields.List(fields.Nested(GrantNumberItemResponse), dump_only=True)


class DirectAgreementResponse(AgreementResponse):
    pass


class AgreementAgencySchema(Schema):
    id = fields.Integer(required=True)
    name = fields.String(required=True)
    abbreviation = fields.String(required=True)
    requesting = fields.Bool(required=True)
    servicing = fields.Bool(required=True)


class AaAgreementResponse(ContractAgreementResponse):
    requesting_agency = fields.Nested(AgreementAgencySchema, required=True)
    servicing_agency = fields.Nested(AgreementAgencySchema, required=True)


class DirectListAgreementResponse(AgreementListResponse):
    pass


class IaaAgreementResponse(AgreementResponse):
    iaa = fields.String(required=True)


class AaListAgreementResponse(ContractListAgreementResponse):
    requesting_agency = fields.Nested(AgreementAgencySchema, required=True)
    servicing_agency = fields.Nested(AgreementAgencySchema, required=True)


class IaaListAgreementResponse(AgreementListResponse):
    iaa = fields.String(required=True)


class AgreementListFilterOptionResponseSchema(Schema):
    """Schema for the response from the agreements filter options endpoint."""

    fiscal_years = fields.List(fields.Int(), required=True)
    portfolios = fields.List(fields.Dict(keys=fields.String(), values=fields.Raw()), required=True)
    project_titles = fields.List(fields.Dict(keys=fields.String(), values=fields.Raw()), required=True)
    agreement_types = fields.List(fields.String(), required=True)
    agreement_names = fields.List(fields.Dict(keys=fields.String(), values=fields.Raw()), required=True)
    contract_numbers = fields.List(fields.String(), required=True)
    research_types = fields.List(fields.Dict(keys=fields.String(), values=fields.Raw()), required=True)
    cor_divisions = fields.List(fields.Dict(keys=fields.String(), values=fields.Raw()), required=True)
    cors = fields.List(fields.Dict(keys=fields.String(), values=fields.Raw()), required=True)


class AgreementSearchRequestSchema(PaginationSchema):
    """Query parameters for the header agreement search (GET /agreements-search/)."""

    class Meta:
        unknown = EXCLUDE

    q = fields.String(
        required=True,
        validate=[
            validate.Length(min=1, max=100, error="q must be 1 to 100 characters"),
            NO_NUL,
        ],
    )
    # Same range and default as PaginationSchema.limit, but None must be rejected: it would reach
    # .limit(None) and return every match. offset also needs an upper bound.
    limit = fields.Integer(
        load_default=10,
        dump_default=10,
        validate=validate.Range(min=1, max=50, error="Limit must be greater than 0 and less than 51"),
        allow_none=False,
    )
    offset = fields.Integer(
        load_default=0,
        dump_default=0,
        # upper bound is PostgreSQL bigint max: a larger OFFSET raises DataError (HTTP 500)
        validate=validate.Range(min=0, max=2**63 - 1, error="Offset must be between 0 and 9223372036854775807"),
        allow_none=False,
    )

    @pre_load
    def strip_q(self, data, **kwargs):
        data = dict(data)
        if isinstance(data.get("q"), str):
            data["q"] = data["q"].strip()
        return data


class AgreementSearchResultSchema(Schema):
    """One agreement in the search results. Deliberately minimal: no budget lines, totals or _meta."""

    id = fields.Integer(required=True)
    name = fields.String(required=True)
    nick_name = fields.String(allow_none=True)
    agreement_type = fields.Enum(AgreementType, required=True)
    odn = fields.String(allow_none=True)
    # contracts only: the other two numbers a search can match on (the ODN is the PO number)
    contract_number = fields.String(allow_none=True)
    task_order_number = fields.String(allow_none=True)


class AgreementSearchResponseSchema(Schema):
    data = fields.List(fields.Nested(AgreementSearchResultSchema), required=True)
    count = fields.Integer(required=True)
    limit = fields.Integer(required=True)
    offset = fields.Integer(required=True)
