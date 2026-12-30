import React from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { setupStore } from "../../../store";
import AgreementProcurementTracker from "./AgreementProcurementTracker";

// Mock the API hooks
vi.mock("../../../api/opsAPI", () => ({
    useGetProcurementTrackersByAgreementIdQuery: vi.fn(),
    useUpdateProcurementTrackerStepMutation: vi.fn(),
    useGetUsersQuery: vi.fn(),
    useGetVersionQuery: vi.fn()
}));

// Declare the blocker spy with vi.hoisted() so it is available inside the vi.mock() factory,
// which is hoisted to the top of the file above all const declarations.
const mockUseUnsavedChangesBlocker = vi.hoisted(() => vi.fn());

// Mock the navigation blocker hook so tests don't need a data router
const mockSetShowBlockerModal = vi.fn();
const mockBlockerReturn = {
    showBlockerModal: false,
    setShowBlockerModal: mockSetShowBlockerModal,
    blockerModalProps: {}
};

// Wire up the spy — default implementation returns mockBlockerReturn
vi.mock("../../../hooks/useUnsavedChangesBlocker.hooks", () => ({
    default: (...args) => mockUseUnsavedChangesBlocker(...args)
}));

// Mock SaveChangesAndExitModal so blocker modal tests work without USWDS modal plumbing.
// The source imports it as a default import, so we export both default and named.
vi.mock("../../../components/UI/Modals/SaveChangesAndExitModal", () => {
    const Mock = ({ heading, actionButtonText, secondaryButtonText }) => (
        <div data-testid="save-changes-modal">
            <p>{heading}</p>
            <button type="button">{actionButtonText}</button>
            <button type="button">{secondaryButtonText}</button>
        </div>
    );
    return { default: Mock, SaveChangesAndExitModal: Mock };
});

// Mock DebugCode component
vi.mock("../../../components/DebugCode", () => ({
    default: () => <div data-testid="debug-code">Debug Code</div>
}));

// Mock StepIndicator component
vi.mock("../../../components/UI/StepIndicator", () => ({
    default: ({ steps, currentStep }) => (
        <div
            data-testid="step-indicator"
            data-steps={steps.join("|")}
        >
            Step {currentStep} of {steps.length}
        </div>
    )
}));

// Mock Accordion component
vi.mock("../../../components/UI/Accordion", () => ({
    default: function MockAccordion({ heading, children, isClosed }) {
        const [isOpen, setIsOpen] = React.useState(!isClosed);

        return (
            <div data-testid="accordion">
                <button
                    type="button"
                    data-testid="accordion-heading"
                    aria-expanded={isOpen}
                    onClick={() => setIsOpen((previous) => !previous)}
                >
                    {heading}
                </button>
                {isOpen && <div data-testid="accordion-content">{children}</div>}
            </div>
        );
    }
}));

// Mock UsersComboBox component
vi.mock("../../../components/Agreements/UsersComboBox", () => ({
    default: ({ label, selectedUser, setSelectedUser, isDisabled, users }) => (
        <div
            data-testid="users-combobox"
            data-users-count={users?.length || 0}
            data-selected-user-id={selectedUser?.id ?? ""}
        >
            <label>{label}</label>
            <button
                disabled={isDisabled}
                onClick={() => setSelectedUser({ id: 1, full_name: "Test User" })}
            >
                Select User
            </button>
            {users?.map((user) => (
                <div
                    key={user.id}
                    data-testid={`user-option-${user.id}`}
                >
                    {user.full_name}
                </div>
            ))}
        </div>
    )
}));

// Mock TextArea component
vi.mock("../../../components/UI/Form/TextArea", () => ({
    default: ({ name, label, value, onChange, isDisabled }) => (
        <div data-testid="textarea">
            <label>{label}</label>
            <textarea
                data-testid="textarea-input"
                name={name}
                value={value}
                onChange={(e) => onChange(name, e.target.value)}
                disabled={isDisabled}
            />
        </div>
    )
}));

// Mock DatePicker component
vi.mock("../../../components/UI/USWDS/DatePicker", () => ({
    default: ({ label, value, onChange, isDisabled }) => (
        <div data-testid="datepicker">
            <label>{label}</label>
            <input
                data-testid="datepicker-input"
                type="text"
                value={value}
                onChange={onChange}
                disabled={isDisabled}
            />
        </div>
    )
}));

vi.mock("../../../components/Agreements/ProcurementTracker/ProcurementTrackerStepTwo", () => ({
    default: ({ stepStatus, stepTwoData, isDisabled, onDirtyChange }) => (
        <div
            data-testid="procurement-step-two"
            data-step-status={stepStatus}
            data-step-data-id={stepTwoData?.id}
            data-is-disabled={isDisabled}
            data-has-dirty-change={onDirtyChange !== undefined ? "true" : "false"}
        >
            {stepStatus === "COMPLETED" ? "Step Two Completed" : "Step Two Form"}
        </div>
    )
}));

vi.mock("../../../components/Agreements/ProcurementTracker/ProcurementTrackerStepThree", () => ({
    default: ({ stepStatus, stepThreeData, isDisabled, onDirtyChange }) => (
        <div
            data-testid="procurement-step-three"
            data-step-status={stepStatus}
            data-step-data-id={stepThreeData?.id}
            data-is-disabled={String(isDisabled)}
            data-has-dirty-change={onDirtyChange !== undefined ? "true" : "false"}
        >
            <p>
                Once the Procurement Shop has posted the Solicitation and it&apos;s &quot;on the street&quot;, enter the
                Solicitation Start and End Dates. After all proposals are received, vendor questions have been answered,
                and evaluations are starting, check this step as complete.
            </p>
            {stepStatus === "ACTIVE" && <input type="checkbox" />}
            {stepStatus === "COMPLETED" ? "Step Three Completed" : "Step Three Form"}
        </div>
    )
}));

vi.mock("../../../components/Agreements/ProcurementTracker/ProcurementTrackerStepFour", () => ({
    default: ({ stepStatus, stepFourData, isDisabled, onDirtyChange }) => (
        <div
            data-testid="procurement-step-four"
            data-step-status={stepStatus}
            data-step-data-id={stepFourData?.id}
            data-is-disabled={isDisabled}
            data-has-dirty-change={onDirtyChange !== undefined ? "true" : "false"}
        >
            {stepStatus === "COMPLETED" ? "Step Four Completed" : "Step Four Form"}
        </div>
    )
}));

vi.mock("../../../components/Agreements/ProcurementTracker/ProcurementTrackerStepSix", () => ({
    default: ({ stepStatus, isDisabled, onDirtyChange, budgetLineItems }) => (
        <div
            data-testid="procurement-step-six"
            data-budget-line-ids={(budgetLineItems ?? []).map((bli) => bli.id).join(",")}
            data-step-status={stepStatus}
            data-is-disabled={isDisabled}
            data-has-dirty-change={onDirtyChange !== undefined ? "true" : "false"}
        >
            {(stepStatus === "ACTIVE" || stepStatus === "PENDING") && (
                <>
                    <p>
                        Once you receive the signed award, please send it to the Budget Team and click Request Award
                        Approval below. During this process you will add CLINs, and update the Vendor and Vendor Type.
                    </p>
                    <input type="checkbox" />
                </>
            )}
            {stepStatus === "COMPLETED" ? "Step Six Completed" : "Step Six Form"}
            <button
                type="button"
                onClick={() => onDirtyChange && onDirtyChange(true)}
                data-testid="step-six-trigger-dirty"
            >
                Trigger dirty
            </button>
        </div>
    )
}));

// Mock constants module
// Note: STEP_5 is false — ProcurementTrackerStepFive is never rendered in unit tests;
// its onDirtyChange wiring is covered by E2E tests only.
vi.mock("../../../constants", () => ({
    IS_PROCUREMENT_TRACKER_READY_MAP: {
        STEP_1: true,
        STEP_2: true,
        STEP_3: true,
        STEP_4: true,
        STEP_5: false,
        STEP_6: true
    }
}));

// Mock user hooks
vi.mock("../../../hooks/user.hooks", () => ({
    default: vi.fn(),
    useIsUserSuperUser: vi.fn(),
    useIsUserOnlyProcurementTeam: vi.fn().mockReturnValue(false),
    useCanEditByRole: vi.fn().mockReturnValue(true)
}));

// Mock vest suite for Step One
vi.mock("../../../components/Agreements/ProcurementTracker/ProcurementTrackerStepOne/suite", () => ({
    default: {
        run: vi.fn(),
        get: vi.fn(() => ({
            hasErrors: () => false,
            getErrors: () => ({}),
            hasWarnings: () => false,
            getWarnings: () => ({})
        })),
        reset: vi.fn()
    }
}));

// Mock formatDateToMonthDayYear helper
vi.mock("../../../helpers/utils", async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        formatDateToMonthDayYear: vi.fn((date) => {
            if (!date) return "";
            return new Date(date).toLocaleDateString("en-US", {
                year: "numeric",
                month: "long",
                day: "numeric"
            });
        }),
        formatDateForApi: vi.fn((date) => date),
        getLocalISODate: vi.fn(() => "2024-01-30")
    };
});

// Mock Tag component
vi.mock("../../../components/UI/Tag", () => ({
    default: ({ text, tagStyle }) => (
        <span
            data-testid="tag"
            data-tag-style={tagStyle}
        >
            {text}
        </span>
    )
}));

import {
    useGetProcurementTrackersByAgreementIdQuery,
    useUpdateProcurementTrackerStepMutation,
    useGetUsersQuery,
    useGetVersionQuery
} from "../../../api/opsAPI";
import useGetUserFullNameFromId, { useIsUserSuperUser, useCanEditByRole } from "../../../hooks/user.hooks";

describe("AgreementProcurementTracker", () => {
    const mockAgreement = {
        id: 13,
        name: "Test Agreement",
        authorized_user_ids: [1, 2, 3],
        _meta: {
            isEditable: true
        }
    };

    const mockTrackerData = {
        data: [
            {
                id: 4,
                agreement_id: 13,
                display_name: "ProcurementTracker#4",
                status: "ACTIVE",
                tracker_type: "DEFAULT",
                active_step_number: 4,
                created_on: "2024-01-18T08:00:00.000Z",
                updated_on: "2024-01-23T10:30:00.000Z",
                steps: []
            }
        ]
    };

    // Helper to render component with required wrappers
    const renderWithProviders = (component) => {
        return render(
            <Provider store={setupStore()}>
                <MemoryRouter>{component}</MemoryRouter>
            </Provider>
        );
    };

    beforeEach(() => {
        vi.clearAllMocks();
        // Restore the blocker hook spy's default implementation after clearAllMocks resets it,
        // and reset its call history for per-test assertions.
        mockUseUnsavedChangesBlocker.mockImplementation(() => mockBlockerReturn);
        mockUseUnsavedChangesBlocker.mockClear();
        // Reset console.log mock
        vi.spyOn(console, "log").mockImplementation(() => {});
        // Mock the mutation hook with default implementation
        useUpdateProcurementTrackerStepMutation.mockReturnValue([
            vi.fn().mockReturnValue({
                unwrap: vi.fn().mockResolvedValue({ data: {} })
            }),
            { isLoading: false }
        ]);
        // Mock the users query with default implementation
        useGetUsersQuery.mockReturnValue({
            data: [{ id: 1, full_name: "Test User", email: "test@example.com" }],
            isLoading: false,
            error: undefined
        });
        // Mock the version query with the modified-LOE flag on by default
        useGetVersionQuery.mockReturnValue({
            data: { enable_modified_loe_edits: true }
        });
        // Mock useGetUserFullNameFromId
        useGetUserFullNameFromId.mockReturnValue("Test User");
        // Mock useIsUserSuperUser to return false by default (non-super-user)
        useIsUserSuperUser.mockReturnValue(false);
    });

    afterEach(() => {
        if (console.log.mockRestore) {
            console.log.mockRestore();
        }
    });

    it("renders loading state", () => {
        useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
            data: undefined,
            isLoading: true,
            isError: false
        });

        renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

        expect(screen.getByText("Loading procurement tracker...")).toBeInTheDocument();
    });

    it("renders error state", () => {
        useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
            data: undefined,
            isLoading: false,
            isError: true
        });

        renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

        expect(screen.getByText("Error loading procurement tracker data")).toBeInTheDocument();
    });

    // Note: step availability flags are validated in E2E tests.
    // since it's a module-level constant that's difficult to mock properly in unit tests

    it("renders procurement tracker with default steps when no active tracker found", () => {
        const inactiveTrackerData = {
            data: [
                {
                    id: 4,
                    agreement_id: 13,
                    status: "INACTIVE",
                    active_step_number: 1,
                    steps: []
                }
            ]
        };

        useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
            data: inactiveTrackerData,
            isLoading: false,
            isError: false
        });

        renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

        // Should render the tracker UI
        expect(screen.getByText("Procurement Tracker")).toBeInTheDocument();
        expect(screen.getByTestId("step-indicator")).toBeInTheDocument();

        // Should render accordions with default steps
        const accordions = screen.getAllByTestId("accordion");
        expect(accordions).toHaveLength(6); // All 6 wizard steps

        // Should render step 1 heading
        const stepOneHeading = screen.getByTestId("step-builder-heading-default-step-1");
        expect(stepOneHeading).toHaveTextContent(/1\s+of\s+6\s+Acquisition Planning/);
        expect(stepOneHeading).toHaveClass("step-builder-accordion__heading--read-only");
    });

    it("disables step 1 form controls for inactive tracker after expanding accordion", () => {
        const inactiveTrackerData = {
            data: [
                {
                    id: 4,
                    agreement_id: 13,
                    status: "INACTIVE",
                    active_step_number: 1,
                    steps: []
                }
            ]
        };

        useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
            data: inactiveTrackerData,
            isLoading: false,
            isError: false
        });

        renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

        const firstAccordionHeading = screen.getAllByTestId("accordion-heading")[0];
        if (firstAccordionHeading.getAttribute("aria-expanded") === "false") {
            fireEvent.click(firstAccordionHeading);
        }

        expect(screen.getByRole("checkbox")).toBeDisabled();
        expect(screen.getByText("Select User")).toBeDisabled();
        expect(screen.getByTestId("datepicker-input")).toBeDisabled();
        expect(screen.getByTestId("textarea-input")).toBeDisabled();
    });

    it("renders procurement tracker with step indicator when data is available", () => {
        useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
            data: mockTrackerData,
            isLoading: false,
            isError: false
        });

        renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

        expect(screen.getByText("Procurement Tracker")).toBeInTheDocument();
        expect(
            screen.getByText(
                "Follow the steps below to complete the procurement process for Budget Lines in Executing Status."
            )
        ).toBeInTheDocument();
        expect(screen.getByTestId("step-indicator")).toBeInTheDocument();
        expect(screen.getByText("Step 4 of 6")).toBeInTheDocument();
    });

    it("shows the procurement tracker is coming soon when the agreement is awarded", () => {
        useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
            data: mockTrackerData,
            isLoading: false,
            isError: false
        });

        renderWithProviders(<AgreementProcurementTracker agreement={{ ...mockAgreement, is_awarded: true }} />);

        expect(screen.getByText("Procurement Tracker For Modifications Is Coming Soon")).toBeInTheDocument();
    });

    it("does not show the procurement tracker coming-soon message when the agreement is not awarded", () => {
        useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
            data: mockTrackerData,
            isLoading: false,
            isError: false
        });

        renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

        expect(screen.queryByText("Procurement Tracker For Modifications Is Coming Soon")).not.toBeInTheDocument();
    });

    it("does not show the procurement tracker coming-soon message when the modified-LOE flag is off", () => {
        useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
            data: mockTrackerData,
            isLoading: false,
            isError: false
        });
        useGetVersionQuery.mockReturnValue({
            data: { enable_modified_loe_edits: false }
        });

        renderWithProviders(<AgreementProcurementTracker agreement={{ ...mockAgreement, is_awarded: true }} />);

        expect(screen.queryByText("Procurement Tracker For Modifications Is Coming Soon")).not.toBeInTheDocument();
    });

    it("defaults to step 1 when active_step_number is not provided", () => {
        const trackerWithoutStep = {
            data: [
                {
                    id: 4,
                    agreement_id: 13,
                    status: "ACTIVE",
                    active_step_number: null,
                    steps: []
                }
            ]
        };

        useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
            data: trackerWithoutStep,
            isLoading: false,
            isError: false
        });

        renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

        expect(screen.getByText("Step 1 of 6")).toBeInTheDocument();
    });

    it("skips API query when agreement ID is not provided", () => {
        const mockQueryFn = vi.fn().mockReturnValue({
            data: undefined,
            isLoading: false,
            isError: false
        });
        useGetProcurementTrackersByAgreementIdQuery.mockImplementation(mockQueryFn);

        renderWithProviders(<AgreementProcurementTracker agreement={{ id: null }} />);

        expect(mockQueryFn).toHaveBeenCalledWith(null, {
            skip: true,
            refetchOnMountOrArgChange: true
        });
    });

    it("renders procurement tracker with default steps when tracker array is empty", () => {
        const emptyTrackerData = {
            data: []
        };

        useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
            data: emptyTrackerData,
            isLoading: false,
            isError: false
        });

        renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

        // Should render the tracker UI
        expect(screen.getByText("Procurement Tracker")).toBeInTheDocument();
        expect(screen.getByTestId("step-indicator")).toBeInTheDocument();

        // Should render accordions with default steps
        const accordions = screen.getAllByTestId("accordion");
        expect(accordions).toHaveLength(6); // All 6 wizard steps
    });

    it("renders with default step 0 in indicator when there is no active tracker", () => {
        const inactiveTrackerData = {
            data: [
                {
                    id: 4,
                    agreement_id: 13,
                    status: "INACTIVE",
                    active_step_number: 1,
                    steps: []
                }
            ]
        };

        useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
            data: inactiveTrackerData,
            isLoading: false,
            isError: false
        });

        renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

        // StepIndicator should not show an active/current step for read-only no-active-tracker mode
        expect(screen.getByText("Step 0 of 6")).toBeInTheDocument();

        // All accordions should render with default steps
        const accordions = screen.getAllByTestId("accordion");
        expect(accordions).toHaveLength(6);
    });

    describe("Accordion and Step 1 Functionality", () => {
        const mockTrackerWithSteps = {
            data: [
                {
                    id: 4,
                    agreement_id: 13,
                    display_name: "ProcurementTracker#4",
                    status: "ACTIVE",
                    tracker_type: "DEFAULT",
                    active_step_number: 1,
                    steps: [
                        {
                            id: 101,
                            step_number: 1,
                            step_type: "Pre-Solicitation",
                            status: "PENDING"
                        },
                        {
                            id: 102,
                            step_number: 2,
                            step_type: "Solicitation",
                            status: "PENDING"
                        }
                    ]
                }
            ]
        };

        let consoleLogSpy;

        beforeEach(() => {
            // Mock the mutation hook
            useUpdateProcurementTrackerStepMutation.mockReturnValue([
                vi.fn().mockResolvedValue({ data: {} }),
                { isLoading: false }
            ]);
            // Mock the users query for UsersComboBox
            useGetUsersQuery.mockReturnValue({
                data: [{ id: 1, full_name: "Test User", email: "test@example.com" }],
                isLoading: false,
                error: undefined
            });
            // Mock console.log
            consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});
        });

        afterEach(() => {
            if (consoleLogSpy) {
                consoleLogSpy.mockRestore();
            }
        });

        it("renders accordions for each step", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithSteps,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            const accordions = screen.getAllByTestId("accordion");
            expect(accordions).toHaveLength(2);
        });

        it("renders accordion with correct heading for step 1", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithSteps,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            const heading = screen.getByTestId("step-builder-heading-101");
            expect(heading).toBeInTheDocument();
            expect(heading).toHaveTextContent(/1\s+of\s+6\s+Pre-Solicitation/);
        });

        it("renders steps sorted ascending by step_number", () => {
            const outOfOrderSteps = {
                data: [
                    {
                        id: 4,
                        agreement_id: 13,
                        status: "ACTIVE",
                        active_step_number: 2,
                        steps: [
                            {
                                id: 102,
                                step_number: 2,
                                step_type: "SOLICITATION",
                                status: "ACTIVE"
                            },
                            {
                                id: 101,
                                step_number: 1,
                                step_type: "PRE_SOLICITATION",
                                status: "COMPLETED"
                            }
                        ]
                    }
                ]
            };

            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: outOfOrderSteps,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            const headings = screen.getAllByTestId("accordion-heading");
            // Step 1 is COMPLETED so it shows a check icon instead of "1"
            expect(headings[0]).toHaveTextContent(/of\s+6\s+Pre Solicitation/);
            expect(headings[1]).toHaveTextContent(/2\s+of\s+6\s+Solicitation/);
        });

        it("renders step 1 content when accordion is open", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithSteps,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            expect(
                screen.getByText(/Once the pre-solicitation package is sufficiently drafted and signed by all parties/)
            ).toBeInTheDocument();
            expect(screen.getByRole("checkbox")).toBeInTheDocument();
            expect(screen.getByTestId("users-combobox")).toBeInTheDocument();
            expect(screen.getByTestId("datepicker")).toBeInTheDocument();
            expect(screen.getByTestId("textarea")).toBeInTheDocument();
        });

        it("renders step 1 checkbox with correct label", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithSteps,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            const checkbox = screen.getByRole("checkbox");
            expect(checkbox).toHaveAttribute("id", "step-1-checkbox");
            expect(
                screen.getByText(/The pre-solicitation package has been sent to the Procurement Shop/)
            ).toBeInTheDocument();
        });

        it("disables UsersComboBox when checkbox is not checked", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithSteps,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            const checkbox = screen.getByRole("checkbox");
            expect(checkbox).not.toBeChecked();

            const userSelectButton = screen.getByText("Select User");
            expect(userSelectButton).toBeDisabled();
        });

        it("enables UsersComboBox when checkbox is checked", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithSteps,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            const checkbox = screen.getByRole("checkbox");
            fireEvent.click(checkbox);

            expect(checkbox).toBeChecked();

            const userSelectButton = screen.getByText("Select User");
            expect(userSelectButton).not.toBeDisabled();
        });

        it("enables DatePicker when checkbox is checked", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithSteps,
                isLoading: false,
                isError: false
            });

            const { rerender } = renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            const checkbox = screen.getByRole("checkbox");
            const dateInput = screen.getByTestId("datepicker-input");

            expect(dateInput).toBeDisabled();

            fireEvent.click(checkbox);

            // Force a re-render to pick up state changes
            rerender(
                <Provider store={setupStore()}>
                    <MemoryRouter>
                        <AgreementProcurementTracker agreement={mockAgreement} />
                    </MemoryRouter>
                </Provider>
            );

            // After clicking checkbox, date picker should be enabled
            const dateInputAfter = screen.getByTestId("datepicker-input");
            expect(dateInputAfter).not.toBeDisabled();
        });

        it("TextArea is enabled regardless of checkbox state", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithSteps,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            const textarea = screen.getByTestId("textarea-input");
            expect(textarea).not.toBeDisabled();
        });

        it("renders Cancel and Complete Step 1 buttons", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithSteps,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            expect(screen.getByText("Cancel")).toBeInTheDocument();
            expect(screen.getByText("Complete Step 1")).toBeInTheDocument();
        });

        it("calls handleStep1Complete when Complete Step 1 button is clicked", async () => {
            const mockPatchStepOne = vi.fn().mockReturnValue({
                unwrap: vi.fn().mockResolvedValue({ data: {} })
            });

            useUpdateProcurementTrackerStepMutation.mockReturnValue([mockPatchStepOne, { isLoading: false }]);

            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithSteps,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            // Enable the form by checking the checkbox first
            const checkbox = screen.getByRole("checkbox");
            fireEvent.click(checkbox);

            // Select a user
            const userSelectButton = screen.getByText("Select User");
            fireEvent.click(userSelectButton);

            // Set date (MM/DD/YYYY format expected by validation)
            const dateInput = screen.getByTestId("datepicker-input");
            fireEvent.change(dateInput, { target: { value: "01/15/2024" } });

            // Now click complete button
            const completeButton = screen.getByText("Complete Step 1");
            fireEvent.click(completeButton);

            await waitFor(() => {
                expect(mockPatchStepOne).toHaveBeenCalledWith({
                    stepId: 101,
                    data: expect.objectContaining({
                        status: "COMPLETED"
                    })
                });
            });
        });

        it("only renders step 1 content inside step 1 accordion", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithSteps,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            // Step 1 content should be present (accordion is open for active step)
            expect(screen.getByRole("checkbox")).toBeInTheDocument();
            expect(screen.getByTestId("users-combobox")).toBeInTheDocument();

            // Step 2 accordion heading should exist but content should be closed
            expect(screen.getByTestId("step-builder-heading-102")).toBeInTheDocument();
        });

        it("renders UsersComboBox with correct label", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithSteps,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            expect(screen.getByText("Task Completed By")).toBeInTheDocument();
        });

        it("renders DatePicker with correct label and hint", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithSteps,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            expect(screen.getByText("Date Completed")).toBeInTheDocument();
        });

        it("renders TextArea with correct label", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithSteps,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            expect(screen.getByText("Notes (optional)")).toBeInTheDocument();
        });

        it("disables Complete Step 1 button when required fields are missing", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithSteps,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            const completeButton = screen.getByText("Complete Step 1");
            expect(completeButton).toBeDisabled();
        });

        it("renders step 2 content when step 2 is active", () => {
            const mockTrackerWithActiveStepTwo = {
                data: [
                    {
                        id: 4,
                        agreement_id: 13,
                        display_name: "ProcurementTracker#4",
                        status: "ACTIVE",
                        tracker_type: "DEFAULT",
                        active_step_number: 2,
                        steps: [
                            {
                                id: 101,
                                step_number: 1,
                                step_type: "ACQUISITION_PLANNING",
                                status: "COMPLETED"
                            },
                            {
                                id: 102,
                                step_number: 2,
                                step_type: "PRE_SOLICITATION",
                                status: "ACTIVE"
                            }
                        ]
                    }
                ]
            };

            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithActiveStepTwo,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            expect(screen.getByTestId("procurement-step-two")).toHaveTextContent("Step Two Form");
            expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
        });

        it("renders step 4 content when active step is 4", () => {
            const mockTrackerWithActiveStepFour = {
                data: [
                    {
                        id: 4,
                        agreement_id: 13,
                        display_name: "ProcurementTracker#4",
                        status: "ACTIVE",
                        tracker_type: "DEFAULT",
                        active_step_number: 4,
                        steps: [
                            {
                                id: 101,
                                step_number: 1,
                                step_type: "ACQUISITION_PLANNING",
                                status: "COMPLETED"
                            },
                            {
                                id: 104,
                                step_number: 4,
                                step_type: "EVALUATION",
                                status: "ACTIVE"
                            }
                        ]
                    }
                ]
            };

            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithActiveStepFour,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            expect(screen.getByTestId("procurement-step-four")).toHaveTextContent("Step Four Form");
        });

        it.each([
            [3, "SOLICITATION", /Once the Procurement Shop has posted the Solicitation/],
            [5, "PRE_AWARD", /All agreements need Pre-Award Approval before the Final Consensus Memo/],
            [
                6,
                "AWARD",
                /Once you receive the signed award, please send it to the Budget Team and click Request Award Approval below/
            ]
        ])(
            "renders step %i instructional content when that step is active",
            (activeStepNumber, activeStepType, expectedInstructionalText) => {
                const mockTrackerWithActiveInstructionalStep = {
                    data: [
                        {
                            id: 4,
                            agreement_id: 13,
                            display_name: "ProcurementTracker#4",
                            status: "ACTIVE",
                            tracker_type: "DEFAULT",
                            active_step_number: activeStepNumber,
                            steps: [
                                {
                                    id: 101,
                                    step_number: 1,
                                    step_type: "ACQUISITION_PLANNING",
                                    status: "COMPLETED"
                                },
                                {
                                    id: 100 + activeStepNumber,
                                    step_number: activeStepNumber,
                                    step_type: activeStepType,
                                    status: "ACTIVE"
                                }
                            ]
                        }
                    ]
                };

                useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                    data: mockTrackerWithActiveInstructionalStep,
                    isLoading: false,
                    isError: false
                });

                renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

                expect(screen.getByText(expectedInstructionalText)).toBeInTheDocument();

                // Steps 3 and 6 have checkboxes, other steps don't
                const checkbox = screen.queryByRole("checkbox");
                const shouldHaveCheckbox = activeStepNumber === 3 || activeStepNumber === 6;

                expect(checkbox !== null).toBe(shouldHaveCheckbox);
            }
        );
    });

    describe("Step 1 Completed State", () => {
        const mockTrackerWithCompletedStep = {
            data: [
                {
                    id: 4,
                    agreement_id: 13,
                    display_name: "ProcurementTracker#4",
                    status: "ACTIVE",
                    tracker_type: "DEFAULT",
                    active_step_number: 1,
                    steps: [
                        {
                            id: 101,
                            step_number: 1,
                            step_type: "Pre-Solicitation",
                            status: "COMPLETED",
                            task_completed_by: 5,
                            date_completed: "2024-01-15T00:00:00.000Z",
                            notes: "Pre-solicitation package sent successfully"
                        },
                        {
                            id: 102,
                            step_number: 2,
                            step_type: "Solicitation",
                            status: "PENDING"
                        }
                    ]
                }
            ]
        };

        beforeEach(() => {
            useGetUserFullNameFromId.mockReturnValue("John Doe");
        });

        it("renders completed state for step 1", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithCompletedStep,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            expect(
                screen.getByText(/When the pre-solicitation package has been sufficiently drafted and signed/)
            ).toBeInTheDocument();
            expect(
                screen.getByText("The pre-solicitation package has been sent to the Procurement Shop for review")
            ).toBeInTheDocument();
        });

        it("renders Completed By tag with user name", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithCompletedStep,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            expect(screen.getByText("Completed By")).toBeInTheDocument();
            const tags = screen.getAllByTestId("tag");
            expect(tags.some((tag) => tag.textContent === "John Doe")).toBe(true);
        });

        it("renders Date Completed tag with formatted date", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithCompletedStep,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            expect(screen.getByText("Date Completed")).toBeInTheDocument();
            const tags = screen.getAllByTestId("tag");
            // The date should be formatted by formatDateToMonthDayYear
            expect(tags.some((tag) => tag.textContent.includes("January") || tag.textContent.includes("2024"))).toBe(
                true
            );
        });

        it("renders Notes in completed state", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithCompletedStep,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            expect(screen.getByText("Notes")).toBeInTheDocument();
            expect(screen.getByText("Pre-solicitation package sent successfully")).toBeInTheDocument();
        });

        it("does not render form elements in completed state", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithCompletedStep,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
            expect(screen.queryByTestId("users-combobox")).not.toBeInTheDocument();
            expect(screen.queryByTestId("datepicker")).not.toBeInTheDocument();
            expect(screen.queryByTestId("textarea")).not.toBeInTheDocument();
            expect(screen.queryByText("Complete Step 1")).not.toBeInTheDocument();
            expect(screen.queryByText("Cancel")).not.toBeInTheDocument();
        });

        it("renders tags with correct styling", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithCompletedStep,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            const tags = screen.getAllByTestId("tag");
            tags.forEach((tag) => {
                expect(tag).toHaveAttribute("data-tag-style", "primaryDarkTextLightBackground");
            });
        });
    });

    describe("Step 2 Wiring", () => {
        it("renders step 2 content when active step is 2", () => {
            const trackerWithActiveStepTwo = {
                data: [
                    {
                        id: 4,
                        agreement_id: 13,
                        status: "ACTIVE",
                        active_step_number: 2,
                        steps: [
                            {
                                id: 101,
                                step_number: 1,
                                step_type: "PRE_SOLICITATION",
                                status: "COMPLETED"
                            },
                            {
                                id: 102,
                                step_number: 2,
                                step_type: "SOLICITATION",
                                status: "ACTIVE"
                            }
                        ]
                    }
                ]
            };

            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: trackerWithActiveStepTwo,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            expect(screen.getByText("Step 2 of 6")).toBeInTheDocument();
            expect(screen.getByTestId("procurement-step-two")).toHaveTextContent("Step Two Form");
        });

        it("passes step 2 data into ProcurementTrackerStepTwo", () => {
            const trackerWithStepTwoData = {
                data: [
                    {
                        id: 4,
                        agreement_id: 13,
                        status: "ACTIVE",
                        active_step_number: 2,
                        steps: [
                            {
                                id: 101,
                                step_number: 1,
                                step_type: "PRE_SOLICITATION",
                                status: "COMPLETED"
                            },
                            {
                                id: 102,
                                step_number: 2,
                                step_type: "SOLICITATION",
                                status: "PENDING",
                                target_completion_date: "01/30/2024"
                            }
                        ]
                    }
                ]
            };

            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: trackerWithStepTwoData,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            expect(screen.getByTestId("procurement-step-two")).toHaveAttribute("data-step-data-id", "102");
            expect(screen.getByTestId("procurement-step-two")).toHaveAttribute("data-step-status", "PENDING");
        });

        it("renders completed state for step 2 when status is COMPLETED", () => {
            const trackerWithCompletedStepTwo = {
                data: [
                    {
                        id: 4,
                        agreement_id: 13,
                        status: "ACTIVE",
                        active_step_number: 2,
                        steps: [
                            {
                                id: 101,
                                step_number: 1,
                                step_type: "PRE_SOLICITATION",
                                status: "COMPLETED"
                            },
                            {
                                id: 102,
                                step_number: 2,
                                step_type: "SOLICITATION",
                                status: "COMPLETED"
                            }
                        ]
                    }
                ]
            };

            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: trackerWithCompletedStepTwo,
                isLoading: false,
                isError: false
            });

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            expect(screen.getByTestId("procurement-step-two")).toHaveTextContent("Step Two Completed");
            expect(screen.getByTestId("procurement-step-two")).toHaveAttribute("data-step-status", "COMPLETED");
        });
    });

    describe("Authorized Users Filtering", () => {
        const mockTrackerWithSteps = {
            data: [
                {
                    id: 4,
                    agreement_id: 13,
                    status: "ACTIVE",
                    active_step_number: 1,
                    steps: [
                        {
                            id: 101,
                            step_number: 1,
                            step_type: "Pre-Solicitation",
                            status: "PENDING"
                        }
                    ]
                }
            ]
        };

        const mockAllUsers = [
            { id: 1, full_name: "Amy Madigan", email: "amy@example.com" },
            { id: 2, full_name: "John Doe", email: "john@example.com" },
            { id: 3, full_name: "Jane Smith", email: "jane@example.com" },
            { id: 4, full_name: "Bob Wilson", email: "bob@example.com" },
            { id: 5, full_name: "Alice Brown", email: "alice@example.com" }
        ];

        it("filters users by agreement.authorized_user_ids and passes filtered list to step components", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithSteps,
                isLoading: false,
                isError: false
            });

            useGetUsersQuery.mockReturnValue({
                data: mockAllUsers,
                isLoading: false,
                error: undefined
            });

            const mockAgreementWithAuthorizedUsers = {
                id: 13,
                authorized_user_ids: [1, 3, 5] // Only Amy, Jane, and Alice are authorized
            };

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreementWithAuthorizedUsers} />);

            // Verify that UsersComboBox is rendered (which receives the filtered users)
            expect(screen.getByTestId("users-combobox")).toBeInTheDocument();
            expect(screen.getByText("Task Completed By")).toBeInTheDocument();

            // Verify that only the 3 authorized users are passed to the component
            const comboBox = screen.getByTestId("users-combobox");
            expect(comboBox).toHaveAttribute("data-users-count", "3");

            // Verify the specific authorized users are present
            expect(screen.getByTestId("user-option-1")).toHaveTextContent("Amy Madigan");
            expect(screen.getByTestId("user-option-3")).toHaveTextContent("Jane Smith");
            expect(screen.getByTestId("user-option-5")).toHaveTextContent("Alice Brown");

            // Verify unauthorized users are NOT present
            expect(screen.queryByTestId("user-option-2")).not.toBeInTheDocument();
            expect(screen.queryByTestId("user-option-4")).not.toBeInTheDocument();
        });

        it("passes empty array when agreement.authorized_user_ids is null", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithSteps,
                isLoading: false,
                isError: false
            });

            useGetUsersQuery.mockReturnValue({
                data: mockAllUsers,
                isLoading: false,
                error: undefined
            });

            const mockAgreementNullAuthorizedUsers = {
                id: 13,
                authorized_user_ids: null
            };

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreementNullAuthorizedUsers} />);

            // UsersComboBox should still render (but will receive empty array)
            expect(screen.getByTestId("users-combobox")).toBeInTheDocument();

            // Verify that 0 users are passed to the component
            const comboBox = screen.getByTestId("users-combobox");
            expect(comboBox).toHaveAttribute("data-users-count", "0");
        });

        it("passes empty array when agreement.authorized_user_ids is undefined", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithSteps,
                isLoading: false,
                isError: false
            });

            useGetUsersQuery.mockReturnValue({
                data: mockAllUsers,
                isLoading: false,
                error: undefined
            });

            const mockAgreementUndefinedAuthorizedUsers = {
                id: 13
                // authorized_user_ids is undefined
            };

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreementUndefinedAuthorizedUsers} />);

            // UsersComboBox should still render (but will receive empty array)
            expect(screen.getByTestId("users-combobox")).toBeInTheDocument();

            // Verify that 0 users are passed to the component
            const comboBox = screen.getByTestId("users-combobox");
            expect(comboBox).toHaveAttribute("data-users-count", "0");
        });

        it("passes empty array when agreement is not provided", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithSteps,
                isLoading: false,
                isError: false
            });

            useGetUsersQuery.mockReturnValue({
                data: mockAllUsers,
                isLoading: false,
                error: undefined
            });

            renderWithProviders(<AgreementProcurementTracker agreement={null} />);

            // Component should handle null agreement gracefully
            expect(screen.getByText("Error loading procurement tracker data")).toBeInTheDocument();
        });

        it("passes empty array when allUsers is not yet loaded", () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithSteps,
                isLoading: false,
                isError: false
            });

            useGetUsersQuery.mockReturnValue({
                data: undefined, // Users not yet loaded
                isLoading: true,
                error: undefined
            });

            const mockAgreementWithAuthorizedUsers = {
                id: 13,
                authorized_user_ids: [1, 3, 5]
            };

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreementWithAuthorizedUsers} />);

            // UsersComboBox should still render (but will receive empty array until users load)
            expect(screen.getByTestId("users-combobox")).toBeInTheDocument();

            // Verify that 0 users are passed to the component
            const comboBox = screen.getByTestId("users-combobox");
            expect(comboBox).toHaveAttribute("data-users-count", "0");
        });
    });

    describe("Authorization", () => {
        const mockTrackerWithActiveSteps = {
            data: [
                {
                    id: 1,
                    agreement_id: 13,
                    status: "ACTIVE",
                    active_step_number: 2,
                    steps: [
                        { id: 1, step_number: 1, status: "COMPLETED" },
                        { id: 2, step_number: 2, status: "ACTIVE" },
                        { id: 3, step_number: 3, status: "PENDING" },
                        { id: 4, step_number: 4, status: "PENDING" }
                    ]
                }
            ]
        };

        beforeEach(() => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: mockTrackerWithActiveSteps,
                isLoading: false,
                isError: false
            });
            // Default to non-super user, can edit by role
            useIsUserSuperUser.mockReturnValue(false);
            useCanEditByRole.mockReturnValue(true);
        });

        it("should disable Step 2 when user is not authorized", () => {
            const agreementWithoutMeta = { id: 13, authorized_user_ids: [1] };

            renderWithProviders(<AgreementProcurementTracker agreement={agreementWithoutMeta} />);

            const stepTwo = screen.getByTestId("procurement-step-two");
            // hasActiveTracker=true but isEditable=false => isDisabled=true
            expect(stepTwo).toHaveAttribute("data-is-disabled", "true");
        });

        it("should enable Step 2 when user is authorized", () => {
            const agreementWithMeta = {
                id: 13,
                authorized_user_ids: [1],
                _meta: { isEditable: true }
            };

            renderWithProviders(<AgreementProcurementTracker agreement={agreementWithMeta} />);

            const stepTwo = screen.getByTestId("procurement-step-two");
            // hasActiveTracker=true && isEditable=true => isDisabled=false
            expect(stepTwo).toHaveAttribute("data-is-disabled", "false");
        });

        it("should disable Step 2 for a read-only user who is a team member", () => {
            useCanEditByRole.mockReturnValue(false);
            const agreementWithMeta = {
                id: 13,
                authorized_user_ids: [1],
                _meta: { isEditable: true }
            };

            renderWithProviders(<AgreementProcurementTracker agreement={agreementWithMeta} />);

            const stepTwo = screen.getByTestId("procurement-step-two");
            // _meta.isEditable reflects team membership, not role; role gate must still block editing
            expect(stepTwo).toHaveAttribute("data-is-disabled", "true");
        });

        it("should enable Step 2 when user is super user", () => {
            useIsUserSuperUser.mockReturnValue(true);
            const agreementWithoutMeta = { id: 13, authorized_user_ids: [1] };

            renderWithProviders(<AgreementProcurementTracker agreement={agreementWithoutMeta} />);

            const stepTwo = screen.getByTestId("procurement-step-two");
            // Super user bypasses authorization
            expect(stepTwo).toHaveAttribute("data-is-disabled", "false");
        });

        it("should set isDisabled=true for Step 3 when user is not authorized", async () => {
            const agreementWithoutMeta = { id: 13, authorized_user_ids: [1] };

            renderWithProviders(<AgreementProcurementTracker agreement={agreementWithoutMeta} />);

            // Open step 3 accordion
            const step3Heading = screen.getByTestId("step-builder-heading-3");
            fireEvent.click(step3Heading);

            // Wait for accordion to open and step to render
            const stepThree = await screen.findByTestId("procurement-step-three", {}, { timeout: 3000 });
            // hasActiveTracker=true but isEditable=false => isDisabled=true
            expect(stepThree).toHaveAttribute("data-is-disabled", "true");
        });

        it("should set isDisabled=false for Step 3 when user is authorized", async () => {
            const agreementWithMeta = {
                id: 13,
                authorized_user_ids: [1],
                _meta: { isEditable: true }
            };

            renderWithProviders(<AgreementProcurementTracker agreement={agreementWithMeta} />);

            // Open step 3 accordion
            const step3Heading = screen.getByTestId("step-builder-heading-3");
            fireEvent.click(step3Heading);

            await waitFor(() => {
                const stepThree = screen.getByTestId("procurement-step-three");
                // hasActiveTracker=true && isEditable=true => isDisabled=false
                expect(stepThree).toHaveAttribute("data-is-disabled", "false");
            });
        });

        it("should disable Step 4 when user is not authorized", async () => {
            const agreementWithoutMeta = { id: 13, authorized_user_ids: [1] };

            renderWithProviders(<AgreementProcurementTracker agreement={agreementWithoutMeta} />);

            // Open step 4 accordion
            const step4Heading = screen.getByTestId("step-builder-heading-4");
            fireEvent.click(step4Heading);

            await waitFor(() => {
                const stepFour = screen.getByTestId("procurement-step-four");
                // hasActiveTracker=true but isEditable=false => isDisabled=true
                expect(stepFour).toHaveAttribute("data-is-disabled", "true");
            });
        });

        it("should enable Step 4 when user is authorized", async () => {
            const agreementWithMeta = {
                id: 13,
                authorized_user_ids: [1],
                _meta: { isEditable: true }
            };

            renderWithProviders(<AgreementProcurementTracker agreement={agreementWithMeta} />);

            // Open step 4 accordion
            const step4Heading = screen.getByTestId("step-builder-heading-4");
            fireEvent.click(step4Heading);

            await waitFor(() => {
                const stepFour = screen.getByTestId("procurement-step-four");
                // hasActiveTracker=true && isEditable=true => isDisabled=false
                expect(stepFour).toHaveAttribute("data-is-disabled", "false");
            });
        });

        it("should handle missing _meta.isEditable gracefully (default to not editable)", () => {
            const agreementWithEmptyMeta = {
                id: 13,
                authorized_user_ids: [1],
                _meta: {}
            };

            renderWithProviders(<AgreementProcurementTracker agreement={agreementWithEmptyMeta} />);

            const stepTwo = screen.getByTestId("procurement-step-two");
            // Missing isEditable should default to false
            expect(stepTwo).toHaveAttribute("data-is-disabled", "true");
        });
    });

    describe("Navigate-away blocker wiring", () => {
        // Tracker with active step 2 — StepTwo, StepThree, and StepSix will all be rendered
        // (StepThree and StepSix in closed accordions; StepTwo in the open active accordion).
        // STEP_5 is disabled in the IS_PROCUREMENT_TRACKER_READY_MAP mock, so StepFive is
        // never rendered in unit tests; its onDirtyChange wiring is covered by E2E tests.
        const trackerWithAllSteps = {
            data: [
                {
                    id: 4,
                    agreement_id: 13,
                    status: "ACTIVE",
                    active_step_number: 2,
                    steps: [
                        { id: 1, step_number: 1, status: "COMPLETED" },
                        { id: 2, step_number: 2, status: "ACTIVE" },
                        { id: 3, step_number: 3, status: "PENDING" },
                        { id: 4, step_number: 4, status: "PENDING" },
                        { id: 5, step_number: 5, status: "PENDING" },
                        { id: 6, step_number: 6, status: "PENDING" }
                    ]
                }
            ]
        };

        beforeEach(() => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: trackerWithAllSteps,
                isLoading: false,
                isError: false
            });
            useGetUsersQuery.mockReturnValue({ data: [] });
            useIsUserSuperUser.mockReturnValue(false);
        });

        it("passes onDirtyChange to all rendered steps", () => {
            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            // StepTwo is in the open accordion (active step 2)
            const stepTwo = screen.getByTestId("procurement-step-two");
            expect(stepTwo).toHaveAttribute("data-has-dirty-change", "true");

            // Open step 3 accordion to verify StepThree also receives onDirtyChange
            const step3Heading = screen.getByTestId("step-builder-heading-3");
            fireEvent.click(step3Heading);
            const stepThree = screen.getByTestId("procurement-step-three");
            expect(stepThree).toHaveAttribute("data-has-dirty-change", "true");

            // Open step 6 accordion to verify StepSix also receives onDirtyChange
            const step6Heading = screen.getByTestId("step-builder-heading-6");
            fireEvent.click(step6Heading);
            const stepSix = screen.getByTestId("procurement-step-six");
            expect(stepSix).toHaveAttribute("data-has-dirty-change", "true");
        });

        it("passes hasChanged: false to useUnsavedChangesBlocker when no step is dirty", () => {
            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            // On initial render no step has reported dirty, so hasChanged must be false
            expect(mockUseUnsavedChangesBlocker).toHaveBeenCalledWith(expect.objectContaining({ hasChanged: false }));
        });

        it("passes hasChanged: true to useUnsavedChangesBlocker when active step is dirty", async () => {
            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            // Simulate the active step (StepTwo) calling onDirtyChange(true).
            // StepTwo's mock renders a div, not a button — we find onDirtyChange by
            // opening the step 6 accordion (StepSix mock) which exposes a "Trigger dirty" button.
            const step6Heading = screen.getByTestId("step-builder-heading-6");
            fireEvent.click(step6Heading);

            const triggerDirty = screen.getByTestId("step-six-trigger-dirty");
            fireEvent.click(triggerDirty);

            // After onDirtyChange(true), the most recent call to useUnsavedChangesBlocker
            // should have hasChanged: true
            const lastCall = mockUseUnsavedChangesBlocker.mock.calls.at(-1)[0];
            expect(lastCall).toMatchObject({ hasChanged: true });
        });

        it("passes hasChanged: false after active tracker becomes inactive (step completed)", async () => {
            const { rerender } = renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            // Mark the step dirty via StepSix's trigger button
            const step6Heading = screen.getByTestId("step-builder-heading-6");
            fireEvent.click(step6Heading);
            const triggerDirty = screen.getByTestId("step-six-trigger-dirty");
            fireEvent.click(triggerDirty);

            // Confirm it went dirty
            const callAfterDirty = mockUseUnsavedChangesBlocker.mock.calls.at(-1)[0];
            expect(callAfterDirty).toMatchObject({ hasChanged: true });

            // Now simulate the tracker completing (no active tracker any more)
            const completedTrackerData = {
                data: [
                    {
                        id: 4,
                        agreement_id: 13,
                        status: "COMPLETED",
                        active_step_number: null,
                        steps: [
                            { id: 1, step_number: 1, status: "COMPLETED" },
                            { id: 2, step_number: 2, status: "COMPLETED" },
                            { id: 3, step_number: 3, status: "COMPLETED" },
                            { id: 4, step_number: 4, status: "COMPLETED" },
                            { id: 5, step_number: 5, status: "COMPLETED" },
                            { id: 6, step_number: 6, status: "COMPLETED" }
                        ]
                    }
                ]
            };
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: completedTrackerData,
                isLoading: false,
                isError: false
            });

            rerender(
                <Provider store={setupStore()}>
                    <MemoryRouter>
                        <AgreementProcurementTracker agreement={mockAgreement} />
                    </MemoryRouter>
                </Provider>
            );

            // After re-render with no active tracker, the useEffect resets isActiveStepDirty
            // to false, so the blocker should receive hasChanged: false
            await waitFor(() => {
                const callAfterComplete = mockUseUnsavedChangesBlocker.mock.calls.at(-1)[0];
                expect(callAfterComplete).toMatchObject({ hasChanged: false });
            });
        });

        it("renders SaveChangesAndExitModal when showBlockerModal is true", () => {
            mockBlockerReturn.showBlockerModal = true;
            mockBlockerReturn.blockerModalProps = {
                heading: "Save changes before leaving?",
                description:
                    "You have unsaved changes in the procurement tracker. If you leave without completing the current step, these changes will be lost.",
                actionButtonText: "Go back",
                secondaryButtonText: "Leave without saving",
                handleConfirm: vi.fn(),
                handleSecondary: vi.fn(),
                closeModal: vi.fn()
            };

            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);

            expect(screen.getByText("Save changes before leaving?")).toBeInTheDocument();
            expect(screen.getByRole("button", { name: "Go back" })).toBeInTheDocument();
            expect(screen.getByRole("button", { name: "Leave without saving" })).toBeInTheDocument();

            // Restore default for other tests
            mockBlockerReturn.showBlockerModal = false;
            mockBlockerReturn.blockerModalProps = {};
        });
    });

    describe("Modified LOE contract mod tracker (OPS-6712)", () => {
        const step = (id, stepNumber, stepType, status) => ({
            id,
            step_number: stepNumber,
            step_type: stepType,
            status
        });
        const renderLoeTracker = () => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                data: {
                    data: [
                        {
                            id: 3,
                            agreement_id: 13,
                            status: "ACTIVE",
                            award_type: "MODIFICATION",
                            agreement_mod_id: 8,
                            mod_type: "MODIFIED_LOE",
                            budget_line_item_ids: [2],
                            active_step_number: 1,
                            created_on: "2026-12-01T00:00:00.000Z",
                            steps: [
                                step(201, 1, "ACQUISITION_PLANNING", "ACTIVE"),
                                step(202, 2, "PRE_SOLICITATION", "PENDING"),
                                step(203, 3, "SOLICITATION", "PENDING"),
                                step(204, 4, "EVALUATION", "SKIPPED"),
                                step(205, 5, "PRE_AWARD", "PENDING"),
                                step(206, 6, "AWARD", "PENDING")
                            ]
                        }
                    ]
                },
                isLoading: false,
                isError: false
            });
            renderWithProviders(<AgreementProcurementTracker agreement={mockAgreement} />);
        };

        it("shows the 5 modification steps in order in the step indicator", () => {
            renderLoeTracker();

            const indicator = screen.getByTestId("step-indicator");
            expect(indicator).toHaveAttribute(
                "data-steps",
                "Modification Planning|Review & Submit to Vendor|Clarification & Review|Pre-Execution|Execution"
            );
            expect(indicator).toHaveTextContent("Step 1 of 5");
        });

        it("renders one accordion per step, numbered 1-5 of 5, with no Evaluation step", () => {
            renderLoeTracker();

            const headings = screen.getAllByTestId("accordion-heading").map((heading) => heading.textContent);
            expect(headings).toHaveLength(5);
            expect(headings[0]).toMatch(/1\s*of 5\s*Modification Planning/);
            expect(headings[1]).toMatch(/2\s*of 5\s*Review & Submit to Vendor/);
            expect(headings[2]).toMatch(/3\s*of 5\s*Clarification & Review/);
            expect(headings[3]).toMatch(/4\s*of 5\s*Pre-Execution/);
            expect(headings[4]).toMatch(/5\s*of 5\s*Execution/);
            expect(screen.queryByTestId("step-builder-heading-204")).not.toBeInTheDocument();
        });
    });

    describe("As-Is contract mod tracker (OPS-6513, OPS-6712)", () => {
        const step = (id, stepNumber, stepType, status) => ({
            id,
            step_number: stepNumber,
            step_type: stepType,
            status
        });
        const asIsSteps = (activeStepNumber) => [
            step(101, 1, "ACQUISITION_PLANNING", activeStepNumber === 1 ? "ACTIVE" : "COMPLETED"),
            step(102, 2, "PRE_SOLICITATION", "SKIPPED"),
            step(103, 3, "SOLICITATION", "SKIPPED"),
            step(104, 4, "EVALUATION", "SKIPPED"),
            step(105, 5, "PRE_AWARD", activeStepNumber === 5 ? "ACTIVE" : "PENDING"),
            step(106, 6, "AWARD", activeStepNumber === 6 ? "ACTIVE" : "PENDING")
        ];
        const initialAwardTracker = {
            id: 1,
            agreement_id: 13,
            status: "COMPLETED",
            award_type: "NEW_AWARD",
            agreement_mod_id: null,
            budget_line_item_ids: [1],
            active_step_number: 6,
            created_on: "2024-01-01T00:00:00.000Z",
            steps: [step(1, 6, "AWARD", "COMPLETED")]
        };
        const modTracker = (activeStepNumber) => ({
            id: 2,
            agreement_id: 13,
            status: "ACTIVE",
            award_type: "MODIFICATION",
            agreement_mod_id: 7,
            mod_type: "AS_IS",
            budget_line_item_ids: [2],
            active_step_number: activeStepNumber,
            created_on: "2026-11-02T00:00:00.000Z",
            steps: asIsSteps(activeStepNumber)
        });
        const agreementWithMod = {
            ...mockAgreement,
            budget_line_items: [
                { id: 1, status: "OBLIGATED" },
                { id: 2, status: "IN_EXECUTION" }
            ]
        };
        const renderModTracker = (activeStepNumber) => {
            useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                // The older initial award tracker is listed second, as the API returns newest first.
                data: { data: [modTracker(activeStepNumber), initialAwardTracker] },
                isLoading: false,
                isError: false
            });
            renderWithProviders(<AgreementProcurementTracker agreement={agreementWithMod} />);
        };

        it("describes the tracker as the modification's procurement process (OPS-6513, per Figma)", () => {
            renderModTracker(1);

            expect(
                screen.getByText("Follow the steps below to complete the procurement process for modifications.")
            ).toBeInTheDocument();
        });

        it("shows only the three required steps in the step indicator, by the mod's step names", () => {
            renderModTracker(1);

            const indicator = screen.getByTestId("step-indicator");
            expect(indicator).toHaveAttribute("data-steps", "Modification Planning|Pre-Execution|Execution");
            expect(indicator).toHaveTextContent("Step 1 of 3");
        });

        it("renders one accordion per required step, numbered 1-3 of 3, by the mod's step names", () => {
            renderModTracker(1);

            const headings = screen.getAllByTestId("accordion-heading").map((heading) => heading.textContent);
            expect(headings).toHaveLength(3);
            expect(headings[0]).toMatch(/1\s*of 3\s*Modification Planning/);
            expect(headings[1]).toMatch(/2\s*of 3\s*Pre-Execution/);
            expect(headings[2]).toMatch(/3\s*of 3\s*Execution/);
            expect(screen.queryByTestId("step-builder-heading-102")).not.toBeInTheDocument();
            expect(screen.queryByTestId("step-builder-heading-104")).not.toBeInTheDocument();
        });

        it("marks Pre-Award as the second shown step once step 1 is complete", () => {
            renderModTracker(5);

            expect(screen.getByTestId("step-indicator")).toHaveTextContent("Step 2 of 3");
        });

        it("defaults to the latest mod's tracker and gives step 6 only that mod's budget lines", () => {
            renderModTracker(6);

            expect(screen.getByTestId("step-indicator")).toHaveTextContent("Step 3 of 3");
            expect(screen.getByTestId("procurement-step-six")).toHaveAttribute("data-budget-line-ids", "2");
        });

        describe("Modification # select", () => {
            it("lists each tracker by Modification #, newest first, with the latest selected", () => {
                renderModTracker(6);

                const select = screen.getByLabelText("Modification #");
                expect(Array.from(select.options).map((option) => option.textContent)).toEqual(["TBD", "Base"]);
                expect(select).toHaveValue("2");
            });

            it("shows a past completed tracker read-only when picked", () => {
                renderModTracker(6);

                fireEvent.change(screen.getByLabelText("Modification #"), { target: { value: "1" } });

                expect(screen.getByLabelText("Modification #")).toHaveValue("1");
                expect(
                    screen.getByText(
                        "Follow the steps below to complete the procurement process for Budget Lines in Executing Status."
                    )
                ).toBeInTheDocument();
                const indicator = screen.getByTestId("step-indicator");
                expect(indicator).toHaveAttribute(
                    "data-steps",
                    "Acquisition Planning|Pre-Solicitation|Solicitation|Evaluation|Pre-Award|Award"
                );
                expect(indicator).toHaveTextContent("Step 6 of 6");
                const stepSix = screen.getByTestId("procurement-step-six");
                expect(stepSix).toHaveAttribute("data-step-status", "COMPLETED");
                expect(stepSix).toHaveAttribute("data-is-disabled", "true");
                expect(stepSix).toHaveAttribute("data-budget-line-ids", "1,2");
            });

            it("is hidden when the agreement has only one tracker", () => {
                useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                    data: { data: [initialAwardTracker] },
                    isLoading: false,
                    isError: false
                });
                renderWithProviders(<AgreementProcurementTracker agreement={agreementWithMod} />);

                expect(screen.queryByLabelText("Modification #")).not.toBeInTheDocument();
            });
        });

        describe("Prefilled Task Completed By / Date Completed", () => {
            const signedInUser = { id: 1, full_name: "Test User", roles: [] };
            // getLocalISODate is mocked to "2024-01-30", which the page shows as 01/30/2024.
            const TODAY_ON_SCREEN = "01/30/2024";

            const renderTracker = (trackers, { activeUser = signedInUser } = {}) => {
                useGetProcurementTrackersByAgreementIdQuery.mockReturnValue({
                    data: { data: trackers },
                    isLoading: false,
                    isError: false
                });
                render(
                    <Provider store={setupStore({ auth: { isLoggedIn: true, activeUser } })}>
                        <MemoryRouter>
                            <AgreementProcurementTracker agreement={agreementWithMod} />
                        </MemoryRouter>
                    </Provider>
                );
            };
            // Step 1 is the first step on the page, so its fields are the first matches.
            const stepOneTaskCompletedBy = () =>
                screen
                    .getAllByTestId("users-combobox")
                    .find((combobox) => within(combobox).queryByText("Task Completed By"));
            const stepOneDateCompleted = () => {
                const picker = screen
                    .getAllByTestId("datepicker")
                    .find((datepicker) => within(datepicker).queryByText("Date Completed"));
                return within(picker).getByRole("textbox");
            };

            beforeEach(() => {
                useCanEditByRole.mockReturnValue(true);
                useIsUserSuperUser.mockReturnValue(false);
            });

            it("fills in the signed-in user and today's date on an editable mod tracker's active step", () => {
                renderTracker([modTracker(1), initialAwardTracker]);

                expect(stepOneTaskCompletedBy()).toHaveAttribute("data-selected-user-id", String(signedInUser.id));
                expect(stepOneDateCompleted()).toHaveValue(TODAY_ON_SCREEN);
            });

            it("leaves both empty on an initial award's tracker", () => {
                const activeInitialAward = {
                    ...modTracker(1),
                    award_type: "NEW_AWARD",
                    agreement_mod_id: null,
                    mod_type: null
                };
                renderTracker([activeInitialAward]);

                expect(stepOneTaskCompletedBy()).toHaveAttribute("data-selected-user-id", "");
                expect(stepOneDateCompleted()).toHaveValue("");
            });

            it("leaves both empty for a user who can't edit the tracker", () => {
                useCanEditByRole.mockReturnValue(false);
                renderTracker([modTracker(1), initialAwardTracker]);

                expect(stepOneTaskCompletedBy()).toHaveAttribute("data-selected-user-id", "");
                expect(stepOneDateCompleted()).toHaveValue("");
            });

            it("leaves both empty until the signed-in user is known", () => {
                renderTracker([modTracker(1), initialAwardTracker], { activeUser: null });

                expect(stepOneTaskCompletedBy()).toHaveAttribute("data-selected-user-id", "");
                expect(stepOneDateCompleted()).toHaveValue("");
            });
        });
    });
});
