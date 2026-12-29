"""Notification title constants for pre-award approval workflow."""


class PreAwardNotificationTitle:
    """Notification titles for pre-award approval process."""

    APPROVAL_REQUEST = "Pre-Award Approval Request"
    APPROVAL_DECLINED = "Pre-Award Approval Declined"
    REQUISITION_APPROVED = "Pre-Award Requisition Approved"
    BUDGET_TEAM_REVIEW_REQUIRED = "Budget Team Requisition Review Required"
    # A contract mod's versions of the requester's outcome alerts (OPS-6513, per Figma).
    MOD_APPROVAL_DECLINED = "Modification Pre-Execution Declined"
    MOD_REQUISITION_APPROVED = "Modification Pre-Execution Approved"


class AwardNotificationTitle:
    """Notification titles for award approval process."""

    APPROVAL_REQUEST = "Award Approval Request"
    APPROVED = "Award Approved"
    # A contract mod's version of the requester's outcome alert (OPS-6513).
    MOD_APPROVED = "Modification Award Approved"
