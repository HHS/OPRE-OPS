"""Integration tests for the atomic multi-line de-obligation bundle (OPS-6552).

Kept separate from the generic agreement edit-bundle tests: this endpoint exists precisely
because Obligated lines are never editable through that bundle.
"""

from decimal import Decimal

import pytest
from sqlalchemy import select, text

from models import (
    AgreementHistory,
    AgreementMod,
    BudgetLineItemStatus,
    ContractAgreement,
    ContractBudgetLineItem,
    ContractModificationEdit,
    ContractModificationRequest,
    ModificationEditType,
    ModType,
    OpsDBHistory,
    OpsDBHistoryType,
    OpsEvent,
    OpsEventStatus,
    OpsEventType,
    ProcurementAction,
    ProcurementTrackerStepStatus,
    ServicesComponent,
    User,
)
from models.procurement_tracker import DefaultProcurementTracker, ProcurementTrackerStepType
from ops_api.tests.utils import BASIC_USER_ID
from ops_api.tests.utils import cleanup_de_obligation_agreement as _cleanup
from ops_api.tests.utils import delete_mods_and_procurement_records
from ops_api.tests.utils import make_contract_agreement as _make_agreement
from ops_api.tests.utils import make_contract_bli as _make_bli
from ops_api.tests.utils import review_contract_modification as _review_mod
from ops_api.tests.utils import submit_contract_modification as _submit_mod
from ops_api.tests.utils import submit_de_obligation as _submit_de_obligation
from ops_api.tests.utils import submit_de_obligation_bundle as _submit_bundle


def _get_edit(loaded_db, bli_id):
    return loaded_db.scalars(
        select(ContractModificationEdit).where(
            ContractModificationEdit.budget_line_item_id == bli_id,
            ContractModificationEdit.agreement_mod_id.is_(None),
        )
    ).one_or_none()


def _field_changes(loaded_db, row, field):
    """The ``{old, new}`` changes to ``field`` in ``row``'s UPDATED OpsDBHistory rows, oldest first."""
    return [
        r.changes[field]
        for r in loaded_db.scalars(
            select(OpsDBHistory)
            .where(
                OpsDBHistory.row_key == str(row.id),
                OpsDBHistory.class_name == type(row).__name__,
                OpsDBHistory.event_type == OpsDBHistoryType.UPDATED,
            )
            .order_by(OpsDBHistory.id)
        ).all()
        if field in (r.changes or {})
    ]


def _cleanup_multi(loaded_db, agreement_id, blis, scs):
    """Like ``cleanup_de_obligation_agreement``, but for a fixture with more than one BLI/SC."""
    loaded_db.rollback()
    params = {"id": agreement_id}
    loaded_db.execute(text("DELETE FROM contract_modification_request WHERE agreement_id = :id"), params)
    loaded_db.execute(text("DELETE FROM contract_modification_edit WHERE agreement_id = :id"), params)
    delete_mods_and_procurement_records(loaded_db, agreement_id)
    loaded_db.commit()
    for bli in blis:
        existing = loaded_db.get(ContractBudgetLineItem, bli.id)
        if existing is not None:
            loaded_db.delete(existing)
    loaded_db.commit()
    for sc in scs:
        existing = loaded_db.get(ServicesComponent, sc.id)
        if existing is not None:
            loaded_db.delete(existing)
    loaded_db.commit()
    agreement = loaded_db.get(ContractAgreement, agreement_id)
    if agreement is not None:
        loaded_db.delete(agreement)
        loaded_db.commit()


@pytest.fixture()
def modified_loe_enabled(app):
    """Turn ENABLE_MODIFIED_LOE_EDITS ON for the duration of a test."""
    original = app.config.get("ENABLE_MODIFIED_LOE_EDITS", False)
    app.config["ENABLE_MODIFIED_LOE_EDITS"] = True
    yield
    app.config["ENABLE_MODIFIED_LOE_EDITS"] = original


def test_bundle_applies_every_line_in_one_commit(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="BUNDLE-A")
    bli1, sc1 = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED, sc_number=1)
    bli2, sc2 = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED, sc_number=2)
    try:
        response = _submit_bundle(
            basic_user_auth_client,
            [
                {"id": bli1.id, "requested_amount": 100000.00},
                {"id": bli2.id, "requested_amount": 50000.00},
            ],
        )
        assert response.status_code == 200, response.json
        assert {bli["id"] for bli in response.json} == {bli1.id, bli2.id}

        loaded_db.refresh(bli1)
        loaded_db.refresh(bli2)
        assert bli1.total_de_obligated_amount == Decimal("100000.00")
        assert bli2.total_de_obligated_amount == Decimal("50000.00")
        assert _get_edit(loaded_db, bli1.id) is not None
        assert _get_edit(loaded_db, bli2.id) is not None

        events = loaded_db.scalars(
            select(OpsEvent)
            .where(OpsEvent.event_type == OpsEventType.SUBMIT_DE_OBLIGATION)
            .order_by(OpsEvent.id.desc())
            .limit(2)
        ).all()
        assert {e.event_details["budget_line_item_id"] for e in events} == {bli1.id, bli2.id}
    finally:
        _cleanup_multi(loaded_db, agreement.id, [bli1, bli2], [sc1, sc2])


def test_bundle_rolls_back_every_line_when_one_item_is_rejected(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """All-or-nothing (AC/OPS-6552): a bundle with a valid first line and an invalid second
    line leaves neither applied -- not the partial-save bug this endpoint exists to prevent."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="BUNDLE-B")
    bli1, sc1 = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED, sc_number=1)
    bli2, sc2 = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED, amount=500000.00, sc_number=2)
    try:
        response = _submit_bundle(
            basic_user_auth_client,
            [
                {"id": bli1.id, "requested_amount": 100000.00},
                # Exceeds bli2's obligated amount -- rejected.
                {"id": bli2.id, "requested_amount": 999999.00},
            ],
        )
        assert response.status_code == 400, response.json

        loaded_db.expire_all()
        bli1 = loaded_db.get(ContractBudgetLineItem, bli1.id)
        bli2 = loaded_db.get(ContractBudgetLineItem, bli2.id)
        assert bli1.total_de_obligated_amount == Decimal("0.00")
        assert bli2.total_de_obligated_amount == Decimal("0.00")
        assert _get_edit(loaded_db, bli1.id) is None
        assert _get_edit(loaded_db, bli2.id) is None

        # No per-line audit events -- a rolled-back bundle applies nothing, so there's nothing
        # to attribute to either line individually.
        latest_events = loaded_db.scalars(
            select(OpsEvent)
            .where(OpsEvent.event_type == OpsEventType.SUBMIT_DE_OBLIGATION)
            .order_by(OpsEvent.id.desc())
        ).all()
        assert all(e.event_details.get("budget_line_item_id") not in (bli1.id, bli2.id) for e in latest_events)

        # The rejected attempt itself is still recorded, for accountability (OPS-6552).
        failed_event = latest_events[0]
        assert failed_event.event_status == OpsEventStatus.FAILED
        assert {item["id"] for item in failed_event.event_details["de_obligations"]} == {bli1.id, bli2.id}
    finally:
        _cleanup_multi(loaded_db, agreement.id, [bli1, bli2], [sc1, sc2])


def test_bundle_updates_description_alongside_amount(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="BUNDLE-C")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        response = _submit_bundle(
            basic_user_auth_client,
            [{"id": bli.id, "requested_amount": 100000.00, "line_description": "Bundled de-obligation"}],
        )
        assert response.status_code == 200, response.json

        loaded_db.refresh(bli)
        assert bli.line_description == "Bundled de-obligation"
        assert bli.total_de_obligated_amount == Decimal("100000.00")
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_bundle_unassociated_user_rejected(
    modified_loe_enabled, division_6_director_auth_client, loaded_db, test_can, test_project, app_ctx
):
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="BUNDLE-D")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        response = _submit_bundle(division_6_director_auth_client, [{"id": bli.id, "requested_amount": 100000.00}])
        assert response.status_code == 403, response.json
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_bundle_rejects_empty_list(basic_user_auth_client, app_ctx):
    response = _submit_bundle(basic_user_auth_client, [])
    assert response.status_code == 400, response.json


def test_bundle_writes_agreement_history_per_line(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="BUNDLE-E")
    bli1, sc1 = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED, sc_number=1)
    bli2, sc2 = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED, sc_number=2)
    try:
        response = _submit_bundle(
            basic_user_auth_client,
            [
                {"id": bli1.id, "requested_amount": 100000.00},
                {"id": bli2.id, "requested_amount": 50000.00},
            ],
        )
        assert response.status_code == 200, response.json

        history = loaded_db.scalars(
            select(AgreementHistory)
            .where(AgreementHistory.agreement_id_record == agreement.id)
            .order_by(AgreementHistory.id)
        ).all()
        requested_entries = [h for h in history if h.history_title == "Change to Amount (de-obligate)"]
        assert {h.budget_line_id_record for h in requested_entries} == {bli1.id, bli2.id}
    finally:
        loaded_db.rollback()
        loaded_db.execute(text("DELETE FROM agreement_history WHERE agreement_id_record = :id"), {"id": agreement.id})
        loaded_db.commit()
        _cleanup_multi(loaded_db, agreement.id, [bli1, bli2], [sc1, sc2])


def test_bundle_correction_and_clear_record_history_and_updated_by(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """A correction or a clear inside the bundle must not skip OpsDBHistory/``updated_by`` the
    way the bundle's per-item flush (``submit_de_obligation(commit=False)``) can (OPS-6552
    review, S0): the before_commit history hook only sees columns still dirty at commit, and
    that flush clears them early, unless the line's change is recorded by hand first."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="BUNDLE-F")
    bli1, sc1 = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED, sc_number=1)
    bli2, sc2 = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED, sc_number=2)
    try:
        # First save: bli1 and bli2 each get a pending de-obligation.
        first = _submit_bundle(
            basic_user_auth_client,
            [
                {"id": bli1.id, "requested_amount": 100000.00},
                {"id": bli2.id, "requested_amount": 50000.00},
            ],
        )
        assert first.status_code == 200, first.json

        # Second save, in the same bundle: correct bli1's amount, and clear bli2's entirely.
        second = _submit_bundle(
            basic_user_auth_client,
            [
                {"id": bli1.id, "requested_amount": 120000.00},
                {"id": bli2.id, "requested_amount": None},
            ],
        )
        assert second.status_code == 200, second.json

        loaded_db.expire_all()
        bli1 = loaded_db.get(ContractBudgetLineItem, bli1.id)
        bli2 = loaded_db.get(ContractBudgetLineItem, bli2.id)
        assert bli1.total_de_obligated_amount == Decimal("120000.00")
        assert bli2.total_de_obligated_amount == Decimal("0.00")
        assert _get_edit(loaded_db, bli1.id) is not None
        assert _get_edit(loaded_db, bli2.id) is None
        assert bli1.updated_by == BASIC_USER_ID
        assert bli2.updated_by == BASIC_USER_ID

        # Both the first save and the second (correction/clear) save must each show up as their
        # own OpsDBHistory UPDATED row for the line's amount -- not just the first save's, which
        # is all the pre-fix code recorded.
        for bli, expected_last_change in (
            (bli1, {"old": 400000.0, "new": 380000.0}),
            (bli2, {"old": 450000.0, "new": 500000.0}),
        ):
            amount_changes = _field_changes(loaded_db, bli, "amount")
            assert len(amount_changes) == 2, amount_changes
            assert amount_changes[-1] == expected_last_change
    finally:
        _cleanup_multi(loaded_db, agreement.id, [bli1, bli2], [sc1, sc2])


def test_bundle_description_change_with_de_obligation_records_history(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """A line_description change saved alongside a de-obligation in the bundle must get its own
    OpsDBHistory UPDATED row. ``line_description`` is set (in ``submit_de_obligation``) after
    ``record_de_obligation_request``'s own flush has already recorded and cleared the line's
    amount/edit history, so the bundle's per-item flush (``commit=False``) would otherwise clear
    the description change too, with nothing recording it first (OPS-6552 review, S0)."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="BUNDLE-DESC")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        response = _submit_bundle(
            basic_user_auth_client,
            [{"id": bli.id, "requested_amount": 100000.00, "line_description": "Updated via bundle"}],
        )
        assert response.status_code == 200, response.json

        loaded_db.expire_all()
        bli = loaded_db.get(ContractBudgetLineItem, bli.id)
        assert bli.line_description == "Updated via bundle"
        assert bli.updated_by == BASIC_USER_ID

        description_changes = _field_changes(loaded_db, bli, "line_description")
        assert description_changes == [{"old": "De-obligation test BLI", "new": "Updated via bundle"}]
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_bundle_de_obligation_that_joins_a_mod_in_procurement_records_history(
    modified_loe_enabled,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
):
    """A bundle de-obligation that joins the agreement's contract mod already in procurement sets
    the new edit's agreement_mod_id after record_de_obligation_request's own flush has already
    recorded and cleared the line's amount/edit history -- the join
    (``_joins_active_contract_mod``) runs after that flush, so the bundle's per-item flush could
    otherwise clear the join's agreement_mod_id change too, with no history row and a stale
    updated_by (OPS-6552 review, S0)."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="BUNDLE-JOIN")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED, sc_number=1)
    other, other_sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED, sc_number=2)
    try:
        # Start a mod with a de-obligation on the first line, then approve it into procurement.
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 10000.00).status_code == 200
        mod_request_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]
        assert _review_mod(division_director_auth_client, mod_request_id, "APPROVE").status_code == 200
        loaded_db.expire_all()
        agreement_mod_id = loaded_db.get(ContractModificationRequest, mod_request_id).agreement_mod_id

        # The other line's first de-obligation, saved through the bundle, joins that same mod.
        response = _submit_bundle(basic_user_auth_client, [{"id": other.id, "requested_amount": 50000.00}])
        assert response.status_code == 200, response.json

        loaded_db.expire_all()
        edit = loaded_db.scalars(
            select(ContractModificationEdit).where(ContractModificationEdit.budget_line_item_id == other.id)
        ).one()
        assert edit.agreement_mod_id == agreement_mod_id
        assert edit.updated_by == BASIC_USER_ID

        mod_id_changes = _field_changes(loaded_db, edit, "agreement_mod_id")
        assert mod_id_changes == [{"old": None, "new": agreement_mod_id}]
    finally:
        _cleanup_multi(loaded_db, agreement.id, [bli, other], [sc, other_sc])


def test_bundle_clear_that_retypes_a_mod_in_procurement_records_history(
    modified_loe_enabled,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
):
    """Clearing the only de-obligation in a De-obligation mod in procurement retypes the mod to
    As-Is in the join, after record_de_obligation_request's own flush. The mod's type change must
    still get one history row and the saving user's updated_by."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="BUNDLE-RETYPE")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 10000.00).status_code == 200
        mod_request_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]
        assert _review_mod(division_director_auth_client, mod_request_id, "APPROVE").status_code == 200
        loaded_db.expire_all()
        mod = loaded_db.get(ContractModificationRequest, mod_request_id).agreement_mod
        assert mod.mod_type == ModType.DE_OBLIGATION

        response = _submit_bundle(basic_user_auth_client, [{"id": bli.id, "requested_amount": None}])
        assert response.status_code == 200, response.json

        loaded_db.expire_all()
        mod = loaded_db.get(AgreementMod, mod.id)
        assert mod.mod_type == ModType.AS_IS
        assert mod.updated_by == BASIC_USER_ID
        mod_type_changes = _field_changes(loaded_db, mod, "mod_type")
        assert mod_type_changes == [{"old": ModType.DE_OBLIGATION.name, "new": ModType.AS_IS.name}]
    finally:
        _cleanup(loaded_db, agreement.id, bli.id, sc)


def test_bundle_join_that_unskips_tracker_steps_records_history(
    modified_loe_enabled,
    basic_user_auth_client,
    division_director_auth_client,
    loaded_db,
    test_can,
    test_project,
    app_ctx,
):
    """A bundle de-obligation whose join sweeps a pending Modified LOE edit into a De-obligation
    mod in procurement retypes the mod to Modified LOE and brings back steps 2-3, after
    record_de_obligation_request's own flush. Each step's change must still get one history row
    and the saving user's updated_by. The pending Modified LOE edit is seeded directly: normal
    saves join the mod as they're made, so none is left pending while a mod is in procurement."""
    agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="BUNDLE-UNSKIP")
    bli, sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED, sc_number=1)
    other, other_sc = _make_bli(loaded_db, agreement, test_can, BudgetLineItemStatus.OBLIGATED, sc_number=2)
    try:
        assert _submit_de_obligation(basic_user_auth_client, bli.id, 10000.00).status_code == 200
        mod_request_id = _submit_mod(basic_user_auth_client, agreement.id).json["id"]
        assert _review_mod(division_director_auth_client, mod_request_id, "APPROVE").status_code == 200
        loaded_db.expire_all()
        mod = loaded_db.get(ContractModificationRequest, mod_request_id).agreement_mod
        assert mod.mod_type == ModType.DE_OBLIGATION
        action = loaded_db.scalars(select(ProcurementAction).where(ProcurementAction.agreement_mod_id == mod.id)).one()
        tracker = loaded_db.scalars(
            select(DefaultProcurementTracker).where(DefaultProcurementTracker.procurement_action == action.id)
        ).one()
        restored_types = {ProcurementTrackerStepType.PRE_SOLICITATION, ProcurementTrackerStepType.SOLICITATION}
        restored = [step for step in tracker.steps if step.step_type in restored_types]
        assert {step.status for step in restored} == {ProcurementTrackerStepStatus.SKIPPED}

        loaded_db.add(
            ContractModificationEdit(
                agreement_id=agreement.id,
                budget_line_item_id=other.id,
                modification_type=ModificationEditType.MODIFIED_LOE,
                field="date_needed",
                old_value="2044-01-01",
                new_value="2044-06-01",
                requested_by_id=BASIC_USER_ID,
            )
        )
        loaded_db.commit()

        response = _submit_bundle(basic_user_auth_client, [{"id": other.id, "requested_amount": 50000.00}])
        assert response.status_code == 200, response.json

        loaded_db.expire_all()
        assert loaded_db.get(AgreementMod, mod.id).mod_type == ModType.MODIFIED_LOE
        for step in restored:
            step = loaded_db.get(type(step), step.id)
            assert step.status == ProcurementTrackerStepStatus.PENDING
            assert step.updated_by == BASIC_USER_ID
            assert _field_changes(loaded_db, step, "status") == [
                {"old": ProcurementTrackerStepStatus.SKIPPED.name, "new": ProcurementTrackerStepStatus.PENDING.name}
            ]
    finally:
        _cleanup_multi(loaded_db, agreement.id, [bli, other], [sc, other_sc])


def test_bundle_rejects_cross_agreement_ownership_mix(
    modified_loe_enabled, basic_user_auth_client, loaded_db, test_can, test_project, app_ctx
):
    """A bundle mixing a line the user owns with one they don't must reject the whole bundle
    (403) and leave the owned line untouched -- not partially apply it before the unowned
    line's check fails (OPS-6552 review, S2)."""
    owned_agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="BUNDLE-OWNED")
    owned_bli, owned_sc = _make_bli(loaded_db, owned_agreement, test_can, BudgetLineItemStatus.OBLIGATED)

    unowned_agreement = _make_agreement(loaded_db, test_project, awarded=True, name_suffix="BUNDLE-UNOWNED")
    unowned_agreement.team_members.remove(loaded_db.get(User, BASIC_USER_ID))
    loaded_db.commit()
    unowned_bli, unowned_sc = _make_bli(loaded_db, unowned_agreement, test_can, BudgetLineItemStatus.OBLIGATED)
    try:
        # Sanity check: the unowned line alone is rejected for this user, independent of the
        # mixed-bundle behavior below -- guards this test against drift in the association rules.
        solo = _submit_bundle(basic_user_auth_client, [{"id": unowned_bli.id, "requested_amount": 100000.00}])
        assert solo.status_code == 403, solo.json

        response = _submit_bundle(
            basic_user_auth_client,
            [
                {"id": owned_bli.id, "requested_amount": 100000.00},
                {"id": unowned_bli.id, "requested_amount": 100000.00},
            ],
        )
        assert response.status_code == 403, response.json

        loaded_db.expire_all()
        owned_bli = loaded_db.get(ContractBudgetLineItem, owned_bli.id)
        assert owned_bli.total_de_obligated_amount == Decimal("0.00")
        assert _get_edit(loaded_db, owned_bli.id) is None
    finally:
        _cleanup_multi(loaded_db, owned_agreement.id, [owned_bli], [owned_sc])
        _cleanup_multi(loaded_db, unowned_agreement.id, [unowned_bli], [unowned_sc])
