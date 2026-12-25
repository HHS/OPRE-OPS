"""Tests for OPS-1639 PR 1: Budget Team Requisition Approval - Notification Flow Fix.

This test suite verifies:
1. New database fields for requisition tracking
2. Fixed notification flow: DD approval → Budget Team notified (not requester)
3. Budget team approval → Requester notified
"""

from datetime import date

import pytest
from sqlalchemy import func, select

from models import Notification, ProcurementTracker, ProcurementTrackerStepStatus, User
from models.notifications import AwardApprovalNotification, PreAwardApprovalNotification
from models.procurement_tracker import DefaultProcurementTrackerStep, ProcurementTrackerStepType
from models.users import Role


@pytest.fixture
def test_pre_award_step(app_ctx, loaded_db):
    """Create a test PRE_AWARD step for budget team requisition testing."""
    from models.procurement_tracker import ProcurementTrackerStep

    # Get the procurement tracker first
    tracker = loaded_db.get(ProcurementTracker, 1)

    # Ensure Step 4 (Evaluation) exists and is completed (required for pre-award approval)
    step_4 = next((step for step in tracker.steps if step.step_number == 4), None)
    step_4_was_created = False
    step_4_original_status = None

    if not step_4:
        step_4 = DefaultProcurementTrackerStep(
            procurement_tracker=tracker,
            step_number=4,
            step_type=ProcurementTrackerStepType.EVALUATION,
            status=ProcurementTrackerStepStatus.COMPLETED,
        )
        loaded_db.add(step_4)
        step_4_was_created = True
    else:
        step_4_original_status = step_4.status
        step_4.status = ProcurementTrackerStepStatus.COMPLETED
    loaded_db.commit()

    # Create a new PRE_AWARD step for testing
    step = DefaultProcurementTrackerStep(
        procurement_tracker=tracker,
        step_number=999,  # Use a high number to avoid conflicts
        step_type=ProcurementTrackerStepType.PRE_AWARD,
        status=ProcurementTrackerStepStatus.ACTIVE,
        pre_award_approval_requested=True,
        pre_award_approval_requested_by=500,  # Requester user ID
        pre_award_approval_requested_date=date.today(),
        pre_award_approval_status=None,  # Not yet approved by DD
    )
    loaded_db.add(step)
    loaded_db.commit()
    loaded_db.refresh(step)

    yield step

    # Cleanup: restore Step 4 to original state
    loaded_db.rollback()
    try:
        loaded_db.delete(step)
        loaded_db.commit()

        # Restore Step 4
        if step_4_was_created:
            step_4_restored = loaded_db.get(ProcurementTrackerStep, step_4.id)
            if step_4_restored:
                loaded_db.delete(step_4_restored)
                loaded_db.commit()
        elif step_4_original_status is not None:
            step_4_restored = loaded_db.get(ProcurementTrackerStep, step_4.id)
            if step_4_restored:
                step_4_restored.status = step_4_original_status
                loaded_db.commit()
    except Exception:
        loaded_db.rollback()


@pytest.fixture
def budget_team_user_ids(loaded_db):
    """Get user IDs of all budget team members for testing."""
    budget_team_query = select(User.id).join(User.roles).where(Role.name == "BUDGET_TEAM")
    return loaded_db.execute(budget_team_query).scalars().all()


class TestRequisitionModelFields:
    """Test that new requisition fields exist and work correctly."""

    def test_requisition_fields_exist_on_model(self, app_ctx, loaded_db):
        """Test that all new requisition fields are present on the model."""
        step = DefaultProcurementTrackerStep()

        # Verify fields exist
        assert hasattr(step, "pre_award_requisition_number")
        assert hasattr(step, "pre_award_requisition_date")
        assert hasattr(step, "pre_award_requisition_approved_by")
        assert hasattr(step, "pre_award_requisition_approved_date")

    def test_requisition_fields_are_nullable(self, app_ctx, loaded_db, test_pre_award_step):
        """Test that requisition fields can be None (nullable)."""
        step = test_pre_award_step

        # All requisition fields should be None initially
        assert step.pre_award_requisition_number is None
        assert step.pre_award_requisition_date is None
        assert step.pre_award_requisition_approved_by is None
        assert step.pre_award_requisition_approved_date is None

    def test_can_set_requisition_fields(self, app_ctx, loaded_db, test_pre_award_step):
        """Test that requisition fields can be set and persisted."""
        step = test_pre_award_step

        # Set requisition fields
        step.pre_award_requisition_number = "REQ-2026-12345"
        step.pre_award_requisition_date = date(2026, 4, 30)
        step.pre_award_requisition_approved_by = 502  # Budget team user
        step.pre_award_requisition_approved_date = date(2026, 4, 30)

        loaded_db.commit()
        loaded_db.refresh(step)

        # Verify fields persisted
        assert step.pre_award_requisition_number == "REQ-2026-12345"
        assert step.pre_award_requisition_date == date(2026, 4, 30)
        assert step.pre_award_requisition_approved_by == 502
        assert step.pre_award_requisition_approved_date == date(2026, 4, 30)

    def test_requisition_approved_by_user_relationship(self, app_ctx, loaded_db, test_pre_award_step):
        """Test that FK relationship to User works correctly."""
        step = test_pre_award_step

        # Set approved_by to a valid user ID
        step.pre_award_requisition_approved_by = 502
        loaded_db.commit()
        loaded_db.refresh(step)

        # Verify relationship exists
        assert hasattr(step, "pre_award_requisition_approved_by_user")

        # If relationship is loaded, verify it points to correct user
        if step.pre_award_requisition_approved_by_user:
            assert step.pre_award_requisition_approved_by_user.id == 502


class TestNotificationFlowFix:
    """Test the fixed notification flow for OPS-1639."""

    def test_dd_approval_notifies_budget_team_not_requester(
        self, auth_client, test_pre_award_step, loaded_db, budget_team_user_ids
    ):
        """CRITICAL FIX: When DD approves, budget team is notified (not requester).

        This is the main bug fix for OPS-1639:
        - OLD behavior: DD approval → requester notified
        - NEW behavior: DD approval → budget team notified
        """
        # Ensure there are budget team members
        assert len(budget_team_user_ids) > 0, "Test requires budget team users"

        requester_id = test_pre_award_step.pre_award_approval_requested_by

        # Get initial notification counts
        initial_total_count = loaded_db.scalar(select(func.count()).select_from(Notification))
        initial_requester_notifications = loaded_db.scalar(
            select(func.count()).select_from(Notification).where(Notification.recipient_id == requester_id)
        )
        initial_budget_team_notifications = {}
        for bt_id in budget_team_user_ids:
            initial_budget_team_notifications[bt_id] = loaded_db.scalar(
                select(func.count()).select_from(Notification).where(Notification.recipient_id == bt_id)
            )

        # DD approves the pre-award request
        update_data = {
            "approval_status": "APPROVED",
            "reviewer_notes": "Approved for budget team requisition",
        }

        response = auth_client.patch(f"/api/v1/procurement-tracker-steps/{test_pre_award_step.id}", json=update_data)
        assert response.status_code == 200

        # Verify notifications were sent
        final_total_count = loaded_db.scalar(select(func.count()).select_from(Notification))
        final_requester_notifications = loaded_db.scalar(
            select(func.count()).select_from(Notification).where(Notification.recipient_id == requester_id)
        )

        # CRITICAL: Requester should NOT receive notification after DD approval
        assert (
            final_requester_notifications == initial_requester_notifications
        ), "Requester should NOT be notified when DD approves (OPS-1639 fix)"

        # CRITICAL: Budget team members SHOULD receive notifications
        budget_team_notified_count = 0
        for bt_id in budget_team_user_ids:
            final_bt_notifications = loaded_db.scalar(
                select(func.count()).select_from(Notification).where(Notification.recipient_id == bt_id)
            )
            if final_bt_notifications > initial_budget_team_notifications[bt_id]:
                budget_team_notified_count += 1

        assert budget_team_notified_count == len(
            budget_team_user_ids
        ), f"All {len(budget_team_user_ids)} budget team members should be notified"

        # Verify total notification count increased by number of budget team members
        assert final_total_count == initial_total_count + len(
            budget_team_user_ids
        ), f"Should create {len(budget_team_user_ids)} notifications (one per budget team member)"

    def test_dd_approval_notification_has_correct_title_and_message(
        self, auth_client, test_pre_award_step, loaded_db, budget_team_user_ids
    ):
        """Test that DD approval notification has correct title and content."""
        # Ensure there are budget team members
        assert len(budget_team_user_ids) > 0, "Test requires budget team users"

        # DD approves
        update_data = {"approval_status": "APPROVED"}
        response = auth_client.patch(f"/api/v1/procurement-tracker-steps/{test_pre_award_step.id}", json=update_data)
        assert response.status_code == 200

        # Get notifications for budget team members
        budget_team_notifications = (
            loaded_db.execute(
                select(Notification)
                .where(Notification.recipient_id.in_(budget_team_user_ids))
                .order_by(Notification.created_on.desc())
                .limit(len(budget_team_user_ids))
            )
            .scalars()
            .all()
        )

        assert len(budget_team_notifications) > 0, "Should have budget team notifications"

        # Verify notification content
        for notification in budget_team_notifications:
            assert notification.title == "Budget Team Requisition Review Required"
            # Updated message includes both approver and requester names
            assert "approved the agreement for pre-award as requested by" in notification.message
            assert "ready for the Budget Team to submit the requisition" in notification.message
            assert notification.procurement_tracker_step_id == test_pre_award_step.id

    def test_dd_decline_still_notifies_requester(self, auth_client, test_pre_award_step, loaded_db):
        """Test that DD decline still notifies the requester (existing behavior maintained)."""
        requester_id = test_pre_award_step.pre_award_approval_requested_by

        # Get initial notification count for requester
        initial_requester_notifications = loaded_db.scalar(
            select(func.count()).select_from(Notification).where(Notification.recipient_id == requester_id)
        )

        # DD declines
        update_data = {
            "approval_status": "DECLINED",
            "reviewer_notes": "Needs more information",
        }

        response = auth_client.patch(f"/api/v1/procurement-tracker-steps/{test_pre_award_step.id}", json=update_data)
        assert response.status_code == 200

        # Verify requester was notified
        final_requester_notifications = loaded_db.scalar(
            select(func.count()).select_from(Notification).where(Notification.recipient_id == requester_id)
        )

        assert (
            final_requester_notifications == initial_requester_notifications + 1
        ), "Requester should be notified when DD declines (existing behavior)"

    def test_budget_team_approval_notifies_requester(self, budget_team_auth_client, test_pre_award_step, loaded_db):
        """Test that budget team approval notifies the original requester."""
        # Setup: DD has already approved
        test_pre_award_step.pre_award_approval_status = "APPROVED"
        test_pre_award_step.pre_award_approval_responded_by = 503  # DD user
        test_pre_award_step.pre_award_approval_responded_date = date.today()
        loaded_db.commit()

        requester_id = test_pre_award_step.pre_award_approval_requested_by

        # Get initial notification count for requester
        initial_requester_notifications = loaded_db.scalar(
            select(func.count()).select_from(Notification).where(Notification.recipient_id == requester_id)
        )

        # Budget team approves requisition (user 523 has BUDGET_TEAM role)
        update_data = {
            "status": "ACTIVE",
            "requisition_number": "REQ-2026-12345",
            "requisition_date": "2026-04-30",
        }

        response = budget_team_auth_client.patch(
            f"/api/v1/procurement-tracker-steps/{test_pre_award_step.id}", json=update_data
        )
        assert response.status_code == 200

        # Verify approval fields were SERVER-CONTROLLED (set automatically)
        loaded_db.refresh(test_pre_award_step)
        assert test_pre_award_step.pre_award_requisition_approved_by == 523  # Budget team user
        assert test_pre_award_step.pre_award_requisition_approved_date == date.today()

        # Verify requester was notified
        final_requester_notifications = loaded_db.scalar(
            select(func.count()).select_from(Notification).where(Notification.recipient_id == requester_id)
        )

        assert (
            final_requester_notifications == initial_requester_notifications + 1
        ), "Requester should be notified when budget team approves requisition"

    def test_budget_team_approval_notification_has_correct_content(
        self, budget_team_auth_client, test_pre_award_step, loaded_db
    ):
        """Test that budget team approval notification has correct title and message."""
        # Setup: DD has already approved
        test_pre_award_step.pre_award_approval_status = "APPROVED"
        test_pre_award_step.pre_award_approval_responded_by = 503
        test_pre_award_step.pre_award_approval_responded_date = date.today()
        loaded_db.commit()

        requester_id = test_pre_award_step.pre_award_approval_requested_by

        # Budget team approves (user 523 has BUDGET_TEAM role)
        update_data = {
            "status": "ACTIVE",
            "requisition_number": "REQ-2026-12345",
            "requisition_date": "2026-04-30",
        }

        response = budget_team_auth_client.patch(
            f"/api/v1/procurement-tracker-steps/{test_pre_award_step.id}", json=update_data
        )
        assert response.status_code == 200

        # Verify approval fields were SERVER-CONTROLLED (set automatically)
        loaded_db.refresh(test_pre_award_step)
        assert test_pre_award_step.pre_award_requisition_approved_by == 523  # Budget team user
        assert test_pre_award_step.pre_award_requisition_approved_date == date.today()

        # Get requester's most recent notification
        notification = loaded_db.execute(
            select(Notification)
            .where(Notification.recipient_id == requester_id)
            .order_by(Notification.created_on.desc())
            .limit(1)
        ).scalar_one()

        # Verify notification content
        assert notification.title == "Pre-Award Requisition Approved"
        assert "This agreement has been approved for Pre-Award" in notification.message
        assert "HHS Consolidated Acquisition Solution (HCAS)" in notification.message
        assert notification.procurement_tracker_step_id == test_pre_award_step.id

    def test_budget_team_approval_auto_dismisses_review_notifications(
        self, budget_team_auth_client, test_pre_award_step, loaded_db, budget_team_user_ids
    ):
        """Test that budget team approval auto-dismisses budget team review notifications."""
        # Setup: DD approved, budget team has pending notifications
        test_pre_award_step.pre_award_approval_status = "APPROVED"
        loaded_db.commit()

        # Create budget team review notifications
        for bt_id in budget_team_user_ids[:2]:  # Just use first 2 for speed
            notification = PreAwardApprovalNotification(
                title="Budget Team Requisition Review Required",
                message="Test notification",
                is_read=False,
                recipient_id=bt_id,
                procurement_tracker_step_id=test_pre_award_step.id,
            )
            loaded_db.add(notification)
        loaded_db.commit()

        # Get count of unread budget team review notifications
        unread_count_before = loaded_db.scalar(
            select(func.count())
            .select_from(PreAwardApprovalNotification)
            .where(
                PreAwardApprovalNotification.title == "Budget Team Requisition Review Required",
                PreAwardApprovalNotification.is_read.is_(False),
                PreAwardApprovalNotification.procurement_tracker_step_id == test_pre_award_step.id,
            )
        )
        assert unread_count_before >= 2, "Should have unread notifications"

        # Budget team approves (user 523 has BUDGET_TEAM role)
        update_data = {
            "status": "ACTIVE",
            "requisition_number": "REQ-123",
            "requisition_date": "2026-04-30",
        }

        response = budget_team_auth_client.patch(
            f"/api/v1/procurement-tracker-steps/{test_pre_award_step.id}", json=update_data
        )
        assert response.status_code == 200

        # Verify approval fields were SERVER-CONTROLLED (set automatically)
        loaded_db.refresh(test_pre_award_step)
        assert test_pre_award_step.pre_award_requisition_approved_by == 523  # Budget team user
        assert test_pre_award_step.pre_award_requisition_approved_date == date.today()

        # Verify notifications were auto-dismissed
        unread_count_after = loaded_db.scalar(
            select(func.count())
            .select_from(PreAwardApprovalNotification)
            .where(
                PreAwardApprovalNotification.title == "Budget Team Requisition Review Required",
                PreAwardApprovalNotification.is_read.is_(False),
                PreAwardApprovalNotification.procurement_tracker_step_id == test_pre_award_step.id,
            )
        )

        assert unread_count_after == 0, "All budget team review notifications should be auto-dismissed after approval"

    def test_requisition_update_after_approval_does_not_renotify(self, auth_client, test_pre_award_step, loaded_db):
        """Test that updating requisition fields after initial approval does not trigger duplicate notifications."""
        # Setup: DD approved, budget team already approved requisition
        test_pre_award_step.pre_award_approval_status = "APPROVED"
        test_pre_award_step.pre_award_approval_responded_by = 503
        test_pre_award_step.pre_award_approval_responded_date = date.today()
        test_pre_award_step.pre_award_requisition_number = "REQ-2026-12345"
        test_pre_award_step.pre_award_requisition_date = date.today()
        test_pre_award_step.pre_award_requisition_approved_by = 502
        test_pre_award_step.pre_award_requisition_approved_date = date.today()
        loaded_db.commit()

        requester_id = test_pre_award_step.pre_award_approval_requested_by

        # Get initial notification count for requester
        initial_requester_notifications = loaded_db.scalar(
            select(func.count()).select_from(Notification).where(Notification.recipient_id == requester_id)
        )

        # Budget team updates requisition fields (e.g., correcting the requisition number)
        update_data = {
            "status": "ACTIVE",
            "requisition_number": "REQ-2026-99999",  # Changed
            "requisition_date": "2026-04-30",  # Same date
        }

        response = auth_client.patch(f"/api/v1/procurement-tracker-steps/{test_pre_award_step.id}", json=update_data)
        assert response.status_code == 200

        # Verify requester was NOT notified again
        final_requester_notifications = loaded_db.scalar(
            select(func.count()).select_from(Notification).where(Notification.recipient_id == requester_id)
        )

        assert (
            final_requester_notifications == initial_requester_notifications
        ), "Requester should NOT be notified when requisition fields are updated after initial approval"


class TestAPISchemaFields:
    """Test that new requisition fields are exposed in API responses."""

    def test_requisition_fields_in_api_response(self, auth_client, test_pre_award_step):
        """Test that requisition fields appear in API GET response."""
        response = auth_client.get(f"/api/v1/procurement-tracker-steps/{test_pre_award_step.id}")
        assert response.status_code == 200

        data = response.json

        # Verify requisition fields are present in response
        assert "requisition_number" in data
        assert "requisition_date" in data
        assert "requisition_approved_by" in data
        assert "requisition_approved_date" in data

        # Initially should be None/null
        assert data["requisition_number"] is None
        assert data["requisition_date"] is None
        assert data["requisition_approved_by"] is None
        assert data["requisition_approved_date"] is None

    def test_can_update_requisition_fields_via_api(self, budget_team_auth_client, test_pre_award_step, loaded_db):
        """Test that requisition fields can be updated via API and approval fields are server-controlled."""
        update_data = {
            "status": "ACTIVE",
            "requisition_number": "REQ-2026-99999",
            "requisition_date": "2026-04-30",
        }

        response = budget_team_auth_client.patch(
            f"/api/v1/procurement-tracker-steps/{test_pre_award_step.id}", json=update_data
        )
        assert response.status_code == 200

        # Verify user-provided fields were updated
        loaded_db.refresh(test_pre_award_step)
        assert test_pre_award_step.pre_award_requisition_number == "REQ-2026-99999"
        assert test_pre_award_step.pre_award_requisition_date == date(2026, 4, 30)

        # Verify approval fields were SERVER-CONTROLLED (set automatically)
        assert test_pre_award_step.pre_award_requisition_approved_by == 523  # Budget team user
        assert test_pre_award_step.pre_award_requisition_approved_date == date.today()

        # Verify fields appear in response
        data = response.json
        assert data["requisition_number"] == "REQ-2026-99999"
        assert data["requisition_date"] == "2026-04-30"
        assert data["requisition_approved_by"] == 523  # Server-controlled

    def test_budget_team_user_can_approve_requisition(self, budget_team_auth_client, test_pre_award_step, loaded_db):
        """Test that BUDGET_TEAM users CAN approve requisitions (positive authorization test)."""
        # Setup: DD has already approved
        test_pre_award_step.pre_award_approval_status = "APPROVED"
        loaded_db.commit()

        # Budget team approves requisition (user 523 has BUDGET_TEAM role)
        update_data = {
            "status": "ACTIVE",
            "requisition_number": "REQ-2026-12345",
            "requisition_date": "2026-04-30",
        }

        response = budget_team_auth_client.patch(
            f"/api/v1/procurement-tracker-steps/{test_pre_award_step.id}", json=update_data
        )

        assert response.status_code == 200
        loaded_db.refresh(test_pre_award_step)
        assert test_pre_award_step.pre_award_requisition_approved_by == 523  # Budget team user

    def test_non_budget_team_cannot_approve_requisition(self, basic_user_auth_client, test_pre_award_step, loaded_db):
        """Test that non-BUDGET_TEAM users cannot approve requisitions (negative authorization test)."""
        # Setup: DD has already approved
        test_pre_award_step.pre_award_approval_status = "APPROVED"
        loaded_db.commit()

        # Attempt requisition approval by non-BUDGET_TEAM user (user 521 - basic user)
        update_data = {
            "status": "ACTIVE",
            "requisition_number": "REQ-2026-12345",
            "requisition_date": "2026-04-30",
        }

        response = basic_user_auth_client.patch(
            f"/api/v1/procurement-tracker-steps/{test_pre_award_step.id}", json=update_data
        )

        # Expect authorization error
        assert response.status_code == 403
        error_data = response.json
        assert "message" in error_data
        error_message = error_data["message"].lower()
        assert "not authorized" in error_message or "budget_team" in error_message

    def test_requisition_approval_requires_both_number_and_date(
        self, budget_team_auth_client, test_pre_award_step, loaded_db
    ):
        """Test that requisition approval requires BOTH number and date."""
        # Setup: DD approved, user is budget team (523)
        test_pre_award_step.pre_award_approval_status = "APPROVED"
        loaded_db.commit()

        # Case 1: Only requisition_number (no date) - should NOT trigger approval
        response = budget_team_auth_client.patch(
            f"/api/v1/procurement-tracker-steps/{test_pre_award_step.id}", json={"requisition_number": "REQ-2026-12345"}
        )
        assert response.status_code == 200
        loaded_db.refresh(test_pre_award_step)
        assert test_pre_award_step.pre_award_requisition_number == "REQ-2026-12345"
        assert test_pre_award_step.pre_award_requisition_approved_by is None  # NOT approved yet

        # Case 2: Add requisition_date - should NOW trigger approval
        response = budget_team_auth_client.patch(
            f"/api/v1/procurement-tracker-steps/{test_pre_award_step.id}", json={"requisition_date": "2026-04-30"}
        )
        assert response.status_code == 200
        loaded_db.refresh(test_pre_award_step)
        assert test_pre_award_step.pre_award_requisition_date is not None
        assert test_pre_award_step.pre_award_requisition_approved_by == 523  # NOW approved (budget team user)

    def test_both_fields_set_together_triggers_approval(self, budget_team_auth_client, test_pre_award_step, loaded_db):
        """Test that setting both fields together also triggers approval."""
        # Setup: DD approved
        test_pre_award_step.pre_award_approval_status = "APPROVED"
        loaded_db.commit()

        # Set both fields at once
        response = budget_team_auth_client.patch(
            f"/api/v1/procurement-tracker-steps/{test_pre_award_step.id}",
            json={"requisition_number": "REQ-2026-12345", "requisition_date": "2026-04-30"},
        )
        assert response.status_code == 200
        loaded_db.refresh(test_pre_award_step)
        assert test_pre_award_step.pre_award_requisition_approved_by == 523  # Approved immediately

        # Verify in response
        data = response.json
        assert data["requisition_approved_date"] == date.today().isoformat()  # Server-controlled


class TestDraftSaveFeature:
    """Test OPS-1639 draft save functionality with is_draft flag."""

    def test_draft_save_with_only_requisition_number(self, budget_team_auth_client, test_pre_award_step, loaded_db):
        """User can save draft with only requisition number without triggering approval."""
        # Setup: DD approved
        test_pre_award_step.pre_award_approval_status = "APPROVED"
        loaded_db.commit()

        # Save draft with only requisition number
        update_data = {"requisition_number": "REQ-12345", "is_draft": True}

        response = budget_team_auth_client.patch(
            f"/api/v1/procurement-tracker-steps/{test_pre_award_step.id}", json=update_data
        )

        # Assert: 200 success
        assert response.status_code == 200

        # Assert: Data saved
        loaded_db.refresh(test_pre_award_step)
        assert test_pre_award_step.pre_award_requisition_number == "REQ-12345"

        # Assert: Approval NOT triggered
        assert test_pre_award_step.pre_award_requisition_approved_by is None
        assert test_pre_award_step.pre_award_requisition_approved_date is None

    def test_draft_save_with_only_requisition_date(self, budget_team_auth_client, test_pre_award_step, loaded_db):
        """User can save draft with only requisition date without triggering approval."""
        # Setup: DD approved
        test_pre_award_step.pre_award_approval_status = "APPROVED"
        loaded_db.commit()

        # Save draft with only requisition date
        update_data = {"requisition_date": "2026-05-15", "is_draft": True}

        response = budget_team_auth_client.patch(
            f"/api/v1/procurement-tracker-steps/{test_pre_award_step.id}", json=update_data
        )

        assert response.status_code == 200

        loaded_db.refresh(test_pre_award_step)
        assert test_pre_award_step.pre_award_requisition_date == date(2026, 5, 15)
        assert test_pre_award_step.pre_award_requisition_approved_by is None

    def test_draft_save_with_both_fields_does_not_trigger_approval(
        self, budget_team_auth_client, test_pre_award_step, loaded_db
    ):
        """
        CRITICAL: User can save draft with BOTH fields and it should NOT trigger approval.
        This is the key scenario that was broken before is_draft flag.
        """
        # Setup: DD approved
        test_pre_award_step.pre_award_approval_status = "APPROVED"
        loaded_db.commit()

        # Save draft with BOTH fields
        update_data = {"requisition_number": "REQ-12345", "requisition_date": "2026-05-15", "is_draft": True}

        response = budget_team_auth_client.patch(
            f"/api/v1/procurement-tracker-steps/{test_pre_award_step.id}", json=update_data
        )

        assert response.status_code == 200
        loaded_db.refresh(test_pre_award_step)

        # Data is saved
        assert test_pre_award_step.pre_award_requisition_number == "REQ-12345"
        assert test_pre_award_step.pre_award_requisition_date == date(2026, 5, 15)

        # But approval is NOT triggered
        assert test_pre_award_step.pre_award_requisition_approved_by is None
        assert test_pre_award_step.pre_award_requisition_approved_date is None

    def test_incremental_draft_saves_do_not_trigger_approval(
        self, budget_team_auth_client, test_pre_award_step, loaded_db
    ):
        """
        CRITICAL: User can save req # as draft, then date as draft, without triggering approval.
        This is the incremental save scenario.
        """
        # Setup: DD approved
        test_pre_award_step.pre_award_approval_status = "APPROVED"
        loaded_db.commit()

        # First draft save: requisition number only
        response1 = budget_team_auth_client.patch(
            f"/api/v1/procurement-tracker-steps/{test_pre_award_step.id}",
            json={"requisition_number": "REQ-12345", "is_draft": True},
        )
        assert response1.status_code == 200

        # Verify first save succeeded without approval
        loaded_db.refresh(test_pre_award_step)
        assert test_pre_award_step.pre_award_requisition_number == "REQ-12345"
        assert test_pre_award_step.pre_award_requisition_approved_by is None

        # Second draft save: requisition date only
        response2 = budget_team_auth_client.patch(
            f"/api/v1/procurement-tracker-steps/{test_pre_award_step.id}",
            json={"requisition_date": "2026-05-15", "is_draft": True},
        )
        assert response2.status_code == 200

        # Verify second save succeeded WITHOUT triggering approval
        # (This would have failed before is_draft flag)
        loaded_db.refresh(test_pre_award_step)
        assert test_pre_award_step.pre_award_requisition_number == "REQ-12345"
        assert test_pre_award_step.pre_award_requisition_date == date(2026, 5, 15)
        assert test_pre_award_step.pre_award_requisition_approved_by is None  # Still None!

    def test_approval_save_without_is_draft_flag_triggers_approval(
        self, budget_team_auth_client, test_pre_award_step, loaded_db
    ):
        """
        Normal approval flow (without is_draft flag) should still work as before.
        """
        # Setup: DD approved
        test_pre_award_step.pre_award_approval_status = "APPROVED"
        loaded_db.commit()

        # Save both fields WITHOUT is_draft flag (defaults to False)
        response = budget_team_auth_client.patch(
            f"/api/v1/procurement-tracker-steps/{test_pre_award_step.id}",
            json={"requisition_number": "REQ-12345", "requisition_date": "2026-05-15"},
        )

        assert response.status_code == 200
        loaded_db.refresh(test_pre_award_step)

        # Data is saved
        assert test_pre_award_step.pre_award_requisition_number == "REQ-12345"
        assert test_pre_award_step.pre_award_requisition_date == date(2026, 5, 15)

        # Approval IS triggered (normal behavior)
        assert test_pre_award_step.pre_award_requisition_approved_by == 523  # Budget team user
        assert test_pre_award_step.pre_award_requisition_approved_date is not None

    def test_explicit_is_draft_false_triggers_approval(self, budget_team_auth_client, test_pre_award_step, loaded_db):
        """
        Explicitly setting is_draft=False should trigger approval (same as omitting the flag).
        """
        # Setup: DD approved
        test_pre_award_step.pre_award_approval_status = "APPROVED"
        loaded_db.commit()

        # Save both fields with explicit is_draft=False
        response = budget_team_auth_client.patch(
            f"/api/v1/procurement-tracker-steps/{test_pre_award_step.id}",
            json={"requisition_number": "REQ-12345", "requisition_date": "2026-05-15", "is_draft": False},
        )

        assert response.status_code == 200
        loaded_db.refresh(test_pre_award_step)

        # Approval IS triggered
        assert test_pre_award_step.pre_award_requisition_approved_by == 523
        assert test_pre_award_step.pre_award_requisition_approved_date is not None

    def test_draft_save_does_not_send_notifications(self, budget_team_auth_client, test_pre_award_step, loaded_db):
        """
        Draft saves should NOT trigger notifications to the requester.
        """
        # Setup: DD approved
        test_pre_award_step.pre_award_approval_status = "APPROVED"
        loaded_db.commit()

        requester_id = test_pre_award_step.pre_award_approval_requested_by

        # Get initial notification count for requester
        initial_requester_notifications = loaded_db.scalar(
            select(func.count()).select_from(Notification).where(Notification.recipient_id == requester_id)
        )

        # Save draft with both fields
        update_data = {"requisition_number": "REQ-12345", "requisition_date": "2026-05-15", "is_draft": True}

        response = budget_team_auth_client.patch(
            f"/api/v1/procurement-tracker-steps/{test_pre_award_step.id}", json=update_data
        )

        assert response.status_code == 200

        # Verify NO notifications sent
        final_requester_notifications = loaded_db.scalar(
            select(func.count()).select_from(Notification).where(Notification.recipient_id == requester_id)
        )

        assert (
            final_requester_notifications == initial_requester_notifications
        ), "Requester should NOT be notified on draft saves"

    def test_non_budget_team_user_cannot_save_requisition_draft(
        self, basic_user_auth_client, test_pre_award_step, loaded_db
    ):
        """
        Permission check: Non-budget team users cannot save requisition data (draft or approval).
        Only BUDGET_TEAM and SYSTEM_OWNER roles can modify requisition_number or requisition_date fields.
        """
        # Setup: DD approved
        test_pre_award_step.pre_award_approval_status = "APPROVED"
        loaded_db.commit()

        # Attempt draft save by non-BUDGET_TEAM user (user 521 - basic user with VIEWER_EDITOR role)
        update_data = {"requisition_number": "REQ-12345", "is_draft": True}

        response = basic_user_auth_client.patch(
            f"/api/v1/procurement-tracker-steps/{test_pre_award_step.id}", json=update_data
        )

        # Should fail with 403 Forbidden (VIEWER_EDITOR lacks BUDGET_TEAM role)
        assert response.status_code == 403
        assert "User 521" in response.json["message"]
        assert "not authorized" in response.json["message"].lower()

    def test_is_draft_field_not_persisted_to_database(self, budget_team_auth_client, test_pre_award_step, loaded_db):
        """
        The is_draft field is request-only and should NOT be persisted to the database.
        """
        # Setup: DD approved
        test_pre_award_step.pre_award_approval_status = "APPROVED"
        loaded_db.commit()

        # Save draft
        update_data = {"requisition_number": "REQ-12345", "is_draft": True}

        response = budget_team_auth_client.patch(
            f"/api/v1/procurement-tracker-steps/{test_pre_award_step.id}", json=update_data
        )

        assert response.status_code == 200
        loaded_db.refresh(test_pre_award_step)

        # Verify is_draft is NOT an attribute on the model
        assert not hasattr(test_pre_award_step, "is_draft")
        assert not hasattr(test_pre_award_step, "pre_award_is_draft")


@pytest.fixture
def mod_pre_award_step(app_ctx, loaded_db):
    """A requested PRE_AWARD step on a contract mod's tracker (the seeded As-Is mod on contract 523)."""
    from models import ProcurementAction

    tracker = loaded_db.execute(
        select(ProcurementTracker)
        .join(ProcurementAction, ProcurementAction.id == ProcurementTracker.procurement_action)
        .where(ProcurementAction.agreement_mod_id.isnot(None))
        .order_by(ProcurementTracker.id)
        .limit(1)
    ).scalar_one()
    step = DefaultProcurementTrackerStep(
        procurement_tracker=tracker,
        step_number=999,
        step_type=ProcurementTrackerStepType.PRE_AWARD,
        status=ProcurementTrackerStepStatus.ACTIVE,
        pre_award_approval_requested=True,
        pre_award_approval_requested_by=500,
        pre_award_approval_requested_date=date.today(),
        pre_award_approval_status=None,
    )
    loaded_db.add(step)
    loaded_db.commit()
    loaded_db.refresh(step)

    yield step

    loaded_db.rollback()
    loaded_db.delete(step)
    loaded_db.commit()


def _latest_notification_for(loaded_db, recipient_id):
    return loaded_db.execute(
        select(Notification)
        .where(Notification.recipient_id == recipient_id)
        .order_by(Notification.created_on.desc(), Notification.id.desc())
        .limit(1)
    ).scalar_one()


class TestContractModPreAwardNotifications:
    """OPS-6513: a contract mod's Pre-Award outcome alerts use the modification copy from Figma."""

    def test_budget_team_approval_tells_the_requester_the_modification_was_approved(
        self, budget_team_auth_client, mod_pre_award_step, loaded_db
    ):
        mod_pre_award_step.pre_award_approval_status = "APPROVED"
        mod_pre_award_step.pre_award_approval_responded_by = 503
        mod_pre_award_step.pre_award_approval_responded_date = date.today()
        mod_pre_award_step.pre_award_approval_reviewer_notes = "Looks good!"
        loaded_db.commit()

        response = budget_team_auth_client.patch(
            f"/api/v1/procurement-tracker-steps/{mod_pre_award_step.id}",
            json={"status": "ACTIVE", "requisition_number": "REQ-MOD-1", "requisition_date": "2026-04-30"},
        )
        assert response.status_code == 200

        notification = _latest_notification_for(loaded_db, 500)
        assert notification.procurement_tracker_step_id == mod_pre_award_step.id
        assert notification.title == "Modification Pre-Execution Approved"
        assert notification.message == (
            "This agreement modification has been approved for Pre-Execution. The Division Director has approved and "
            "the Budget Team has submitted the requisition. Please continue your progress in the Procurement "
            "Tracker.\n\n**Notes:** Looks good\\!"
        )

    def test_division_director_decline_tells_the_requester_the_modification_was_declined(
        self, auth_client, mod_pre_award_step, loaded_db
    ):
        response = auth_client.patch(
            f"/api/v1/procurement-tracker-steps/{mod_pre_award_step.id}",
            json={"approval_status": "DECLINED", "reviewer_notes": "Need to decrease the amount"},
        )
        assert response.status_code == 200

        notification = _latest_notification_for(loaded_db, 500)
        assert notification.procurement_tracker_step_id == mod_pre_award_step.id
        assert notification.title == "Modification Pre-Execution Declined"
        assert notification.message == (
            "This agreement modification has been declined for Pre-Execution. Please make any necessary changes and "
            "resubmit for approval.\n\n**Notes:** Need to decrease the amount"
        )
        assert "HCAS" not in notification.message


@pytest.fixture
def requested_award_step(app_ctx, loaded_db):
    """Build an AWARD step whose approval the COR (user 500) has requested, on a fresh agreement.

    Call it with ``is_mod=True`` for a contract mod's tracker or ``False`` for the initial award's.
    The agreement has no budget lines and its own procurement action, so approving it can't change
    any seeded data. Everything it creates is deleted afterwards.
    """
    from models import AgreementMod, AgreementType, AwardType, ContractAgreement, ModType, ProcurementAction
    from models.procurement_action import ProcurementActionStatus
    from models.procurement_tracker import ProcurementTrackerStatus
    from ops_api.tests.utils import cleanup_award_history, make_awarded_tracker

    agreements = []

    def build(is_mod):
        agreement = ContractAgreement(name=f"OPS-6513 award approval notification (mod={is_mod})")
        agreement.agreement_type = AgreementType.CONTRACT
        loaded_db.add(agreement)
        loaded_db.flush()
        agreements.append(agreement)

        mod = None
        if is_mod:
            mod = AgreementMod(agreement_id=agreement.id, mod_type=ModType.AS_IS)
            loaded_db.add(mod)
            loaded_db.flush()
        action = ProcurementAction(
            agreement_id=agreement.id,
            agreement_mod_id=mod.id if mod else None,
            award_type=AwardType.MODIFICATION if is_mod else AwardType.NEW_AWARD,
            status=ProcurementActionStatus.PLANNED,
        )
        loaded_db.add(action)
        loaded_db.flush()

        tracker = make_awarded_tracker(
            loaded_db,
            agreement.id,
            action.id,
            tracker_status=ProcurementTrackerStatus.ACTIVE,
            award_step_status=ProcurementTrackerStepStatus.ACTIVE,
            award_approval_status=None,
        )
        step = next(s for s in tracker.steps if s.step_type == ProcurementTrackerStepType.AWARD)
        step.award_approval_requested = True
        step.award_approval_requested_by = 500
        step.award_approval_requested_date = date.today()
        loaded_db.commit()
        return step, agreement

    yield build

    loaded_db.rollback()
    for agreement in agreements:
        step_ids = (
            select(DefaultProcurementTrackerStep.id)
            .join(ProcurementTracker)
            .where(ProcurementTracker.agreement_id == agreement.id)
        )
        for notification in loaded_db.scalars(
            select(AwardApprovalNotification).where(AwardApprovalNotification.procurement_tracker_step_id.in_(step_ids))
        ).all():
            loaded_db.delete(notification)
        loaded_db.flush()
        cleanup_award_history(loaded_db, agreement)


# The user BudgetTeamAuthClient signs in as (tests/auth_client.py).
BUDGET_TEAM_USER_ID = 523


class TestContractModAwardApprovedNotification:
    """OPS-6513: a contract mod's Award approved alert uses the modification wording."""

    @staticmethod
    def _approve(budget_team_auth_client, step):
        return budget_team_auth_client.patch(
            f"/api/v1/procurement-tracker-steps/{step.id}",
            json={"approval_status": "APPROVED", "obligated_date": "2026-12-01"},
        )

    def test_a_contract_mods_award_approval_uses_the_modification_wording(
        self, budget_team_auth_client, requested_award_step, loaded_db
    ):
        step, agreement = requested_award_step(is_mod=True)

        response = self._approve(budget_team_auth_client, step)
        assert response.status_code == 200

        notification = _latest_notification_for(loaded_db, 500)
        approver = loaded_db.get(User, BUDGET_TEAM_USER_ID)
        assert notification.procurement_tracker_step_id == step.id
        assert notification.title == "Modification Award Approved"
        assert notification.message == (
            f"The modification award for Agreement {agreement.display_name} has been approved by "
            f"{approver.full_name}."
        )

    def test_the_initial_awards_approval_keeps_its_wording(
        self, budget_team_auth_client, requested_award_step, loaded_db
    ):
        step, agreement = requested_award_step(is_mod=False)

        response = self._approve(budget_team_auth_client, step)
        assert response.status_code == 200

        notification = _latest_notification_for(loaded_db, 500)
        approver = loaded_db.get(User, BUDGET_TEAM_USER_ID)
        assert notification.procurement_tracker_step_id == step.id
        assert notification.title == "Award Approved"
        assert notification.message == (
            f"The award for Agreement {agreement.display_name} has been approved by {approver.full_name}."
        )
