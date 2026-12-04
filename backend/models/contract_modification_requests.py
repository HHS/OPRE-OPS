"""A user's request to start a Contract Modification on an Awarded agreement (#3268)."""

from datetime import date, datetime
from decimal import Decimal
from enum import Enum, auto
from typing import Optional

from sqlalchemy import Boolean, Column, Date, DateTime, ForeignKey, Index, Numeric, String, Table, text
from sqlalchemy.dialects.postgresql import ENUM
from sqlalchemy.orm import Mapped, mapped_column, relationship

from models.base import BaseModel


class ContractModificationRequestStatus(Enum):
    IN_REVIEW = auto()
    APPROVED = auto()
    DECLINED = auto()


contract_modification_request_edits = Table(
    "contract_mod_request_edits",
    BaseModel.metadata,
    Column(
        "contract_modification_request_id",
        ForeignKey("contract_modification_request.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column(
        "contract_modification_edit_id",
        ForeignKey("contract_modification_edit.id", ondelete="CASCADE"),
        primary_key=True,
    ),
)

contract_modification_request_budget_line_items = Table(
    "contract_mod_request_budget_lines",
    BaseModel.metadata,
    Column(
        "contract_modification_request_id",
        ForeignKey("contract_modification_request.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column(
        "budget_line_item_id",
        ForeignKey("budget_line_item.id", ondelete="CASCADE"),
        primary_key=True,
    ),
)


class ContractModificationRequest(BaseModel):
    """A Contract Modification sent to the Division Director for approval.

    Bundles the agreement's pending ``ContractModificationEdit`` rows with any Planned budget
    lines the user chose to execute. While IN_REVIEW the edits stay pending
    (``agreement_mod_id IS NULL``) and show as In Review on the Award & Modifications tab.
    Approval creates the ``AgreementMod``, attaches the edits to it, and moves the selected
    budget lines to Executing. A decline leaves Modified LOE edits pending so the user can start
    again, and undoes a COR change and removes its card (#3269).

    Kept separate from ``ChangeRequest`` on purpose: an ``AgreementChangeRequest`` subtype would
    lock the whole agreement via ``Agreement.change_requests_in_review``.
    """

    __tablename__ = "contract_modification_request"

    id: Mapped[int] = BaseModel.get_pk_column()
    agreement_id: Mapped[int] = mapped_column(
        ForeignKey("agreement.id", ondelete="CASCADE"), index=True, nullable=False
    )
    agreement = relationship("Agreement", passive_deletes=True)

    status: Mapped[ContractModificationRequestStatus] = mapped_column(
        ENUM(ContractModificationRequestStatus),
        default=ContractModificationRequestStatus.IN_REVIEW,
        nullable=False,
    )

    requestor_notes: Mapped[Optional[str]] = mapped_column(String, nullable=True)

    reviewed_by_id: Mapped[Optional[int]] = mapped_column(ForeignKey("ops_user.id"), nullable=True)
    reviewed_by = relationship("User", foreign_keys=[reviewed_by_id])
    reviewed_on: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    reviewer_notes: Mapped[Optional[str]] = mapped_column(String, nullable=True)

    # Set on approval.
    agreement_mod_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("agreement_mod.id", ondelete="SET NULL"), nullable=True
    )
    agreement_mod = relationship("AgreementMod")

    # Set on approval: Agreement.applied_agreement_total immediately after THIS request's own
    # change is applied (OPS-6489 follow-up). Without this, a de-obligation request that never
    # gets a real ProcurementAction (see agreement_award_history.py) would otherwise have to
    # show the agreement's current, live total on its synthesized "Pending" record -- which
    # changes every time a later request is approved, contradicting its own (snapshot-based)
    # original/total-de-obligated amounts.
    agreement_total_at_approval: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 2), nullable=True)

    # Set on approval, alongside agreement_total_at_approval above: the agreement's current
    # Requisition # / Requisition Approval Date (OPS-6489 follow-up review finding). A
    # de-obligation request doesn't go through the Procurement Tracker itself, so its
    # synthesized "Pending" record borrows the agreement's existing requisition info -- but
    # recomputing "the agreement's latest approved tracker" at render time, rather than
    # snapshotting it here, let an unrelated later tracker approval silently change an
    # already-decided record's requisition info. The read-time fallback (for a request approved
    # before this column existed) is get_latest_approved_tracker() in
    # ops_api/ops/services/agreement_award_history.py.
    requisition_number_at_approval: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    requisition_approval_date_at_approval: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    # True once _approve() has run the snapshot above, regardless of what it captured --
    # "no tracker existed at approval time" is a legitimate, real result (both fields null), not
    # the same thing as "approved before these columns existed" (also both null). Without this
    # flag the two cases are indistinguishable, so the read-time fallback for the second case
    # would wrongly recompute (and therefore could drift) for the first (OPS-6489 follow-up
    # review finding).
    requisition_snapshot_captured: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)

    edits = relationship("ContractModificationEdit", secondary=contract_modification_request_edits)
    budget_line_items = relationship("BudgetLineItem", secondary=contract_modification_request_budget_line_items)

    __table_args__ = (
        # Only one contract modification per agreement can be in review at a time.
        Index(
            "uq_contract_modification_request_one_in_review",
            "agreement_id",
            unique=True,
            postgresql_where=text("status = 'IN_REVIEW'"),
        ),
    )

    @BaseModel.display_name.getter
    def display_name(self):
        return f"Contract Modification Request #{self.id}"
