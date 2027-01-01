from ctypes import Array
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Optional, Tuple

from flask import current_app
from flask_jwt_extended import current_user, get_current_user
from loguru import logger
from sqlalchemy import Select, String, case, cast, func, or_, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import joinedload, selectin_polymorphic, selectinload

from models import (
    CAN,
    CLIN,
    Agreement,
    AgreementChangeRequest,
    AgreementReason,
    AgreementType,
    BudgetLineItem,
    BudgetLineItemChangeRequest,
    BudgetLineItemStatus,
    BudgetLineSortCondition,
    Division,
    GrantBudgetLineItem,
    GrantNumber,
    Portfolio,
    ProcurementShop,
    ProcurementTracker,
    ServicesComponent,
    User,
)
from ops_api.ops.schemas.agreements import MetaSchema
from ops_api.ops.schemas.budget_line_items import (
    BudgetLineItemListFilterOptionResponseSchema,
    PATCHRequestBodySchema,
)
from ops_api.ops.services.agreement_award_history import _SUPPORTED_AGREEMENT_TYPES
from ops_api.ops.services.change_requests import ChangeRequestService
from ops_api.ops.services.contract_modification_edits import (
    BLI_IN_REVIEW_MODIFICATION_MESSAGE,
    ContractModificationEditService,
)
from ops_api.ops.services.ops_service import (
    AuthorizationError,
    ResourceNotFoundError,
    ValidationError,
)
from ops_api.ops.utils.agreements_helpers import (
    CLIN_NUMBER_AGREEMENT_UNIQUE_CONSTRAINT,
    associated_with_agreement,
    build_agreement_name_filter_options,
    check_user_association,
    is_unique_violation,
)
from ops_api.ops.utils.api_helpers import validate_and_prepare_change_data
from ops_api.ops.utils.budget_line_items_helpers import (
    EXECUTING_DELETE_LOCKED_MESSAGE,
    PreAwardLock,
    _executing_delete_locked,
    bli_associated_with_agreement,
    compute_bli_editable,
    compute_bli_is_deletable,
    create_budget_line_item_instance,
    get_agreement_pre_award_lock_message,
    get_bli_locked_message,
    get_pre_award_lock,
    is_bli_editable,
    tracks_contract_modifications,
    update_data,
    validate_no_execution_status_change_on_awarded,
)
from ops_api.ops.utils.users import is_budget_team, is_super_user

# submit_de_obligation's default: no line_description sent, so keep the current one (OPS-6488).
_KEEP_DESCRIPTION = object()


@dataclass
class BudgetLineItemFilters:
    """Data class to encapsulate all filter parameters for Budget Line Items."""

    fiscal_years: Optional[list[str]] = None
    budget_line_statuses: Optional[list[BudgetLineItemStatus]] = None
    portfolios: Optional[list[str]] = None
    can_ids: Optional[list[str]] = None
    agreement_ids: Optional[list[str]] = None
    statuses: Optional[list[str]] = None
    only_my: Optional[list[bool]] = None
    include_fees: Optional[list[bool]] = None
    limit: Optional[list[int]] = None
    offset: Optional[list[int]] = None
    sort_conditions: Optional[list[BudgetLineSortCondition]] = None
    sort_descending: Optional[list[bool]] = None
    enable_obe: Optional[list[bool]] = None
    budget_line_total_min: Optional[list[float]] = None
    budget_line_total_max: Optional[list[float]] = None
    agreement_types: Optional[list[str]] = None
    agreement_names: Optional[list[str]] = None
    can_active_periods: Optional[list[str]] = None
    divisions: Optional[list[int]] = None
    cor_ids: Optional[list[int]] = None

    @classmethod
    def parse_filters(cls, data: dict) -> "BudgetLineItemFilters":
        return cls(
            fiscal_years=data.get("fiscal_year", []),
            budget_line_statuses=data.get("budget_line_status", []),
            portfolios=data.get("portfolio", []),
            can_ids=data.get("can_id", []),
            agreement_ids=data.get("agreement_id", []),
            statuses=data.get("status", []),
            only_my=data.get("only_my", []),
            include_fees=data.get("include_fees", []),
            limit=data.get("limit", []),
            offset=data.get("offset", []),
            sort_conditions=data.get("sort_conditions", []),
            sort_descending=data.get("sort_descending", []),
            enable_obe=data.get("enable_obe", []),
            budget_line_total_min=data.get("budget_line_total_min", []),
            budget_line_total_max=data.get("budget_line_total_max", []),
            agreement_types=data.get("agreement_type", []),
            agreement_names=data.get("agreement_name", []),
            can_active_periods=data.get("can_active_period", []),
            divisions=data.get("division", []),
            cor_ids=data.get("cor_id", []),
        )


def _check_line_can_be_de_obligated(agreement, budget_line_item: BudgetLineItem) -> None:
    """Raise ValidationError unless the line is Obligated on an Awarded Contract or AA agreement."""
    if not agreement or not agreement.is_awarded:
        raise ValidationError({"agreement_id": "Only an Awarded agreement can submit a de-obligation."})
    # Same rule as reading and submitting contract modification edits: a grant's edit could
    # never be shown or sent for approval, so don't change its amounts.
    if agreement.agreement_type not in _SUPPORTED_AGREEMENT_TYPES:
        raise ValidationError({"agreement_type": "Only a Contract or AA agreement can submit a de-obligation."})
    if budget_line_item.status != BudgetLineItemStatus.OBLIGATED:
        raise ValidationError({"status": "Only an Obligated budget line can be de-obligated."})
    # A change request sets the amount it was given when approved. Applied on top of a de-obligation
    # saved meanwhile, it would undo the reduction while total_de_obligated_amount kept it, so the
    # CAN would count the de-obligated amount twice. Same lock as other edits to a line in review.
    if budget_line_item.in_review:
        raise ValidationError(
            {"status": "This budget line has a change in review. Wait for it to be approved or declined."}
        )


def _check_no_legacy_de_obligation(db_session, budget_line_item_id: int) -> None:
    """Raise ValidationError while the line still has a de-obligation pending from before OPS-6672.

    The old code saved a request in ``requested_de_obligation_amount`` without moving the line, and
    migration 7a1e5c9d3b20 applies it. This code reads a pending edit as already applied, so acting
    on one before the migration runs (the backend and schema deploys are independent) would give
    back money that was never taken off. The column isn't mapped any more, so read it directly,
    and only while it still exists.
    """
    column_exists = db_session.execute(
        text(
            "SELECT 1 FROM information_schema.columns WHERE table_schema = 'ops' "
            "AND table_name = 'budget_line_item' AND column_name = 'requested_de_obligation_amount'"
        )
    ).scalar()
    if not column_exists:
        return
    legacy = db_session.execute(
        text("SELECT requested_de_obligation_amount FROM ops.budget_line_item WHERE id = :id"),
        {"id": budget_line_item_id},
    ).scalar()
    if legacy is not None:
        raise ValidationError(
            {
                "requested_de_obligation_amount": (
                    f"Budget line {budget_line_item_id} has a de-obligation from before a system update "
                    "that's still being processed. Try again later, or contact support if this keeps "
                    "happening."
                )
            }
        )


class BudgetLineItemService:

    def __init__(self, db_session):
        self.db_session = db_session

    def create(self, create_request: dict[str, Any], commit: bool = True) -> BudgetLineItem:
        """
        Create a new Budget Line Item and save it to the database.

        When ``commit`` is False, the new BLI is added to the session and flushed to
        populate its id, but the session is not committed. The caller is then
        responsible for committing (used by the edit-bundle orchestrator).
        """
        new_bli, _ = self.create_with_change_request_ids(create_request, commit=commit)
        return new_bli

    def create_with_change_request_ids(
        self, create_request: dict[str, Any], commit: bool = True
    ) -> tuple[BudgetLineItem, list[int]]:
        """Same as ``create`` but also returns the ids of any change requests created.

        Linking the new budget line to a pending Services Component can send the SC's
        addition to approval (OPS-6440); the edit bundle notifies reviewers post-commit.
        """
        agreement_id = create_request["agreement_id"]

        if not associated_with_agreement(agreement_id):
            raise AuthorizationError(
                f"User is not associated with the agreement {agreement_id}",
                "BudgetLineItem",
            )

        if create_request.get("can_id"):
            can = self.db_session.get(CAN, create_request["can_id"])
            if not can:
                raise ResourceNotFoundError("CAN", create_request["can_id"])

        self._validate_grant_number_ownership(create_request.get("grant_number_id"), agreement_id)

        agreement = self.db_session.get(Agreement, agreement_id)

        # Adding a budget line edits the agreement, so it shares the agreement's pre-award locks.
        lock_message = get_agreement_pre_award_lock_message(agreement, current_user)
        if lock_message:
            raise ValidationError({"agreement_id": lock_message})

        new_bli = create_budget_line_item_instance(agreement.agreement_type, create_request)

        self.db_session.add(new_bli)
        if commit:
            self.db_session.commit()
        else:
            self.db_session.flush()
        change_request_ids = self._sync_services_component_approval(None, new_bli.services_component_id, commit)
        return new_bli, change_request_ids

    def delete(self, id: int, commit: bool = True) -> tuple[BudgetLineItem, int, int | None]:
        """
        Delete a Budget Line Item with the given id.

        DRAFT BLIs, any delete by a super user, and (OPS-3072/OPS-3268) a PLANNED BLI on an
        Awarded, tracked agreement are hard-deleted immediately and 200 is returned — the last
        case is also recorded as an "Edit That Requires a Contract Modification". Any other
        PLANNED/IN_EXECUTION BLI routes through an approval workflow: a deletion change request is
        created and 202 is returned (the BLI is left intact until the request is approved) — EXCEPT
        an Executing BLI on an Awarded, tracked agreement, which a non-super user can't delete at
        all (OPS-6652): that raises a ``ValidationError`` instead, since it must go through a
        Contract Modification rather than an ad-hoc delete or an approval request.

        Returns ``(bli, status_code, change_request_id)``. ``change_request_id`` is None for a
        hard delete and the created deletion CR's id for the 202 path.

        ``commit=False`` is used by the atomic edit-bundle flow, which manages the surrounding
        transaction itself. In that mode a hard delete flushes instead of committing, and a
        deletion change request is created WITHOUT committing or notifying — the bundle commits
        everything atomically and then notifies reviewers for the returned CR id post-commit
        (mirroring how the bundle already handles edit-driven change requests).
        """
        bli = self.db_session.get(BudgetLineItem, id)

        if not bli:
            raise ResourceNotFoundError(
                "BudgetLineItem",
                id,
            )

        if not bli_associated_with_agreement(id):
            raise AuthorizationError(
                f"User is not associated with the agreement for BudgetLineItem {id}",
                "BudgetLineItem",
            )

        is_super = is_super_user(current_user, current_app)
        # A line in a contract modification in review is locked for every user, superusers too,
        # the same as the PATCH path (update_with_change_request_ids).
        self._validate_not_in_review_modification(bli)
        if self.is_immediate_delete(bli):
            is_awarded_tracked_delete = (
                not is_super and bli.status != BudgetLineItemStatus.DRAFT and tracks_contract_modifications(bli)
            )
            if is_awarded_tracked_delete:
                if not compute_bli_editable(bli, bli.in_review, is_super):
                    raise ValidationError(
                        {"status": "Budget Line Item is not in a deletable state."},
                    )
                old_amount = PATCHRequestBodySchema(only=["amount"]).dump({"amount": bli.amount}).get("amount")
                ContractModificationEditService(self.db_session).record_direct_delete(
                    bli, old_amount, get_current_user().id
                )
            services_component_id = bli.services_component_id
            self.db_session.delete(bli)
            if commit:
                self.db_session.commit()
            else:
                self.db_session.flush()
            # The line (and any Draft->Planned request on it) is gone, so a pending SC may no
            # longer need approval (OPS-6440).
            if services_component_id is not None:
                self._sync_services_component_approval(services_component_id, None, commit)
            return bli, 200, None

        # PLANNED / IN_EXECUTION, not Awarded-and-tracked (plus the OPS-6652 exception below):
        # deletion is a budget change and must be reviewed. Reuse the shared deletability gate
        # (editability's in_review + OBE + Pre-Award/Award step block, plus the Executing-on-
        # Awarded delete lock) so the rules cannot drift from the edit/meta paths. A non-super
        # Executing line on an Awarded, tracked agreement is blocked outright here rather than
        # routed to a change request -- that delete must go through a Contract Modification.
        if not compute_bli_is_deletable(bli, bli.in_review, is_super):
            # Only the OPS-6652 delete lock gets its own message here -- get_bli_locked_message's
            # other reasons are worded for the edit (pen) lock ("can't be edited...") and would be
            # misleading for a delete failure, so every other case keeps the generic message.
            message = (
                EXECUTING_DELETE_LOCKED_MESSAGE
                if _executing_delete_locked(bli, is_super)
                else "Budget Line Item is not in a deletable state."
            )
            raise ValidationError(
                {"status": message},
            )

        # Route the deletion through a change request. Under ``commit=False`` (edit-bundle) the CR
        # is created without committing/notifying so it stays inside the caller's atomic
        # transaction — the same contract the bundle already relies on for edit-driven change
        # requests (see ``add_bli_change_requests``). The bundle notifies reviewers post-commit.
        change_request_service = ChangeRequestService(self.db_session)
        change_request_id = change_request_service.add_bli_delete_change_request(bli, commit=commit)
        return bli, 202, change_request_id

    def get(self, id: int) -> BudgetLineItem:
        """
        Get an individual Budget Line Item by id.
        """
        budget_line_item = self.db_session.get(BudgetLineItem, id)

        if budget_line_item:
            return budget_line_item
        else:
            raise ResourceNotFoundError("BudgetLineItem", id)

    def get_batch(self, ids: list[int]) -> list[BudgetLineItem]:
        """
        Get multiple Budget Line Items by id, eager-loading the same relationships
        get_list uses so serializing a batch doesn't trigger per-item lazy-load queries.
        Unknown ids are silently omitted from the result.
        """
        if not ids:
            return []

        query = (
            select(BudgetLineItem)
            .where(BudgetLineItem.id.in_(ids))
            .options(
                selectinload(BudgetLineItem.agreement).options(
                    selectinload(Agreement.team_members),
                    joinedload(Agreement.project),
                    joinedload(Agreement.procurement_shop).selectinload(ProcurementShop.procurement_shop_fees),
                    selectinload(Agreement.procurement_trackers).selectinload(ProcurementTracker.steps),
                ),
                selectinload(BudgetLineItem.can).options(
                    joinedload(CAN.portfolio).joinedload(Portfolio.division),
                    joinedload(CAN.portfolio).selectinload(Portfolio.team_leaders),
                ),
                joinedload(BudgetLineItem.procurement_shop_fee),
                joinedload(BudgetLineItem.services_component),
                selectinload(BudgetLineItem.clin),
                # Loading GrantBudgetLineItem.grant_number requires selectin_polymorphic:
                # a plain select(BudgetLineItem) only knows the base-table columns, so a
                # loader option on a joined-inheritance subclass's relationship is silently
                # ignored unless the query is told to selectin-load that subclass's table too.
                selectin_polymorphic(BudgetLineItem, [GrantBudgetLineItem]),
                selectinload(GrantBudgetLineItem.grant_number),
            )
        )
        return list(self.db_session.scalars(query).all())

    def get_list(self, data: dict | None) -> type[list[BudgetLineItem], dict | None]:
        """
        Get a list of Budget Line Items, optionally filtered.
        """
        # Create filters object from request data
        filters = BudgetLineItemFilters.parse_filters(data or {})

        # Start with explicit select_from and eager load all relationships needed for serialization
        query = (
            select(BudgetLineItem)
            .select_from(BudgetLineItem)
            .options(
                # Eager load agreement and its nested relationships
                selectinload(BudgetLineItem.agreement).options(
                    selectinload(Agreement.team_members),
                    joinedload(Agreement.project),
                    joinedload(Agreement.procurement_shop).selectinload(ProcurementShop.procurement_shop_fees),
                    # Needed by the editability checks: is_pre_award_in_review and
                    # is_post_pre_award_locked walk the active tracker's steps.
                    selectinload(Agreement.procurement_trackers).selectinload(ProcurementTracker.steps),
                ),
                # Eager load CAN and its portfolio/division
                selectinload(BudgetLineItem.can).options(
                    joinedload(CAN.portfolio).joinedload(Portfolio.division),
                    joinedload(CAN.portfolio).selectinload(Portfolio.team_leaders),
                ),
                # Eager load procurement shop fee (for fees calculation)
                joinedload(BudgetLineItem.procurement_shop_fee),
                # Eager load services component
                joinedload(BudgetLineItem.services_component),
                # Eager load CLIN
                selectinload(BudgetLineItem.clin),
                # Eager load the grant subclass's grant number. selectin_polymorphic is
                # required: a plain select(BudgetLineItem) only knows the base-table
                # columns, so a loader option on a joined-inheritance subclass's
                # relationship is silently ignored unless the query is told to
                # selectin-load that subclass's table too.
                selectin_polymorphic(BudgetLineItem, [GrantBudgetLineItem]),
                selectinload(GrantBudgetLineItem.grant_number),
            )
        )
        agreement_already_joined = False

        # Determine which joins are needed upfront
        needs_agreement_join = bool(filters.agreement_types or filters.agreement_names)

        # Apply sorting (which may add joins)
        if filters.sort_conditions:
            query, agreement_already_joined = self.create_sort_query(
                query,
                filters.sort_conditions[0],
                filters.sort_descending[0] if filters.sort_descending else False,
            )
        else:
            # The default behavior when no sort condition is specified is to sort by agreement name
            query = query.join(Agreement, Agreement.id == BudgetLineItem.agreement_id, isouter=True).order_by(
                Agreement.display_name_expression(), BudgetLineItem.service_component_name_for_sort
            )
            agreement_already_joined = True

        # Add Agreement join if needed for filtering and not already joined
        if needs_agreement_join and not agreement_already_joined:
            query = query.join(Agreement, Agreement.id == BudgetLineItem.agreement_id, isouter=True)

        # Now apply all filter conditions
        query = self.filter_query(query, filters)

        logger.debug("Beginning bli queries")
        # it would be better to use count() here, but SQLAlchemy should cache this anyway and
        # the where clauses are not forming correct SQL
        all_results = self.db_session.scalars(query).all()

        # Apply Python-level filters
        results = self._apply_python_filters(all_results, filters)

        # Calculate count and totals after all Python-level filters are applied
        count = len(results)
        totals = _get_totals_with_or_without_fees(results, filters.include_fees)

        # slice the results if limit and offset are provided
        if filters.limit and filters.offset:
            limit_value = int(filters.limit[0])
            offset_value = int(filters.offset[0])
            results = results[offset_value : offset_value + limit_value]

        logger.debug("BLI queries complete")

        return results, {"count": count, "totals": totals}

    def _apply_python_filters(self, all_results, filters):
        """Apply Python-level filters to budget line items."""
        # Filter by user association if only_my is enabled
        if filters.only_my and True in filters.only_my:
            user = get_current_user()
            results = [bli for bli in all_results if check_user_association(bli.agreement, user)]
        else:
            results = all_results

        # Apply budget line total range filter
        results = self._apply_budget_total_range_filter(results, filters)

        # Apply CAN active period filter
        results = self._apply_can_active_period_python_filter(results, filters)

        return results

    def _apply_budget_total_range_filter(self, results, filters):
        """Apply budget line total range filter in Python to avoid correlation issues."""
        if not (filters.budget_line_total_min or filters.budget_line_total_max):
            return results

        min_total = filters.budget_line_total_min[0] if filters.budget_line_total_min else None
        max_total = filters.budget_line_total_max[0] if filters.budget_line_total_max else None

        filtered_results = []
        for bli in results:
            budget_line_total = bli.total or 0
            if min_total is not None and budget_line_total < min_total:
                continue
            if max_total is not None and budget_line_total > max_total:
                continue
            filtered_results.append(bli)

        return filtered_results

    def _apply_can_active_period_python_filter(self, results, filters):
        """Apply CAN active period filter in Python to avoid correlation issues with joins."""
        if not filters.can_active_periods:
            return results

        # Extract numeric periods from filter values like "1 Year"
        target_periods = set()
        for period in filters.can_active_periods:
            try:
                if isinstance(period, str):
                    period_num = int(period.split()[0])
                else:
                    period_num = int(period)
                target_periods.add(period_num)
            except (ValueError, IndexError):
                continue

        if not target_periods:
            return results

        filtered_results = []
        for bli in results:
            if bli.can and bli.can.active_period in target_periods:
                filtered_results.append(bli)

        return filtered_results

    def _in_review_exists_clause(self):
        """SQL EXISTS clause mirroring BudgetLineItem.in_review (a non-SQL-filterable
        plain @property). True when the BLI has a pending BudgetLineItemChangeRequest,
        or its parent Agreement has a pending AgreementChangeRequest."""
        bli_cr_exists = (
            select(BudgetLineItemChangeRequest.id)
            .where(
                BudgetLineItemChangeRequest.in_review_filter(),
                BudgetLineItemChangeRequest.budget_line_item_id == BudgetLineItem.id,
            )
            .exists()
        )
        agreement_cr_exists = (
            select(AgreementChangeRequest.id)
            .where(
                AgreementChangeRequest.in_review_filter(),
                AgreementChangeRequest.agreement_id == BudgetLineItem.agreement_id,
            )
            .exists()
        )
        return bli_cr_exists | agreement_cr_exists

    @staticmethod
    def _is_obe_enabled(enable_obe) -> bool:
        """True when the caller explicitly opted in to seeing OBE'd budget lines.
        ``enable_obe`` arrives as a list (e.g. ``[True]``) from query-param parsing."""
        return bool(enable_obe and True in enable_obe)

    def _apply_pseudo_status_filter(self, query, status_list: list[str], enable_obe, in_review_clause=None):
        """Applies a status filter that may include real BudgetLineItemStatus values
        plus either or both pseudo-statuses: "Overcome by Events" (is_obe column) and
        "IN_REVIEW" (EXISTS subquery against change requests, passed in by the caller
        so it's built once per request instead of once per filter)."""
        obe_requested = "Overcome by Events" in status_list
        in_review_requested = "IN_REVIEW" in status_list
        real_statuses = [s for s in status_list if s not in ("Overcome by Events", "IN_REVIEW")]
        obe_enabled = self._is_obe_enabled(enable_obe)

        # Validate real statuses against the enum before handing them to .in_(), mirroring
        # _apply_agreement_type_filter's pattern for AgreementType — turns an unrecognized
        # status string into a clean 400 instead of a raw DB-level enum error.
        enum_statuses = []
        for status in real_statuses:
            try:
                enum_statuses.append(BudgetLineItemStatus[status])
            except KeyError:
                logger.warning(f"Invalid budget line status: {status}")
                raise ValidationError({"status": f"Invalid budget line status: {status}"})

        # Always start with the real-status condition, even when enum_statuses is empty.
        # `.in_([])` compiles to a false predicate, so a request that resolves to no real
        # statuses and no *enabled* pseudo-status (e.g. only "Overcome by Events" was
        # requested but enable_obe is off) correctly filters to zero rows instead of an
        # empty `conditions` list skipping the WHERE clause entirely.
        conditions = [BudgetLineItem.status.in_(enum_statuses)]
        if obe_requested and obe_enabled:
            conditions.append(BudgetLineItem.is_obe)
        if in_review_requested:
            conditions.append(in_review_clause if in_review_clause is not None else self._in_review_exists_clause())

        combined = conditions[0]
        for condition in conditions[1:]:
            combined = combined | condition
        query = query.where(combined)

        return query

    def filter_query(
        self,
        query,
        filters: BudgetLineItemFilters,
    ):
        """
        Apply filters to the BudgetLineItem query based on the provided parameters.
        """
        # Built once and threaded through every filter that needs it, rather than each
        # one independently constructing its own copy of the same correlated EXISTS.
        in_review_requested = "IN_REVIEW" in (filters.budget_line_statuses or []) or "IN_REVIEW" in (
            filters.statuses or []
        )
        in_review_clause = self._in_review_exists_clause() if in_review_requested else None

        query = self._apply_fiscal_year_filter(query, filters.fiscal_years)
        query = self._apply_status_filters(query, filters.budget_line_statuses, filters.enable_obe, in_review_clause)
        query = self._apply_portfolio_filter(query, filters.portfolios, filters.sort_conditions)
        query = self._apply_can_filter(query, filters.can_ids)
        query = self._apply_agreement_filter(query, filters.agreement_ids)
        query = self._apply_status_filter(query, filters.statuses, filters.enable_obe, in_review_clause)
        query = self._apply_agreement_type_filter(query, filters.agreement_types)
        query = self._apply_agreement_name_filter(query, filters.agreement_names)
        query = self._apply_cor_filter(query, filters.divisions, filters.cor_ids)
        # Note: budget_line_total_range and can_active_period filters are applied in Python
        # after fetching results to avoid SQLAlchemy correlation issues
        query = self._apply_obe_exclusion_filter(query, filters.enable_obe, in_review_requested, in_review_clause)

        return query

    def _apply_fiscal_year_filter(self, query, fiscal_years):
        """Apply fiscal year filter if provided."""
        if fiscal_years:
            query = query.where(BudgetLineItem.fiscal_year.in_(fiscal_years))
        return query

    def _apply_status_filters(self, query, budget_line_statuses, enable_obe, in_review_clause=None):
        """Apply budget line status filter, including pseudo-statuses."""
        if budget_line_statuses:
            query = self._apply_pseudo_status_filter(query, budget_line_statuses, enable_obe, in_review_clause)
        return query

    def _apply_portfolio_filter(self, query, portfolios, sort_conditions):
        """Apply portfolio filter with sort condition consideration."""
        if portfolios:
            if sort_conditions and (
                BudgetLineSortCondition.CAN_NUMBER in sort_conditions
                or BudgetLineSortCondition.PORTFOLIO in sort_conditions
            ):
                query = query.where(CAN.portfolio_id.in_(portfolios))
            else:
                query = query.where(BudgetLineItem.portfolio_id.in_(portfolios))
        return query

    def _apply_can_filter(self, query, can_ids):
        """Apply CAN filter if provided."""
        if can_ids:
            query = query.where(BudgetLineItem.can_id.in_(can_ids))
        return query

    def _apply_cor_filter(self, query, divisions, cor_ids):
        """Keep BLIs whose agreement's primary COR (project officer) is in one of the divisions or is one of the CORs.

        Both come from one "Division & Staffing" control, so a match on either is kept (OR).
        """
        cor_conditions = []
        if divisions:
            cor_conditions.append(Agreement.project_officer_id.in_(select(User.id).where(User.division.in_(divisions))))
        if cor_ids:
            cor_conditions.append(Agreement.project_officer_id.in_(cor_ids))
        if cor_conditions:
            cor_agreement_ids = select(Agreement.id).where(or_(*cor_conditions))
            query = query.where(BudgetLineItem.agreement_id.in_(cor_agreement_ids))
        return query

    def _apply_agreement_filter(self, query, agreement_ids):
        """Apply agreement filter if provided."""
        if agreement_ids:
            query = query.where(BudgetLineItem.agreement_id.in_(agreement_ids))
        return query

    def _apply_status_filter(self, query, statuses, enable_obe, in_review_clause=None):
        """Apply general status filter, including pseudo-statuses."""
        if statuses:
            query = self._apply_pseudo_status_filter(query, statuses, enable_obe, in_review_clause)
        return query

    def _apply_obe_exclusion_filter(self, query, enable_obe, in_review_requested=False, in_review_clause=None):
        """Exclude OBE items unless explicitly enabled, or unless the item is also
        in-review and the caller requested the IN_REVIEW pseudo-status: an OBE'd BLI
        that's genuinely in-review must still match the IN_REVIEW filter, matching
        BudgetLineItem.in_review exactly regardless of is_obe."""
        if not self._is_obe_enabled(enable_obe):
            exclusion = func.coalesce(BudgetLineItem.is_obe, False).is_(False)
            if in_review_requested:
                exclusion = exclusion | (
                    in_review_clause if in_review_clause is not None else self._in_review_exists_clause()
                )
            query = query.where(exclusion)
        return query

    def _apply_agreement_type_filter(self, query, agreement_types):
        """Apply agreement type filter if provided."""
        if agreement_types:
            # Convert string enum names to AgreementType enum objects
            enum_types = []
            for at in agreement_types:
                try:
                    enum_types.append(AgreementType[at])
                except KeyError:
                    logger.warning(f"Invalid agreement type: {at}")
                    raise ValidationError({"agreement_type": f"Invalid agreement type: {at}"})
            if enum_types:
                query = query.where(Agreement.agreement_type.in_(enum_types))
        return query

    def _apply_agreement_name_filter(self, query, agreement_names):
        """Apply agreement name filter if provided.

        Matches against the full name only. The frontend always sends the full name
        (opsAPI.js), never the nick_name — matching nick_name here would let one
        agreement's nickname collide with a different agreement's full name and pull
        in that other agreement's budget lines. Ref: #6144.
        """
        if agreement_names:
            query = query.where(Agreement.name.in_(agreement_names))
        return query

    def create_sort_query(
        self,
        query: Select[Tuple[BudgetLineItem]],
        sort_condition: BudgetLineSortCondition,
        sort_descending: bool,
    ):
        """Create a sorted query. Returns tuple of (query, agreement_joined)."""
        agreement_joined = False
        match sort_condition:
            case BudgetLineSortCondition.ID_NUMBER:
                query = (
                    query.order_by(BudgetLineItem.id.desc()) if sort_descending else query.order_by(BudgetLineItem.id)
                )
            case BudgetLineSortCondition.AGREEMENT_NAME:
                query = query.join(Agreement, Agreement.id == BudgetLineItem.agreement_id, isouter=True).order_by(
                    Agreement.display_name_expression().desc()
                    if sort_descending
                    else Agreement.display_name_expression()
                )
                agreement_joined = True
            case BudgetLineSortCondition.AGREEMENT_TYPE:
                query = query.join(Agreement, Agreement.id == BudgetLineItem.agreement_id, isouter=True).order_by(
                    cast(Agreement.agreement_type, String).desc()
                    if sort_descending
                    else cast(Agreement.agreement_type, String)
                )
                agreement_joined = True
            case BudgetLineSortCondition.SERVICE_COMPONENT:
                query = (
                    query.order_by(BudgetLineItem.service_component_name_for_sort.desc())
                    if sort_descending
                    else query.order_by(BudgetLineItem.service_component_name_for_sort)
                )
            case BudgetLineSortCondition.OBLIGATE_BY:
                query = (
                    query.order_by(BudgetLineItem.date_needed.desc())
                    if sort_descending
                    else query.order_by(BudgetLineItem.date_needed)
                )
            case BudgetLineSortCondition.FISCAL_YEAR:
                query = (
                    query.order_by(BudgetLineItem.date_needed.desc())
                    if sort_descending
                    else query.order_by(BudgetLineItem.date_needed)
                )
            case BudgetLineSortCondition.CAN_NUMBER:
                query = query.join(CAN, CAN.id == BudgetLineItem.can_id, isouter=True).order_by(
                    CAN.number.desc() if sort_descending else CAN.number
                )
            case BudgetLineSortCondition.PORTFOLIO:
                query = (
                    query.join(CAN, CAN.id == BudgetLineItem.can_id, isouter=True)
                    .join(Portfolio, Portfolio.id == CAN.portfolio_id, isouter=True)
                    .order_by(Portfolio.abbreviation.desc() if sort_descending else Portfolio.abbreviation)
                )
            case BudgetLineSortCondition.TOTAL:
                query = (
                    query.order_by(BudgetLineItem.total.desc())
                    if sort_descending
                    else query.order_by(BudgetLineItem.total)
                )
            case BudgetLineSortCondition.FEE:
                query = (
                    query.order_by(BudgetLineItem.fees.desc())
                    if sort_descending
                    else query.order_by(BudgetLineItem.fees)
                )
            case BudgetLineSortCondition.STATUS:
                # Construct a specific order for budget line statuses in sort that is not alphabetical.
                when_list = {
                    "DRAFT": 0,
                    "PLANNED": 1,
                    "IN_EXECUTION": 2,
                    "OBLIGATED": 3,
                }
                sort_logic = case(
                    (BudgetLineItem.is_obe, 4),
                    else_=case(when_list, value=BudgetLineItem.status, else_=100),
                )
                query = query.order_by(sort_logic.desc()) if sort_descending else query.order_by(sort_logic)
        return query, agreement_joined

    def update(self, id: int, updated_fields: dict[str, Any], commit: bool = True) -> tuple[BudgetLineItem, int]:
        budget_line_item, status_code, _ = self.update_with_change_request_ids(id, updated_fields, commit=commit)
        return budget_line_item, status_code

    def update_with_change_request_ids(
        self, id: int, updated_fields: dict[str, Any], commit: bool = True
    ) -> tuple[BudgetLineItem, int, list[int]]:
        """Same as ``update`` but also returns the ids of any change requests created.

        Useful for transactional callers (the edit-bundle orchestrator) that need to
        defer reviewer notifications until after the bundle commit succeeds.
        """
        budget_line_item = self._get_budget_line_item(id)
        self._validation(budget_line_item, updated_fields)
        self._validate_not_in_review_modification(budget_line_item)
        previous_services_component_id = budget_line_item.services_component_id

        # Extract key elements from updated_fields
        request = updated_fields.get("request")
        schema = updated_fields.get("schema")

        # Determine what kind of changes we're making. Parse the partial body once and
        # reuse it for both the status-change check and the target-status read below.
        parsed_partial = schema.load(request.json, partial=True)
        diff_data = self._get_diff_data(request, schema)
        has_status_change = self._has_status_change(parsed_partial, budget_line_item)
        has_non_status_change = self._has_non_status_change(diff_data, budget_line_item)

        # Validate status and non-status changes aren't mixed
        if has_status_change and has_non_status_change:
            raise ValidationError({"status": "When the status is changing other edits are not allowed"})

        if has_status_change:
            validate_no_execution_status_change_on_awarded(budget_line_item, parsed_partial.get("status"))

        # Determine if direct edit or change request is needed.
        # Superusers bypass the change-request workflow for all edits.
        # Non-status changes on DRAFT lines also apply directly without a CR.
        # All other changes (including Budget Team financial edits) route through the
        # change-request/DD-approval workflow.
        existing_bypass = is_super_user(current_user, current_app) or (
            not has_status_change and budget_line_item.status in [BudgetLineItemStatus.DRAFT]
        )

        # Optional capability (per-environment): when enabled, apply Draft→Planned status
        # changes and in-Planned / in-Executing budget-detail edits immediately instead of
        # creating a Change Request. Runs AFTER _validation so pre-award locks still block edits.
        # Planned→Executing still routes through a Change Request.
        flag_allows_direct, flagged_fields_to_apply = self._flagged_direct_edit(
            budget_line_item, parsed_partial, diff_data, has_status_change
        )

        directly_editable = existing_bypass or flag_allows_direct
        # On an Awarded agreement, a non-superuser's direct edit still needs recording as an
        # "Edit That Requires a Contract Modification" (OPS-3268). Superusers bypass via
        # existing_bypass above, so they never reach here.
        is_awarded_direct_edit = (
            not existing_bypass and flag_allows_direct and tracks_contract_modifications(budget_line_item)
        )

        # Lazy CLIN creation: if clin_id is provided and looks like a CLIN number (1-10),
        # ensure CLIN record exists and replace with actual CLIN ID
        # If clin_id is already a CLIN record ID (>= 5000), pass it through unchanged
        if "clin_id" in updated_fields and updated_fields["clin_id"] is not None:
            clin_value = updated_fields["clin_id"]
            # CLIN numbers are 1-10 and need lazy creation
            # CLIN IDs are >= 5000 (from sequence) and reference existing records
            if 1 <= clin_value <= 10:
                # CLIN number: ensure the CLIN record exists and get its ID
                updated_fields["clin_id"] = self._ensure_clin_exists(budget_line_item, clin_value)
            elif clin_value < 5000:
                # Invalid: not a CLIN number (1-10) and not a CLIN ID (>= 5000)
                raise ValidationError(
                    {
                        "clin_id": f"Invalid CLIN value: {clin_value}. Must be 1-10 for CLIN numbers or >= 5000 for CLIN IDs."
                    }
                )
            # clin_value >= 5000: valid CLIN ID, passes through unchanged

        change_request_ids: list[int] = []
        if directly_editable:
            # For the flag-enabled paths only, restrict the write set to the fields the
            # client actually sent (Defect A): the PATCH schema None-fills unset fields, so
            # writing the whole dict would null amount/can_id/date_needed on a status-only
            # Draft→Planned. Existing bypasses (superuser/budget-team/draft) keep the
            # historical full-dict behavior.
            fields_to_apply = None if existing_bypass else flagged_fields_to_apply
            if is_awarded_direct_edit:
                self._apply_awarded_direct_edit(budget_line_item, updated_fields, fields_to_apply, commit)
            else:
                self._apply_direct_edits(
                    budget_line_item, updated_fields, commit=commit, fields_to_apply=fields_to_apply
                )
        else:
            change_request_ids = self._handle_change_requests(
                budget_line_item, id, request, schema, updated_fields, commit=commit
            )

        if budget_line_item.services_component_id != previous_services_component_id:
            change_request_ids.extend(
                self._sync_services_component_approval(
                    previous_services_component_id, budget_line_item.services_component_id, commit
                )
            )
        elif (
            is_awarded_direct_edit
            and has_status_change
            and parsed_partial.get("status") == BudgetLineItemStatus.PLANNED
            and budget_line_item.services_component_id is not None
        ):
            # Draft->Planned applied directly (no SC change): the now-non-Draft budget line can
            # make its already-linked SC's pending addition apply too (mirrors the CR path's
            # pending_planned handling in ChangeRequestService.add_bli_change_requests).
            change_request_ids.extend(
                self._sync_services_component_approval(None, budget_line_item.services_component_id, commit)
            )

        logger.debug(f"Updated BLI: {budget_line_item.to_dict()}")

        return budget_line_item, (202 if change_request_ids else 200), change_request_ids

    def _sync_services_component_approval(
        self, old_services_component_id: int | None, new_services_component_id: int | None, commit: bool
    ) -> list[int]:
        """Keep pending Services Components' add requests in step with a budget line's link (OPS-6440).

        Linking to a pending SC can send its addition to approval; unlinking can leave the old SC
        with nothing needing approval, which withdraws its add request. Returns new change request ids.
        """
        change_request_service = ChangeRequestService(self.db_session)
        change_request_ids: list[int] = []
        to_ensure = [new_services_component_id]
        if old_services_component_id is not None and not (
            change_request_service.withdraw_services_component_add_if_unneeded(old_services_component_id, commit=commit)
        ):
            # Still pending: refresh the request's linked budget lines.
            to_ensure.append(old_services_component_id)
        for services_component_id in to_ensure:
            if services_component_id is None:
                continue
            change_request_id = change_request_service.ensure_services_component_add_change_request(
                self.db_session.get(ServicesComponent, services_component_id), commit=commit
            )
            if change_request_id is not None:
                change_request_ids.append(change_request_id)
        return change_request_ids

    def _get_budget_line_item(self, id: int) -> BudgetLineItem:
        """Retrieve budget line item by ID or raise appropriate error"""
        budget_line_item = self.db_session.get(BudgetLineItem, id)
        if not budget_line_item:
            raise ResourceNotFoundError("BudgetLineItem", id)
        return budget_line_item

    @staticmethod
    def _get_diff_data(request, schema):
        """Extract and normalize data from the request"""
        return schema.load(request.json, unknown="exclude", partial=True) if schema else request.json

    @staticmethod
    def _has_status_change(updated_fields: dict, budget_line_item: BudgetLineItem) -> bool:
        """Check if there's a status change in the updated fields"""
        return "status" in updated_fields and updated_fields["status"] != budget_line_item.status

    @staticmethod
    def _has_non_status_change(diff_data: dict, budget_line_item: BudgetLineItem) -> bool:
        """Check if there are non-status changes in the updated fields"""
        for key in diff_data:
            if key not in [
                "status",
                "agreement_id",
                "method",
                "schema",
                "request",
                "requestor_notes",
            ]:
                if key == "amount":
                    diff_val = diff_data.get(key)
                    orig_val = getattr(budget_line_item, key, None)
                    if diff_val and orig_val:
                        if float(diff_val) != float(orig_val):
                            return True
                    elif diff_val != orig_val:
                        return True
                elif diff_data.get(key) != getattr(budget_line_item, key, None):
                    return True
        return False

    def _flagged_direct_edit(
        self,
        budget_line_item: BudgetLineItem,
        parsed_partial: dict,
        diff_data: dict,
        has_status_change: bool,
    ) -> tuple[bool, set[str]]:
        """Decide whether this edit may apply directly instead of through a Change Request, and
        return the exact set of fields that may be written.

        On an Awarded agreement (OPS-3072/OPS-3268), Draft→Planned and amount/can_id/date_needed
        edits always apply directly and are recorded as an "Edit That Requires a Contract
        Modification" by the caller — independent of ``SKIP_CR_FOR_DRAFT_PLANNED``, which only
        covers the same edits on a non-awarded agreement. Either way, Planned→Executing still
        requires a Change Request (reaching that status at all is otherwise blocked, see
        ``validate_no_execution_status_change_on_awarded``).

        Returns ``(allows_direct, fields_to_apply)``. When no gate applies or the edit doesn't
        match a covered path, returns ``(False, set())``. The ``fields_to_apply`` set is
        intentionally narrow (Defect A / Defect B): only the fields specific to the matched path,
        never the None-filled full body.
        """
        # Never apply directly while a pre-award lock is active: _validation rejects other users
        # then, but lets Budget Team through on the understanding that their edits still route
        # through a change request for DD review.
        if get_pre_award_lock(budget_line_item.agreement):
            return False, set()

        if not tracks_contract_modifications(budget_line_item) and not current_app.config.get(
            "SKIP_CR_FOR_DRAFT_PLANNED", False
        ):
            return False, set()

        return self._direct_edit_match(budget_line_item, parsed_partial, diff_data, has_status_change)

    def _direct_edit_match(
        self,
        budget_line_item: BudgetLineItem,
        parsed_partial: dict,
        diff_data: dict,
        has_status_change: bool,
    ) -> tuple[bool, set[str]]:
        """Shared Draft→Planned / in-Planned-or-Executing budget-detail matching logic, used by
        both the awarded-agreement path and the ``SKIP_CR_FOR_DRAFT_PLANNED`` path."""
        # Exactly Draft → Planned (status is a BudgetLineItemStatus(str, Enum)).
        is_draft_to_planned = (
            has_status_change
            and budget_line_item.status == BudgetLineItemStatus.DRAFT
            and parsed_partial.get("status") == BudgetLineItemStatus.PLANNED
        )
        if is_draft_to_planned:
            return True, {"status"}

        # In-Planned / in-Executing budget-detail edit: ONLY the three budget fields
        # (matching the CR path's budget_field_names), on a line that is and stays PLANNED
        # or IN_EXECUTION. NOT has_non_status_change, which would newly persist comments/fee
        # (Defect B).
        if not has_status_change and budget_line_item.status in self.DIRECT_BUDGET_EDIT_STATUSES:
            changed_budget_keys = {
                key
                for key in BudgetLineItemChangeRequest.budget_field_names
                if key in diff_data and self._value_changed(key, diff_data.get(key), budget_line_item)
            }
            if changed_budget_keys:
                # Also apply any always-direct fields the client actually sent. On the CR
                # path these are applied directly (see _handle_change_requests), so omitting
                # them here would silently drop a combined budget + line_description/clin edit.
                always_direct_sent = {key for key in self.ALWAYS_DIRECT_EDIT_FIELDS if key in diff_data}
                return True, changed_budget_keys | always_direct_sent

        return False, set()

    # Fields that get recorded as an "Edit That Requires a Contract Modification" when applied
    # directly on an Awarded agreement; "status" only ever matters here for Draft→Planned.
    MODIFICATION_EDIT_FIELDS = (*BudgetLineItemChangeRequest.budget_field_names, "status")

    def _apply_awarded_direct_edit(
        self,
        budget_line_item: BudgetLineItem,
        updated_fields: dict,
        fields_to_apply: set[str],
        commit: bool,
    ) -> None:
        """Apply a direct edit on an Awarded agreement and record it (OPS-3072/OPS-3268).

        Snapshots old values before applying, same as the change-request path
        (``add_bli_change_requests``), so the two recording paths can't drift in format.
        """
        modification_fields = fields_to_apply & set(self.MODIFICATION_EDIT_FIELDS)
        schema = PATCHRequestBodySchema(only=list(modification_fields)) if modification_fields else None
        old_values = schema.dump({key: getattr(budget_line_item, key) for key in modification_fields}) if schema else {}

        # Flush only here: the field mutation and its Contract-Modification tracking row must
        # commit together in one transaction, or a concurrent duplicate save (double-click/retry)
        # could durably apply the former while the latter's unique-index check fails and is lost.
        self._apply_direct_edits(budget_line_item, updated_fields, commit=False, fields_to_apply=fields_to_apply)

        if modification_fields:
            new_values = schema.dump({key: getattr(budget_line_item, key) for key in modification_fields})
            edit_service = ContractModificationEditService(self.db_session)
            user_id = get_current_user().id
            for field in modification_fields:
                edit_service.record_direct_edit(
                    budget_line_item, field, old_values.get(field), new_values.get(field), user_id
                )

        if commit:
            self.db_session.commit()
        else:
            self.db_session.flush()

    def submit_de_obligation(
        self,
        id: int,
        requested_amount: Optional[float],
        commit: bool = True,
        line_description: Optional[str] | object = _KEEP_DESCRIPTION,
    ) -> tuple[BudgetLineItem, Decimal]:
        """Save (or correct, or clear) a de-obligation on an Obligated budget line (OPS-6488, OPS-6672).

        Separate from the generic ``update``/direct-edit path on purpose: Obligated isn't in
        ``EDITABLE_STATUSES``. The de-obligation applies to ``amount`` as soon as it's saved, and is
        recorded on the line's ``ContractModificationEdit`` for its modification (see
        ``ContractModificationEditService.record_de_obligation_request``). ``requested_amount`` is
        the line's de-obligated amount in its current modification; 0 or None gives it back and
        removes the edit. The Division Director's approval doesn't change amounts. ``line_description``
        is the only other field the de-obligation form edits; unlike the amount it applies right
        away, and leaving it out keeps the current description.

        Returns the budget line and its de-obligated amount in this modification before the save
        (0 when the save starts a new edit, including the first save in a later modification), so
        history can say what a correction changed (OPS-6674). It's read after the locks, so a
        concurrent save can't make it stale.

        Raises:
            ResourceNotFoundError: The budget line doesn't exist (404).
            AuthorizationError: The user is not associated with the agreement (403).
            ValidationError: The agreement isn't an Awarded Contract or AA, the line isn't Obligated, the agreement
                is locked for Pre-Award, or the amount is out of range (400).
        """
        budget_line_item = self._get_budget_line_item(id)
        agreement = budget_line_item.agreement
        if agreement is not None:
            # Lock the agreement first, the same lock a contract mod approval takes, so an approval
            # either has committed (and its new mod and tracker are re-read below) or waits for this
            # save. Re-reading matters: a save that saw no mod in procurement would treat the edit
            # the approval just attached as new and apply it again (OPS-6672 review). FOR NO KEY
            # UPDATE (key_share), as a COR save takes, so a contract mod being sent isn't blocked.
            self.db_session.refresh(agreement, with_for_update={"key_share": True})
            self.db_session.expire(agreement, ["procurement_actions", "procurement_trackers"])
        # Then the row, before reading anything the de-obligation is computed from, so a concurrent
        # save (double-click/retry) waits and then sees this one's result instead of overwriting it
        # with stale amounts (OPS-6672 review).
        self.db_session.refresh(budget_line_item, with_for_update=True)
        user = get_current_user()
        # Decimal, not float, from here on: this is money, and it's compared against and stored
        # alongside budget_line_item.amount (Numeric).
        requested_amount = None if not requested_amount else Decimal(str(requested_amount))

        if not (is_super_user(current_user, current_app) or check_user_association(agreement, user)):
            raise AuthorizationError(
                f"User is not associated with the agreement {agreement.id if agreement else None}",
                "BudgetLineItem",
            )
        _check_line_can_be_de_obligated(agreement, budget_line_item)
        _check_no_legacy_de_obligation(self.db_session, budget_line_item.id)
        # Saving is allowed while a modification request is with the Division Director (the request
        # keeps the corrected edit), but not once the agreement is locked for Pre-Award (OPS-6672).
        # Lock the mod in procurement first, so a Pre-Award request can't land after this check and
        # let a correction change a frozen mod.
        edit_service = ContractModificationEditService(self.db_session)
        edit_service.lock_active_contract_mod(agreement)
        if get_pre_award_lock(agreement):
            raise ValidationError(
                {"status": "Cannot de-obligate a budget line while the agreement is locked for Pre-Award Approval."}
            )
        current_edit = edit_service._current_de_obligation_edit(budget_line_item)
        already_applied = Decimal(str(current_edit.new_value)) if current_edit is not None else Decimal("0")
        # The cap is the line's amount before its current modification: what's obligated now plus
        # what this modification already de-obligated.
        cap = (budget_line_item.amount or Decimal("0")) + already_applied
        if requested_amount and not (0 < requested_amount <= cap):
            raise ValidationError(
                {
                    "requested_de_obligation_amount": (
                        "The de-obligated amount must be greater than $0 and no more than the "
                        "budget line's amount before this de-obligation."
                    )
                }
            )
        # amount and total_de_obligated_amount each round to cents on save, so a sub-cent request
        # would round differently on each side at approval and shift the CAN's funded total.
        # After the range check, so quantize never sees a value too large for Decimal's precision.
        if requested_amount and requested_amount != requested_amount.quantize(Decimal("0.01")):
            raise ValidationError(
                {"requested_de_obligation_amount": "The de-obligated amount can't include fractions of a cent."}
            )

        # Checked last among validations, like ContractModificationRequestService.submit(): the
        # flag only gates starting a new de-obligation, never clearing one already pending (a
        # `requested_amount` of 0/None), and must run before any mutation below.
        if requested_amount and not tracks_contract_modifications(budget_line_item):
            raise ValidationError({"agreement_id": "Contract modifications are not enabled."})
        edit_service.record_de_obligation_request(budget_line_item, requested_amount, user.id)
        if line_description is not _KEEP_DESCRIPTION:
            budget_line_item.line_description = line_description

        if commit:
            self.db_session.commit()
        else:
            # Record what's dirtied since record_de_obligation_request's own flush (the description,
            # a joined mod's changes), or this flush clears it before the bundle's commit sees it.
            edit_service._record_history_before_flush(user.id)
            self.db_session.flush()
        return budget_line_item, already_applied

    def submit_de_obligation_bundle(self, items: list[dict[str, Any]]) -> list[tuple[BudgetLineItem, Decimal]]:
        """Submit (or clear) de-obligation requests on multiple Obligated budget lines in one
        transaction (OPS-6552).

        Kept as its own endpoint, separate from ``AgreementEditBundleService`` -- Obligated
        lines are never editable through the generic agreement/BLI bundle, and folding a
        status-dependent special case into that resource-agnostic orchestrator would muddy it.
        Delegates each item to ``submit_de_obligation`` with ``commit=False`` (which itself
        only flushes), so a validation failure on any one line rolls back every line in the
        same bundle rather than leaving some de-obligations applied and others not.

        Each item is ``{"id": <bli_id>, "requested_amount": <float|None>, "line_description": <str>}``,
        with ``line_description`` optional (omitted keeps the current description, matching
        ``submit_de_obligation``). Returns each line paired with its previous de-obligation
        amount, matching ``submit_de_obligation``'s own return shape, so a caller can record the
        same before/after history ``BudgetLineItemDeObligationAPI`` does per line (OPS-6674).
        """
        budget_line_items = []
        try:
            for item in items:
                line_description = item["line_description"] if "line_description" in item else _KEEP_DESCRIPTION
                bli, previous_amount = self.submit_de_obligation(
                    item["id"], item.get("requested_amount"), commit=False, line_description=line_description
                )
                budget_line_items.append((bli, previous_amount))
            self.db_session.commit()
        except Exception:
            self.db_session.rollback()
            raise
        return budget_line_items

    def _validate_not_in_review_modification(self, budget_line_item: BudgetLineItem) -> None:
        # Not gated by ENABLE_MODIFIED_LOE_EDITS: a request already in review stays locked (#6585).
        if ContractModificationEditService(self.db_session).budget_line_in_review_modification(budget_line_item.id):
            raise ValidationError({"status": [BLI_IN_REVIEW_MODIFICATION_MESSAGE]})

    @staticmethod
    def is_immediate_delete(budget_line_item: BudgetLineItem) -> bool:
        """Whether a delete applies (and, for Awarded agreements, is recorded) right away instead
        of going through a deletion Change Request: a superuser, a Draft line, or a Planned line on
        an Awarded, tracked agreement (OPS-3072/OPS-3268). An Executing line on an Awarded, tracked
        agreement is deliberately excluded (OPS-6652): a non-super user can't delete it at all --
        ``delete`` blocks it outright via ``compute_bli_is_deletable`` instead of reaching this
        immediate-delete path or the deletion-change-request path."""
        return (
            is_super_user(current_user, current_app)
            or budget_line_item.status == BudgetLineItemStatus.DRAFT
            or (
                tracks_contract_modifications(budget_line_item)
                and budget_line_item.status == BudgetLineItemStatus.PLANNED
            )
        )

    @staticmethod
    def _value_changed(key: str, new_value: Any, budget_line_item: BudgetLineItem) -> bool:
        """Compare a proposed value against the current one, using a float-aware compare
        for ``amount`` (mirrors the logic in _has_non_status_change)."""
        orig_value = getattr(budget_line_item, key, None)
        if key == "amount":
            if new_value and orig_value:
                return float(new_value) != float(orig_value)
            return new_value != orig_value
        return new_value != orig_value

    def _apply_direct_edits(
        self,
        budget_line_item: BudgetLineItem,
        updated_fields: dict,
        commit: bool = True,
        fields_to_apply: Optional[set[str]] = None,
    ) -> None:
        """Apply direct edits to the budget line item.

        When ``fields_to_apply`` is provided, only those keys are written (used by the
        flagged direct-apply paths so the None-filled schema defaults for unsent fields
        don't clobber existing values). When ``None``, the historical behavior applies:
        write everything except the internal/whitelisted-out keys.
        """
        if fields_to_apply is not None:
            filtered_dict = {k: v for k, v in updated_fields.items() if k in fields_to_apply}
        else:
            filtered_dict = {
                k: v for k, v in updated_fields.items() if k not in ["method", "request", "schema", "requestor_notes"]
            }
        update_data(budget_line_item, filtered_dict)
        budget_line_item.updated_on = datetime.now()
        budget_line_item.updated_by = get_current_user().id
        self.db_session.add(budget_line_item)
        if commit:
            self.db_session.commit()
        else:
            self.db_session.flush()

    def _ensure_clin_exists(self, budget_line_item: BudgetLineItem, clin_number: int, max_retries: int = 3) -> int:
        """
        Ensure a CLIN record exists for the given CLIN number and agreement.
        Creates CLIN record if it doesn't exist (lazy creation pattern, similar to services components).

        Handles concurrent creation: if multiple requests try to create the same CLIN simultaneously,
        the first succeeds and others catch the IntegrityError and use the existing record.
        Automatically retries on transient race conditions (concurrent rollback).

        Args:
            budget_line_item: The BLI being updated
            clin_number: The CLIN number (1-10) from frontend
            max_retries: Maximum retry attempts for transient concurrency issues (default: 3)

        Returns:
            The CLIN record ID to use for the foreign key
        """
        agreement = budget_line_item.agreement
        if not agreement:
            raise ValidationError({"clin_id": "Cannot assign CLIN to budget line item without an agreement."})

        clin_lookup = select(CLIN).where(CLIN.number == clin_number).where(CLIN.agreement_id == agreement.id)

        for attempt in range(max_retries):
            # Check if CLIN record already exists for this (number, agreement_id) pair
            existing_clin = self.db_session.execute(clin_lookup).scalar_one_or_none()

            if existing_clin:
                return existing_clin.id

            # Lazy create: CLIN doesn't exist yet, create it now
            # Use savepoint (nested transaction) to isolate CLIN creation attempt
            # This prevents rollback from discarding other session changes (e.g., BLI updates)
            savepoint = self.db_session.begin_nested()
            try:
                new_clin = CLIN(
                    number=clin_number,
                    name=f"CLIN {clin_number}",
                    agreement_id=agreement.id,
                    pop_start_date=agreement.sc_start_date,  # Use services component dates
                    pop_end_date=agreement.sc_end_date,
                    created_by=get_current_user().id,
                )
                self.db_session.add(new_clin)
                self.db_session.flush()  # Get the ID without committing
                savepoint.commit()  # Commit the savepoint

                logger.info(f"Lazy created CLIN {clin_number} (ID {new_clin.id}) for agreement {agreement.id}")
                return new_clin.id

            except IntegrityError as e:
                # Another transaction created this CLIN between our check and insert
                if is_unique_violation(e, CLIN_NUMBER_AGREEMENT_UNIQUE_CONSTRAINT):
                    savepoint.rollback()  # Only rollback the nested transaction
                    # Fetch the CLIN that was created by the concurrent transaction
                    concurrent_clin = self.db_session.execute(clin_lookup).scalar_one_or_none()

                    if concurrent_clin:
                        logger.debug(
                            f"CLIN {clin_number} for agreement {agreement.id} was created by concurrent request, "
                            f"using existing ID {concurrent_clin.id}"
                        )
                        return concurrent_clin.id
                    elif attempt < max_retries - 1:
                        # Concurrent transaction rolled back between duplicate error and fetch - retry
                        logger.warning(
                            f"CLIN {clin_number} not found after concurrent rollback, "
                            f"retrying (attempt {attempt + 1}/{max_retries})"
                        )
                        continue
                    else:
                        # Max retries exhausted - this is a persistent concurrency issue
                        logger.error(
                            f"CLIN {clin_number} for agreement {agreement.id} could not be created or retrieved "
                            f"after {max_retries} attempts"
                        )
                        raise ValidationError(
                            {
                                "clin_id": f"Unable to create or retrieve CLIN {clin_number} after {max_retries} "
                                f"attempts due to concurrent modifications. Please try again later."
                            }
                        )

                # Re-raise if it's a different integrity error
                savepoint.rollback()
                raise

        # Should never reach here due to loop logic, but satisfy type checker
        raise ValidationError({"clin_id": f"Failed to create or retrieve CLIN {clin_number}."})

    # Fields that can always be edited directly, even on PLANNED/EXECUTING BLIs, without a change request.
    ALWAYS_DIRECT_EDIT_FIELDS = {"services_component_id", "grant_number_id", "line_description", "comments", "clin_id"}

    # Statuses whose budget-detail edits (amount/can_id/date_needed) apply directly, without a
    # change request, when the SKIP_CR_FOR_DRAFT_PLANNED capability is enabled.
    DIRECT_BUDGET_EDIT_STATUSES = (BudgetLineItemStatus.PLANNED, BudgetLineItemStatus.IN_EXECUTION)

    def _handle_change_requests(
        self,
        budget_line_item: BudgetLineItem,
        id: int,
        request,
        schema,
        updated_fields: dict,
        commit: bool = True,
    ) -> list:
        """Handle changes that require change requests"""
        change_data, changing_from_data = validate_and_prepare_change_data(
            request.json,
            budget_line_item,
            schema,
            ["id", "agreement_id"],
            partial=False,
        )

        changed_budget_or_status_prop_keys = list(
            set(change_data.keys()) & (set(BudgetLineItemChangeRequest.budget_field_names + ["status"]))
        )

        # Apply whitelisted fields directly without a change request.
        direct_edit_fields = {k: v for k, v in updated_fields.items() if k in self.ALWAYS_DIRECT_EDIT_FIELDS}
        if direct_edit_fields:
            update_data(budget_line_item, direct_edit_fields)
            budget_line_item.updated_on = datetime.now()
            budget_line_item.updated_by = get_current_user().id
            self.db_session.add(budget_line_item)
            if commit:
                self.db_session.commit()
            else:
                self.db_session.flush()

        if changed_budget_or_status_prop_keys:
            change_request_service = ChangeRequestService(self.db_session)
            return change_request_service.add_bli_change_requests(
                id,
                budget_line_item,
                changing_from_data,
                change_data,
                changed_budget_or_status_prop_keys,
                updated_fields.get("requestor_notes"),
                commit=commit,
            )
        return []

    def _validate_grant_number_ownership(self, grant_number_id, agreement_id):
        """
        Validate that a grant number referenced by a BLI exists and belongs to the BLI's agreement.

        Shared by create() and update() so a cross-agreement grant_number_id cannot be attached to a
        BLI (IDOR), and a nonexistent grant_number_id surfaces a 404 instead of a DB IntegrityError.
        """
        if not grant_number_id:
            return

        gn = self.db_session.get(GrantNumber, grant_number_id)
        if not gn:
            raise ResourceNotFoundError("GrantNumber", grant_number_id)
        if gn.agreement_id != agreement_id:
            raise ValidationError({"grant_number_id": "Grant Number does not belong to the Agreement."})

    def _validation(self, budget_line_item, updated_fields):
        """
        Validate the updated fields for a Budget Line Item.
        """
        if budget_line_item.agreement and not bli_associated_with_agreement(budget_line_item.id):
            raise AuthorizationError(
                f"User is not associated with the agreement for BudgetLineItem {id}",
                "BudgetLineItem",
            )
        if "agreement_id" in updated_fields and updated_fields["agreement_id"] != budget_line_item.agreement_id:
            raise ValidationError({"agreement_id": "Changing the agreement_id of a Budget Line Item is not allowed."})

        # Pre-award / post-pre-award locks. These fire the specific, actionable message
        # BEFORE the generic is_bli_editable fallback so the user sees why editing is blocked. Both
        # locks also feed compute_bli_editable (the editability meta), so the pen-icon state and the
        # PATCH validation stay in lockstep. Budget Team is exempt from both locks (they write
        # directly through the change-request workflow with no additional gate).
        lock = None if is_budget_team(current_user) else get_pre_award_lock(budget_line_item.agreement)
        if lock == PreAwardLock.IN_REVIEW:
            raise ValidationError({"status": "Cannot modify Budget Line Items while Pre-Award Approval is in review."})

        # Block edits after pre-award is fully approved (DD approved + requisition submitted).
        # Exception: clin_id-only edits are allowed for any authorized user — CLIN assignment is
        # part of the award workflow (COR assigns CLINs before submitting for award approval).
        if lock == PreAwardLock.POST_APPROVAL:
            # Use the raw request JSON to determine what the caller actually sent.
            # updated_fields contains Marshmallow load_default values for all schema fields
            # (None for unset fields) plus injected internal keys ("request", "schema", "method"),
            # so it cannot reliably tell us which fields the caller intended to change.
            request_obj = updated_fields.get("request")
            edit_keys = set(request_obj.json.keys()) if request_obj and request_obj.json else set()
            if not edit_keys <= {"clin_id"}:
                raise ValidationError(
                    {"status": "Cannot modify Budget Line Items after Pre-Award Approval has been completed."}
                )

        if not is_bli_editable(budget_line_item):
            raise ValidationError({"status": "Budget Line Item is not in an editable state."})

        sc = self.db_session.get(ServicesComponent, updated_fields.get("services_component_id"))
        if sc and sc.agreement_id != budget_line_item.agreement_id:
            raise ValidationError({"services_component_id": "Services Component does not belong to the Agreement."})

        self._validate_grant_number_ownership(updated_fields.get("grant_number_id"), budget_line_item.agreement_id)

        # validate the can_id if it is being updated
        can_id = updated_fields.get("can_id", None)
        can = self.db_session.get(CAN, can_id)
        if can_id and not can:
            raise ResourceNotFoundError("CAN", can_id)

        self._validation_change_status_higher_than_draft(budget_line_item, updated_fields, self.db_session)

    @staticmethod
    def _validation_change_status_higher_than_draft(budget_line_item, updated_fields, db_session):
        if not (
            (
                "status" in updated_fields
                and updated_fields["status"] != budget_line_item.status
                and budget_line_item.status in [BudgetLineItemStatus.DRAFT]
            )
            or (budget_line_item.status not in [BudgetLineItemStatus.DRAFT])
        ):
            return
        # check required fields on budget line item— use the instance's polymorphic
        # class so grant BLIs require grant_number_id instead of services_component_id.
        bli_required_fields = (
            budget_line_item.__class__.get_required_fields_for_status_change()
            if not is_super_user(current_user, current_app)
            else []
        )
        missing_fields = BudgetLineItemService._get_missing_fields(
            bli_required_fields, budget_line_item, updated_fields
        )
        if missing_fields:
            raise ValidationError({"status": "Budget Line Item is missing required fields."})

        BudgetLineItemService._validate_agreement_for_status_change(budget_line_item, updated_fields, db_session)
        BudgetLineItemService._validate_amount_and_date_for_status_change(budget_line_item, updated_fields)

        current_can_id = budget_line_item.can_id
        final_can_id = updated_fields.get("can_id") if updated_fields.get("can_id") is not None else current_can_id
        if not final_can_id:
            raise ValidationError({"can_id": "BLI must have a valid CAN when status is not DRAFT"})

    @staticmethod
    def _validate_agreement_for_status_change(budget_line_item, updated_fields, db_session):
        agreement = budget_line_item.agreement
        if not agreement and updated_fields.get("agreement_id") is not None:
            agreement = db_session.get(Agreement, updated_fields["agreement_id"])

        if not agreement:
            raise ValidationError({"status": "Budget Line Item must be associated with an Agreement."})

        agreement_required_fields = agreement.__class__.get_required_fields_for_status_change()
        missing_fields = BudgetLineItemService._get_missing_fields(agreement_required_fields, agreement, updated_fields)
        if missing_fields:
            raise ValidationError({"status": "Budget Line Item's agreement is missing required fields."})

        if (
            agreement.agreement_reason in [AgreementReason.RECOMPETE, AgreementReason.LOGICAL_FOLLOW_ON]
            and not agreement.vendor_id
        ):
            raise ValidationError({"status": "Agreement vendor is required for Recompete or Logical Follow On."})

    @staticmethod
    def _validate_amount_and_date_for_status_change(budget_line_item, updated_fields):
        current_amount = budget_line_item.amount
        final_amount = updated_fields.get("amount") if updated_fields.get("amount") is not None else current_amount
        if final_amount is None or not isinstance(final_amount, (Decimal, float, int)) or final_amount < 0:
            raise ValidationError({"amount": "Amount must be 0 or greater."})

        today = date.today()
        current_date_needed = budget_line_item.date_needed
        final_date_needed = (
            updated_fields.get("date_needed") if updated_fields.get("date_needed") is not None else current_date_needed
        )

        if final_date_needed is None:
            raise ValidationError({"date_needed": "BLI must have a Need By Date when status is not DRAFT"})

        # ALLOW_PAST_OBLIGATE_BY_DATES (issue 6443) lifts the strictly-future rule for everyone.
        if (
            not current_app.config.get("ALLOW_PAST_OBLIGATE_BY_DATES", False)
            and not is_super_user(current_user, current_app)
            and final_date_needed <= today
        ):
            raise ValidationError(
                {"date_needed": "BLI must have a Need By Date in the future when status is not DRAFT"}
            )

        BudgetLineItemService._validate_date_within_sc_window(budget_line_item, final_date_needed)

    @staticmethod
    def _validate_date_within_sc_window(budget_line_item, final_date_needed):
        """Validate that date_needed falls within [sc_start_date, sc_end_date] (inclusive) for non-superusers."""
        if is_super_user(current_user, current_app):
            return
        sc_start_date = budget_line_item.agreement.sc_start_date if budget_line_item.agreement else None
        sc_end_date = budget_line_item.agreement.sc_end_date if budget_line_item.agreement else None
        bli_in_window = (final_date_needed >= sc_start_date if sc_start_date else True) and (
            final_date_needed <= sc_end_date if sc_end_date else True
        )
        if not bli_in_window:
            raise ValidationError(
                {
                    "date_needed": "BLI must have a Need By Date within the agreement's start and end dates when status is not DRAFT"
                }
            )

    @staticmethod
    def _get_missing_fields(required_fields: list[str], obj: Any, updated_fields: dict[str, Any]) -> list[str]:
        """
        Check if required fields are missing in an object, considering both current and updated values.

        Args:
            required_fields: List of field names that are required
            obj: The object to check for missing fields
            updated_fields: Dictionary of fields being updated

        Returns:
            A list of field names that are missing or being set to empty values
        """
        missing_fields = []

        for field in required_fields:
            # Get current value from the object
            current_value = getattr(obj, field, None)

            # Check if field is being updated
            field_being_updated = field in updated_fields
            updated_value = updated_fields.get(field) if field_being_updated else None

            # Determine the final value (updated if present, otherwise current)
            final_value = updated_value if field_being_updated else current_value

            # Check if final value is empty
            is_empty = (
                final_value is None
                or final_value == ""
                or (isinstance(final_value, (list, dict, set, tuple)) and not final_value)
            )

            if is_empty:
                missing_fields.append(field)

        return missing_fields

    def get_filter_options(self, data: dict | None) -> dict[str, Array]:
        """
        Get filter options for the Budget Line Item list.
        """
        only_my = data.get("only_my", [])
        enable_obe = data.get("enable_obe", [])

        query = (
            select(BudgetLineItem)
            .distinct()
            .options(
                selectinload(BudgetLineItem.agreement).selectinload(Agreement.team_members),
                selectinload(BudgetLineItem.agreement)
                .selectinload(Agreement.budget_line_items)
                .selectinload(BudgetLineItem.can)
                .selectinload(CAN.portfolio),
                selectinload(BudgetLineItem.can).selectinload(CAN.portfolio),
            )
        )
        logger.debug("Beginning bli queries")
        all_results = self.db_session.scalars(query).all()

        if only_my and True in only_my:
            # filter out BLIs not associated with the current user
            user = get_current_user()
            results = [bli for bli in all_results if check_user_association(bli.agreement, user)]
        else:
            results = all_results

        fiscal_years = {result.fiscal_year for result in results if result.fiscal_year}
        budget_line_statuses = {result.status for result in results if result.status}
        has_obe = any(result.is_obe for result in results)

        portfolio_dict = {
            result.can.portfolio.id: {
                "id": result.can.portfolio.id,
                "name": result.can.portfolio.name,
            }
            for result in results
            if result.can and result.can.portfolio
        }

        portfolios = list(portfolio_dict.values())

        # Collect agreement types
        agreement_types = {
            result.agreement.agreement_type
            for result in results
            if result.agreement and result.agreement.agreement_type
        }

        # Collect agreement names (id, full name, nick_name, display_name), one row per
        # distinct agreement id
        agreement_name_rows = {
            result.agreement.id: (
                result.agreement.id,
                result.agreement.name,
                result.agreement.nick_name,
                result.agreement.display_name,
            )
            for result in results
            if result.agreement and result.agreement.display_name
        }
        agreement_names = build_agreement_name_filter_options(agreement_name_rows.values())

        # Collect CAN active periods
        can_active_periods = {result.can.active_period for result in results if result.can and result.can.active_period}

        # has_in_review must not call `result.in_review` in a loop — that's a computed
        # @property that issues 1-2 fresh queries per instance (unlike is_obe, a plain
        # column). Use the EXISTS-based check to avoid an N+1 without hydrating every
        # in-review change request row just to test non-emptiness.
        bli_ids = [result.id for result in results]
        agreement_ids = [result.agreement_id for result in results]
        has_in_review = has_change_requests_in_review(self.db_session, bli_ids, agreement_ids)

        scoped_agreement_ids = list({agreement_id for agreement_id in agreement_ids if agreement_id})

        # COR divisions: divisions of the primary COR (project officer) on the agreements of the
        # BLIs above, so options follow the same only_my scope. The alternate COR is ignored.
        cor_division_rows = self.db_session.execute(
            select(Division.id, Division.name, Division.abbreviation)
            .distinct()
            .join(User, User.division == Division.id)
            .join(Agreement, Agreement.project_officer_id == User.id)
            .where(Agreement.id.in_(scoped_agreement_ids))
        ).all()
        cor_divisions = [
            {"id": d_id, "name": d_name, "abbreviation": d_abbr} for d_id, d_name, d_abbr in cor_division_rows
        ]

        # CORs: the same agreements' primary CORs, with their division (None if unset) so the
        # frontend can group them under cor_divisions.
        cor_rows = self.db_session.execute(
            select(User.id, User.full_name, User.email, User.division)
            .distinct()
            .join(Agreement, Agreement.project_officer_id == User.id)
            .where(Agreement.id.in_(scoped_agreement_ids))
        ).all()
        cors = [
            {"id": u_id, "name": full_name or email, "division_id": division_id}
            for u_id, full_name, email, division_id in cor_rows
        ]

        budget_line_statuses_list = [status.name for status in budget_line_statuses]
        if has_in_review:
            budget_line_statuses_list.append("IN_REVIEW")
        if has_obe and self._is_obe_enabled(enable_obe):
            budget_line_statuses_list.append("Overcome by Events")

        status_sort_order = [
            BudgetLineItemStatus.DRAFT.name,
            BudgetLineItemStatus.PLANNED.name,
            BudgetLineItemStatus.IN_EXECUTION.name,
            BudgetLineItemStatus.OBLIGATED.name,
            "IN_REVIEW",
            "Overcome by Events",
        ]

        # Calculate budget line total range (amount + fees) in a single pass
        budget_line_total_min = None
        budget_line_total_max = None
        for result in results:
            total = result.total
            if total is not None:
                if budget_line_total_min is None or total < budget_line_total_min:
                    budget_line_total_min = total
                if budget_line_total_max is None or total > budget_line_total_max:
                    budget_line_total_max = total

        # Default to 0 if no results with totals
        budget_line_total_min = budget_line_total_min if budget_line_total_min is not None else 0
        budget_line_total_max = budget_line_total_max if budget_line_total_max is not None else 0

        filters = {
            "fiscal_years": sorted(fiscal_years, reverse=True),
            "statuses": sorted(budget_line_statuses_list, key=status_sort_order.index),
            "portfolios": sorted(portfolios, key=lambda x: x["name"]),
            "budget_line_total_range": {"min": budget_line_total_min, "max": budget_line_total_max},
            "agreement_types": sorted([at.name for at in agreement_types]),
            "agreement_names": agreement_names,
            "can_active_periods": sorted(can_active_periods),
            "cor_divisions": sorted(cor_divisions, key=lambda x: x["name"]),
            "cors": sorted(cors, key=lambda x: x["name"]),
        }
        filter_response_schema = BudgetLineItemListFilterOptionResponseSchema()
        filter_options = filter_response_schema.dump(filters)

        return filter_options


def _get_totals_with_or_without_fees(all_results, include_fees):
    if include_fees and True in include_fees:
        # A fully de-obligated line ($0) still carries its fee on the original obligated amount
        # (OPS-6672), so only a missing amount is skipped here.
        total_amount = sum([result.amount + result.fees for result in all_results if result.amount is not None])
        total_draft_amount = sum(
            [
                result.amount + result.fees
                for result in all_results
                if result.amount is not None and result.status == BudgetLineItemStatus.DRAFT
            ]
        )
        total_planned_amount = sum(
            [
                result.amount + result.fees
                for result in all_results
                if result.amount is not None and result.status == BudgetLineItemStatus.PLANNED
            ]
        )
        total_in_execution_amount = sum(
            [
                result.amount + result.fees
                for result in all_results
                if result.amount is not None and result.status == BudgetLineItemStatus.IN_EXECUTION
            ]
        )
        total_obligated_amount = sum(
            [
                result.amount + result.fees
                for result in all_results
                if result.amount is not None and result.status == BudgetLineItemStatus.OBLIGATED
            ]
        )
        total_overcome_by_events_amount = sum(
            [result.amount + result.fees for result in all_results if result.amount is not None and result.is_obe]
        )
    else:
        total_amount = sum([result.amount for result in all_results if result.amount])
        total_draft_amount = sum(
            [result.amount for result in all_results if result.amount and result.status == BudgetLineItemStatus.DRAFT]
        )
        total_planned_amount = sum(
            [result.amount for result in all_results if result.amount and result.status == BudgetLineItemStatus.PLANNED]
        )
        total_in_execution_amount = sum(
            [
                result.amount
                for result in all_results
                if result.amount and result.status == BudgetLineItemStatus.IN_EXECUTION
            ]
        )
        total_obligated_amount = sum(
            [
                result.amount
                for result in all_results
                if result.amount and result.status == BudgetLineItemStatus.OBLIGATED
            ]
        )
        total_overcome_by_events_amount = sum(
            [result.amount + result.fees for result in all_results if result.amount and result.is_obe]
        )
    return {
        "total_amount": total_amount,
        "total_draft_amount": total_draft_amount,
        "total_in_execution_amount": total_in_execution_amount,
        "total_obligated_amount": total_obligated_amount,
        "total_planned_amount": total_planned_amount,
        "total_overcome_by_events_amount": total_overcome_by_events_amount,
    }


def update_budget_line_item(data: dict[str, Any], id: int):
    budget_line_item = current_app.db_session.get(BudgetLineItem, id)
    if not budget_line_item:
        raise RuntimeError("Invalid BLI id.")
    update_data(budget_line_item, data)
    current_app.db_session.add(budget_line_item)
    current_app.db_session.commit()
    return budget_line_item


def get_is_editable_meta_data(serialized_bli):
    # add Meta data to the response
    meta_schema = MetaSchema()
    data_for_meta = {
        "isEditable": False,
        "isDeletable": False,
        "lockedMessage": None,
    }

    is_budget_team = "BUDGET_TEAM" in (role.name for role in current_user.roles)
    is_super = is_super_user(current_user, current_app)
    # Eager-load the agreement's procurement trackers and their steps so the editability
    # checks (is_pre_award_in_review and is_post_pre_award_locked walk tracker.steps) don't
    # trigger per-attribute lazy-loads. Mirrors get_list and
    # get_bli_is_editable_meta_data_for_agreements.
    budget_line_item = current_app.db_session.get(
        BudgetLineItem,
        serialized_bli.get("id"),
        options=[
            selectinload(BudgetLineItem.agreement)
            .selectinload(Agreement.procurement_trackers)
            .selectinload(ProcurementTracker.steps)
        ],
    )
    in_review = budget_line_item.in_review if budget_line_item else False

    if is_budget_team:
        # if the user has the BUDGET_TEAM role, they can edit all budget line items
        is_associated = True
    elif serialized_bli.get("agreement_id"):
        is_associated = bli_associated_with_agreement(serialized_bli.get("id"))
    else:
        is_associated = False

    if is_associated:
        data_for_meta["isEditable"] = compute_bli_editable(budget_line_item, in_review, is_super)
        data_for_meta["isDeletable"] = compute_bli_is_deletable(budget_line_item, in_review, is_super)
        data_for_meta["lockedMessage"] = get_bli_locked_message(budget_line_item, in_review, is_super)
        if budget_line_item and ContractModificationEditService(
            current_app.db_session
        ).budget_line_in_review_modification(budget_line_item.id):
            _lock_for_in_review_modification(data_for_meta)

    meta = meta_schema.dump(data_for_meta)
    # The shared agreement MetaSchema has no inReviewModification field, so carry it over (OPS-6488).
    meta["inReviewModification"] = data_for_meta.get("inReviewModification", False)

    return meta


def get_bli_is_editable_meta_data_for_agreements(serialized_agreement):
    bli_ids = [bli["id"] for bli in serialized_agreement["budget_line_items"] if bli.get("id")]

    # Eager-load the agreement's procurement_trackers (and their steps) so the editability
    # checks (is_pre_award_in_review and is_post_pre_award_locked walk tracker.steps) do not
    # lazy-load per BLI (consistent with get_list).
    budget_line_items = (
        current_app.db_session.query(BudgetLineItem)
        .filter(BudgetLineItem.id.in_(bli_ids))
        .options(
            selectinload(BudgetLineItem.agreement)
            .selectinload(Agreement.procurement_trackers)
            .selectinload(ProcurementTracker.steps)
        )
        .all()
    )
    bli_dict = {bli.id: bli for bli in budget_line_items}

    is_budget_team = "BUDGET_TEAM" in (role.name for role in current_user.roles)
    is_super = is_super_user(current_user, current_app)
    in_review_modification_ids = ContractModificationEditService(
        current_app.db_session
    ).budget_line_ids_in_review_modification(bli_ids)
    fill_current_de_obligation_amounts(serialized_agreement["budget_line_items"])

    for bli in serialized_agreement["budget_line_items"]:
        bli_id = bli.get("id")

        budget_line_item = bli_dict.get(bli_id)
        in_review = budget_line_item.in_review if budget_line_item else False

        if is_budget_team:
            is_associated = True
        elif bli.get("agreement_id"):
            is_associated = bli_associated_with_agreement(bli_id)
        else:
            is_associated = False

        if is_associated:
            bli["_meta"] = {
                "isEditable": compute_bli_editable(budget_line_item, in_review, is_super),
                "isDeletable": compute_bli_is_deletable(budget_line_item, in_review, is_super),
                "lockedMessage": get_bli_locked_message(budget_line_item, in_review, is_super),
            }
            if bli_id in in_review_modification_ids:
                _lock_for_in_review_modification(bli["_meta"])
        else:
            bli["_meta"] = {"isEditable": False, "isDeletable": False, "lockedMessage": None}


def fill_current_de_obligation_amounts(serialized_blis: list[dict]) -> None:
    """Set each serialized line's ``requested_de_obligation_amount`` to its de-obligated amount in
    its current modification (OPS-6672): the editable de-obligation edit's amount, or None when the
    line has none. The de-obligation is already applied to ``amount``; this is what the form edits
    and what the line's row and the Division Director's review highlight. One batch of queries for
    all the lines."""
    ids = [bli["id"] for bli in serialized_blis if bli.get("id") and bli.get("status") == "OBLIGATED"]
    current = ContractModificationEditService(current_app.db_session).current_de_obligation_edits(ids)
    for bli in serialized_blis:
        edit = current.get(bli.get("id"))
        bli["requested_de_obligation_amount"] = float(edit.new_value) if edit is not None else None


def _lock_for_in_review_modification(meta: dict) -> None:
    """Lock a budget line's edit/delete meta while it's selected for, or has edits attached to,
    a contract modification request that is in review (OPS-3268)."""
    meta["isEditable"] = False
    meta["isDeletable"] = False
    meta["lockedMessage"] = BLI_IN_REVIEW_MODIFICATION_MESSAGE
    # isEditable is always false for Obligated lines, so the de-obligation control (OPS-6488)
    # needs this to know the line is locked.
    meta["inReviewModification"] = True


def batch_load_change_requests_in_review(db_session, bli_ids: list[int], agreement_ids: list[int]) -> dict:
    """
    Batch load all change requests in review for a list of BLI IDs and agreement IDs.

    Returns a dict with:
        - 'bli_change_requests': {bli_id: [change_requests]}
        - 'agreement_change_requests': {agreement_id: [change_requests]}
    """
    if not bli_ids and not agreement_ids:
        return {"bli_change_requests": {}, "agreement_change_requests": {}}

    # Query BLI-level change requests
    bli_change_requests_map = {}
    if bli_ids:
        bli_crs = db_session.scalars(
            select(BudgetLineItemChangeRequest).where(
                BudgetLineItemChangeRequest.in_review_filter(),
                BudgetLineItemChangeRequest.budget_line_item_id.in_(bli_ids),
            )
        ).all()
        for cr in bli_crs:
            bli_change_requests_map.setdefault(cr.budget_line_item_id, []).append(cr)

    # Query Agreement-level change requests
    agreement_change_requests_map = {}
    if agreement_ids:
        unique_agreement_ids = list(set(aid for aid in agreement_ids if aid is not None))
        if unique_agreement_ids:
            agreement_crs = db_session.scalars(
                select(AgreementChangeRequest).where(
                    AgreementChangeRequest.in_review_filter(),
                    AgreementChangeRequest.agreement_id.in_(unique_agreement_ids),
                )
            ).all()
            for cr in agreement_crs:
                agreement_change_requests_map.setdefault(cr.agreement_id, []).append(cr)

    return {
        "bli_change_requests": bli_change_requests_map,
        "agreement_change_requests": agreement_change_requests_map,
    }


def has_change_requests_in_review(db_session, bli_ids: list[int], agreement_ids: list[int]) -> bool:
    """Cheap existence check for whether any BLI-level or Agreement-level change request
    in the given id sets is currently in review, without hydrating full CR rows (unlike
    ``batch_load_change_requests_in_review``, which is needed when the caller wants the
    actual change-request objects)."""
    conditions = []
    if bli_ids:
        conditions.append(
            select(BudgetLineItemChangeRequest.id)
            .where(
                BudgetLineItemChangeRequest.in_review_filter(),
                BudgetLineItemChangeRequest.budget_line_item_id.in_(bli_ids),
            )
            .exists()
        )

    unique_agreement_ids = list({aid for aid in agreement_ids if aid is not None}) if agreement_ids else []
    if unique_agreement_ids:
        conditions.append(
            select(AgreementChangeRequest.id)
            .where(
                AgreementChangeRequest.in_review_filter(),
                AgreementChangeRequest.agreement_id.in_(unique_agreement_ids),
            )
            .exists()
        )

    if not conditions:
        return False

    return bool(db_session.scalar(select(or_(*conditions))))


def compute_bli_in_review(bli_id: int, agreement_id: int | None, change_requests_data: dict) -> bool:
    """
    Determine if a BLI is in review based on pre-loaded change request data.
    """
    bli_crs = change_requests_data["bli_change_requests"].get(bli_id, [])
    if bli_crs:
        return True

    if agreement_id:
        agreement_crs = change_requests_data["agreement_change_requests"].get(agreement_id, [])
        if agreement_crs:
            return True

    return False


def get_change_requests_for_bli(bli_id: int, agreement_id: int | None, change_requests_data: dict) -> list:
    """
    Get all change requests in review for a BLI based on pre-loaded change request data.
    """
    result = []
    bli_crs = change_requests_data["bli_change_requests"].get(bli_id, [])
    result.extend(bli_crs)

    if agreement_id:
        agreement_crs = change_requests_data["agreement_change_requests"].get(agreement_id, [])
        result.extend(agreement_crs)

    return result if result else None
