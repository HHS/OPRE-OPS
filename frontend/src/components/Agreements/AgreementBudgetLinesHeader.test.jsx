import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";
import AgreementBudgetLinesHeader from "./AgreementBudgetLinesHeader";
import { EDIT_DISABLED_TOOLTIPS } from "../../helpers/agreement.helpers";

// Expose the tooltip label in a testable element without the USWDS tooltip DOM mutation.
vi.mock("../UI/USWDS/Tooltip", () => ({
    __esModule: true,
    default: ({ label, children }) => (
        <span>
            <span data-testid="tooltip-label">{label}</span>
            {children}
        </span>
    )
}));

const baseProps = {
    heading: "Budget Lines Summary",
    details: "The summary below shows a breakdown of the agreement total.",
    includeDrafts: false,
    setIncludeDrafts: vi.fn(),
    isEditable: true,
    canUserEdit: true,
    isAgreementNotDeveloped: false,
    allBudgetLinesInReview: false,
    isEditMode: false,
    setIsEditMode: vi.fn(),
    isPreAwardInReview: false,
    isAwardInReview: false,
    isPostPreAwardLocked: false
};

const renderHeader = (props = {}) =>
    render(
        <AgreementBudgetLinesHeader
            {...baseProps}
            {...props}
        />
    );

describe("AgreementBudgetLinesHeader", () => {
    it("renders an enabled Edit button when editable and not in edit mode", async () => {
        const setIsEditMode = vi.fn();
        renderHeader({ isEditable: true, setIsEditMode });

        const editButton = screen.getByRole("button", { name: /Edit/i });
        expect(editButton).toHaveAttribute("id", "edit");
        expect(editButton).not.toHaveAttribute("aria-disabled");
        expect(screen.queryByTestId("tooltip-label")).not.toBeInTheDocument();

        await userEvent.click(editButton);
        expect(setIsEditMode).toHaveBeenCalledWith(true);
    });

    it("renders no Edit button while in edit mode", () => {
        renderHeader({ isEditMode: true });
        expect(screen.queryByRole("button", { name: /Edit/i })).not.toBeInTheDocument();
    });

    // Regression: the "Edit Budget Lines" wizard header (CreateBLIsAndSCs) is already an edit
    // surface, so it passes showEditButton={false}. Neither the enabled nor the disabled Edit
    // button (nor its tooltip) should render there, regardless of isEditable/canUserEdit.
    it("renders no Edit button or tooltip when showEditButton is false", () => {
        renderHeader({ showEditButton: false, isEditable: false, canUserEdit: false });
        expect(screen.queryByRole("button", { name: /Edit/i })).not.toBeInTheDocument();
        expect(screen.queryByTestId("tooltip-label")).not.toBeInTheDocument();
    });

    it("renders no Edit button when showEditButton is false even if editable", () => {
        renderHeader({ showEditButton: false, isEditable: true });
        expect(screen.queryByRole("button", { name: /Edit/i })).not.toBeInTheDocument();
    });

    it("shows a disabled Edit button with the team-member tooltip for a non-team-member", () => {
        renderHeader({ isEditable: false, canUserEdit: false });

        const editButton = screen.getByRole("button", { name: /Edit/i });
        expect(editButton).toHaveAttribute("aria-disabled", "true");
        expect(editButton).toHaveAttribute("data-cy", "edit-disabled");
        expect(editButton).toHaveAttribute("tabindex", "0");
        expect(screen.getByTestId("tooltip-label")).toHaveTextContent(EDIT_DISABLED_TOOLTIPS.notTeamMember);
    });

    it("shows the pre-award tooltip when a team member views a pre-award agreement", () => {
        renderHeader({ isEditable: false, canUserEdit: true, isPreAwardInReview: true });
        expect(screen.getByTestId("tooltip-label")).toHaveTextContent(EDIT_DISABLED_TOOLTIPS.preAwardInReview);
    });

    it("calls it Pre-Execution when the approval in review is a contract mod's", () => {
        renderHeader({ isEditable: false, canUserEdit: true, isPreAwardInReview: true, isContractMod: true });
        expect(screen.getByTestId("tooltip-label")).toHaveTextContent(
            "This agreement is In Review for Pre-Execution Approval. Edits or changes cannot be made at this time"
        );
    });

    it("shows the award tooltip when a team member views an award-review agreement", () => {
        renderHeader({ isEditable: false, canUserEdit: true, isAwardInReview: true });
        expect(screen.getByTestId("tooltip-label")).toHaveTextContent(EDIT_DISABLED_TOOLTIPS.awardInReview);
    });

    it("shows the all-budget-lines-in-review tooltip", () => {
        renderHeader({ isEditable: false, canUserEdit: true, allBudgetLinesInReview: true });
        expect(screen.getByTestId("tooltip-label")).toHaveTextContent(EDIT_DISABLED_TOOLTIPS.allBudgetLinesInReview);
    });

    it("prioritizes the team-member tooltip over review-state tooltips", () => {
        renderHeader({ isEditable: false, canUserEdit: false, isAwardInReview: true });
        expect(screen.getByTestId("tooltip-label")).toHaveTextContent(EDIT_DISABLED_TOOLTIPS.notTeamMember);
    });
});
