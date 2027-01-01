"""Tests for the atomic edit-bundle endpoint: ``PATCH /agreements/<id>/edit-bundle``.

Covers:
- Happy paths for each section of the bundle and combinations.
- Rollback semantics: a single failure leaves no partial writes.
- Authorization passthrough (uses the same agreement-level permission as PATCH).
"""

import pytest
from flask import url_for
from sqlalchemy import func, select

from models import (
    AgreementHistory,
    AgreementReason,
    AgreementType,
    AwardType,
    BudgetLineItem,
    BudgetLineItemStatus,
    ContractAgreement,
    ContractType,
    ProcurementAction,
    ProcurementActionStatus,
    ServiceRequirementType,
    ServicesComponent,
)
from models.budget_line_items import ContractBudgetLineItem


@pytest.fixture()
def bundle_contract(loaded_db, test_admin_user, test_project, app_ctx):
    """A contract agreement plus one SC and one BLI suitable for bundle edit tests.

    Yields the agreement; DB rollback in ``loaded_db`` cleans up.
    """
    contract = ContractAgreement(
        name="Bundle-Test-Contract",
        agreement_type=AgreementType.CONTRACT,
        agreement_reason=AgreementReason.NEW_REQ,
        contract_type=ContractType.FIRM_FIXED_PRICE,
        service_requirement_type=ServiceRequirementType.SEVERABLE,
        project_id=test_project.id,
        project_officer_id=test_admin_user.id,
        created_by=test_admin_user.id,
    )
    loaded_db.add(contract)
    loaded_db.flush()

    sc = ServicesComponent(
        agreement_id=contract.id,
        number=1,
        optional=False,
        description="Initial SC",
    )
    loaded_db.add(sc)
    loaded_db.flush()

    bli = ContractBudgetLineItem(
        agreement_id=contract.id,
        services_component_id=sc.id,
        line_description="Initial BLI",
        amount=100000.00,
        can_id=500,
        status=BudgetLineItemStatus.DRAFT,
        created_by=test_admin_user.id,
    )
    loaded_db.add(bli)
    loaded_db.commit()

    yield contract


@pytest.fixture()
def modified_loe_enabled(app):
    original = app.config.get("ENABLE_MODIFIED_LOE_EDITS", False)
    app.config["ENABLE_MODIFIED_LOE_EDITS"] = True
    yield
    app.config["ENABLE_MODIFIED_LOE_EDITS"] = original


@pytest.fixture()
def awarded_bundle_contract(loaded_db, test_admin_user, test_project, app_ctx):
    """An Awarded contract agreement plus one Planned BLI, for the bundle's direct-apply /
    history-publishing path on a tracked agreement (OPS-3072/OPS-3268)."""
    contract = ContractAgreement(
        name="Bundle-Test-Awarded-Contract",
        agreement_type=AgreementType.CONTRACT,
        agreement_reason=AgreementReason.NEW_REQ,
        contract_type=ContractType.FIRM_FIXED_PRICE,
        service_requirement_type=ServiceRequirementType.SEVERABLE,
        project_id=test_project.id,
        project_officer_id=test_admin_user.id,
        created_by=test_admin_user.id,
    )
    loaded_db.add(contract)
    loaded_db.flush()
    loaded_db.add(
        ProcurementAction(
            agreement_id=contract.id, status=ProcurementActionStatus.AWARDED, award_type=AwardType.NEW_AWARD
        )
    )

    bli = ContractBudgetLineItem(
        agreement_id=contract.id,
        line_description="Awarded Planned BLI",
        amount=100000.00,
        can_id=500,
        status=BudgetLineItemStatus.PLANNED,
        created_by=test_admin_user.id,
    )
    loaded_db.add(bli)
    loaded_db.commit()

    yield contract


def _bundle_url(agreement_id: int) -> str:
    return url_for("api.agreements-edit-bundle", id=agreement_id)


# ---------------------------------------------------------------------------
# Happy paths
# ---------------------------------------------------------------------------


def test_empty_bundle_is_a_noop(auth_client, bundle_contract):
    response = auth_client.patch(_bundle_url(bundle_contract.id), json={})
    assert response.status_code == 200
    assert response.json["budget_line_items_created"] == 0
    assert response.json["services_components_created"] == 0


def test_bundle_updates_agreement_only(auth_client, bundle_contract, loaded_db):
    response = auth_client.patch(
        _bundle_url(bundle_contract.id),
        json={
            "agreement": {
                "agreement_type": "CONTRACT",
                "name": "Updated-Bundle-Name",
                "description": "From bundle",
            }
        },
    )
    assert response.status_code == 200
    assert response.json["agreement_updated"] is True

    refreshed = loaded_db.scalar(select(ContractAgreement).where(ContractAgreement.id == bundle_contract.id))
    assert refreshed.name == "Updated-Bundle-Name"
    assert refreshed.description == "From bundle"


def test_bundle_creates_sc_and_references_it_from_new_bli(auth_client, bundle_contract, loaded_db):
    response = auth_client.patch(
        _bundle_url(bundle_contract.id),
        json={
            "services_components": {
                "create": [{"ref": "opt1", "number": 2, "optional": True, "description": "Option 1"}],
            },
            "budget_line_items": {
                "create": [
                    {
                        "line_description": "Linked to new SC",
                        "amount": 250000.00,
                        "can_id": 500,
                        "status": "DRAFT",
                        "services_component_ref": "opt1",
                    }
                ],
            },
        },
    )
    assert response.status_code == 200
    assert response.json["services_components_created"] == 1
    assert response.json["budget_line_items_created"] == 1

    new_bli = loaded_db.scalar(
        select(BudgetLineItem)
        .where(BudgetLineItem.agreement_id == bundle_contract.id)
        .where(BudgetLineItem.line_description == "Linked to new SC")
    )
    assert new_bli is not None
    assert new_bli.services_component_id is not None
    assert new_bli.services_component.number == 2


def test_bundle_returns_created_budget_line_items_for_client_correlation(auth_client, bundle_contract, loaded_db):
    """The client has no server id for a line it just asked to create (OPS-6552 follow-up, S1):
    without this, it can't tell that line apart from one still unsaved on a later retry, and
    either re-sends it as a duplicate create or can never route a further edit to it through
    `update`. `created_budget_line_items` must echo back the id/created_on, in request order, so
    the client can patch its local copy."""
    response = auth_client.patch(
        _bundle_url(bundle_contract.id),
        json={
            "budget_line_items": {
                "create": [
                    {
                        "line_description": "First new line",
                        "amount": 100000.00,
                        "can_id": 500,
                        "status": "DRAFT",
                    },
                    {
                        "line_description": "Second new line",
                        "amount": 200000.00,
                        "can_id": 500,
                        "status": "DRAFT",
                    },
                ],
            },
        },
    )
    assert response.status_code == 200
    created = response.json["created_budget_line_items"]
    assert len(created) == 2

    first_bli = loaded_db.scalar(select(BudgetLineItem).where(BudgetLineItem.line_description == "First new line"))
    second_bli = loaded_db.scalar(select(BudgetLineItem).where(BudgetLineItem.line_description == "Second new line"))
    assert created[0]["id"] == first_bli.id
    assert created[1]["id"] == second_bli.id
    assert created[0]["created_on"] is not None
    assert created[1]["created_on"] is not None


def test_bundle_returns_created_services_components_for_client_correlation(auth_client, bundle_contract, loaded_db):
    """Same correlation problem as `created_budget_line_items` (OPS-6552 follow-up, S2), but for
    a newly-created SC: the client has no server id for it until this comes back, so a client-side
    retry after a later partial failure can't tell it apart from one still unsaved, and either
    re-sends it as a duplicate create or never routes a further edit to it through `update`."""
    response = auth_client.patch(
        _bundle_url(bundle_contract.id),
        json={"services_components": {"create": [{"ref": "sc2", "number": 2, "optional": False}]}},
    )
    assert response.status_code == 200
    created = response.json["created_services_components"]
    assert len(created) == 1

    new_sc = loaded_db.scalar(
        select(ServicesComponent).where(
            ServicesComponent.agreement_id == bundle_contract.id, ServicesComponent.number == 2
        )
    )
    assert created[0]["id"] == new_sc.id
    assert created[0]["created_on"] is not None


def test_bundle_updates_existing_sc_and_bli(auth_client, bundle_contract, loaded_db):
    sc = bundle_contract.services_components[0]
    bli = bundle_contract.budget_line_items[0]

    response = auth_client.patch(
        _bundle_url(bundle_contract.id),
        json={
            "services_components": {"update": [{"id": sc.id, "description": "Bundle-updated SC"}]},
            "budget_line_items": {"update": [{"id": bli.id, "line_description": "Bundle-updated BLI"}]},
        },
    )
    assert response.status_code == 200

    loaded_db.expire(sc)
    loaded_db.expire(bli)
    refreshed_sc = loaded_db.get(ServicesComponent, sc.id)
    refreshed_bli = loaded_db.get(BudgetLineItem, bli.id)
    assert refreshed_sc.description == "Bundle-updated SC"
    assert refreshed_bli.line_description == "Bundle-updated BLI"


def test_bundle_deletes_bli_then_sc(auth_client, bundle_contract, loaded_db):
    sc = bundle_contract.services_components[0]
    bli = bundle_contract.budget_line_items[0]

    response = auth_client.patch(
        _bundle_url(bundle_contract.id),
        json={
            "budget_line_items": {"delete": [bli.id]},
            "services_components": {"delete": [sc.id]},
        },
    )
    assert response.status_code == 200
    assert response.json["budget_line_items_deleted"] == 1
    assert response.json["services_components_deleted"] == 1

    assert loaded_db.get(BudgetLineItem, bli.id) is None
    assert loaded_db.get(ServicesComponent, sc.id) is None


# ---------------------------------------------------------------------------
# Awarded-agreement history publishing (OPS-3072/OPS-3268): the bundle doesn't wrap its
# per-entity writes in an OpsEventHandler the way the single-resource PATCH/DELETE endpoints
# do, so without AgreementEditBundleService.budget_line_history and the resource's post-commit
# publishing loop, a direct-apply edit made through this endpoint would leave no history.
# ---------------------------------------------------------------------------


def _history_titles(loaded_db, agreement_id):
    loaded_db.expire_all()
    return [
        row.history_title
        for row in loaded_db.scalars(
            select(AgreementHistory).where(AgreementHistory.agreement_id_record == agreement_id)
        ).all()
    ]


def test_bundle_sc_create_on_awarded_agreement_records_history(
    modified_loe_enabled, auth_client, awarded_bundle_contract, loaded_db
):
    response = auth_client.patch(
        _bundle_url(awarded_bundle_contract.id),
        json={"services_components": {"create": [{"ref": "opt1", "number": 2, "optional": True}]}},
    )
    assert response.status_code == 200, response.json

    assert "New Services Component Added" in _history_titles(loaded_db, awarded_bundle_contract.id)


def test_bundle_deletes_planned_bli_on_awarded_agreement_records_history(
    modified_loe_enabled, auth_client, awarded_bundle_contract, loaded_db
):
    bli = awarded_bundle_contract.budget_line_items[0]

    response = auth_client.patch(
        _bundle_url(awarded_bundle_contract.id),
        json={"budget_line_items": {"delete": [bli.id]}},
    )
    assert response.status_code == 200, response.json
    assert loaded_db.get(BudgetLineItem, bli.id) is None

    assert "Budget Line Deleted" in _history_titles(loaded_db, awarded_bundle_contract.id)


def test_bundle_updates_bli_on_awarded_agreement_records_history(
    modified_loe_enabled, auth_client, awarded_bundle_contract, loaded_db
):
    bli = awarded_bundle_contract.budget_line_items[0]
    # Draft, so the update skips the non-Draft required-fields check this fixture doesn't satisfy.
    bli.status = BudgetLineItemStatus.DRAFT
    loaded_db.commit()

    response = auth_client.patch(
        _bundle_url(awarded_bundle_contract.id),
        json={"budget_line_items": {"update": [{"id": bli.id, "line_description": "Renamed in bundle"}]}},
    )
    assert response.status_code == 200, response.json

    assert "Change to Line Description" in _history_titles(loaded_db, awarded_bundle_contract.id)


def test_bundle_deletes_sc_on_awarded_agreement_records_history(
    modified_loe_enabled, auth_client, awarded_bundle_contract, loaded_db
):
    sc = ServicesComponent(agreement_id=awarded_bundle_contract.id, number=1, optional=False)
    loaded_db.add(sc)
    loaded_db.commit()
    sc_id = sc.id

    response = auth_client.patch(
        _bundle_url(awarded_bundle_contract.id),
        json={"services_components": {"delete": [sc_id]}},
    )
    assert response.status_code == 200, response.json
    assert loaded_db.get(ServicesComponent, sc_id) is None

    assert "Services Component Deleted" in _history_titles(loaded_db, awarded_bundle_contract.id)


def test_bundle_deletes_planned_bli_routes_to_change_request(budget_team_auth_client, bundle_contract, loaded_db):
    """A non-DRAFT delete in the bundle creates a deletion change request instead of raising.

    Regression: the bundle previously rejected any non-DRAFT delete (``commit=False``) with a
    ValidationError, which failed the whole save even though the review-edit screen shows the
    trash control for PLANNED/IN_EXECUTION lines (isDeletable) and promises approval routing.
    Budget-team (non-super) so the delete routes to a change request; CAN 500 → managing
    division 5.
    """
    from models import BudgetLineItemChangeRequest

    sc = bundle_contract.services_components[0]
    planned_bli = ContractBudgetLineItem(
        agreement_id=bundle_contract.id,
        services_component_id=sc.id,
        line_description="Planned BLI to delete",
        amount=250000.00,
        can_id=500,
        status=BudgetLineItemStatus.PLANNED,
        created_by=bundle_contract.project_officer_id,
    )
    loaded_db.add(planned_bli)
    loaded_db.commit()
    planned_bli_id = planned_bli.id

    response = budget_team_auth_client.patch(
        _bundle_url(bundle_contract.id),
        json={"budget_line_items": {"delete": [planned_bli_id]}},
    )
    # 202: the bundle produced a change request (approval routing) rather than an immediate save.
    assert response.status_code == 202
    # Counted as a delete, and a deletion change request id is surfaced for post-commit notify.
    assert response.json["budget_line_items_deleted"] == 1
    assert len(response.json["change_request_ids"]) == 1

    # The BLI is left intact (not hard-deleted) until the request is approved, and is in review.
    loaded_db.expire(planned_bli)
    surviving = loaded_db.get(BudgetLineItem, planned_bli_id)
    assert surviving is not None
    assert surviving.in_review is True

    cr = loaded_db.get(BudgetLineItemChangeRequest, response.json["change_request_ids"][0])
    assert cr is not None
    assert cr.has_delete_change is True
    assert cr.budget_line_item_id == planned_bli_id
    # Guards ChangeRequestService.create's commit=False branch (budget_team_auth_client's id):
    # the review-outcome notification depends on created_by being set before this request's
    # early flush, not left NULL by handle_create_update_by_attrs (OPS-6552 review).
    assert cr.created_by == 523


def test_bundle_deletes_planned_bli_and_its_sc_when_the_delete_routes_to_approval(
    budget_team_auth_client, bundle_contract, loaded_db
):
    """The services component delete modal's "Delete" choice: a non-superuser deletes a Planned
    line and its SC in one save. The line's deletion routes to an in-review change request, and
    that pending deletion must not trip the SC delete's in-review guard -- the SC is deleted and
    the line is left unassigned until the request is decided."""
    from models import BudgetLineItemChangeRequest

    sc = bundle_contract.services_components[0]
    planned_bli = ContractBudgetLineItem(
        agreement_id=bundle_contract.id,
        services_component_id=sc.id,
        line_description="Planned BLI deleted with its SC",
        amount=250000.00,
        can_id=500,
        status=BudgetLineItemStatus.PLANNED,
        created_by=bundle_contract.project_officer_id,
    )
    loaded_db.add(planned_bli)
    loaded_db.commit()
    planned_bli_id = planned_bli.id
    sc_id = sc.id
    other_bli_ids = [bli.id for bli in bundle_contract.budget_line_items if bli.id != planned_bli_id]

    response = budget_team_auth_client.patch(
        _bundle_url(bundle_contract.id),
        json={
            "budget_line_items": {"delete": [*other_bli_ids, planned_bli_id]},
            "services_components": {"delete": [sc_id]},
        },
    )
    assert response.status_code == 202, response.json
    assert response.json["services_components_deleted"] == 1

    loaded_db.expire_all()
    assert loaded_db.get(ServicesComponent, sc_id) is None
    surviving = loaded_db.get(BudgetLineItem, planned_bli_id)
    assert surviving is not None
    assert surviving.services_component_id is None
    cr = loaded_db.scalar(
        select(BudgetLineItemChangeRequest).where(BudgetLineItemChangeRequest.budget_line_item_id == planned_bli_id)
    )
    assert cr is not None
    assert cr.has_delete_change is True


def test_bundle_locks_deleted_scs_before_any_budget_line_lock(budget_team_auth_client, bundle_contract, loaded_db):
    """A bundle deleting an SC locks it before its line deletion change request (whose foreign key
    check locks the line) and before the SC delete locks the lines. Otherwise a concurrent delete of
    the same SC, which locks the SC then its lines, could deadlock with it."""
    from sqlalchemy import event

    sc = bundle_contract.services_components[0]
    planned_bli = ContractBudgetLineItem(
        agreement_id=bundle_contract.id,
        services_component_id=sc.id,
        line_description="Planned BLI deleted with its SC",
        amount=250000.00,
        can_id=500,
        status=BudgetLineItemStatus.PLANNED,
        created_by=bundle_contract.project_officer_id,
    )
    loaded_db.add(planned_bli)
    loaded_db.commit()

    statements = []

    def _capture(conn, cursor, statement, *args):
        statements.append(" ".join(statement.split()))

    engine = loaded_db.get_bind()
    event.listen(engine, "before_cursor_execute", _capture)
    try:
        response = budget_team_auth_client.patch(
            _bundle_url(bundle_contract.id),
            json={"budget_line_items": {"delete": [planned_bli.id]}, "services_components": {"delete": [sc.id]}},
        )
    finally:
        event.remove(engine, "before_cursor_execute", _capture)

    assert response.status_code == 202, response.json
    sc_lock = next(
        i for i, sql in enumerate(statements) if "FROM services_component WHERE" in sql and sql.endswith("FOR UPDATE")
    )
    change_request_insert = next(i for i, sql in enumerate(statements) if sql.startswith("INSERT INTO change_request"))
    bli_locks = [
        i for i, sql in enumerate(statements) if "FROM budget_line_item WHERE" in sql and sql.endswith("FOR UPDATE")
    ]
    assert sc_lock < change_request_insert
    assert bli_locks and sc_lock < min(bli_locks)


# ---------------------------------------------------------------------------
# Rollback semantics — the whole point of this endpoint
# ---------------------------------------------------------------------------


def test_invalid_can_in_new_bli_rolls_back_entire_bundle(auth_client, bundle_contract, loaded_db):
    """An invalid CAN on a new BLI must leave SC creates and agreement edits unpersisted."""
    initial_agreement_name = bundle_contract.name
    initial_sc_count = loaded_db.scalar(
        select(func.count()).select_from(ServicesComponent).where(ServicesComponent.agreement_id == bundle_contract.id)
    )

    response = auth_client.patch(
        _bundle_url(bundle_contract.id),
        json={
            "agreement": {"agreement_type": "CONTRACT", "name": "Should-not-persist"},
            "services_components": {"create": [{"ref": "newsc", "number": 5, "optional": False, "description": "x"}]},
            "budget_line_items": {
                "create": [
                    {
                        "line_description": "Bad CAN",
                        "amount": 10.0,
                        "can_id": 99999,  # does not exist
                        "status": "DRAFT",
                        "services_component_ref": "newsc",
                    }
                ]
            },
        },
    )
    assert response.status_code >= 400

    loaded_db.expire(bundle_contract)
    refreshed = loaded_db.get(ContractAgreement, bundle_contract.id)
    assert refreshed.name == initial_agreement_name
    final_sc_count = loaded_db.scalar(
        select(func.count()).select_from(ServicesComponent).where(ServicesComponent.agreement_id == bundle_contract.id)
    )
    assert final_sc_count == initial_sc_count


def test_invalid_services_component_ref_rolls_back(auth_client, bundle_contract, loaded_db):
    initial_bli_count = loaded_db.scalar(
        select(func.count()).select_from(BudgetLineItem).where(BudgetLineItem.agreement_id == bundle_contract.id)
    )

    response = auth_client.patch(
        _bundle_url(bundle_contract.id),
        json={
            "services_components": {"create": [{"ref": "real", "number": 9, "optional": False}]},
            "budget_line_items": {
                "create": [
                    {
                        "line_description": "Refs missing SC",
                        "amount": 1.0,
                        "can_id": 500,
                        "status": "DRAFT",
                        "services_component_ref": "does-not-exist",
                    }
                ]
            },
        },
    )
    assert response.status_code == 400

    final_bli_count = loaded_db.scalar(
        select(func.count()).select_from(BudgetLineItem).where(BudgetLineItem.agreement_id == bundle_contract.id)
    )
    assert final_bli_count == initial_bli_count


# ---------------------------------------------------------------------------
# Authorization
# ---------------------------------------------------------------------------


def test_bundle_requires_authentication(client, bundle_contract):
    response = client.patch(_bundle_url(bundle_contract.id), json={})
    assert response.status_code == 401


def test_bundle_no_perms_user_forbidden(no_perms_auth_client, bundle_contract):
    response = no_perms_auth_client.patch(_bundle_url(bundle_contract.id), json={})
    assert response.status_code == 403
