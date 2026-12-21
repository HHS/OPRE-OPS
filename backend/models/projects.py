from enum import Enum
from typing import Optional
from decimal import Decimal

from sqlalchemy import Date, ForeignKey, Index, Sequence, String, Text, text
from sqlalchemy.dialects.postgresql import ENUM
from sqlalchemy.orm import Mapped, mapped_column, object_session, relationship
from typing_extensions import List

from models.base import BaseModel


class ResearchType(Enum):
    APPLIED_RESEARCH = 1
    EVALUATIVE_RESEARCH = 2
    PROGRAM_SUPPORT = 3


class ProjectTeamLeaders(BaseModel):
    __tablename__ = "project_team_leaders"

    project_id: Mapped[int] = mapped_column(ForeignKey("project.id"), primary_key=True)
    team_lead_id: Mapped[int] = mapped_column(ForeignKey("ops_user.id"), primary_key=True)

    @BaseModel.display_name.getter
    def display_name(self):
        return f"project_id={self.project_id};team_lead_id={self.team_lead_id}"


class ProjectType(Enum):
    RESEARCH = 1
    ADMINISTRATIVE = 2
    TECHNICAL_ASSISTANCE = 3


class ProjectSortCondition(Enum):
    TITLE = "title"
    PROJECT_TYPE = "project_type"
    PROJECT_START = "project_start"
    PROJECT_END = "project_end"
    FY_TOTAL = "fy_total"
    PROJECT_TOTAL = "project_total"


class Project(BaseModel):
    __tablename__ = "project"
    __mapper_args__: dict[str, str | ProjectType] = {
        "polymorphic_identity": "project",
        "polymorphic_on": "project_type",
    }

    id: Mapped[int] = BaseModel.get_pk_column(sequence=Sequence("project_id_seq", start=1000, increment=1))
    project_type: Mapped[ProjectType] = mapped_column(ENUM(ProjectType), nullable=False)
    title: Mapped[str] = mapped_column(String(), nullable=False)
    short_title: Mapped[Optional[str]] = mapped_column(String(), nullable=True)
    description: Mapped[str] = mapped_column(Text(), nullable=False, default="")
    url: Mapped[Optional[str]] = mapped_column(Text(), nullable=True)

    agreements: Mapped[List["Agreement"]] = relationship("Agreement", back_populates="project")
    team_leaders: Mapped[List["User"]] = relationship(
        "User",
        back_populates="projects",
        secondary="project_team_leaders",
        primaryjoin="Project.id == ProjectTeamLeaders.project_id",
        secondaryjoin="User.id == ProjectTeamLeaders.team_lead_id",
    )

    __table_args__ = (Index("ix_project_title_pattern", "title", postgresql_ops={"title": "text_pattern_ops"}),)

    @BaseModel.display_name.getter
    def display_name(self):
        return self.title

    _OP_INSERT = 0
    _OP_UPDATE = 1
    _OP_DELETE = 2

    # All SQL below uses only hardcoded table names (no user input) and parameterized values.
    # NOTE: insert_parent_ver column list must be kept in sync with the project table schema.
    _SQL = {  # nosemgrep: python.sqlalchemy.security.audit.avoid-sqlalchemy-text.avoid-sqlalchemy-text
        "insert_research": text("INSERT INTO research_project (id) VALUES (:id)"),  # nosemgrep
        "insert_admin": text("INSERT INTO administrative_and_support_project (id) VALUES (:id)"),  # nosemgrep
        "insert_technical_assistance": text("INSERT INTO technical_assistance_project (id) VALUES (:id)"),  # nosemgrep
        "delete_research": text("DELETE FROM research_project WHERE id = :id"),  # nosemgrep
        "delete_admin": text("DELETE FROM administrative_and_support_project WHERE id = :id"),  # nosemgrep
        "delete_technical_assistance": text("DELETE FROM technical_assistance_project WHERE id = :id"),  # nosemgrep
        "insert_research_ver": text(
            "INSERT INTO research_project_version (id, transaction_id, operation_type) VALUES (:id, :txn, :op)"
        ),  # nosemgrep
        "insert_admin_ver": text(
            "INSERT INTO administrative_and_support_project_version (id, transaction_id, operation_type) VALUES (:id, :txn, :op)"
        ),  # nosemgrep
        "insert_technical_assistance_ver": text(
            "INSERT INTO technical_assistance_project_version (id, transaction_id, operation_type) VALUES (:id, :txn, :op)"
        ),  # nosemgrep
        "update_parent": text("UPDATE project SET project_type = :new_type WHERE id = :id"),  # nosemgrep
        "new_txn": text("INSERT INTO transaction (issued_at) VALUES (NOW()) RETURNING id"),  # nosemgrep
        "insert_parent_ver": text(  # nosemgrep
            "INSERT INTO project_version (id, project_type, title, short_title, description, url,"
            " created_by, updated_by, created_on, updated_on, transaction_id, operation_type)"
            " SELECT id, project_type, title, short_title, description, url,"
            " created_by, updated_by, created_on, updated_on, :txn, :op"
            " FROM project WHERE id = :id"
        ),
    }
    _TYPE_KEYS = {
        ProjectType.RESEARCH: "research",
        ProjectType.ADMINISTRATIVE: "admin",
        ProjectType.TECHNICAL_ASSISTANCE: "technical_assistance",
    }

    def change_type(self, new_type: "ProjectType") -> None:
        if self.project_type == new_type:
            return

        session = object_session(self)
        old_key = self._TYPE_KEYS[self.project_type]
        new_key = self._TYPE_KEYS[new_type]

        txn_id = session.execute(self._SQL["new_txn"]).scalar()

        # Mutate the live tables
        session.execute(self._SQL[f"insert_{new_key}"], {"id": self.id})
        session.execute(self._SQL["update_parent"], {"new_type": new_type.name, "id": self.id})
        session.execute(self._SQL[f"delete_{old_key}"], {"id": self.id})

        session.execute(self._SQL[f"insert_{old_key}_ver"], {"id": self.id, "txn": txn_id, "op": self._OP_DELETE})
        session.execute(self._SQL[f"insert_{new_key}_ver"], {"id": self.id, "txn": txn_id, "op": self._OP_INSERT})
        session.execute(self._SQL["insert_parent_ver"], {"id": self.id, "txn": txn_id, "op": self._OP_UPDATE})

        session.expire_all()

    @property
    def project_metadata(self) -> dict:
        """
        Calculate a set of extra metadata about the project that is needed for various endpoints.

        Returns a dict with:
        - special_topics: Set of unique special topics across all agreements in the project
        - research_methodologies: Set of unique research methodologies across all agreements in the project
        - project_start: Earliest period_start across all services_components in all agreements
        - project_end: Latest period_end across all services_components in all agreements
        - team_members: List of unique team members across all agreements
        - division_directors: Set of unique division directors across all agreements
        """
        special_topics_set = set()
        research_methodologies_set = set()
        start_dates = []
        end_dates = []
        team_members_dict = {}
        project_officer_dict = {}
        alternate_project_officer_dict = {}
        division_directors_set = set()

        for agreement in self.agreements:
            for special_topic in agreement.special_topics:
                special_topics_set.add(special_topic.name)
            for research_methodology in agreement.research_methodologies:
                research_methodologies_set.add(research_methodology.name)

            # Collect unique team members
            for team_member in agreement.team_members:
                team_members_dict[team_member.id] = team_member

            # Collect division directors
            for director in agreement.division_director_user_list:
                division_directors_set.add(director)

            # Collect all services_component dates
            for sc in agreement.services_components:
                if sc.period_start is not None:
                    start_dates.append(sc.period_start)
                if sc.period_end is not None:
                    end_dates.append(sc.period_end)
            # Collect all project officers
            if agreement.project_officer is not None:
                project_officer_dict[agreement.project_officer.id] = (
                    agreement.project_officer.full_name
                    if agreement.project_officer.full_name
                    else agreement.project_officer.email
                )
            # Collect all alternate project officers
            if agreement.alternate_project_officer is not None:
                alternate_project_officer_dict[agreement.alternate_project_officer.id] = (
                    agreement.alternate_project_officer.full_name
                    if agreement.alternate_project_officer.full_name
                    else agreement.alternate_project_officer.email
                )
        return {
            "special_topics": sorted(list(special_topics_set)),
            "research_methodologies": sorted(list(research_methodologies_set)),
            "project_start": min(start_dates) if start_dates else None,
            "project_end": max(end_dates) if end_dates else None,
            "team_members": sorted(team_members_dict.values(), key=lambda x: x.full_name if x.full_name else x.email),
            "division_directors": sorted(
                [{"id": d.id, "name": d.full_name if d.full_name else d.email} for d in division_directors_set],
                key=lambda x: x["name"],
            ),
            "project_officers": sorted(
                [{"id": user_id, "name": name} for user_id, name in project_officer_dict.items()],
                key=lambda x: x["name"],
            ),
            "alternate_project_officers": sorted(
                [{"id": user_id, "name": name} for user_id, name in alternate_project_officer_dict.items()],
                key=lambda x: x["name"],
            ),
        }

    @property
    def project_list_metadata(self) -> dict:
        """
        Calculate a set of extra metadata that is needed for the project list endpoint to render

        Returns a dict with:
        - total: Total value of all agreements (sum of agreement_total for each)
        - total_by_fiscal_year: Dict mapping fiscal year to total BLI value for that year (non-DRAFT BLIs only)
        - project_start: Earliest period_start across all services_components in all agreements
        - project_end: Latest period_end across all services_components in all agreements
        - agreement_name_list: List of dicts with agreement id and name (nick_name if available, otherwise title)
        - agreements_by_fy: Dict mapping fiscal year to agreement ids that have any BLI in that year (any status)
        - agreements_with_spending_by_fy: Same, but limited to agreements with non-DRAFT (or OBE) BLIs
        """
        from collections import defaultdict
        from models.budget_line_items import BudgetLineItemStatus

        total = Decimal("0")
        total_by_fiscal_year = defaultdict(lambda: Decimal("0"))
        spending_type_by_fiscal_year = defaultdict(
            lambda: {
                "contract": Decimal("0"),
                "grant": Decimal("0"),
                "partner": Decimal("0"),
                "direct_obligation": Decimal("0"),
            }
        )

        start_dates = []
        end_dates = []
        agreement_name_list = []
        agreements_by_fy = defaultdict(set)
        agreements_with_spending_by_fy = defaultdict(set)

        for agreement in self.agreements:
            # Add agreement total to overall total
            total += agreement.agreement_total
            agreement_name_list.append({"id": agreement.id, "name": agreement.display_name})

            for bli in agreement.budget_line_items:
                # No date_needed means no fiscal year, so this BLI can't be bucketed by FY.
                # It still counts toward `total` above, which has no FY filter -- OBE lines
                # land here because marking a BLI as OBE clears its date_needed.
                if bli.fiscal_year is None:
                    continue

                # Any budget line places its agreement in that fiscal year, regardless of
                # status. DRAFT-only agreements must still be listed and must still make
                # their fiscal year available as a filter option (issue #6139).
                agreements_by_fy[bli.fiscal_year].add(agreement.id)

                # Money only counts for OBE items (any status) or non-DRAFT items
                if bli.is_obe or bli.status != BudgetLineItemStatus.DRAFT:
                    # Include amount + fees for the BLI; saved de-obligations are already off
                    # `amount` (OPS-6672), to match agreement_total above.
                    bli_total = (bli.amount or Decimal("0")) + (bli.fees or Decimal("0"))
                    total_by_fiscal_year[bli.fiscal_year] += bli_total
                    # Track which agreements have actual spending in a given fiscal year
                    agreements_with_spending_by_fy[bli.fiscal_year].add(agreement.id)
                    # Track spending type breakdown by fiscal year
                    match agreement.agreement_type.name:
                        case "CONTRACT":
                            spending_type_by_fiscal_year[bli.fiscal_year]["contract"] += bli_total
                        case "GRANT":
                            spending_type_by_fiscal_year[bli.fiscal_year]["grant"] += bli_total
                        case "AA":
                            spending_type_by_fiscal_year[bli.fiscal_year]["partner"] += bli_total
                        case "IAA":
                            spending_type_by_fiscal_year[bli.fiscal_year]["partner"] += bli_total
                        case "DIRECT_OBLIGATION":
                            spending_type_by_fiscal_year[bli.fiscal_year]["direct_obligation"] += bli_total

            # Collect all services_component dates
            for sc in agreement.services_components:
                if sc.period_start is not None:
                    start_dates.append(sc.period_start)
                if sc.period_end is not None:
                    end_dates.append(sc.period_end)

        return {
            "total": total,
            "total_by_fiscal_year": dict(total_by_fiscal_year),
            "project_start": min(start_dates) if start_dates else None,
            "project_end": max(end_dates) if end_dates else None,
            "agreement_name_list": agreement_name_list,
            "spending_type_by_fiscal_year": dict(spending_type_by_fiscal_year),
            "agreements_by_fy": {fy: sorted(list(agreement_ids)) for fy, agreement_ids in agreements_by_fy.items()},
            "agreements_with_spending_by_fy": {
                fy: sorted(list(agreement_ids)) for fy, agreement_ids in agreements_with_spending_by_fy.items()
            },
        }

    def get_project_funding(self, fiscal_year: int) -> dict:
        """
        Calculate project funding summary based on CANFundingBudget records.

        Collects unique CANs associated with this project (via agreements → BLIs → CAN),
        then aggregates their funding budgets.

        Args:
            fiscal_year: The fiscal year to scope carry-forward/new classification and FY-specific funding.

        Returns a dict with:
        - funding_by_portfolio: CANFundingBudget totals grouped by CAN portfolio for the given FY
        - funding_by_can: Carry-forward vs new funding breakdown for the given FY
        - funding_by_fiscal_year: CANFundingBudget totals grouped by fiscal year (all years)
        - cans: Per-CAN detail with FY funding and lifetime funding
        """
        from collections import defaultdict

        # Step 0: Collect unique CANs across all project agreements
        unique_cans: set = set()
        for agreement in self.agreements:
            for bli in agreement.budget_line_items:
                if bli.can:
                    unique_cans.add(bli.can)

        # --- funding_by_portfolio ---
        portfolio_totals: dict[int, Decimal] = defaultdict(lambda: Decimal("0"))
        portfolio_names: dict[int, str] = {}
        portfolio_abbr: dict[int, str | None] = {}
        for can in unique_cans:
            if can.portfolio:
                for fb in can.funding_budgets:
                    if fb.fiscal_year == fiscal_year:
                        portfolio_totals[can.portfolio_id] += fb.budget or Decimal("0")
                        portfolio_names[can.portfolio_id] = can.portfolio.name
                        portfolio_abbr[can.portfolio_id] = can.portfolio.abbreviation

        funding_by_portfolio = [
            {
                "portfolio_id": pid,
                "portfolio": portfolio_names[pid],
                "amount": float(amt),
                "abbreviation": portfolio_abbr[pid],
            }
            for pid, amt in portfolio_totals.items()
        ]

        # --- funding_by_can (carry-forward vs new classification) ---
        new_funding = Decimal("0")
        carry_forward_funding = Decimal("0")
        for can in unique_cans:
            can_new, can_cf = can.classify_funding(fiscal_year)
            new_funding += can_new
            carry_forward_funding += can_cf

        total_funding = carry_forward_funding + new_funding
        funding_by_can = {
            "total": float(total_funding),
            "carry_forward_funding": float(carry_forward_funding),
            "new_funding": float(new_funding),
        }

        # --- funding_by_fiscal_year (all years, not filtered by parameter) ---
        fy_totals: dict[int, Decimal] = defaultdict(lambda: Decimal("0"))
        for can in unique_cans:
            for fb in can.funding_budgets:
                fy_totals[fb.fiscal_year] += fb.budget or Decimal("0")

        funding_by_fiscal_year = [{"fiscal_year": fy, "amount": float(amt)} for fy, amt in sorted(fy_totals.items())]

        # --- cans ---
        cans_list = []
        for can in sorted(unique_cans, key=lambda c: c.id):
            fy_funding = sum((fb.budget or Decimal("0")) for fb in can.funding_budgets if fb.fiscal_year == fiscal_year)
            lifetime_funding = sum((fb.budget or Decimal("0")) for fb in can.funding_budgets)
            cans_list.append(
                {
                    "id": can.id,
                    "number": can.number,
                    "portfolio_id": can.portfolio_id,
                    "portfolio": can.portfolio.name if can.portfolio else None,
                    "active_period": can.active_period,
                    "fy_funding": float(fy_funding),
                    "lifetime_funding": float(lifetime_funding),
                }
            )

        return {
            "funding_by_portfolio": funding_by_portfolio,
            "funding_by_can": funding_by_can,
            "funding_by_fiscal_year": funding_by_fiscal_year,
            "cans": cans_list,
        }


class ResearchProject(Project):
    __tablename__ = "research_project"
    __mapper_args__ = {
        "polymorphic_identity": ProjectType.RESEARCH,
    }
    id: Mapped[int] = mapped_column(ForeignKey("project.id"), primary_key=True)
    origination_date: Mapped[Optional[Date]] = mapped_column(Date(), nullable=True)


class AdministrativeAndSupportProject(Project):
    __tablename__ = "administrative_and_support_project"
    __mapper_args__ = {
        "polymorphic_identity": ProjectType.ADMINISTRATIVE,
    }
    id: Mapped[int] = mapped_column(ForeignKey("project.id"), primary_key=True)


class TechnicalAssistanceProject(Project):
    __tablename__ = "technical_assistance_project"
    __mapper_args__ = {
        "polymorphic_identity": ProjectType.TECHNICAL_ASSISTANCE,
    }
    id: Mapped[int] = mapped_column(ForeignKey("project.id"), primary_key=True)
