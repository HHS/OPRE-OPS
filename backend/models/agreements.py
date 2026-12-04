"""Agreement models."""

import decimal
from datetime import date
from decimal import Decimal
from enum import Enum, auto
from typing import Any, List, Optional, override

from sqlalchemy import (
    Boolean,
    Column,
    Date,
    ForeignKey,
    Integer,
    Numeric,
    String,
    Table,
    Text,
    select,
    Index,
    func,
)
from sqlalchemy.dialects.postgresql import ARRAY, ENUM
from sqlalchemy.orm import Mapped, mapped_column, object_session, relationship

from models.base import BaseModel
from models.change_requests import AgreementChangeRequest, ChangeRequestStatus
from models.users import User
from models.research_methodologies import ResearchMethodology
from models.special_topics import SpecialTopic


class ServiceRequirementType(Enum):
    SEVERABLE = auto()
    NON_SEVERABLE = auto()

    def __str__(self):
        match self:
            case ServiceRequirementType.SEVERABLE:
                return "Severable"
            case ServiceRequirementType.NON_SEVERABLE:
                return "Non-Severable"
            case _:
                return "Unknown"


class ContractCategory(Enum):
    RESEARCH = auto()
    SERVICE = auto()


class AgreementSortCondition(Enum):
    def __str__(self):
        return str(self.value)

    AGREEMENT = "AGREEMENT"
    PROJECT = "PROJECT"
    TYPE = "TYPE"
    AGREEMENT_TOTAL = "AGREEMENT_TOTAL"
    NEXT_BUDGET_LINE = "NEXT_BUDGET_LINE"
    NEXT_OBLIGATE_BY = "NEXT_OBLIGATE_BY"
    START = "START"
    END = "END"
    FY_OBLIGATED = "FY_OBLIGATED"


class AgreementType(Enum):
    def __str__(self):
        match self:
            case AgreementType.CONTRACT:
                return "CONTRACT"
            case AgreementType.GRANT:
                return "GRANT"
            case AgreementType.DIRECT_OBLIGATION:
                return "DIRECT OBLIGATION"
            case AgreementType.IAA:
                return "IAA"
            case AgreementType.AA:
                return "AA"
        return None

    CONTRACT = auto()
    GRANT = auto()
    DIRECT_OBLIGATION = auto()
    IAA = auto()
    AA = auto()


class ModType(Enum):
    NEW = auto()
    ADMIN = auto()
    AMOUNT_TBD = auto()
    AS_IS = auto()
    REPLACEMENT_AMOUNT_FINAL = auto()
    MODIFIED_LOE = auto()
    # A modification whose edits are only de-obligation (OPS-6489). Not rendered in the frontend
    # today; added so a pure de-obligation request isn't mis-classified as AS_IS.
    DE_OBLIGATION = auto()


class AgreementClassification(Enum):
    NEW = auto()
    CONTINUING = auto()


class AgreementReason(Enum):
    NEW_REQ = auto()
    RECOMPETE = auto()  ## recompete is brand new contract related to same work
    LOGICAL_FOLLOW_ON = auto()  ## Logical Follow On is more work added/extension of the original


class AgreementTeamMembers(BaseModel):
    __tablename__ = "agreement_team_members"

    user_id: Mapped[int] = mapped_column(ForeignKey("ops_user.id"), primary_key=True)
    agreement_id: Mapped[int] = mapped_column(ForeignKey("agreement.id"), primary_key=True)

    @BaseModel.display_name.getter
    def display_name(self):
        return f"user id: {self.user_id};agreement id:{self.agreement_id}"


class AgreementResearchMethodologies(BaseModel):
    __tablename__ = "agreement_research_methodologies"

    research_methodology_id: Mapped[int] = mapped_column(ForeignKey("research_methodology.id"), primary_key=True)
    agreement_id: Mapped[int] = mapped_column(ForeignKey("agreement.id"), primary_key=True)

    @BaseModel.display_name.getter
    def display_name(self):
        return f"research_methodology_id: {self.research_methodology_id};agreement_id:{self.agreement_id}"


class AgreementSpecialTopics(BaseModel):
    __tablename__ = "agreement_special_topics"

    special_topic_id: Mapped[int] = mapped_column(ForeignKey("special_topics.id"), primary_key=True)
    agreement_id: Mapped[int] = mapped_column(ForeignKey("agreement.id"), primary_key=True)

    @BaseModel.display_name.getter
    def display_name(self):
        return f"special_topic_id: {self.special_topic_id};agreement_id:{self.agreement_id}"


class ProductServiceCode(BaseModel):
    """Product Service Code"""

    __tablename__ = "product_service_code"

    id: Mapped[int] = BaseModel.get_pk_column()
    name: Mapped[str] = mapped_column(String)
    naics: Mapped[Optional[int]] = mapped_column(Integer)
    support_code: Mapped[Optional[str]] = mapped_column(String)
    description: Mapped[Optional[str]] = mapped_column(String)

    agreement: Mapped["Agreement"] = relationship("Agreement")

    @BaseModel.display_name.getter
    def display_name(self):
        return self.name


class AgreementAgency(BaseModel):
    """
    Agreement Agency Model

    Represents an agency that can be involved in agreements, either as a requesting or servicing agency.

    If `requesting` is True, the agency can request agreements.
    If `servicing` is True, the agency can service agreements.
    """

    __tablename__ = "agreement_agency"

    id: Mapped[int] = BaseModel.get_pk_column()
    name: Mapped[str] = mapped_column(String, unique=True)
    abbreviation: Mapped[Optional[str]] = mapped_column(String, unique=True, nullable=True)
    requesting: Mapped[bool] = mapped_column(Boolean, default=False)
    servicing: Mapped[bool] = mapped_column(Boolean, default=False)


class Agreement(BaseModel):
    """Base Agreement Model"""

    __tablename__ = "agreement"

    id: Mapped[int] = BaseModel.get_pk_column()
    agreement_type: Mapped[AgreementType] = mapped_column(ENUM(AgreementType))
    name: Mapped[str] = mapped_column(String)
    nick_name: Mapped[Optional[str]] = mapped_column(String, unique=True, nullable=True)
    description: Mapped[Optional[str]] = mapped_column(String)
    product_service_code_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("product_service_code.id"),
    )
    product_service_code: Mapped[Optional[ProductServiceCode]] = relationship(back_populates="agreement")
    agreement_reason: Mapped[Optional[AgreementReason]] = mapped_column(ENUM(AgreementReason))
    project_officer_id: Mapped[Optional[int]] = mapped_column(ForeignKey("ops_user.id"))
    project_officer: Mapped[Optional[User]] = relationship(User, foreign_keys=[project_officer_id])
    alternate_project_officer_id: Mapped[Optional[int]] = mapped_column(ForeignKey("ops_user.id"))
    alternate_project_officer: Mapped[Optional[User]] = relationship(User, foreign_keys=[alternate_project_officer_id])

    team_members: Mapped[List["User"]] = relationship(
        "User",
        secondary="agreement_team_members",
        back_populates="agreements",
        primaryjoin="Agreement.id == AgreementTeamMembers.agreement_id",
        secondaryjoin="User.id == AgreementTeamMembers.user_id",
    )

    project_id: Mapped[Optional[int]] = mapped_column(ForeignKey("project.id"))
    project: Mapped[Optional["Project"]] = relationship("Project", back_populates="agreements")

    budget_line_items: Mapped[list["BudgetLineItem"]] = relationship(
        "BudgetLineItem",
        back_populates="agreement",
        lazy=True,
        cascade="all, delete",
    )

    awarding_entity_id: Mapped[Optional[int]] = mapped_column(ForeignKey("procurement_shop.id"))
    procurement_actions: Mapped[list["ProcurementAction"]] = relationship(
        "ProcurementAction",
        back_populates="agreement",
        lazy=True,
        order_by="desc(ProcurementAction.created_on)",
        cascade="all, delete",
    )

    procurement_trackers: Mapped[List["ProcurementTracker"]] = relationship(
        "ProcurementTracker",
        back_populates="agreement",
        cascade="all, delete",
    )

    procurement_shop = relationship("ProcurementShop", back_populates="agreements")

    services_components: Mapped[list["ServicesComponent"]] = relationship(
        "ServicesComponent",
        back_populates="agreement",
        lazy="selectin",
        cascade="all, delete",
    )

    notes: Mapped[str] = mapped_column(Text, default="")

    start_date: Mapped[Optional[date]] = mapped_column(Date)
    end_date: Mapped[Optional[date]] = mapped_column(Date)
    maps_sys_id: Mapped[Optional[int]] = mapped_column(Integer)

    service_requirement_type: Mapped[Optional[ServiceRequirementType]] = mapped_column(ENUM(ServiceRequirementType))

    research_methodologies: Mapped[List["ResearchMethodology"]] = relationship(
        "ResearchMethodology",
        secondary="agreement_research_methodologies",
        back_populates="agreements",
        primaryjoin="Agreement.id == AgreementResearchMethodologies.agreement_id",
        secondaryjoin="ResearchMethodology.id == AgreementResearchMethodologies.research_methodology_id",
    )

    special_topics: Mapped[List["SpecialTopic"]] = relationship(
        "SpecialTopic",
        secondary="agreement_special_topics",
        back_populates="agreements",
        primaryjoin="Agreement.id == AgreementSpecialTopics.agreement_id",
        secondaryjoin="SpecialTopic.id == AgreementSpecialTopics.special_topic_id",
    )

    @BaseModel.display_name.getter
    def display_name(self):
        """Nickname-preferred label for READ-ONLY references (tables, dropdowns,
        filters, notifications). Do NOT use for the agreement's own page heading
        or breadcrumb — use `name` there. Ref: issue #6144."""
        return (self.nick_name or "").strip() or self.name

    @classmethod
    def display_name_expression(cls):
        """SQL analogue of `display_name`, for ORDER BY / WHERE.

        Uses regexp_replace rather than TRIM() because Postgres's TRIM() strips only
        spaces by default, while Python's str.strip() strips all whitespace (tabs,
        newlines, etc.) — regexp_replace with \\s keeps the two definitions in sync.
        """
        trimmed = func.regexp_replace(cls.nick_name, r"^\s+|\s+$", "", "g")
        return func.coalesce(func.nullif(trimmed, ""), cls.name)

    @property
    def sc_start_date(self) -> Optional[date]:
        """Earliest period_start across all Service Components."""
        if not self.services_components:
            return None
        dates = [sc.period_start for sc in self.services_components if sc.period_start]
        return min(dates) if dates else None

    @property
    def sc_end_date(self) -> Optional[date]:
        """Latest period_end across all Service Components."""
        if not self.services_components:
            return None
        dates = [sc.period_end for sc in self.services_components if sc.period_end]
        return max(dates) if dates else None

    @property
    def agreement_subtotal(self) -> Decimal:
        """Sum of amounts for non-DRAFT (or OBE) budget line items, net of any pending,
        unapproved de-obligation request (OPS-6488; see BudgetLineItem.net_amount)."""
        from models.budget_line_items import BudgetLineItemStatus

        if not self.budget_line_items:
            return Decimal("0")
        return sum(
            (
                (bli.net_amount or Decimal("0"))
                for bli in self.budget_line_items
                if bli.is_obe or bli.status != BudgetLineItemStatus.DRAFT
            ),
            Decimal("0"),
        )

    @property
    def total_agreement_fees(self) -> Decimal:
        """Sum of fees for non-DRAFT (or OBE) budget line items."""
        from models.budget_line_items import BudgetLineItemStatus

        if not self.budget_line_items:
            return Decimal("0")
        return sum(
            (
                (bli.fees or Decimal("0"))
                for bli in self.budget_line_items
                if bli.is_obe or bli.status != BudgetLineItemStatus.DRAFT
            ),
            Decimal("0"),
        )

    @property
    def agreement_total(self) -> Decimal:
        """Total (amounts + fees) for non-DRAFT (or OBE) budget line items."""
        return self.agreement_subtotal + self.total_agreement_fees

    @property
    def applied_agreement_total(self) -> Decimal:
        """Like ``agreement_total``, but never nets a pending, unapproved de-obligation
        request (``BudgetLineItem.net_amount``) -- only an approved change ever touches
        ``amount`` itself. Used by the Award & Modifications tab's synthesized Pending
        de-obligation record (OPS-6489 follow-up), so merely submitting (not yet approving) a
        later de-obligation request doesn't retroactively change an earlier, already-decided
        record's displayed contract total."""
        from models.budget_line_items import BudgetLineItemStatus

        if not self.budget_line_items:
            return Decimal("0")
        subtotal = sum(
            (
                (bli.amount or Decimal("0"))
                for bli in self.budget_line_items
                if bli.is_obe or bli.status != BudgetLineItemStatus.DRAFT
            ),
            Decimal("0"),
        )
        return subtotal + self.total_agreement_fees

    @property
    def lifetime_obligated(self) -> Decimal:
        """Sum of (net amount + fees) for all OBLIGATED budget line items, net of any pending,
        unapproved de-obligation request (OPS-6488; see BudgetLineItem.net_amount)."""
        from models.budget_line_items import BudgetLineItemStatus

        if not self.budget_line_items:
            return Decimal("0")
        return sum(
            (
                (bli.net_amount or Decimal("0")) + (bli.fees or Decimal("0"))
                for bli in self.budget_line_items
                if bli.status == BudgetLineItemStatus.OBLIGATED
            ),
            Decimal("0"),
        )

    def fy_obligated(self, fiscal_year: int) -> Decimal:
        """Sum of (net amount + fees) for OBLIGATED BLIs in the given fiscal year, net of any
        pending, unapproved de-obligation request (OPS-6488)."""
        from models.budget_line_items import BudgetLineItemStatus

        if not self.budget_line_items:
            return Decimal("0")
        return sum(
            (
                (bli.net_amount or Decimal("0")) + (bli.fees or Decimal("0"))
                for bli in self.budget_line_items
                if bli.status == BudgetLineItemStatus.OBLIGATED and bli.fiscal_year == fiscal_year
            ),
            Decimal("0"),
        )

    @property
    def spending_by_fiscal_year(self) -> dict[int, Decimal]:
        """Sum of (net amount + fees) per fiscal year for non-DRAFT (or OBE) BLIs with a
        fiscal_year assigned, net of any pending, unapproved de-obligation request (OPS-6488).

        Executes a single aggregation query (GROUP BY fiscal_year) rather than
        iterating BLIs in Python, so the cost is independent of how many BLIs
        the agreement has.
        """
        from sqlalchemy import func, or_, select

        from models.budget_line_items import BudgetLineItem, BudgetLineItemStatus

        session = object_session(self)
        if session is None:
            return {}

        fiscal_year = BudgetLineItem.fiscal_year
        net_amount_expr = func.coalesce(BudgetLineItem.amount, 0) - func.coalesce(
            BudgetLineItem.requested_de_obligation_amount, 0
        )
        total_expr = func.sum(net_amount_expr + func.coalesce(BudgetLineItem.fees, 0))

        stmt = (
            select(fiscal_year.label("fy"), total_expr.label("total"))
            .where(BudgetLineItem.agreement_id == self.id)
            .where(
                or_(
                    BudgetLineItem.is_obe.is_(True),
                    BudgetLineItem.status != BudgetLineItemStatus.DRAFT,
                )
            )
            .where(fiscal_year.isnot(None))
            .group_by(fiscal_year)
        )

        return {row.fy: Decimal(str(row.total)) for row in session.execute(stmt).all()}

    __mapper_args__: dict[str, str | AgreementType] = {
        "polymorphic_identity": "agreement",
        "polymorphic_on": "agreement_type",
    }

    __table_args__ = (
        Index("ix_agreement_name_type_lower", func.lower(name), agreement_type, unique=True),
        Index("ix_agreement_project_id", "project_id"),
    )

    @property
    def team_leaders(self):
        full_names = set()

        for bli in self.budget_line_items:
            can = getattr(bli, "can", None)
            portfolio = getattr(can, "portfolio", None)

            if portfolio and getattr(portfolio, "team_leaders", None):
                full_names.update(
                    leader.full_name
                    for leader in portfolio.team_leaders
                    if hasattr(leader, "full_name") and leader.full_name
                )

        return sorted(full_names)

    @property
    def division_directors(self) -> list[str]:
        division_directors = self.division_director_user_list
        full_names = [d.full_name for d in division_directors if d.full_name]

        return sorted(full_names)

    @property
    def division_director_user_list(self) -> list[User]:
        users = set()
        for bli in self.budget_line_items:
            if (
                bli.can
                and bli.can.portfolio
                and hasattr(bli.can.portfolio, "division")
                and bli.can.portfolio.division
                and hasattr(bli.can.portfolio.division, "division_director")
            ):
                if (
                    bli.can.portfolio.division.division_director_id
                    and bli.can.portfolio.division.division_director_full_name
                ):
                    users.add(bli.can.portfolio.division.division_director)

        return sorted(users, key=lambda u: u.full_name or u.email)

    @property
    def change_requests_in_review(self):
        if object_session(self) is None:
            return None
        results = (
            object_session(self)
            .execute(
                select(AgreementChangeRequest)
                .where(AgreementChangeRequest.agreement_id == self.id)
                .where(AgreementChangeRequest.status == ChangeRequestStatus.IN_REVIEW)
            )
            .all()
        )
        change_requests = [row[0] for row in results] if results else None
        return change_requests

    @property
    def in_review(self) -> bool:
        return self.change_requests_in_review is not None

    @property
    def is_award_approval_requested(self) -> bool:
        # Local import avoids a circular import: the ops_api utils layer imports models.
        from ops_api.ops.utils.budget_line_items_helpers import is_award_approval_requested

        return is_award_approval_requested(self)

    @property
    def is_post_pre_award_locked(self) -> bool:
        from ops_api.ops.utils.budget_line_items_helpers import is_post_pre_award_locked

        return is_post_pre_award_locked(self)

    @property
    def is_active_contract_mod_locked(self) -> bool:
        """Whether a new contract modification can't start yet (OPS-6513): the contract mod in
        procurement has been sent for Pre-Award approval, a contract mod's award is still waiting on
        the Budget Team, or another procurement tracker (the initial award's, or an imported
        modification cycle's) is still active. It can start again once that tracker is complete and
        its award is approved."""
        from models.procurement_workflow import (
            active_contract_mod,
            contract_mod_award_unapproved,
            contract_mod_is_frozen,
            other_procurement_cycle_active,
        )

        active = active_contract_mod(self)
        return (
            (active is not None and contract_mod_is_frozen(active[1]))
            or contract_mod_award_unapproved(self)
            or other_procurement_cycle_active(self)
        )

    @override
    def to_dict(self) -> dict[str, Any]:  # type: ignore[override]
        d: dict[str, Any] = super().to_dict()  # type: ignore[no-untyped-call]
        # add the transient attribute that tracks the change request responsible for changes (if it exists)
        # so that it's added to the history event details
        if hasattr(self, "acting_change_request_id"):
            d.update(
                acting_change_request_id=self.acting_change_request_id,
            )
        return d

    @property
    def has_required_fields_for_status_change(self) -> bool:
        """
        Check if the agreement has all required fields filled (when one of it's budget line items
        is in a status that requires these fields).
        """
        required_fields = self.get_required_fields_for_status_change()

        def is_valid_value(value):
            if value is not None and isinstance(value, str) and not value.strip():
                return False
            return value is not None

        return all(is_valid_value(getattr(self, field)) for field in required_fields)

    def _find_new_award_procurement_action(self):
        """Find the AWARDED/CERTIFIED NEW_AWARD procurement action. there can be only 0 or 1"""
        from models.procurement_action import AwardType, ProcurementActionStatus

        for pa in self.procurement_actions:
            if (
                pa.status in [ProcurementActionStatus.AWARDED, ProcurementActionStatus.CERTIFIED]
                and pa.award_type == AwardType.NEW_AWARD
            ):
                return pa
        return None

    @property
    def award_date(self) -> Optional[date]:
        """Get the award date from the first AWARDED/CERTIFIED NEW_AWARD procurement action."""
        pa = self._find_new_award_procurement_action()
        if pa is not None and pa.date_awarded_obligated is not None:
            return pa.date_awarded_obligated
        return None

    @property
    def award_fiscal_year(self) -> Optional[int]:
        """Get the fiscal year of the award date."""
        from models.utils.fiscal_year import date_to_fiscal_year

        if self.award_date is None:
            return None
        return date_to_fiscal_year(self.award_date)

    @property
    def has_non_draft_budget_lines(self) -> bool:
        """
        Whether any budget line item on this agreement is not in Draft status.

        Single source of truth for this predicate — used by ``award_type`` below and by
        ``AgreementsService`` (delete guard and deletability meta) so the rule can't drift
        between those call sites. A NULL status does not count as non-draft.
        """
        from models.budget_line_items import BudgetLineItemStatus

        return any(
            bli.status is not None and bli.status != BudgetLineItemStatus.DRAFT for bli in self.budget_line_items
        )

    @property
    def award_type(self) -> Optional[str]:
        """
        Classify agreement as NEW, CONTINUING, or None for Budget Team reporting.

        - None: No non-Draft BLIs
        - NEW: Has non-Draft BLIs AND (not awarded OR current FY <= award FY)
        - CONTINUING: Awarded AND current FY > award FY

        Returns the name of an AgreementClassification enum value (e.g. "NEW", "CONTINUING").
        """
        from models.utils.fiscal_year import get_current_fiscal_year

        if not self.has_non_draft_budget_lines:
            return None

        if not self.is_awarded:
            return AgreementClassification.NEW.name

        award_fy = self.award_fiscal_year
        if award_fy is None:
            # Awarded but no award date recorded — treat as NEW
            return AgreementClassification.NEW.name

        current_fy = get_current_fiscal_year()
        if current_fy <= award_fy:
            return AgreementClassification.NEW.name

        return AgreementClassification.CONTINUING.name

    @property
    def is_awarded(self) -> bool:
        """
        Check if the agreement has at least one procurement action with awarded status.

        Returns:
            True if the agreement has an awarded procurement action with NEW_AWARD type
            False if the agreement does not have an awarded procurement action
        """
        return self._find_new_award_procurement_action() is not None

    @property
    def immutable_awarded_fields(self) -> list[str]:
        """
        Get the list of fields that become immutable once the agreement is awarded.
        """
        return self.get_required_fields_for_awarded_agreement()

    def get_required_fields_for_awarded_agreement(self) -> List[str]:
        raise NotImplementedError  # To be implemented in subclasses

    def _get_role_based_authorized_user_ids(self) -> List[int]:
        """Get list of user IDs authorized based on their roles."""
        from models import Role

        results = []
        if object_session(self) is None:
            return results
        else:
            results = (
                object_session(self)
                .execute(
                    select(User.id).where(User.roles.any(Role.name.in_(["BUDGET_TEAM", "SYSTEM_OWNER", "SUPER_USER"])))
                )
                .scalars()
                .all()
            )
        return results

    @property
    def authorized_user_ids(self) -> List[int]:
        """Get list of user IDs authorized for this agreement."""
        authorized_user_ids = set()
        if self.created_by:
            authorized_user_ids.add(self.created_by)
        authorized_user_ids.update(self._get_role_based_authorized_user_ids())
        # Start with all team members on agreement
        authorized_user_ids.update(user.id for user in self.team_members)
        # Get Project officer and alt project officer
        if self.project_officer_id:
            authorized_user_ids.add(self.project_officer_id)
        if self.alternate_project_officer_id:
            authorized_user_ids.add(self.alternate_project_officer_id)
        for bli in self.budget_line_items:
            if bli.can and bli.can.portfolio:
                # Add division directors
                division = getattr(bli.can.portfolio, "division", None)
                if division:
                    if division.division_director_id:
                        authorized_user_ids.add(division.division_director_id)
                    if division.deputy_division_director_id:
                        authorized_user_ids.add(division.deputy_division_director_id)
                can = getattr(bli, "can", None)
                portfolio = getattr(can, "portfolio", None)
                # Add Team leaders
                if portfolio and getattr(bli.can.portfolio, "team_leaders", None):
                    authorized_user_ids.update(leader.id for leader in portfolio.team_leaders if leader.id)
        return list(authorized_user_ids)


contract_support_contacts = Table(
    "contract_support_contacts",
    BaseModel.metadata,
    Column(
        "contract_id",
        ForeignKey("contract_agreement.id"),
        primary_key=True,
    ),
    Column("users_id", ForeignKey("ops_user.id"), primary_key=True),
)

aa_support_contacts = Table(
    "aa_support_contacts",
    BaseModel.metadata,
    Column(
        "aa_id",
        ForeignKey("aa_agreement.id"),
        primary_key=True,
    ),
    Column("users_id", ForeignKey("ops_user.id"), primary_key=True),
)


class AcquisitionType(Enum):
    """Acquisition Type"""

    GSA_SCHEDULE = auto()
    TASK_ORDER = auto()
    FULL_AND_OPEN = auto()


class ContractType(Enum):
    FIRM_FIXED_PRICE = auto()
    TIME_AND_MATERIALS = auto()
    COST_PLUS_FIXED_FEE = auto()
    COST_PLUS_AWARD_FEE = auto()
    HYBRID = auto()


class ContractAgreement(Agreement):
    """Contract Agreement Model"""

    __tablename__ = "contract_agreement"

    id: Mapped[int] = mapped_column(ForeignKey("agreement.id"), primary_key=True)
    contract_number: Mapped[Optional[str]] = mapped_column(String)
    vendor_id: Mapped[Optional[int]] = mapped_column(ForeignKey("vendor.id"))
    vendor: Mapped[Optional["Vendor"]] = relationship("Vendor", foreign_keys=[vendor_id])
    task_order_number: Mapped[Optional[str]] = mapped_column(String())
    po_number: Mapped[Optional[str]] = mapped_column(String())
    acquisition_type: Mapped[Optional[AcquisitionType]] = mapped_column(ENUM(AcquisitionType))
    delivered_status: Mapped[bool] = mapped_column(Boolean, default=False)
    contract_type: Mapped[Optional[ContractType]] = mapped_column(ENUM(ContractType))
    support_contacts: Mapped[list[User]] = relationship(
        User,
        secondary=contract_support_contacts,
        back_populates="contracts",
    )
    contract_category: Mapped[Optional[ContractCategory]] = mapped_column(ENUM(ContractCategory))
    psc_contract_specialist: Mapped[Optional[str]] = mapped_column(String)
    cotr_id: Mapped[Optional[User]] = mapped_column(ForeignKey("ops_user.id"))

    __mapper_args__ = {
        "polymorphic_identity": AgreementType.CONTRACT,
    }

    @classmethod
    def get_required_fields_for_status_change(cls) -> List[str]:
        """
        Get the list of required fields for status change.
        """
        return [
            "project_id",
            "agreement_type",
            "description",
            "product_service_code_id",
            "awarding_entity_id",
            "agreement_reason",
            "project_officer_id",
        ]

    @classmethod
    def get_required_fields_for_awarded_agreement(cls) -> List[str]:
        """
        Get the list of required fields for an awarded agreement.

        N.B. These fields also apply to the immutability of an awarded agreement.
        """
        return [
            "name",
            "contract_type",
            "service_requirement_type",
            "product_service_code_id",
            "awarding_entity_id",
            "agreement_reason",
            "vendor",
        ]


class GrantAgreement(Agreement):
    """Grant Agreement Model"""

    __tablename__ = "grant_agreement"

    id: Mapped[int] = mapped_column(ForeignKey("agreement.id"), primary_key=True)
    foa: Mapped[Optional[str]] = mapped_column(String)
    total_funding: Mapped[Optional[decimal]] = mapped_column(Numeric(12, 2))
    number_of_years: Mapped[Optional[int]] = mapped_column(Integer)
    number_of_grants: Mapped[Optional[int]] = mapped_column(Integer)
    nofo_number: Mapped[Optional[str]] = mapped_column(String)
    aln_numbers: Mapped[Optional[List[str]]] = mapped_column(ARRAY(String))
    funding_period_months: Mapped[Optional[int]] = mapped_column(Integer)
    awarded_grant_number: Mapped[Optional[str]] = mapped_column(String)

    grant_numbers: Mapped[list["GrantNumber"]] = relationship(
        "GrantNumber",
        primaryjoin="GrantAgreement.id == foreign(GrantNumber.agreement_id)",
        back_populates="agreement",
        lazy="selectin",
        cascade="all, delete",
    )

    __mapper_args__ = {
        "polymorphic_identity": AgreementType.GRANT,
    }

    @classmethod
    def get_required_fields_for_status_change(cls) -> List[str]:
        """
        Get the list of required fields for status change.
        """
        return []

    @classmethod
    def get_required_fields_for_awarded_agreement(cls) -> List[str]:
        """
        Get the list of required fields for an awarded agreement.

        N.B. These fields also apply to the immutability of an awarded agreement.
        """
        return []


class IAADirectionType(Enum):
    INCOMING = auto()
    OUTGOING = auto()


class IaaAgreement(Agreement):
    """IAA Agreement Model"""

    __tablename__ = "iaa_agreement"

    id: Mapped[int] = mapped_column(ForeignKey("agreement.id"), primary_key=True)
    direction: Mapped[IAADirectionType] = mapped_column(ENUM(IAADirectionType))
    iaa_customer_agency_id: Mapped[Optional[int]] = mapped_column(ForeignKey("iaa_customer_agency.id"))
    iaa_customer_agency = relationship("IAACustomerAgency")
    opre_poc: Mapped[Optional[str]] = mapped_column(String)
    agency_poc: Mapped[Optional[str]] = mapped_column(String)

    __mapper_args__ = {
        "polymorphic_identity": AgreementType.IAA,
    }

    @classmethod
    def get_required_fields_for_status_change(cls) -> List[str]:
        """
        Get the list of required fields for status change.
        """
        return []

    @classmethod
    def get_required_fields_for_awarded_agreement(cls) -> List[str]:
        """
        Get the list of required fields for an awarded agreement.

        N.B. These fields also apply to the immutability of an awarded agreement.
        """
        return []


class AaAgreement(Agreement):
    """Aa Agreement Model"""

    __tablename__ = "aa_agreement"

    id: Mapped[int] = mapped_column(ForeignKey("agreement.id"), primary_key=True)
    requesting_agency_id: Mapped[int] = mapped_column(ForeignKey("agreement_agency.id"))
    requesting_agency: Mapped["AgreementAgency"] = relationship("AgreementAgency", foreign_keys=[requesting_agency_id])
    servicing_agency_id: Mapped[int] = mapped_column(ForeignKey("agreement_agency.id"))
    servicing_agency: Mapped["AgreementAgency"] = relationship("AgreementAgency", foreign_keys=[servicing_agency_id])

    contract_number: Mapped[Optional[str]] = mapped_column(String)
    vendor_id: Mapped[Optional[int]] = mapped_column(ForeignKey("vendor.id"))
    vendor: Mapped[Optional["Vendor"]] = relationship("Vendor", foreign_keys=[vendor_id])
    task_order_number: Mapped[Optional[str]] = mapped_column(String())
    po_number: Mapped[Optional[str]] = mapped_column(String())
    acquisition_type: Mapped[Optional[AcquisitionType]] = mapped_column(ENUM(AcquisitionType))
    delivered_status: Mapped[bool] = mapped_column(Boolean, default=False)
    contract_type: Mapped[Optional[ContractType]] = mapped_column(ENUM(ContractType))
    support_contacts: Mapped[list[User]] = relationship(
        User,
        secondary=aa_support_contacts,
        back_populates="aas",
    )
    contract_category: Mapped[Optional[ContractCategory]] = mapped_column(ENUM(ContractCategory))
    psc_contract_specialist: Mapped[Optional[str]] = mapped_column(String)
    cotr_id: Mapped[Optional[int]] = mapped_column(ForeignKey("ops_user.id"))

    __mapper_args__ = {
        "polymorphic_identity": AgreementType.AA,
    }

    @classmethod
    def get_required_fields_for_status_change(cls) -> List[str]:
        """
        Get the list of required fields for status change.
        """
        return []

    @classmethod
    def get_required_fields_for_awarded_agreement(cls) -> List[str]:
        """
        Get the list of required fields for an awarded agreement.

        N.B. These fields also apply to the immutability of an awarded agreement.
        """
        return [
            "name",
            "requesting_agency_id",
            "servicing_agency_id",
            "contract_type",
            "service_requirement_type",
            "product_service_code_id",
            "awarding_entity_id",
            "agreement_reason",
            "vendor",
        ]


class DirectAgreement(Agreement):
    """Direct Obligation Agreement Model"""

    __tablename__ = "direct_agreement"

    id: Mapped[int] = mapped_column(ForeignKey("agreement.id"), primary_key=True)

    __mapper_args__ = {
        "polymorphic_identity": AgreementType.DIRECT_OBLIGATION,
    }

    @classmethod
    def get_required_fields_for_status_change(cls) -> List[str]:
        """
        Get the list of required fields for status change.
        """
        return []

    @classmethod
    def get_required_fields_for_awarded_agreement(cls) -> List[str]:
        """
        Get the list of required fields for an awarded agreement.

        N.B. These fields also apply to the immutability of an awarded agreement.
        """
        return []


class AgreementMod(BaseModel):
    """Agreement Modification Model"""

    __tablename__ = "agreement_mod"

    id: Mapped[int] = BaseModel.get_pk_column()
    agreement_id: Mapped[int] = mapped_column(ForeignKey("agreement.id"))
    agreement: Mapped[Agreement] = relationship("Agreement")
    mod_type: Mapped[Optional[ModType]] = mapped_column(ENUM(ModType))
    number: Mapped[Optional[str]] = mapped_column(String)
    mod_date: Mapped[Optional[date]] = mapped_column(Date)
