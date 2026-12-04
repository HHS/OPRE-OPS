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
    ContractModificationRequest,
    GrantAgreement,
    ModType,
    ProcurementAction,
    ProcurementActionStatus,
    ProcurementTracker,
    ProcurementTrackerStatus,
    ProcurementTrackerStepStatus,
    Vendor,
    VendorType,
)
from ops_api.ops.services.agreement_award_history import (
    AgreementAwardHistoryService,
    build_fiscal_year_label,
    get_latest_approved_tracker,
)
from ops_api.ops.services.ops_service import ResourceNotFoundError, ValidationError
from ops_api.tests.utils import (
    SYSTEM_OWNER_USER_ID,
    cleanup_award_history,
    cleanup_de_obligation_agreement,
    make_awarded_tracker,
    make_contract_agreement,
    make_contract_bli,
    review_contract_modification,
    submit_contract_modification,
    submit_de_obligation,
)


@pytest.fixture()
def modified_loe_enabled(app):
    """Turn ENABLE_MODIFIED_LOE_EDITS ON for the duration of a test."""
    original = app.config.get("ENABLE_MODIFIED_LOE_EDITS", False)
    app.config["ENABLE_MODIFIED_LOE_EDITS"] = True
    yield
    app.config["ENABLE_MODIFIED_LOE_EDITS"] = original


class TestBuildFiscalYearLabel:
    def test_initial_award_label(self):
        assert build_fiscal_year_label(date(2024, 6, 26), False, None) == "FY 2024 Award"

    def test_award_uses_federal_fiscal_year(self):
        # Oct 1 rolls into the next fiscal year.
        assert build_fiscal_year_label(date(2024, 10, 1), False, None) == "FY 2025 Award"

    def test_modification_label_uses_mod_number_verbatim(self):
        assert build_fiscal_year_label(date(2025, 1, 15), True, "Mod 1") == "FY 2025 Mod 1"

    def test_modification_without_number(self):
        assert build_fiscal_year_label(date(2025, 1, 15), True, None) == "FY 2025 Mod"

    def test_missing_date_drops_fy_prefix(self):
        assert build_fiscal_year_label(None, False, None) == "Award"
        assert build_fiscal_year_label(None, True, "Mod 2") == "Mod 2"


class TestAgreementAwardHistoryService:
    def test_returns_ordered_award_then_mod(self, loaded_db, app_ctx, awarded_contract):
        service = AgreementAwardHistoryService(loaded_db)
        records = service.get_award_history(awarded_contract["agreement"].id)

        assert len(records) == 2
        # Oldest-first: initial award, then modification.
        assert records[0]["fiscal_year_label"] == "FY 2024 Award"
        assert records[0]["modification_number"] == "Base"
        assert records[0]["is_modification"] is False
        assert records[1]["fiscal_year_label"] == "FY 2025 Mod 1"
        assert records[1]["modification_number"] == "Mod 1"
        assert records[1]["is_modification"] is True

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
            assert record["fiscal_year_label"] == "FY 2025 Mod 1"
        finally:
            cleanup_award_history(loaded_db, agreement)

    def test_field_mapping_for_initial_award(self, loaded_db, app_ctx, awarded_contract):
        service = AgreementAwardHistoryService(loaded_db)
        record = service.get_award_history(awarded_contract["agreement"].id)[0]

        assert record["award_date"] == date(2024, 6, 26)
        assert record["award_amount"] == Decimal("1000000.00")
        assert record["contract_total"] == Decimal("5000000.00")
        # Non-de-obligation records mirror contract_total here (OPS-6489 follow-up).
        assert record["obligated_to_date"] == record["contract_total"]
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
            # The header keeps the prose cycle label from AgreementMod.number.
            assert modification["fiscal_year_label"] == "FY 2025 Mod 1"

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
            assert [r["fiscal_year_label"] for r in records] == ["FY 2024 Mod 1", "Award"]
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
            assert [r["fiscal_year_label"] for r in records] == ["FY 2024 Award", "FY 2024 Mod 1"]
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


class TestPendingDeObligationRecords:
    """OPS-6489 follow-up: a synthesized "Pending" record for an approved de-obligation
    modification whose ``AgreementMod`` hasn't (yet) been picked up by a real
    ``ProcurementAction`` -- see the module docstring on ``agreement_award_history.py``."""

    def test_approved_de_obligation_produces_a_pending_record(
        self,
        modified_loe_enabled,
        basic_user_auth_client,
        division_director_auth_client,
        loaded_db,
        test_can,
        test_project,
        app_ctx,
    ):
        agreement = make_contract_agreement(loaded_db, test_project, awarded=True, name_suffix="PD1")
        bli, sc = make_contract_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
        try:
            assert submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
            mod_request_id = submit_contract_modification(basic_user_auth_client, agreement.id).json["id"]
            response = review_contract_modification(division_director_auth_client, mod_request_id, "APPROVE")
            assert response.status_code == 200, response.json

            service = AgreementAwardHistoryService(loaded_db)
            records = service.get_award_history(agreement.id)
            assert len(records) == 1
            record = records[0]
            assert record["fiscal_year_label"] == "Pending"
            # The record's own state is "Pending" (the accordion title); "Modification Date" /
            # "Modification Amount" / "Modification #" describe the formal award via the
            # Procurement Tracker, which de-obligation doesn't go through yet -- TBD, not a
            # stand-in from the approval itself.
            assert record["modification_number"] is None
            assert record["award_date"] is None
            assert record["award_amount"] is None
            assert record["is_modification"] is True
            assert record["original_obligated_amount"] == Decimal("500000.00")
            assert record["total_de_obligated_to_date"] == Decimal("100000.00")
            assert record["obligated_to_date"] == Decimal("400000.00")
            assert record["contract_total"] == agreement.agreement_total
            assert record["requisition_number"] is None
            assert record["requisition_approval_date"] is None
            assert record["vendor_name"] is None
            assert record["purchase_order_number"] is None
            assert record["task_order_number"] is None
        finally:
            cleanup_de_obligation_agreement(loaded_db, agreement.id, bli.id, sc)

    def test_pending_record_sums_amounts_across_bundled_budget_lines(
        self,
        modified_loe_enabled,
        basic_user_auth_client,
        division_director_auth_client,
        loaded_db,
        test_can,
        test_project,
        app_ctx,
    ):
        agreement = make_contract_agreement(loaded_db, test_project, awarded=True, name_suffix="PD2")
        bli_one, sc = make_contract_bli(
            loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED, amount=500000.00
        )
        bli_two, _ = make_contract_bli(
            loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED, amount=300000.00, sc_number=2
        )
        try:
            assert submit_de_obligation(basic_user_auth_client, bli_one.id, 100000.00).status_code == 200
            assert submit_de_obligation(basic_user_auth_client, bli_two.id, 50000.00).status_code == 200
            mod_request_id = submit_contract_modification(basic_user_auth_client, agreement.id).json["id"]
            response = review_contract_modification(division_director_auth_client, mod_request_id, "APPROVE")
            assert response.status_code == 200, response.json

            service = AgreementAwardHistoryService(loaded_db)
            records = service.get_award_history(agreement.id)
            assert len(records) == 1
            record = records[0]
            assert record["award_amount"] is None
            assert record["original_obligated_amount"] == Decimal("800000.00")
            assert record["total_de_obligated_to_date"] == Decimal("150000.00")
            assert record["obligated_to_date"] == Decimal("650000.00")
        finally:
            # Deletes every budget line/services component under the agreement, including
            # bli_two's -- bli_id is unused by the helper, kept only for its signature.
            cleanup_de_obligation_agreement(loaded_db, agreement.id, bli_one.id, sc)

    def test_pending_record_falls_back_to_edit_snapshot_when_budget_line_was_deleted(
        self,
        modified_loe_enabled,
        basic_user_auth_client,
        division_director_auth_client,
        loaded_db,
        test_can,
        test_project,
        app_ctx,
    ):
        """The budget line being deleted after approval doesn't crash the Pending record --
        it falls back to the submit-time snapshot on the edit itself, same reasoning as
        ``_de_obligations_applied`` (``contract_modification_edits.py``)."""
        agreement = make_contract_agreement(loaded_db, test_project, awarded=True, name_suffix="PD3")
        bli, sc = make_contract_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
        try:
            assert submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
            mod_request_id = submit_contract_modification(basic_user_auth_client, agreement.id).json["id"]
            response = review_contract_modification(division_director_auth_client, mod_request_id, "APPROVE")
            assert response.status_code == 200, response.json

            loaded_db.expire_all()
            bli_row = loaded_db.get(ContractBudgetLineItem, bli.id)
            loaded_db.delete(bli_row)
            loaded_db.commit()

            service = AgreementAwardHistoryService(loaded_db)
            records = service.get_award_history(agreement.id)
            assert len(records) == 1
            record = records[0]
            assert record["award_amount"] is None
            assert record["original_obligated_amount"] == Decimal("500000.00")
            assert record["total_de_obligated_to_date"] == Decimal("100000.00")
            assert record["obligated_to_date"] == Decimal("400000.00")
        finally:
            cleanup_de_obligation_agreement(loaded_db, agreement.id, bli.id, sc)

    def test_a_second_approval_does_not_retroactively_change_the_first_pending_record(
        self,
        modified_loe_enabled,
        basic_user_auth_client,
        division_director_auth_client,
        loaded_db,
        test_can,
        test_project,
        app_ctx,
    ):
        """Regression (PR 6617 review): each Pending record must reflect its own
        as-of-approval snapshot, not the budget line's current (live) cumulative state --
        otherwise a later approval on the same line retroactively changes an earlier,
        already-decided record's own total. Also covers the line being deleted afterward: a
        second approval leaves a non-null ``budget_line_total_de_obligated_to_date`` snapshot
        on its edit, which used to be added to the (JSONB, so plain float) ``new_value`` as a
        bare ``Decimal + float`` and raised ``TypeError``."""
        agreement = make_contract_agreement(loaded_db, test_project, awarded=True, name_suffix="PD8")
        bli, sc = make_contract_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
        try:
            assert submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
            first_mod_id = submit_contract_modification(basic_user_auth_client, agreement.id).json["id"]
            assert (
                review_contract_modification(division_director_auth_client, first_mod_id, "APPROVE").status_code == 200
            )

            service = AgreementAwardHistoryService(loaded_db)
            first_only = service.get_award_history(agreement.id)
            assert len(first_only) == 1
            assert first_only[0]["total_de_obligated_to_date"] == Decimal("100000.00")
            assert first_only[0]["obligated_to_date"] == Decimal("400000.00")
            assert first_only[0]["contract_total"] == Decimal("400000.00")

            assert submit_de_obligation(basic_user_auth_client, bli.id, 50000.00).status_code == 200
            second_mod_id = submit_contract_modification(basic_user_auth_client, agreement.id).json["id"]
            assert (
                review_contract_modification(division_director_auth_client, second_mod_id, "APPROVE").status_code == 200
            )

            records = service.get_award_history(agreement.id)
            assert len(records) == 2
            first, second = records
            # The first request's own record is unchanged by the second approval -- including
            # its contract_total, which used to come from the live (so now $350,000) total.
            # award_amount/award_date are always None -- see the service's own docstring.
            assert first["award_amount"] is None
            assert first["original_obligated_amount"] == Decimal("500000.00")
            assert first["total_de_obligated_to_date"] == Decimal("100000.00")
            assert first["obligated_to_date"] == Decimal("400000.00")
            assert first["contract_total"] == Decimal("400000.00")
            # The second request's record reflects the cumulative total as of its own approval.
            assert second["award_amount"] is None
            assert second["original_obligated_amount"] == Decimal("500000.00")
            assert second["total_de_obligated_to_date"] == Decimal("150000.00")
            assert second["obligated_to_date"] == Decimal("350000.00")
            assert second["contract_total"] == Decimal("350000.00")

            # Deleting the line afterward must not crash, and must leave both records as-is.
            loaded_db.expire_all()
            bli_row = loaded_db.get(ContractBudgetLineItem, bli.id)
            loaded_db.delete(bli_row)
            loaded_db.commit()

            records_after_delete = service.get_award_history(agreement.id)
            assert len(records_after_delete) == 2
            assert records_after_delete[0]["total_de_obligated_to_date"] == Decimal("100000.00")
            assert records_after_delete[0]["contract_total"] == Decimal("400000.00")
            assert records_after_delete[1]["total_de_obligated_to_date"] == Decimal("150000.00")
            assert records_after_delete[1]["contract_total"] == Decimal("350000.00")
        finally:
            cleanup_de_obligation_agreement(loaded_db, agreement.id, bli.id, sc)

    def test_pending_record_contract_total_unaffected_by_a_later_pending_request(
        self,
        modified_loe_enabled,
        basic_user_auth_client,
        division_director_auth_client,
        loaded_db,
        test_can,
        test_project,
        app_ctx,
    ):
        """Regression (PR 6617 review): ``contract_total`` must not come from the live,
        pending-netted ``Agreement.agreement_total`` -- merely submitting (not approving) a
        second de-obligation request nets it immediately (``BudgetLineItem.net_amount``),
        which would retroactively change the first, already-decided record's own total before
        the second request is even reviewed."""
        agreement = make_contract_agreement(loaded_db, test_project, awarded=True, name_suffix="PD9")
        bli_one, sc = make_contract_bli(
            loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED, amount=500000.00
        )
        bli_two, _ = make_contract_bli(
            loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED, amount=300000.00, sc_number=2
        )
        try:
            assert submit_de_obligation(basic_user_auth_client, bli_one.id, 100000.00).status_code == 200
            first_mod_id = submit_contract_modification(basic_user_auth_client, agreement.id).json["id"]
            assert (
                review_contract_modification(division_director_auth_client, first_mod_id, "APPROVE").status_code == 200
            )

            service = AgreementAwardHistoryService(loaded_db)
            before = service.get_award_history(agreement.id)
            assert len(before) == 1
            contract_total_before = before[0]["contract_total"]
            assert contract_total_before == Decimal("700000.00")  # 400,000 + 300,000

            # Merely submitting (not approving) a second de-obligation on the other line nets
            # the agreement's live total immediately.
            assert submit_de_obligation(basic_user_auth_client, bli_two.id, 50000.00).status_code == 200

            after = service.get_award_history(agreement.id)
            assert len(after) == 1
            assert after[0]["contract_total"] == contract_total_before
        finally:
            cleanup_de_obligation_agreement(loaded_db, agreement.id, bli_one.id, sc)

    def test_pending_record_requisition_unaffected_by_a_later_tracker(
        self,
        modified_loe_enabled,
        basic_user_auth_client,
        division_director_auth_client,
        loaded_db,
        test_can,
        test_project,
        app_ctx,
    ):
        """Regression (OPS-6489 follow-up review): the Pending record's Requisition # /
        Requisition Approval Date is snapshotted onto the request at approval time
        (ContractModificationRequestService._approve()), not recomputed at render time --
        otherwise an unrelated, LATER real modification (dated after this de-obligation was
        already approved) would silently flip an already-decided record's requisition info."""
        agreement = make_contract_agreement(loaded_db, test_project, awarded=False, name_suffix="PD10")
        initial_action = ProcurementAction(
            agreement_id=agreement.id,
            award_type=AwardType.NEW_AWARD,
            status=ProcurementActionStatus.AWARDED,
            date_awarded_obligated=date(2020, 1, 1),
            agreement_total=Decimal("800000.00"),
        )
        loaded_db.add(initial_action)
        loaded_db.flush()
        make_awarded_tracker(
            loaded_db,
            agreement.id,
            initial_action.id,
            requisition_number="REQ-001",
            requisition_approved_date=date(2020, 1, 1),
        )
        loaded_db.commit()

        bli, sc = make_contract_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
        try:
            assert submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
            mod_request_id = submit_contract_modification(basic_user_auth_client, agreement.id).json["id"]
            assert (
                review_contract_modification(division_director_auth_client, mod_request_id, "APPROVE").status_code
                == 200
            )

            service = AgreementAwardHistoryService(loaded_db)
            before = service.get_award_history(agreement.id)
            pending_before = next(record for record in before if record["fiscal_year_label"] == "Pending")
            assert pending_before["requisition_number"] == "REQ-001"
            assert pending_before["requisition_approval_date"] == date(2020, 1, 1)

            # An unrelated real modification, approved well after the de-obligation above was
            # already decided, with its own (different) requisition.
            later_action = ProcurementAction(
                agreement_id=agreement.id,
                award_type=AwardType.NEW_AWARD,
                status=ProcurementActionStatus.AWARDED,
                date_awarded_obligated=date(2030, 1, 1),
                agreement_total=Decimal("900000.00"),
            )
            loaded_db.add(later_action)
            loaded_db.flush()
            make_awarded_tracker(
                loaded_db,
                agreement.id,
                later_action.id,
                requisition_number="REQ-002",
                requisition_approved_date=date(2030, 1, 1),
            )
            loaded_db.commit()

            after = service.get_award_history(agreement.id)
            pending_after = next(record for record in after if record["fiscal_year_label"] == "Pending")
            assert pending_after["requisition_number"] == "REQ-001"
            assert pending_after["requisition_approval_date"] == date(2020, 1, 1)
        finally:
            loaded_db.rollback()
            # Trackers must go before cleanup_de_obligation_agreement's raw DELETE on
            # procurement_action -- their FK to that table has no ON DELETE cascade.
            for tracker in loaded_db.scalars(
                select(ProcurementTracker).where(ProcurementTracker.agreement_id == agreement.id)
            ).all():
                loaded_db.delete(tracker)
            loaded_db.commit()
            cleanup_de_obligation_agreement(loaded_db, agreement.id, bli.id, sc)

    def test_pending_record_requisition_snapshot_unaffected_by_a_same_day_later_tracker(
        self,
        modified_loe_enabled,
        basic_user_auth_client,
        division_director_auth_client,
        loaded_db,
        test_can,
        test_project,
        app_ctx,
    ):
        """Regression (OPS-6489 follow-up review): a read-time filter comparing
        ``award_approval_responded_date`` (a bare date, no time-of-day) against the
        de-obligation's own decision date can't tell apart two trackers approved on the SAME
        calendar day -- a tracker the Budget Team approves later that same day could still
        wrongly look "already approved as of" the de-obligation's decision. Snapshotting the
        requisition fields onto the request at the exact moment of approval
        (ContractModificationRequestService._approve()) sidesteps this entirely: nothing
        approved after that instant exists yet, same-day or not."""
        agreement = make_contract_agreement(loaded_db, test_project, awarded=False, name_suffix="PD11")
        initial_action = ProcurementAction(
            agreement_id=agreement.id,
            award_type=AwardType.NEW_AWARD,
            status=ProcurementActionStatus.AWARDED,
            date_awarded_obligated=date(2020, 1, 1),
            agreement_total=Decimal("800000.00"),
        )
        loaded_db.add(initial_action)
        loaded_db.flush()
        make_awarded_tracker(
            loaded_db,
            agreement.id,
            initial_action.id,
            requisition_number="REQ-001",
            requisition_approved_date=date(2020, 1, 1),
        )
        loaded_db.commit()

        bli, sc = make_contract_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
        try:
            assert submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
            mod_request_id = submit_contract_modification(basic_user_auth_client, agreement.id).json["id"]
            assert (
                review_contract_modification(division_director_auth_client, mod_request_id, "APPROVE").status_code
                == 200
            )

            # Snapshotted immediately above; confirm it on the request itself, not just via the
            # service, before anything else touches the agreement.
            request = loaded_db.get(ContractModificationRequest, mod_request_id)
            assert request.requisition_number_at_approval == "REQ-001"
            assert request.requisition_approval_date_at_approval == date(2020, 1, 1)

            # Later the SAME day, the Budget Team approves an unrelated real modification with
            # its own (different) requisition -- both approved "today", indistinguishable by
            # date alone.
            later_action = ProcurementAction(
                agreement_id=agreement.id,
                award_type=AwardType.NEW_AWARD,
                status=ProcurementActionStatus.AWARDED,
                date_awarded_obligated=date(2026, 5, 1),
                agreement_total=Decimal("900000.00"),
            )
            loaded_db.add(later_action)
            loaded_db.flush()
            make_awarded_tracker(
                loaded_db,
                agreement.id,
                later_action.id,
                requisition_number="REQ-002",
                requisition_approved_date=date(2026, 6, 15),
                award_approval_responded_date=date.today(),
            )
            loaded_db.commit()

            service = AgreementAwardHistoryService(loaded_db)
            records = service.get_award_history(agreement.id)
            pending = next(record for record in records if record["fiscal_year_label"] == "Pending")
            assert pending["requisition_number"] == "REQ-001"
            assert pending["requisition_approval_date"] == date(2020, 1, 1)
        finally:
            loaded_db.rollback()
            # Trackers must go before cleanup_de_obligation_agreement's raw DELETE on
            # procurement_action -- their FK to that table has no ON DELETE cascade.
            for tracker in loaded_db.scalars(
                select(ProcurementTracker).where(ProcurementTracker.agreement_id == agreement.id)
            ).all():
                loaded_db.delete(tracker)
            loaded_db.commit()
            cleanup_de_obligation_agreement(loaded_db, agreement.id, bli.id, sc)

    def test_pending_record_requisition_stays_tbd_when_no_tracker_existed_at_approval(
        self,
        modified_loe_enabled,
        basic_user_auth_client,
        division_director_auth_client,
        loaded_db,
        test_can,
        test_project,
        app_ctx,
    ):
        """Regression (OPS-6489 follow-up review): approving a de-obligation while the
        agreement has no approved tracker at all is a real, final result (both requisition
        fields null) -- not the same thing as "approved before the snapshot columns existed".
        A later, unrelated tracker getting approved afterward must not retroactively give this
        already-decided record a requisition it never had at the time."""
        agreement = make_contract_agreement(loaded_db, test_project, awarded=True, name_suffix="PD12")
        bli, sc = make_contract_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
        try:
            assert submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
            mod_request_id = submit_contract_modification(basic_user_auth_client, agreement.id).json["id"]
            assert (
                review_contract_modification(division_director_auth_client, mod_request_id, "APPROVE").status_code
                == 200
            )

            request = loaded_db.get(ContractModificationRequest, mod_request_id)
            assert request.requisition_snapshot_captured is True
            assert request.requisition_number_at_approval is None
            assert request.requisition_approval_date_at_approval is None

            # An unrelated real modification, approved afterward, with its own requisition --
            # the agreement now has an approved tracker it never had at the de-obligation's own
            # approval time.
            later_action = ProcurementAction(
                agreement_id=agreement.id,
                award_type=AwardType.NEW_AWARD,
                status=ProcurementActionStatus.AWARDED,
                date_awarded_obligated=date(2030, 1, 1),
                agreement_total=Decimal("900000.00"),
            )
            loaded_db.add(later_action)
            loaded_db.flush()
            make_awarded_tracker(
                loaded_db,
                agreement.id,
                later_action.id,
                requisition_number="REQ-002",
                requisition_approved_date=date(2030, 1, 1),
            )
            loaded_db.commit()

            service = AgreementAwardHistoryService(loaded_db)
            records = service.get_award_history(agreement.id)
            pending = next(record for record in records if record["fiscal_year_label"] == "Pending")
            assert pending["requisition_number"] is None
            assert pending["requisition_approval_date"] is None
        finally:
            loaded_db.rollback()
            # Trackers must go before cleanup_de_obligation_agreement's raw DELETE on
            # procurement_action -- their FK to that table has no ON DELETE cascade.
            for tracker in loaded_db.scalars(
                select(ProcurementTracker).where(ProcurementTracker.agreement_id == agreement.id)
            ).all():
                loaded_db.delete(tracker)
            loaded_db.commit()
            cleanup_de_obligation_agreement(loaded_db, agreement.id, bli.id, sc)

    def test_get_latest_approved_tracker_breaks_ties_on_date_deterministically(self, loaded_db, test_project, app_ctx):
        """Regression (OPS-6489 follow-up review): two approved trackers can share the same
        date_awarded_obligated (a bare date) -- without an explicit tie-break, picking the
        "latest" by that date alone is nondeterministic (whichever row the query happens to
        return first), which would make a de-obligation's snapshotted requisition info flaky."""
        agreement = make_contract_agreement(loaded_db, test_project, awarded=False, name_suffix="PD14")
        same_date = date(2026, 1, 1)
        action_a = ProcurementAction(
            agreement_id=agreement.id,
            award_type=AwardType.NEW_AWARD,
            status=ProcurementActionStatus.AWARDED,
            date_awarded_obligated=same_date,
            agreement_total=Decimal("100000.00"),
        )
        loaded_db.add(action_a)
        loaded_db.flush()
        make_awarded_tracker(loaded_db, agreement.id, action_a.id)
        loaded_db.commit()

        action_b = ProcurementAction(
            agreement_id=agreement.id,
            award_type=AwardType.NEW_AWARD,
            status=ProcurementActionStatus.AWARDED,
            date_awarded_obligated=same_date,
            agreement_total=Decimal("200000.00"),
        )
        loaded_db.add(action_b)
        loaded_db.flush()
        assert action_b.id > action_a.id
        make_awarded_tracker(loaded_db, agreement.id, action_b.id)
        loaded_db.commit()

        try:
            tracker = get_latest_approved_tracker(loaded_db, agreement.id)
            assert tracker.procurement_action == action_b.id
        finally:
            loaded_db.rollback()
            for tracker in loaded_db.scalars(
                select(ProcurementTracker).where(ProcurementTracker.agreement_id == agreement.id)
            ).all():
                loaded_db.delete(tracker)
            loaded_db.commit()
            for action in loaded_db.scalars(
                select(ProcurementAction).where(ProcurementAction.agreement_id == agreement.id)
            ).all():
                loaded_db.delete(action)
            loaded_db.commit()
            loaded_db.delete(agreement)
            loaded_db.commit()

    def test_in_review_request_produces_no_pending_record(
        self, modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
    ):
        agreement = make_contract_agreement(loaded_db, test_project, awarded=True, name_suffix="PD4")
        bli, sc = make_contract_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
        try:
            assert submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
            assert submit_contract_modification(basic_user_auth_client, agreement.id).status_code == 201

            service = AgreementAwardHistoryService(loaded_db)
            assert service.get_award_history(agreement.id) == []
        finally:
            cleanup_de_obligation_agreement(loaded_db, agreement.id, bli.id, sc)

    def test_declined_request_produces_no_pending_record(
        self,
        modified_loe_enabled,
        basic_user_auth_client,
        division_director_auth_client,
        loaded_db,
        test_can,
        test_project,
        app_ctx,
    ):
        agreement = make_contract_agreement(loaded_db, test_project, awarded=True, name_suffix="PD5")
        bli, sc = make_contract_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
        try:
            assert submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
            mod_request_id = submit_contract_modification(basic_user_auth_client, agreement.id).json["id"]
            response = review_contract_modification(division_director_auth_client, mod_request_id, "DECLINE")
            assert response.status_code == 200, response.json

            service = AgreementAwardHistoryService(loaded_db)
            assert service.get_award_history(agreement.id) == []
        finally:
            cleanup_de_obligation_agreement(loaded_db, agreement.id, bli.id, sc)

    def test_mixed_request_execute_and_de_obligate_produces_no_pending_record(
        self,
        modified_loe_enabled,
        basic_user_auth_client,
        division_director_auth_client,
        loaded_db,
        test_can,
        test_project,
        app_ctx,
    ):
        """A de-obligation riding along with budget lines to execute classifies as
        ModType.AS_IS, not ModType.DE_OBLIGATION (mod_type()'s own rule) -- no Pending
        record, matching the live app (nothing here is "pending a number")."""
        agreement = make_contract_agreement(loaded_db, test_project, awarded=True, name_suffix="PD6")
        bli, sc = make_contract_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
        planned = ContractBudgetLineItem(
            agreement_id=agreement.id,
            line_description="Planned line to execute",
            amount=50000.00,
            can_id=test_can.id,
            date_needed=date.today(),
            status=BudgetLineItemStatus.PLANNED,
            proc_shop_fee_percentage=0,
            created_by=SYSTEM_OWNER_USER_ID,
            services_component_id=sc.id,
        )
        loaded_db.add(planned)
        loaded_db.commit()
        try:
            assert submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
            submitted = submit_contract_modification(
                basic_user_auth_client, agreement.id, budget_line_item_ids=[planned.id]
            )
            assert submitted.status_code == 201, submitted.json

            response = review_contract_modification(division_director_auth_client, submitted.json["id"], "APPROVE")
            assert response.status_code == 200, response.json

            service = AgreementAwardHistoryService(loaded_db)
            assert service.get_award_history(agreement.id) == []
        finally:
            cleanup_de_obligation_agreement(loaded_db, agreement.id, bli.id, sc)

    def test_pending_record_sorts_by_reviewed_on_relative_to_a_real_award(
        self,
        modified_loe_enabled,
        basic_user_auth_client,
        division_director_auth_client,
        loaded_db,
        test_can,
        test_project,
        app_ctx,
    ):
        """Protects the newest-first display PR #6609 relies on: the Pending record's own
        sort key (``reviewed_on``) must interleave correctly with a real cycle's
        ``date_awarded_obligated``, not just always sort last."""
        agreement = make_contract_agreement(loaded_db, test_project, awarded=False, name_suffix="PD7")
        action = ProcurementAction(
            agreement_id=agreement.id,
            award_type=AwardType.NEW_AWARD,
            status=ProcurementActionStatus.AWARDED,
            date_awarded_obligated=date(2024, 6, 26),
            agreement_total=Decimal("3000000.00"),
        )
        loaded_db.add(action)
        loaded_db.flush()
        make_awarded_tracker(loaded_db, agreement.id, action.id)
        loaded_db.commit()

        bli, sc = make_contract_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
        try:
            assert submit_de_obligation(basic_user_auth_client, bli.id, 100000.00).status_code == 200
            mod_request_id = submit_contract_modification(basic_user_auth_client, agreement.id).json["id"]
            response = review_contract_modification(division_director_auth_client, mod_request_id, "APPROVE")
            assert response.status_code == 200, response.json

            # Pin the Pending record's own sort key earlier than the real award.
            request = loaded_db.get(ContractModificationRequest, mod_request_id)
            request.reviewed_on = datetime(2024, 1, 1)
            loaded_db.commit()

            service = AgreementAwardHistoryService(loaded_db)
            records = service.get_award_history(agreement.id)
            assert len(records) == 2
            assert records[0]["fiscal_year_label"] == "Pending"
            assert records[1]["fiscal_year_label"] == "FY 2024 Award"

            # Now pin it after the real award instead -- it must flip to last.
            request.reviewed_on = datetime(2024, 12, 1)
            loaded_db.commit()

            records = service.get_award_history(agreement.id)
            assert records[0]["fiscal_year_label"] == "FY 2024 Award"
            assert records[1]["fiscal_year_label"] == "Pending"
        finally:
            loaded_db.rollback()
            # The tracker must go before cleanup_de_obligation_agreement's raw DELETE on
            # procurement_action -- its FK to that table has no ON DELETE cascade.
            for tracker in loaded_db.scalars(
                select(ProcurementTracker).where(ProcurementTracker.agreement_id == agreement.id)
            ).all():
                loaded_db.delete(tracker)
            loaded_db.commit()
            cleanup_de_obligation_agreement(loaded_db, agreement.id, bli.id, sc)

    def test_two_pending_records_approved_the_same_day_sort_by_reviewed_on_not_db_order(
        self,
        modified_loe_enabled,
        basic_user_auth_client,
        division_director_auth_client,
        loaded_db,
        test_can,
        test_project,
        app_ctx,
    ):
        """Regression (PR 6617 review): two Pending records approved the same calendar day
        tie on the final sort's truncated date, so their relative order depends entirely on
        the order the query itself returns them in -- which, with no ORDER BY, Postgres does
        not guarantee. Pins both requests' reviewed_on to the SAME day but with the one
        inserted SECOND given the EARLIER clock time, so only an explicit ORDER BY (not
        insertion order, which would get this backwards) produces the correct result."""
        agreement = make_contract_agreement(loaded_db, test_project, awarded=True, name_suffix="PD10")
        bli_one, sc = make_contract_bli(
            loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED, amount=500000.00
        )
        bli_two, _ = make_contract_bli(
            loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED, amount=300000.00, sc_number=2
        )
        try:
            assert submit_de_obligation(basic_user_auth_client, bli_one.id, 100000.00).status_code == 200
            first_mod_id = submit_contract_modification(basic_user_auth_client, agreement.id).json["id"]
            assert (
                review_contract_modification(division_director_auth_client, first_mod_id, "APPROVE").status_code == 200
            )

            assert submit_de_obligation(basic_user_auth_client, bli_two.id, 50000.00).status_code == 200
            second_mod_id = submit_contract_modification(basic_user_auth_client, agreement.id).json["id"]
            assert (
                review_contract_modification(division_director_auth_client, second_mod_id, "APPROVE").status_code == 200
            )

            # Same calendar day for both, but the request approved SECOND (inserted later,
            # so it would come back first/last from an unordered scan either way by sheer
            # chance) gets the EARLIER clock time -- it must still sort first.
            loaded_db.expire_all()
            first_request = loaded_db.get(ContractModificationRequest, first_mod_id)
            second_request = loaded_db.get(ContractModificationRequest, second_mod_id)
            first_request.reviewed_on = datetime(2026, 6, 15, 16, 0, 0)
            second_request.reviewed_on = datetime(2026, 6, 15, 9, 0, 0)
            loaded_db.commit()

            service = AgreementAwardHistoryService(loaded_db)
            records = service.get_award_history(agreement.id)
            assert len(records) == 2
            # second_mod_id's record (bli_two, $50,000 de-obligated) sorts before
            # first_mod_id's (bli_one, $100,000 de-obligated) because 09:00 < 16:00,
            # regardless of which was approved/inserted first.
            assert records[0]["award_amount"] is None  # Modification Amount is always TBD
            assert records[0]["total_de_obligated_to_date"] == Decimal("50000.00")
            assert records[1]["total_de_obligated_to_date"] == Decimal("100000.00")
        finally:
            cleanup_de_obligation_agreement(loaded_db, agreement.id, bli_one.id, sc)
