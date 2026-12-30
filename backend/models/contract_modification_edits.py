"""Edits made in OPS on an Awarded agreement that still require a Contract Modification."""

from datetime import datetime
from decimal import Decimal
from enum import Enum, auto
from typing import Any, Optional

from sqlalchemy import DateTime, ForeignKey, Index, Integer, Numeric, String, text
from sqlalchemy.dialects.postgresql import ENUM, JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from models.base import BaseModel


class ModificationEditType(Enum):
    MODIFIED_LOE = auto()
    # An administrative change, e.g. a COR change (OPS-3153). Applied and recorded on save, with
    # no change request; the row tracks that the contract still needs a modification for it.
    ADMIN_CHANGE = auto()
    # A request to de-obligate funds from an Obligated budget line (OPS-6488). Unlike the other
    # types, nothing is applied when this is saved: the real BudgetLineItem.amount is never
    # touched, and the request only takes effect once a Division Director approves it (OPS-6489).
    DE_OBLIGATION = auto()
    # A Services Component added, deleted or re-dated on an Awarded agreement (OPS-6714). It
    # changes the agreement's period of performance, not an amount. Applied on save, like
    # ADMIN_CHANGE; the row tracks that the contract still needs a modification for it.
    AGREEMENT_POP = auto()


# The field an ADMIN_CHANGE row records for a COR change (OPS-3153).
PROJECT_OFFICER_EDIT_FIELD = "project_officer_id"

# The field a DE_OBLIGATION row records (OPS-6488): old_value is the original obligated amount,
# new_value is the requested de-obligated amount (the delta, not the resulting net amount).
DE_OBLIGATION_AMOUNT_FIELD = "requested_de_obligation_amount"


class ContractModificationEdit(BaseModel):
    """One approved edit on an Awarded agreement, listed on the Award & Modifications tab
    under "Edits That Require a Contract Modification" (OPS-3072, AC9).

    A MODIFIED_LOE row records a budget line edit, and an AGREEMENT_POP row (OPS-6714) a Services
    Component added, deleted or re-dated. Both are applied in OPS when saved, or when a Division
    Director approves a legacy change request whose ``requires_contract_modification`` snapshot
    is true; the row tracks that the actual contract still needs a modification.

    An ADMIN_CHANGE row (a COR change, OPS-3153) is written when the user saves the change,
    with no change request and no approval. The change is applied in OPS right away; like a
    MODIFIED_LOE row, the row tracks that the contract still needs a modification (#3269). There
    is one per agreement, showing the net change from the COR on the contract to the current COR.

    A DE_OBLIGATION row (OPS-6488) is written when the user saves a de-obligation on an Obligated
    budget line. Like the other types, it applies when saved (OPS-6672): ``BudgetLineItem.amount``
    goes down and ``total_de_obligated_amount`` goes up by the same amount. There is one editable
    row per line per modification; a repeat save corrects it in place until its contract mod is
    frozen at Pre-Award. ``old_value`` is the line's amount before that modification,
    ``new_value`` the amount de-obligated in it, and ``budget_line_total_de_obligated_to_date``
    the total de-obligated before it.

    Either way the row stays pending (``agreement_mod_id IS NULL``) until a modification takes it.

    Display values are snapshotted from the change request so the row survives the change
    request and the budget line being deleted (an approved delete-BL request removes both):
    ``change_request_id`` is ``SET NULL``, and ``budget_line_item_id`` and
    ``services_component_id`` deliberately have no FK.
    """

    __tablename__ = "contract_modification_edit"

    id: Mapped[int] = BaseModel.get_pk_column()
    agreement_id: Mapped[int] = mapped_column(
        ForeignKey("agreement.id", ondelete="CASCADE"), index=True, nullable=False
    )
    agreement = relationship("Agreement", passive_deletes=True)

    modification_type: Mapped[ModificationEditType] = mapped_column(ENUM(ModificationEditType), nullable=False)

    change_request_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("change_request.id", ondelete="SET NULL"), nullable=True
    )
    budget_line_item_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # Set for Services Component add rows (OPS-6440). No FK, so the row survives the SC's deletion.
    services_component_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # A Services Component period-of-performance edit's SC name (OPS-3268), snapshotted because
    # its From/To are dates and the card outlives the SC. Null for other rows.
    services_component_display_name: Mapped[Optional[str]] = mapped_column(String, nullable=True)

    # A DE_OBLIGATION row's budget line's original_obligated_amount/total_de_obligated_to_date
    # (OPS-6489), snapshotted when the de-obligation is saved: the total is the total before this
    # edit, since history adds new_value on top of it (OPS-6672) -- same reasoning as
    # services_component_display_name above: these stay viewable on the modification record even
    # if the budget line is later deleted, instead of going stale on a live re-lookup. Both are
    # null for other rows. On a DE_OBLIGATION row whose line had never been de-obligated before,
    # the original is null and the total to date is 0.
    budget_line_original_obligated_amount: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 2), nullable=True)
    budget_line_total_de_obligated_to_date: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 2), nullable=True)

    field: Mapped[str] = mapped_column(String, nullable=False)
    old_value: Mapped[Optional[Any]] = mapped_column(JSONB, nullable=True)
    new_value: Mapped[Optional[Any]] = mapped_column(JSONB, nullable=True)

    # The original requestor, not this row's created_by (which is the approving Division Director).
    requested_by_id: Mapped[Optional[int]] = mapped_column(ForeignKey("ops_user.id"), nullable=True)
    requested_by = relationship("User", foreign_keys=[requested_by_id])
    requested_on: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)

    approved_by_id: Mapped[Optional[int]] = mapped_column(ForeignKey("ops_user.id"), nullable=True)
    approved_on: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)

    # COR changes only (#3269): the Alternate COR that saving this change cleared, because the
    # Alternate COR was promoted to COR. Declining the contract modification puts it back.
    cleared_alternate_project_officer_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("ops_user.id"), nullable=True
    )

    # NULL = pending (shown on the list); set when the user starts the contract modification.
    agreement_mod_id: Mapped[Optional[int]] = mapped_column(
        ForeignKey("agreement_mod.id", ondelete="SET NULL"), index=True, nullable=True
    )
    agreement_mod = relationship("AgreementMod")


# At most one pending COR change per agreement: a new target replaces the pending row (OPS-3153),
# and this guards a double-submitted save from creating two.
Index(
    "ix_contract_modification_edit_one_pending_cor_change",
    ContractModificationEdit.__table__.c.agreement_id,
    unique=True,
    postgresql_where=text(
        "modification_type = 'ADMIN_CHANGE' AND field = 'project_officer_id' AND agreement_mod_id IS NULL"
    ),
)

# At most one pending direct edit per (budget line, field): guards a double-click/retry on a
# direct-apply edit (OPS-3268) from inserting two pending rows for the same field, one of which
# would otherwise be silently orphaned (see record_direct_edit). Also covers a pending
# de-obligation request (OPS-6488, field=DE_OBLIGATION_AMOUNT_FIELD): at most one per budget line.
Index(
    "ix_contract_modification_edit_one_pending_bli_field",
    ContractModificationEdit.__table__.c.budget_line_item_id,
    ContractModificationEdit.__table__.c.field,
    unique=True,
    postgresql_where=text("agreement_mod_id IS NULL AND budget_line_item_id IS NOT NULL"),
)

# At most one pending direct edit per (Services Component, field), e.g. its period of performance
# (OPS-3268): the same double-click/retry guard as above. budget_line_item_id IS NULL keeps it to
# the SC's own rows; "services_component_create"/"delete" are one per SC anyway.
Index(
    "ix_contract_modification_edit_one_pending_sc_field",
    ContractModificationEdit.__table__.c.services_component_id,
    ContractModificationEdit.__table__.c.field,
    unique=True,
    postgresql_where=text(
        "agreement_mod_id IS NULL AND services_component_id IS NOT NULL AND budget_line_item_id IS NULL"
    ),
)
