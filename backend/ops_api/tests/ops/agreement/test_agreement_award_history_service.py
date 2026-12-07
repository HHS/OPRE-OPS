"""Unit/integration tests for AgreementAwardHistoryService and its label helper."""

from datetime import date, datetime
from decimal import Decimal

import pytest
from sqlalchemy import select

from models import (
    AaAgreement,
    AgreementMod,
    AgreementType,
    AwardType,
    BudgetLineItemStatus,
    ContractAgreement,
    ContractBudgetLineItem,
    ContractModificationEdit,
    ContractModificationRequest,
    ContractModificationRequestStatus,
    GrantAgreement,
    ModificationEditType,
    ModType,
    ProcurementAction,
    ProcurementActionStatus,
    ProcurementShopFee,
    ProcurementTrackerStatus,
    ProcurementTrackerStepStatus,
    Vendor,
    VendorType,
)
from ops_api.ops.services.agreement_award_history import (
    AgreementAwardHistoryService,
    build_fiscal_year_label,
)
from ops_api.ops.services.ops_service import ResourceNotFoundError, ValidationError
from ops_api.tests.utils import cleanup_award_history, make_awarded_tracker


class TestBuildFiscalYearLabel:
    def test_initial_award_label(self):
        assert build_fiscal_year_label(date(2024, 6, 26), False) == "FY 2024 Award"

    def test_award_uses_federal_fiscal_year(self):
        # Oct 1 rolls into the next fiscal year.
        assert build_fiscal_year_label(date(2024, 10, 1), False) == "FY 2025 Award"

    def test_modification_label_names_the_contract_modification_and_its_date(self):
        assert build_fiscal_year_label(date(2025, 3, 1), True) == "FY 2025 Contract Modification (03/01/2025)"

    def test_modification_uses_federal_fiscal_year(self):
        assert build_fiscal_year_label(date(2024, 10, 2), True) == "FY 2025 Contract Modification (10/02/2024)"

    def test_missing_date_drops_fy_prefix(self):
        assert build_fiscal_year_label(None, False) == "Award"
        assert build_fiscal_year_label(None, True) == "Contract Modification"


class TestAgreementAwardHistoryService:
    def test_returns_ordered_award_then_mod(self, loaded_db, app_ctx, awarded_contract):
        service = AgreementAwardHistoryService(loaded_db)
        records = service.get_award_history(awarded_contract["agreement"].id)

        assert len(records) == 2
        # Oldest-first: initial award, then modification.
        assert records[0]["fiscal_year_label"] == "FY 2024 Award"
        assert records[0]["modification_number"] == "Base"
        assert records[0]["is_modification"] is False
        assert records[1]["fiscal_year_label"] == "FY 2025 Contract Modification (01/15/2025)"
        assert records[1]["modification_number"] == "Mod 1"
        assert records[1]["is_modification"] is True
        assert records[0]["edits"] == []

    def test_mod_label_and_award_date_use_the_same_date_when_mod_date_diverges(self, loaded_db, app_ctx):
        """A mod's fiscal-year label and its "Award Date" field must both derive from
        ProcurementAction.date_awarded_obligated, even when AgreementMod.mod_date
        disagrees — otherwise the accordion header and its content show different fiscal
        years for the same cycle."""
        agreement = ContractAgreement(
            name="Award History Divergent Mod Date Test",
            agreement_type=AgreementType.CONTRACT,
        )
        loaded_db.add(agreement)
        loaded_db.flush()

        mod = AgreementMod(
            agreement_id=agreement.id,
            number="Mod 1",
            mod_type=ModType.ADMIN,
            # FY 2024, deliberately different from the action's own award date below.
            mod_date=date(2024, 9, 30),
        )
        loaded_db.add(mod)
        loaded_db.flush()
        mod_action = ProcurementAction(
            agreement_id=agreement.id,
            agreement_mod_id=mod.id,
            award_type=AwardType.MODIFICATION,
            status=ProcurementActionStatus.AWARDED,
            # FY 2025.
            date_awarded_obligated=date(2024, 10, 2),
            agreement_total=Decimal("6000000.00"),
        )
        loaded_db.add(mod_action)
        loaded_db.flush()
        make_awarded_tracker(loaded_db, agreement.id, mod_action.id)
        loaded_db.commit()

        try:
            service = AgreementAwardHistoryService(loaded_db)
            record = service.get_award_history(agreement.id)[0]
            assert record["award_date"] == date(2024, 10, 2)
            assert record["fiscal_year_label"] == "FY 2025 Contract Modification (10/02/2024)"
        finally:
            cleanup_award_history(loaded_db, agreement)

    def test_field_mapping_for_initial_award(self, loaded_db, app_ctx, awarded_contract):
        service = AgreementAwardHistoryService(loaded_db)
        record = service.get_award_history(awarded_contract["agreement"].id)[0]

        assert record["award_date"] == date(2024, 6, 26)
        assert record["award_amount"] == Decimal("1000000.00")
        assert record["contract_total"] == Decimal("5000000.00")
        # This fixture creates no budget lines, so nothing is obligated yet (OPS-6513's own
        # obligated_to_date tests below cover the real summing behavior).
        assert record["obligated_to_date"] == Decimal("0.00")
        assert record["is_modification"] is False
        assert record["contract_number"] == "CONTRACT-001"
        assert record["requisition_number"] == "REQ-000444"
        assert record["requisition_approval_date"] == date(2024, 6, 20)
        assert record["vendor_name"] == "Flexion Inc."
        assert record["vendor_unique_entity_id"] == "123456789"
        assert record["vendor_type"] == VendorType.SMALL_BUSINESS
        # Agreement-level fields repeat on every row.
        assert record["purchase_order_number"] == "PO-001"
        assert record["task_order_number"] == "TO-001"

    def test_po_and_task_order_repeat_across_rows(self, loaded_db, app_ctx, awarded_contract):
        service = AgreementAwardHistoryService(loaded_db)
        records = service.get_award_history(awarded_contract["agreement"].id)
        for record in records:
            assert record["purchase_order_number"] == "PO-001"
            assert record["task_order_number"] == "TO-001"
            assert record["contract_number"] == "CONTRACT-001"

    def test_step_6_values_win_over_agreement_level_and_vary_per_cycle(self, loaded_db, app_ctx):
        """OPS-5892: Purchase Order # / Task Order # / Modification # entered on the AWARD
        step describe that specific award, so they beat the agreement-level columns (which
        the MAPS import may have populated before this award) and may differ per cycle."""
        agreement = ContractAgreement(
            name="Award History Step 6 Values Test",
            agreement_type=AgreementType.CONTRACT,
            contract_number="CONTRACT-STEP6",
            po_number="PO-IMPORTED",
            task_order_number="TO-IMPORTED",
        )
        loaded_db.add(agreement)
        loaded_db.flush()

        award_action = ProcurementAction(
            agreement_id=agreement.id,
            award_type=AwardType.NEW_AWARD,
            status=ProcurementActionStatus.AWARDED,
            date_awarded_obligated=date(2024, 6, 26),
        )
        loaded_db.add(award_action)
        loaded_db.flush()
        make_awarded_tracker(
            loaded_db,
            agreement.id,
            award_action.id,
            award_modification_number="Base",
            award_purchase_order_number="PO-AWARD",
            # Padding is stripped — the columns are free-form String.
            award_task_order_number="  TO-AWARD  ",
        )

        mod = AgreementMod(
            agreement_id=agreement.id,
            number="Mod 1",
            mod_type=ModType.ADMIN,
            mod_date=date(2025, 1, 15),
        )
        loaded_db.add(mod)
        loaded_db.flush()
        mod_action = ProcurementAction(
            agreement_id=agreement.id,
            agreement_mod_id=mod.id,
            award_type=AwardType.MODIFICATION,
            status=ProcurementActionStatus.AWARDED,
            date_awarded_obligated=date(2025, 1, 15),
        )
        loaded_db.add(mod_action)
        loaded_db.flush()
        make_awarded_tracker(
            loaded_db,
            agreement.id,
            mod_action.id,
            award_modification_number="P00001",
            award_purchase_order_number="PO-MOD",
            award_task_order_number="TO-MOD",
        )
        loaded_db.commit()

        try:
            service = AgreementAwardHistoryService(loaded_db)
            award, modification = service.get_award_history(agreement.id)

            assert award["purchase_order_number"] == "PO-AWARD"
            assert award["task_order_number"] == "TO-AWARD"
            assert award["modification_number"] == "Base"

            assert modification["purchase_order_number"] == "PO-MOD"
            assert modification["task_order_number"] == "TO-MOD"
            assert modification["modification_number"] == "P00001"
            assert modification["fiscal_year_label"] == "FY 2025 Contract Modification (01/15/2025)"

            # contract_number has no step-level counterpart.
            assert award["contract_number"] == "CONTRACT-STEP6"
        finally:
            cleanup_award_history(loaded_db, agreement)

    def test_blank_step_6_values_fall_back_to_agreement_level(self, loaded_db, app_ctx):
        """A step saved before OPS-5892 has these columns NULL, and nothing stops a blank
        string being stored, so both fall back to the prior behavior."""
        agreement = ContractAgreement(
            name="Award History Blank Step 6 Values Test",
            agreement_type=AgreementType.CONTRACT,
            po_number="PO-FALLBACK",
            task_order_number="TO-FALLBACK",
        )
        loaded_db.add(agreement)
        loaded_db.flush()
        action = ProcurementAction(
            agreement_id=agreement.id,
            award_type=AwardType.NEW_AWARD,
            status=ProcurementActionStatus.AWARDED,
            date_awarded_obligated=date(2024, 6, 26),
        )
        loaded_db.add(action)
        loaded_db.flush()
        make_awarded_tracker(
            loaded_db,
            agreement.id,
            action.id,
            award_modification_number="",
            award_purchase_order_number="   ",
            award_task_order_number=None,
        )
        loaded_db.commit()

        try:
            service = AgreementAwardHistoryService(loaded_db)
            record = service.get_award_history(agreement.id)[0]
            assert record["purchase_order_number"] == "PO-FALLBACK"
            assert record["task_order_number"] == "TO-FALLBACK"
            assert record["modification_number"] == "Base"
        finally:
            cleanup_award_history(loaded_db, agreement)

    def test_undated_cycle_sorts_last(self, loaded_db, app_ctx):
        """Undated cycles sort last, even when the undated one is the initial award.
        The frontend's newest-first reversal relies on this."""
        agreement = ContractAgreement(
            name="Award History Undated Sorts Last Test",
            agreement_type=AgreementType.CONTRACT,
        )
        loaded_db.add(agreement)
        loaded_db.flush()

        # The undated cycle is the initial award and is created first, so neither DB order nor
        # "initial award before mods" can satisfy the assertion; only the undated-last sort can.
        award_action = ProcurementAction(
            agreement_id=agreement.id,
            award_type=AwardType.NEW_AWARD,
            status=ProcurementActionStatus.AWARDED,
            date_awarded_obligated=None,
        )
        loaded_db.add(award_action)
        loaded_db.flush()
        make_awarded_tracker(loaded_db, agreement.id, award_action.id)

        mod = AgreementMod(agreement_id=agreement.id, number="Mod 1", mod_type=ModType.ADMIN)
        loaded_db.add(mod)
        loaded_db.flush()
        mod_action = ProcurementAction(
            agreement_id=agreement.id,
            agreement_mod_id=mod.id,
            award_type=AwardType.MODIFICATION,
            status=ProcurementActionStatus.AWARDED,
            date_awarded_obligated=date(2024, 6, 26),
        )
        loaded_db.add(mod_action)
        loaded_db.flush()
        make_awarded_tracker(loaded_db, agreement.id, mod_action.id)
        loaded_db.commit()

        try:
            service = AgreementAwardHistoryService(loaded_db)
            records = service.get_award_history(agreement.id)
            assert [r["fiscal_year_label"] for r in records] == ["FY 2024 Contract Modification (06/26/2024)", "Award"]
        finally:
            cleanup_award_history(loaded_db, agreement)

    def test_initial_award_sorts_before_mod_on_same_date(self, loaded_db, app_ctx):
        """The initial award comes before a mod awarded on the same date. The frontend's
        newest-first reversal relies on this."""
        agreement = ContractAgreement(
            name="Award History Same Date Tie Test",
            agreement_type=AgreementType.CONTRACT,
        )
        loaded_db.add(agreement)
        loaded_db.flush()

        same_date = date(2024, 6, 26)
        # Created mod-first so DB order can't satisfy the assertion; only the tie-break can.
        mod = AgreementMod(agreement_id=agreement.id, number="Mod 1", mod_type=ModType.ADMIN)
        loaded_db.add(mod)
        loaded_db.flush()
        mod_action = ProcurementAction(
            agreement_id=agreement.id,
            agreement_mod_id=mod.id,
            award_type=AwardType.MODIFICATION,
            status=ProcurementActionStatus.AWARDED,
            date_awarded_obligated=same_date,
        )
        loaded_db.add(mod_action)
        loaded_db.flush()
        make_awarded_tracker(loaded_db, agreement.id, mod_action.id)

        award_action = ProcurementAction(
            agreement_id=agreement.id,
            award_type=AwardType.NEW_AWARD,
            status=ProcurementActionStatus.AWARDED,
            date_awarded_obligated=same_date,
        )
        loaded_db.add(award_action)
        loaded_db.flush()
        make_awarded_tracker(loaded_db, agreement.id, award_action.id)
        loaded_db.commit()

        try:
            service = AgreementAwardHistoryService(loaded_db)
            records = service.get_award_history(agreement.id)
            assert [r["fiscal_year_label"] for r in records] == [
                "FY 2024 Award",
                "FY 2024 Contract Modification (06/26/2024)",
            ]
        finally:
            cleanup_award_history(loaded_db, agreement)

    def test_resolves_fields_for_aa_agreement(self, loaded_db, app_ctx):
        """The Contract/AA subtype resolution works for AaAgreement too (Decision 1a)."""
        vendor = Vendor(name="AA Vendor", duns="999888777", vendor_type=VendorType.LARGE_BUSINESS)
        loaded_db.add(vendor)
        loaded_db.flush()

        agreement = AaAgreement(
            name="Award History AA Test",
            agreement_type=AgreementType.AA,
            requesting_agency_id=1,
            servicing_agency_id=1,
            contract_number="AA-CONTRACT-001",
            po_number="AA-PO-001",
            task_order_number="AA-TO-001",
        )
        loaded_db.add(agreement)
        loaded_db.flush()

        action = ProcurementAction(
            agreement_id=agreement.id,
            award_type=AwardType.NEW_AWARD,
            status=ProcurementActionStatus.AWARDED,
            date_awarded_obligated=date(2024, 3, 1),
            agreement_total=Decimal("2000000.00"),
        )
        loaded_db.add(action)
        loaded_db.flush()
        make_awarded_tracker(loaded_db, agreement.id, action.id, vendor=vendor, award_amount=Decimal("2000000.00"))
        loaded_db.commit()

        try:
            service = AgreementAwardHistoryService(loaded_db)
            records = service.get_award_history(agreement.id)
            assert len(records) == 1
            assert records[0]["contract_number"] == "AA-CONTRACT-001"
            assert records[0]["purchase_order_number"] == "AA-PO-001"
            assert records[0]["task_order_number"] == "AA-TO-001"
            assert records[0]["vendor_name"] == "AA Vendor"
            assert records[0]["modification_number"] == "Base"
        finally:
            cleanup_award_history(loaded_db, agreement, vendor)

    def test_missing_fields_are_none(self, loaded_db, app_ctx):
        """Fields with no underlying data resolve to None (frontend applies NO_DATA)."""
        agreement = ContractAgreement(
            name="Award History Sparse Test",
            agreement_type=AgreementType.CONTRACT,
        )
        loaded_db.add(agreement)
        loaded_db.flush()
        action = ProcurementAction(
            agreement_id=agreement.id,
            award_type=AwardType.NEW_AWARD,
            status=ProcurementActionStatus.AWARDED,
        )
        loaded_db.add(action)
        loaded_db.flush()
        make_awarded_tracker(loaded_db, agreement.id, action.id)
        loaded_db.commit()

        try:
            service = AgreementAwardHistoryService(loaded_db)
            record = service.get_award_history(agreement.id)[0]
            assert record["award_date"] is None
            assert record["award_amount"] is None
            assert record["contract_total"] is None
            assert record["contract_number"] is None
            assert record["requisition_number"] is None
            assert record["vendor_name"] is None
            assert record["vendor_type"] is None
            assert record["purchase_order_number"] is None
            # "Base" is still applied for the initial award even when everything else is empty.
            assert record["modification_number"] == "Base"
            assert record["fiscal_year_label"] == "Award"
        finally:
            cleanup_award_history(loaded_db, agreement)

    def test_excludes_actions_without_approved_award(self, loaded_db, app_ctx):
        """An action whose AWARD step has not been Budget-Team-approved is not returned,
        even if the tracker is otherwise progressing."""
        agreement = ContractAgreement(
            name="Award History Unapproved Award Test",
            agreement_type=AgreementType.CONTRACT,
        )
        loaded_db.add(agreement)
        loaded_db.flush()
        action = ProcurementAction(
            agreement_id=agreement.id,
            award_type=AwardType.NEW_AWARD,
            status=ProcurementActionStatus.IN_PROCESS,
        )
        loaded_db.add(action)
        loaded_db.flush()
        # AWARD step is still ACTIVE with approval pending (no APPROVED status yet).
        make_awarded_tracker(
            loaded_db,
            agreement.id,
            action.id,
            tracker_status=ProcurementTrackerStatus.ACTIVE,
            award_step_status=ProcurementTrackerStepStatus.ACTIVE,
            award_approval_status=None,
        )
        loaded_db.commit()

        try:
            service = AgreementAwardHistoryService(loaded_db)
            assert service.get_award_history(agreement.id) == []
        finally:
            cleanup_award_history(loaded_db, agreement)

    def test_includes_award_approved_before_tracker_completed(self, loaded_db, app_ctx):
        """A cycle is returned once the Budget Team approves the award, before the COR
        completes the final step (tracker still ACTIVE, AWARD step not yet COMPLETED)."""
        agreement = ContractAgreement(
            name="Award History Approved Not Completed Test",
            agreement_type=AgreementType.CONTRACT,
            contract_number="CONTRACT-APPROVED",
        )
        loaded_db.add(agreement)
        loaded_db.flush()
        action = ProcurementAction(
            agreement_id=agreement.id,
            award_type=AwardType.NEW_AWARD,
            status=ProcurementActionStatus.AWARDED,
            date_awarded_obligated=date(2024, 6, 26),
            agreement_total=Decimal("3000000.00"),
        )
        loaded_db.add(action)
        loaded_db.flush()
        make_awarded_tracker(
            loaded_db,
            agreement.id,
            action.id,
            award_amount=Decimal("500000.00"),
            award_date=date(2024, 6, 26),
            tracker_status=ProcurementTrackerStatus.ACTIVE,
            award_step_status=ProcurementTrackerStepStatus.ACTIVE,
            award_approval_status="APPROVED",
        )
        loaded_db.commit()

        try:
            service = AgreementAwardHistoryService(loaded_db)
            records = service.get_award_history(agreement.id)
            assert len(records) == 1
            assert records[0]["contract_number"] == "CONTRACT-APPROVED"
            assert records[0]["award_amount"] == Decimal("500000.00")
        finally:
            cleanup_award_history(loaded_db, agreement)

    def _contract_mod_in_procurement(self, loaded_db, name, **award_step):
        """An agreement with a contract mod the Division Director approved on 03/01/2026, whose
        tracker is still active and whose award hasn't been approved. ``award_step`` overrides
        make_awarded_tracker's AWARD step fields."""
        agreement = ContractAgreement(name=name, agreement_type=AgreementType.CONTRACT)
        loaded_db.add(agreement)
        loaded_db.flush()
        mod = AgreementMod(agreement_id=agreement.id, mod_type=ModType.MODIFIED_LOE, mod_date=date(2026, 3, 1))
        loaded_db.add(mod)
        loaded_db.flush()
        action = ProcurementAction(
            agreement_id=agreement.id,
            agreement_mod_id=mod.id,
            award_type=AwardType.MODIFICATION,
            status=ProcurementActionStatus.PLANNED,
        )
        loaded_db.add(action)
        loaded_db.flush()
        make_awarded_tracker(
            loaded_db,
            agreement.id,
            action.id,
            tracker_status=ProcurementTrackerStatus.ACTIVE,
            **{
                "award_step_status": ProcurementTrackerStepStatus.PENDING,
                "award_approval_status": None,
                **award_step,
            },
        )
        return agreement, mod

    @staticmethod
    def _edit(agreement, mod, field, old_value, new_value, **kwargs):
        return ContractModificationEdit(
            agreement_id=agreement.id,
            agreement_mod_id=mod.id,
            modification_type=kwargs.pop("modification_type", ModificationEditType.MODIFIED_LOE),
            field=field,
            old_value=old_value,
            new_value=new_value,
            **kwargs,
        )

    def test_obligated_to_date_sums_each_award_and_the_ones_before_it(self, loaded_db, app_ctx):
        """OPS-6513: each entry's Obligated to Date is every line obligated through its award, fees
        included: the initial award's lines, then each contract mod's, in award order. A mod not yet
        awarded shows TBD, and its lines don't count for earlier entries."""
        fee = loaded_db.scalars(select(ProcurementShopFee).where(ProcurementShopFee.fee > 0)).first()
        agreement = ContractAgreement(
            name="Award History Obligated To Date Test", agreement_type=AgreementType.CONTRACT
        )
        loaded_db.add(agreement)
        loaded_db.flush()

        award = ProcurementAction(
            agreement_id=agreement.id,
            award_type=AwardType.NEW_AWARD,
            status=ProcurementActionStatus.AWARDED,
            date_awarded_obligated=date(2024, 6, 26),
        )
        mods = []
        for approved_on, awarded_on in ((date(2025, 1, 1), date(2025, 1, 15)), (date(2025, 3, 1), None)):
            mod = AgreementMod(agreement_id=agreement.id, mod_type=ModType.AS_IS, mod_date=approved_on)
            loaded_db.add(mod)
            loaded_db.flush()
            mods.append(
                ProcurementAction(
                    agreement_id=agreement.id,
                    agreement_mod_id=mod.id,
                    award_type=AwardType.MODIFICATION,
                    status=ProcurementActionStatus.AWARDED if awarded_on else ProcurementActionStatus.PLANNED,
                    date_awarded_obligated=awarded_on,
                )
            )
        loaded_db.add_all([award, *mods])
        loaded_db.flush()
        awarded_mod, pending_mod = mods
        make_awarded_tracker(loaded_db, agreement.id, award.id)
        make_awarded_tracker(loaded_db, agreement.id, awarded_mod.id)
        make_awarded_tracker(
            loaded_db,
            agreement.id,
            pending_mod.id,
            tracker_status=ProcurementTrackerStatus.ACTIVE,
            award_step_status=ProcurementTrackerStepStatus.PENDING,
            award_approval_status=None,
        )

        def line(amount, status=BudgetLineItemStatus.OBLIGATED, **kwargs):
            return ContractBudgetLineItem(
                agreement_id=agreement.id,
                amount=Decimal(amount),
                status=status,
                procurement_shop_fee_id=fee.id,
                **kwargs,
            )

        lines = [
            line("1000.00"),  # obligated by the initial award (not linked to it)
            line("2000.00", procurement_action_id=award.id),  # obligated by the initial award (linked)
            line("500.00", procurement_action_id=awarded_mod.id),  # obligated by the awarded mod
            line("300.00", status=BudgetLineItemStatus.IN_EXECUTION, procurement_action_id=pending_mod.id),
            line("999.00", is_obe=True),  # OBE: never counted
        ]
        loaded_db.add_all(lines)
        loaded_db.commit()
        rate = Decimal(str(fee.fee)) / Decimal("100")

        def with_fee(amount):
            return (Decimal(amount) * (1 + rate)).quantize(Decimal("0.01"))

        try:
            records = AgreementAwardHistoryService(loaded_db).get_award_history(agreement.id)
            assert [record["is_modification"] for record in records] == [False, True, True]
            initial, mod, pending = records
            assert initial["obligated_to_date"] == with_fee("3000.00")
            assert mod["obligated_to_date"] == with_fee("3500.00")
            assert pending["obligated_to_date"] is None
        finally:
            for budget_line in lines:
                loaded_db.delete(budget_line)
            loaded_db.commit()
            cleanup_award_history(loaded_db, agreement)

    def test_obligated_to_date_treats_a_legacy_modification_cycle_as_a_later_award(self, loaded_db, app_ctx):
        """OPS-6513: the data import can create a MODIFICATION cycle with no AgreementMod. Its lines
        count only from its own award on, not toward the initial award's Obligated to Date. A line
        already Obligated on a modification action with no award date (obligated before OPS) still
        counts from the initial award on."""
        fee = loaded_db.scalars(select(ProcurementShopFee).where(ProcurementShopFee.fee > 0)).first()
        agreement = ContractAgreement(name="Award History Legacy Cycle Test", agreement_type=AgreementType.CONTRACT)
        loaded_db.add(agreement)
        loaded_db.flush()
        award = ProcurementAction(
            agreement_id=agreement.id,
            award_type=AwardType.NEW_AWARD,
            status=ProcurementActionStatus.AWARDED,
            date_awarded_obligated=date(2024, 6, 26),
        )
        legacy_cycle = ProcurementAction(
            agreement_id=agreement.id,
            award_type=AwardType.MODIFICATION,
            status=ProcurementActionStatus.AWARDED,
            date_awarded_obligated=date(2025, 2, 1),
        )
        undated_legacy_cycle = ProcurementAction(
            agreement_id=agreement.id,
            award_type=AwardType.MODIFICATION,
            status=ProcurementActionStatus.PLANNED,
        )
        loaded_db.add_all([award, legacy_cycle, undated_legacy_cycle])
        loaded_db.flush()
        make_awarded_tracker(loaded_db, agreement.id, award.id)
        make_awarded_tracker(loaded_db, agreement.id, legacy_cycle.id)
        lines = [
            ContractBudgetLineItem(
                agreement_id=agreement.id,
                amount=Decimal(amount),
                status=BudgetLineItemStatus.OBLIGATED,
                procurement_shop_fee_id=fee.id,
                procurement_action_id=action_id,
            )
            for amount, action_id in (
                ("1000.00", None),  # the initial award's
                ("400.00", legacy_cycle.id),  # obligated by the legacy cycle's award
                ("250.00", undated_legacy_cycle.id),  # obligated before OPS, on an undated cycle
            )
        ]
        loaded_db.add_all(lines)
        loaded_db.commit()
        rate = Decimal(str(fee.fee)) / Decimal("100")

        def with_fee(amount):
            return (Decimal(amount) * (1 + rate)).quantize(Decimal("0.01"))

        try:
            initial, legacy = AgreementAwardHistoryService(loaded_db).get_award_history(agreement.id)
            assert initial["fiscal_year_label"] == "FY 2024 Award"
            assert initial["obligated_to_date"] == with_fee("1250.00")
            assert legacy["obligated_to_date"] == with_fee("1650.00")
        finally:
            for budget_line in lines:
                loaded_db.delete(budget_line)
            loaded_db.commit()
            cleanup_award_history(loaded_db, agreement)

    def test_obligated_to_date_stays_stable_after_a_later_de_obligation(self, loaded_db, app_ctx):
        """OPS-6489: a de-obligation reduces a line's live amount in place, so recomputing an
        earlier award's Obligated to Date straight from today's state would otherwise shrink a
        figure a reviewer already approved, after the fact (a Copilot-caught regression).
        ``_de_obligation_corrections_by_line`` must add the de-obligated amount (with fees) back
        in for any award approved before the de-obligation's own approval."""
        fee = loaded_db.scalars(select(ProcurementShopFee).where(ProcurementShopFee.fee > 0)).first()
        agreement = ContractAgreement(
            name="Award History De-obligation Stability Test", agreement_type=AgreementType.CONTRACT
        )
        loaded_db.add(agreement)
        loaded_db.flush()

        award = ProcurementAction(
            agreement_id=agreement.id,
            award_type=AwardType.NEW_AWARD,
            status=ProcurementActionStatus.AWARDED,
            date_awarded_obligated=date(2024, 6, 26),
        )
        loaded_db.add(award)
        loaded_db.flush()
        make_awarded_tracker(loaded_db, agreement.id, award.id)

        # $1,000 obligated at award time; already reduced by a later $400 de-obligation, so its
        # live amount is $600 -- what Obligated to Date must NOT reflect for this, earlier, award.
        line = ContractBudgetLineItem(
            agreement_id=agreement.id,
            amount=Decimal("600.00"),
            status=BudgetLineItemStatus.OBLIGATED,
            procurement_shop_fee_id=fee.id,
            procurement_action_id=award.id,
        )
        loaded_db.add(line)
        loaded_db.flush()

        mod = AgreementMod(agreement_id=agreement.id, mod_type=ModType.DE_OBLIGATION, mod_date=date(2025, 1, 1))
        loaded_db.add(mod)
        loaded_db.flush()
        de_obligation_edit = ContractModificationEdit(
            agreement_id=agreement.id,
            agreement_mod_id=mod.id,
            modification_type=ModificationEditType.DE_OBLIGATION,
            field="amount",
            old_value=1000.0,
            new_value=400.0,
            budget_line_item_id=line.id,
            budget_line_original_obligated_amount=Decimal("1000.00"),
            budget_line_total_de_obligated_to_date=Decimal("0.00"),
        )
        loaded_db.add(de_obligation_edit)
        loaded_db.flush()
        request = ContractModificationRequest(
            agreement_id=agreement.id,
            status=ContractModificationRequestStatus.APPROVED,
            # Approved months after the award -- after the figure was already shown to a reviewer.
            reviewed_on=datetime(2025, 1, 1),
            agreement_mod_id=mod.id,
        )
        request.edits.append(de_obligation_edit)
        loaded_db.add(request)
        loaded_db.commit()
        rate = Decimal(str(fee.fee)) / Decimal("100")

        try:
            (record,) = AgreementAwardHistoryService(loaded_db).get_award_history(agreement.id)
            # The original, pre-de-obligation $1,000 plus fees -- not today's $600 plus fees.
            assert record["obligated_to_date"] == (Decimal("1000.00") * (1 + rate)).quantize(Decimal("0.01"))
        finally:
            loaded_db.delete(request)
            loaded_db.flush()
            loaded_db.delete(line)
            loaded_db.commit()
            cleanup_award_history(loaded_db, agreement)

    def test_contract_mod_is_listed_from_approval_with_award_fields_empty(self, loaded_db, app_ctx):
        """OPS-6513: a contract mod shows from the Division Director's approval, labeled with
        the approval date, before its award is approved."""
        agreement, _ = self._contract_mod_in_procurement(loaded_db, "Award History Mod In Procurement Test")
        loaded_db.commit()

        try:
            records = AgreementAwardHistoryService(loaded_db).get_award_history(agreement.id)
            assert len(records) == 1
            record = records[0]
            assert record["fiscal_year_label"] == "FY 2026 Contract Modification (03/01/2026)"
            assert record["award_date"] is None
            assert record["award_amount"] is None
            assert record["edits"] == []
        finally:
            cleanup_award_history(loaded_db, agreement)

    @pytest.mark.parametrize("award_approval_status", ["PENDING", "DECLINED"])
    def test_contract_mod_hides_an_unapproved_award_request(self, award_approval_status, loaded_db, app_ctx):
        """OPS-6513: until the Budget Team approves a mod's award, the COR's requested award fields
        (or a declined request's) aren't shown as the mod's."""
        vendor = Vendor(name="Requested Vendor", duns="555444333", vendor_type=VendorType.SMALL_BUSINESS)
        loaded_db.add(vendor)
        loaded_db.flush()
        agreement, mod = self._contract_mod_in_procurement(
            loaded_db,
            f"Award History Mod Award {award_approval_status} Test",
            award_approval_status=award_approval_status,
            vendor=vendor,
            award_amount=Decimal("90000.00"),
            award_modification_number="P00001",
            award_purchase_order_number="PO-REQ",
            award_task_order_number="TO-REQ",
        )
        mod.number = None
        loaded_db.commit()

        try:
            (record,) = AgreementAwardHistoryService(loaded_db).get_award_history(agreement.id)
            assert record["is_modification"] is True
            assert record["award_date"] is None
            assert record["award_amount"] is None
            assert record["vendor_name"] is None
            assert record["vendor_unique_entity_id"] is None
            assert record["vendor_type"] is None
            assert record["modification_number"] is None
            assert record["purchase_order_number"] is None
            assert record["task_order_number"] is None
        finally:
            cleanup_award_history(loaded_db, agreement)
            loaded_db.delete(vendor)
            loaded_db.commit()

    def test_contract_mod_lists_its_edits_netted_across_requests(self, loaded_db, app_ctx):
        """OPS-6513: edits from every request that joined the mod are shown once per field, from
        the first From to the latest To; changes that net to nothing are dropped."""
        agreement, mod = self._contract_mod_in_procurement(loaded_db, "Award History Mod Edits Test")
        loaded_db.add_all(
            [
                # Two requests changed BL 9001's amount: 100 -> 150, then 150 -> 200.
                self._edit(agreement, mod, "amount", 100.0, 150.0, budget_line_item_id=9001),
                self._edit(agreement, mod, "amount", 150.0, 200.0, budget_line_item_id=9001),
                # BL 9002's date changed and then changed back.
                self._edit(agreement, mod, "date_needed", "2026-05-01", "2026-06-01", budget_line_item_id=9002),
                self._edit(agreement, mod, "date_needed", "2026-06-01", "2026-05-01", budget_line_item_id=9002),
                # BL 9003 was changed, then deleted: the delete's From is its first amount.
                self._edit(agreement, mod, "amount", 300.0, 350.0, budget_line_item_id=9003),
                self._edit(agreement, mod, "delete", 350.0, None, budget_line_item_id=9003),
            ]
        )
        loaded_db.commit()

        try:
            edits = AgreementAwardHistoryService(loaded_db).get_award_history(agreement.id)[0]["edits"]
            by_line = {(edit["budget_line_item_id"], edit["field"]): edit for edit in edits}
            assert set(by_line) == {(9001, "amount"), (9003, "delete")}
            assert (by_line[(9001, "amount")]["old_value"], by_line[(9001, "amount")]["new_value"]) == (100.0, 200.0)
            assert by_line[(9003, "delete")]["old_value"] == 300.0
            assert by_line[(9003, "delete")]["modification_type"] == "MODIFIED_LOE"
        finally:
            cleanup_award_history(loaded_db, agreement)

    def test_contract_mod_cor_change_carries_display_names(self, loaded_db, app_ctx):
        agreement, mod = self._contract_mod_in_procurement(loaded_db, "Award History Mod COR Test")
        loaded_db.add(
            self._edit(
                agreement,
                mod,
                "project_officer_id",
                520,
                522,
                modification_type=ModificationEditType.ADMIN_CHANGE,
            )
        )
        loaded_db.commit()

        try:
            (edit,) = AgreementAwardHistoryService(loaded_db).get_award_history(agreement.id)[0]["edits"]
            assert edit["field"] == "project_officer_id"
            assert edit["old_display_name"] and edit["new_display_name"]
            assert edit["old_display_name"] != edit["new_display_name"]
        finally:
            cleanup_award_history(loaded_db, agreement)

    def test_most_recently_updated_tracker_wins_when_two_share_an_action(self, loaded_db, app_ctx):
        """No DB constraint stops two approved trackers from pointing at the same
        procurement action. When that happens, the most-recently-updated tracker's
        data wins, deterministically, rather than whichever the DB happens to
        return first."""
        agreement = ContractAgreement(
            name="Award History Duplicate Tracker Test",
            agreement_type=AgreementType.CONTRACT,
            contract_number="CONTRACT-DUP",
        )
        loaded_db.add(agreement)
        loaded_db.flush()
        action = ProcurementAction(
            agreement_id=agreement.id,
            award_type=AwardType.NEW_AWARD,
            status=ProcurementActionStatus.AWARDED,
            date_awarded_obligated=date(2024, 6, 26),
            agreement_total=Decimal("3000000.00"),
        )
        loaded_db.add(action)
        loaded_db.flush()

        # Created first (lower id), but updated again below, after the second tracker.
        older_tracker = make_awarded_tracker(loaded_db, agreement.id, action.id, award_amount=Decimal("111.00"))
        loaded_db.commit()

        make_awarded_tracker(loaded_db, agreement.id, action.id, award_amount=Decimal("222.00"))
        loaded_db.commit()

        # Touch the older tracker so its updated_on advances past the newer tracker's.
        older_tracker.active_step_number = 99
        loaded_db.commit()

        try:
            service = AgreementAwardHistoryService(loaded_db)
            records = service.get_award_history(agreement.id)
            assert len(records) == 1
            assert records[0]["award_amount"] == Decimal("111.00")
        finally:
            cleanup_award_history(loaded_db, agreement)

    def test_empty_list_when_no_actions(self, loaded_db, app_ctx):
        agreement = ContractAgreement(
            name="Award History Empty Test",
            agreement_type=AgreementType.CONTRACT,
        )
        loaded_db.add(agreement)
        loaded_db.commit()

        try:
            service = AgreementAwardHistoryService(loaded_db)
            assert service.get_award_history(agreement.id) == []
        finally:
            loaded_db.delete(agreement)
            loaded_db.commit()

    def test_raises_not_found_for_missing_agreement(self, loaded_db, app_ctx):
        service = AgreementAwardHistoryService(loaded_db)
        with pytest.raises(ResourceNotFoundError):
            service.get_award_history(9999999)

    def test_raises_validation_error_for_grant(self, loaded_db, app_ctx):
        """A non-Contract/AA agreement is rejected before any .po_number access."""
        agreement = GrantAgreement(
            name="Award History Grant Test",
            agreement_type=AgreementType.GRANT,
        )
        loaded_db.add(agreement)
        loaded_db.commit()

        try:
            service = AgreementAwardHistoryService(loaded_db)
            with pytest.raises(ValidationError):
                service.get_award_history(agreement.id)
        finally:
            loaded_db.delete(agreement)
            loaded_db.commit()


class TestDeObligationTotals:
    """OPS-6489 follow-up: ``original_obligated_amount`` / ``total_de_obligated_to_date`` on a
    mod's own record (AC27), summed across its ``DE_OBLIGATION`` edits -- see
    ``_de_obligation_totals_by_mod`` on ``agreement_award_history.py``. These two fields are the
    only de-obligation-specific addition on top of OPS-6513's generic mod-tracking: everything
    else about when/how a mod's record appears is already covered by
    ``TestAgreementAwardHistoryService``."""

    @staticmethod
    def _contract_mod_in_procurement(loaded_db, name, mod_type=ModType.DE_OBLIGATION):
        """An agreement with a contract mod the Division Director approved, in procurement,
        same shape as ``TestAgreementAwardHistoryService._contract_mod_in_procurement`` but
        without needing the award-step fixture plumbing this suite doesn't use."""
        agreement = ContractAgreement(name=name, agreement_type=AgreementType.CONTRACT)
        loaded_db.add(agreement)
        loaded_db.flush()
        mod = AgreementMod(agreement_id=agreement.id, mod_type=mod_type, mod_date=date(2026, 3, 1))
        loaded_db.add(mod)
        loaded_db.flush()
        action = ProcurementAction(
            agreement_id=agreement.id,
            agreement_mod_id=mod.id,
            award_type=AwardType.MODIFICATION,
            status=ProcurementActionStatus.PLANNED,
        )
        loaded_db.add(action)
        loaded_db.flush()
        make_awarded_tracker(
            loaded_db,
            agreement.id,
            action.id,
            tracker_status=ProcurementTrackerStatus.ACTIVE,
            award_step_status=ProcurementTrackerStepStatus.PENDING,
            award_approval_status=None,
        )
        return agreement, mod

    @staticmethod
    def _de_obligation_edit(agreement, mod, *, delta, original_snapshot, de_obligated_snapshot, budget_line_item_id):
        return ContractModificationEdit(
            agreement_id=agreement.id,
            agreement_mod_id=mod.id,
            modification_type=ModificationEditType.DE_OBLIGATION,
            field="amount",
            old_value=float(original_snapshot),
            new_value=float(delta),
            budget_line_item_id=budget_line_item_id,
            budget_line_original_obligated_amount=original_snapshot,
            budget_line_total_de_obligated_to_date=de_obligated_snapshot,
        )

    def test_populates_on_a_pure_de_obligation_mods_own_record(self, loaded_db, app_ctx):
        agreement, mod = self._contract_mod_in_procurement(loaded_db, "De-obligation Totals Test")
        loaded_db.add(
            self._de_obligation_edit(
                agreement,
                mod,
                delta=20000.0,
                original_snapshot=Decimal("500000.00"),
                de_obligated_snapshot=Decimal("100000.00"),
                budget_line_item_id=9001,
            )
        )
        loaded_db.commit()

        try:
            (record,) = AgreementAwardHistoryService(loaded_db).get_award_history(agreement.id)
            assert record["original_obligated_amount"] == Decimal("500000.00")
            assert record["total_de_obligated_to_date"] == Decimal("120000.00")
        finally:
            cleanup_award_history(loaded_db, agreement)

    def test_falls_back_to_old_value_on_a_lines_first_ever_de_obligation(self, loaded_db, app_ctx):
        """A line's first-ever de-obligation has ``budget_line_original_obligated_amount`` NULL --
        the hybrid property it's snapshotted from (``BudgetLineItem.original_obligated_amount``)
        only returns a value once the line has something de-obligated. The fallback must be the
        edit's own ``old_value`` (the line's amount right before this delta), not a bare
        ``Decimal("0")`` (a Copilot-suggested gap)."""
        agreement, mod = self._contract_mod_in_procurement(loaded_db, "De-obligation Totals First-Ever Test")
        loaded_db.add(
            ContractModificationEdit(
                agreement_id=agreement.id,
                agreement_mod_id=mod.id,
                modification_type=ModificationEditType.DE_OBLIGATION,
                field="amount",
                old_value=500000.0,
                new_value=20000.0,
                budget_line_item_id=9001,
                budget_line_original_obligated_amount=None,
                budget_line_total_de_obligated_to_date=Decimal("0.00"),
            )
        )
        loaded_db.commit()

        try:
            (record,) = AgreementAwardHistoryService(loaded_db).get_award_history(agreement.id)
            assert record["original_obligated_amount"] == Decimal("500000.00")
            assert record["total_de_obligated_to_date"] == Decimal("20000.00")
        finally:
            cleanup_award_history(loaded_db, agreement)

    def test_sums_across_a_mods_bundled_de_obligation_edits(self, loaded_db, app_ctx):
        agreement, mod = self._contract_mod_in_procurement(loaded_db, "De-obligation Totals Bundled Test")
        loaded_db.add_all(
            [
                self._de_obligation_edit(
                    agreement,
                    mod,
                    delta=20000.0,
                    original_snapshot=Decimal("500000.00"),
                    de_obligated_snapshot=Decimal("100000.00"),
                    budget_line_item_id=9001,
                ),
                self._de_obligation_edit(
                    agreement,
                    mod,
                    delta=5000.0,
                    original_snapshot=Decimal("300000.00"),
                    de_obligated_snapshot=Decimal("0.00"),
                    budget_line_item_id=9002,
                ),
            ]
        )
        loaded_db.commit()

        try:
            (record,) = AgreementAwardHistoryService(loaded_db).get_award_history(agreement.id)
            assert record["original_obligated_amount"] == Decimal("800000.00")
            assert record["total_de_obligated_to_date"] == Decimal("125000.00")
        finally:
            cleanup_award_history(loaded_db, agreement)

    def test_repeated_approvals_on_the_same_line_do_not_double_count(self, loaded_db, app_ctx):
        """Two separate requests both de-obligating the same $500,000 line join the same mod
        while it stays in procurement (OPS-6513). The second approval re-snapshots the line's
        live state -- already reflecting the first approval -- so only the latest edit per line
        should count, not the sum of both (a Copilot-caught regression on OPS-6489)."""
        agreement, mod = self._contract_mod_in_procurement(loaded_db, "De-obligation Totals Repeat Line Test")
        first_edit = self._de_obligation_edit(
            agreement,
            mod,
            delta=100000.0,
            original_snapshot=Decimal("500000.00"),
            de_obligated_snapshot=Decimal("0.00"),
            budget_line_item_id=9001,
        )
        first_edit.requested_on = datetime(2026, 3, 1)
        second_edit = self._de_obligation_edit(
            agreement,
            mod,
            delta=50000.0,
            original_snapshot=Decimal("500000.00"),
            # Live snapshot at this approval already includes the first approval's $100,000.
            de_obligated_snapshot=Decimal("100000.00"),
            budget_line_item_id=9001,
        )
        second_edit.requested_on = datetime(2026, 3, 2)
        loaded_db.add_all([first_edit, second_edit])
        loaded_db.commit()

        try:
            (record,) = AgreementAwardHistoryService(loaded_db).get_award_history(agreement.id)
            assert record["original_obligated_amount"] == Decimal("500000.00")
            assert record["total_de_obligated_to_date"] == Decimal("150000.00")
        finally:
            cleanup_award_history(loaded_db, agreement)

    def test_falls_back_to_the_edits_own_snapshot_when_the_budget_line_was_deleted(self, loaded_db, app_ctx):
        """The edit's own snapshot columns are used regardless of whether the budget line still
        exists -- the edit never joins back to the (possibly-deleted) line to recompute these."""
        agreement, mod = self._contract_mod_in_procurement(loaded_db, "De-obligation Totals Deleted Line Test")
        loaded_db.add(
            self._de_obligation_edit(
                agreement,
                mod,
                delta=20000.0,
                original_snapshot=Decimal("500000.00"),
                de_obligated_snapshot=Decimal("100000.00"),
                budget_line_item_id=999999,  # never created -- the edit must not need it to exist.
            )
        )
        loaded_db.commit()

        try:
            (record,) = AgreementAwardHistoryService(loaded_db).get_award_history(agreement.id)
            assert record["original_obligated_amount"] == Decimal("500000.00")
            assert record["total_de_obligated_to_date"] == Decimal("120000.00")
        finally:
            cleanup_award_history(loaded_db, agreement)

    def test_null_for_a_mod_with_no_de_obligation_edits(self, loaded_db, app_ctx):
        agreement, mod = self._contract_mod_in_procurement(
            loaded_db, "De-obligation Totals Non-De-obligation Mod Test", mod_type=ModType.MODIFIED_LOE
        )
        loaded_db.add(
            ContractModificationEdit(
                agreement_id=agreement.id,
                agreement_mod_id=mod.id,
                modification_type=ModificationEditType.MODIFIED_LOE,
                field="amount",
                old_value=100.0,
                new_value=150.0,
                budget_line_item_id=9001,
            )
        )
        loaded_db.commit()

        try:
            (record,) = AgreementAwardHistoryService(loaded_db).get_award_history(agreement.id)
            assert record["original_obligated_amount"] is None
            assert record["total_de_obligated_to_date"] is None
        finally:
            cleanup_award_history(loaded_db, agreement)

    def test_populates_even_on_a_mod_mixing_de_obligation_with_other_edits(self, loaded_db, app_ctx):
        """A mod bundling a de-obligation edit with another edit type is still fully visible
        (OPS-6513's generic mechanism doesn't exclude it); its de-obligation totals show too --
        unlike the old synthesized-record mechanism, there's no reason to hide AC27's fields just
        because the mod also did something else."""
        agreement, mod = self._contract_mod_in_procurement(
            loaded_db, "De-obligation Totals Mixed Mod Test", mod_type=ModType.MODIFIED_LOE
        )
        loaded_db.add_all(
            [
                self._de_obligation_edit(
                    agreement,
                    mod,
                    delta=20000.0,
                    original_snapshot=Decimal("500000.00"),
                    de_obligated_snapshot=Decimal("100000.00"),
                    budget_line_item_id=9001,
                ),
                ContractModificationEdit(
                    agreement_id=agreement.id,
                    agreement_mod_id=mod.id,
                    modification_type=ModificationEditType.MODIFIED_LOE,
                    field="amount",
                    old_value=100.0,
                    new_value=150.0,
                    budget_line_item_id=9002,
                ),
            ]
        )
        loaded_db.commit()

        try:
            (record,) = AgreementAwardHistoryService(loaded_db).get_award_history(agreement.id)
            assert record["original_obligated_amount"] == Decimal("500000.00")
            assert record["total_de_obligated_to_date"] == Decimal("120000.00")
        finally:
            cleanup_award_history(loaded_db, agreement)
