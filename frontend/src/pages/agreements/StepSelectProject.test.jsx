import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { Provider } from "react-redux";
import configureStore from "redux-mock-store";
import StepSelectProject from "./StepSelectProject";
import { useGetAllProjectsQuery, useDeleteAgreementMutation, useAddAgreementMutation } from "../../api/opsAPI";

// ── Mock dependencies ────────────────────────────────────────────────────────

const mockNavigate = vi.fn();

// Capture the predicate passed to useBlocker so tests can evaluate it directly, and let
// blockerState be toggled per-test to simulate a browser-Back attempt getting blocked.
let blockerCallback;
let blockerState = "unblocked";
const mockReset = vi.fn();
const mockProceed = vi.fn();
const mockDeleteAgreement = vi.fn(() => ({ unwrap: () => Promise.resolve({ id: 42 }) }));
const mockAddAgreement = vi.fn(() => ({ unwrap: () => Promise.resolve({ id: 99 }) }));
const mockSetAlert = vi.fn();

vi.mock("react-router-dom", async () => {
    const actual = await vi.importActual("react-router-dom");
    return {
        ...actual,
        useNavigate: () => mockNavigate,
        useBlocker: (cb) => {
            blockerCallback = cb;
            return { state: blockerState, reset: mockReset, proceed: mockProceed };
        }
    };
});

vi.mock("../../api/opsAPI", () => ({
    useGetAllProjectsQuery: vi.fn(),
    useDeleteAgreementMutation: vi.fn(),
    useAddAgreementMutation: vi.fn()
}));

// Stub heavy child components to keep tests fast and focused
vi.mock("../../components/Projects/ProjectSelectWithSummaryCard", () => ({
    default: ({ researchProjects }) => (
        <div data-testid="project-select">
            {researchProjects?.map((p) => (
                <div
                    key={p.id}
                    data-testid="project-option"
                >
                    {p.title}
                </div>
            ))}
        </div>
    )
}));

vi.mock("../../components/UI/StepIndicator/StepIndicator", () => ({
    default: () => <div data-testid="step-indicator" />
}));

// Mirror ConfirmationModal's real click wiring (setShowModal(false) before the handler runs)
// closely enough that tests exercise StepSelectProject's handleCloseModal reset logic.
vi.mock("../../components/UI/Modals/ConfirmationModal", () => ({
    default: ({ heading, actionButtonText, secondaryButtonText, handleConfirm, setShowModal }) => (
        <div data-testid="confirmation-modal">
            {heading}
            <button
                type="button"
                onClick={() => {
                    setShowModal(false);
                    handleConfirm();
                }}
            >
                {actionButtonText}
            </button>
            <button
                type="button"
                onClick={() => setShowModal(false)}
            >
                {secondaryButtonText}
            </button>
        </div>
    )
}));

// Mirrors SaveChangesAndExitModal's real click wiring (setShowModal(false) before handleConfirm;
// handleSecondary called directly, without an implicit setShowModal(false), when provided).
vi.mock("../../components/UI/Modals/SaveChangesAndExitModal", () => ({
    default: ({
        heading,
        description,
        actionButtonText,
        secondaryButtonText,
        tertiaryButtonText,
        handleConfirm,
        handleSecondary,
        closeModal,
        setShowModal
    }) => (
        <div data-testid="save-changes-modal">
            {heading}
            {description}
            <button
                type="button"
                onClick={() => {
                    setShowModal(false);
                    handleConfirm();
                }}
            >
                {actionButtonText}
            </button>
            <button
                type="button"
                onClick={() => handleSecondary()}
            >
                {secondaryButtonText}
            </button>
            {tertiaryButtonText && (
                <button
                    type="button"
                    onClick={() => {
                        closeModal();
                        setShowModal(false);
                    }}
                >
                    {tertiaryButtonText}
                </button>
            )}
        </div>
    )
}));

vi.mock("./EditModeTitle", () => ({ default: () => null }));

// Stub the AgreementEditorContext hooks — provide minimal state
let mockSelectedProject = null;
let mockAgreement;
vi.mock("../../components/Agreements/AgreementEditor/AgreementEditorContext.hooks", () => ({
    useEditAgreement: () => ({ selected_project: mockSelectedProject, agreement: mockAgreement }),
    useSetState: () => vi.fn(),
    useUpdateAgreement: () => vi.fn()
}));

vi.mock("../../hooks/use-alert.hooks", () => ({
    default: () => ({ setAlert: mockSetAlert })
}));

// ── Test helpers ─────────────────────────────────────────────────────────────

const mockStore = configureStore([]);
const store = mockStore({ auth: { activeUser: { id: 1 } }, alert: { isActive: false } });

const MOCK_PROJECTS = [
    { id: 1, title: "Child Care Research", short_title: "CCR", project_type: "RESEARCH" },
    { id: 2, title: "Head Start Study", short_title: "HSS", project_type: "RESEARCH" }
];

const defaultProps = {
    goToNext: vi.fn(),
    wizardSteps: ["Project", "Agreement", "Budget Lines"],
    currentStep: 1,
    cancelHeading: "Are you sure you want to cancel?",
    selectedAgreementId: undefined,
    isEditMode: false,
    isReviewMode: false
};

function renderComponent(props = {}) {
    return render(
        <Provider store={store}>
            <MemoryRouter>
                <StepSelectProject
                    {...defaultProps}
                    {...props}
                />
            </MemoryRouter>
        </Provider>
    );
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe("StepSelectProject", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useDeleteAgreementMutation.mockReturnValue([mockDeleteAgreement]);
        useAddAgreementMutation.mockReturnValue([mockAddAgreement]);
        mockSelectedProject = null;
        mockAgreement = undefined;
        blockerState = "unblocked";
    });

    describe("RTK Query – cache-bust option", () => {
        it("calls useGetAllProjectsQuery with refetchOnMountOrArgChange: true", () => {
            useGetAllProjectsQuery.mockReturnValue({
                data: MOCK_PROJECTS,
                error: undefined,
                isLoading: false
            });

            renderComponent();

            expect(useGetAllProjectsQuery).toHaveBeenCalledWith(undefined, { refetchOnMountOrArgChange: true });
        });
    });

    describe("loading state", () => {
        it("shows a loading indicator while projects are being fetched", () => {
            useGetAllProjectsQuery.mockReturnValue({
                data: undefined,
                error: undefined,
                isLoading: true
            });

            renderComponent();

            expect(screen.getByText(/loading/i)).toBeInTheDocument();
        });
    });

    describe("error state", () => {
        it("navigates to /error when the query fails", () => {
            useGetAllProjectsQuery.mockReturnValue({
                data: undefined,
                error: { status: 500 },
                isLoading: false
            });

            renderComponent();

            expect(mockNavigate).toHaveBeenCalledWith("/error");
        });
    });

    describe("success state", () => {
        beforeEach(() => {
            useGetAllProjectsQuery.mockReturnValue({
                data: MOCK_PROJECTS,
                error: undefined,
                isLoading: false
            });
        });

        it("renders the step indicator and heading", () => {
            renderComponent();

            expect(screen.getByTestId("step-indicator")).toBeInTheDocument();
            expect(screen.getByRole("heading", { name: /select a project/i })).toBeInTheDocument();
        });

        it("passes all research projects to ProjectSelectWithSummaryCard", () => {
            renderComponent();

            const options = screen.getAllByTestId("project-option");
            expect(options).toHaveLength(MOCK_PROJECTS.length);
            expect(options[0]).toHaveTextContent("Child Care Research");
            expect(options[1]).toHaveTextContent("Head Start Study");
        });

        it("renders the Add New Project button", () => {
            renderComponent();

            expect(screen.getByRole("button", { name: /add new project/i })).toBeInTheDocument();
        });

        it("navigates to /projects/create when Add New Project is clicked", async () => {
            const user = userEvent.setup();
            renderComponent();

            await user.click(screen.getByRole("button", { name: /add new project/i }));

            expect(mockNavigate).toHaveBeenCalledWith("/projects/create");
        });

        it("renders an empty project list gracefully when data is an empty array", () => {
            useGetAllProjectsQuery.mockReturnValue({
                data: [],
                error: undefined,
                isLoading: false
            });

            renderComponent();

            expect(screen.getByTestId("project-select")).toBeInTheDocument();
            expect(screen.queryAllByTestId("project-option")).toHaveLength(0);
        });
    });

    describe("Cancel button", () => {
        beforeEach(() => {
            useGetAllProjectsQuery.mockReturnValue({
                data: MOCK_PROJECTS,
                error: undefined,
                isLoading: false
            });
        });

        it("shows a confirmation modal when Cancel is clicked", async () => {
            const user = userEvent.setup();
            renderComponent();

            await user.click(screen.getByRole("button", { name: /cancel/i }));

            expect(screen.getByTestId("confirmation-modal")).toBeInTheDocument();
        });
    });

    // Browser-Back guard (OPS-1081): selecting a project here is local context state with
    // nothing else protecting it against browser back — unlike steps 2/3 of the wizard,
    // which already have their own navigation blockers. In create mode, browser Back shows an
    // "are you sure you want to exit" confirmation (distinct wording/button from the page's own
    // Cancel button); in edit/review mode it reuses the exact same Cancel confirmation as the
    // Cancel button.
    describe("Browser-Back guard", () => {
        beforeEach(() => {
            useGetAllProjectsQuery.mockReturnValue({
                data: MOCK_PROJECTS,
                error: undefined,
                isLoading: false
            });
        });

        it("does not block navigation when no project is selected", () => {
            mockSelectedProject = null;
            renderComponent();

            const shouldBlock = blockerCallback({
                currentLocation: { pathname: "/agreements/create" },
                nextLocation: { pathname: "/agreements" }
            });
            expect(shouldBlock).toBe(false);
        });

        it("blocks navigation once a project is selected", () => {
            mockSelectedProject = null;
            const { rerender } = renderComponent();

            // Simulate the user picking a project after mount — the hook's "initial"
            // snapshot was already captured as unselected, so this now reads as a change.
            mockSelectedProject = { id: 1, title: "Child Care Research" };
            rerender(
                <Provider store={store}>
                    <MemoryRouter>
                        <StepSelectProject {...defaultProps} />
                    </MemoryRouter>
                </Provider>
            );

            const shouldBlock = blockerCallback({
                currentLocation: { pathname: "/agreements/create" },
                nextLocation: { pathname: "/agreements" }
            });
            expect(shouldBlock).toBe(true);
        });

        it("does not flag edit mode's pre-populated project selection as changed on mount", () => {
            mockSelectedProject = { id: 1, title: "Child Care Research" };
            renderComponent({ isEditMode: true });

            const shouldBlock = blockerCallback({
                currentLocation: { pathname: "/agreements/edit/1" },
                nextLocation: { pathname: "/agreements" }
            });
            expect(shouldBlock).toBe(false);
        });

        // OPS-1081: CreateAgreementFlow only renders the active step, so using the in-page Back
        // button to return from step 2 to step 1 unmounts and remounts StepSelectProject. That
        // resets useHasStateChanged's "since mount" baseline to whatever is already selected —
        // but selected_project itself lives in AgreementEditorContext, above this component, and
        // survives the remount. In create mode, a browser-Back press right after that round trip
        // must still be guarded even though nothing changed since this fresh mount.
        it("blocks navigation in create mode even when the project was already selected before a remount", () => {
            mockSelectedProject = { id: 1, title: "Child Care Research" };
            const { unmount } = renderComponent();
            unmount();

            renderComponent();

            const shouldBlock = blockerCallback({
                currentLocation: { pathname: "/agreements/create" },
                nextLocation: { pathname: "/agreements" }
            });
            expect(shouldBlock).toBe(true);
        });

        it("does not re-flag edit mode's pre-populated selection after the same kind of remount", () => {
            mockSelectedProject = { id: 1, title: "Child Care Research" };
            const { unmount } = renderComponent({ isEditMode: true });
            unmount();

            renderComponent({ isEditMode: true });

            const shouldBlock = blockerCallback({
                currentLocation: { pathname: "/agreements/edit/1" },
                nextLocation: { pathname: "/agreements" }
            });
            expect(shouldBlock).toBe(false);
        });

        // OPS-1081: a title can only exist here after the user typed one on step 2 and came back
        // to step 1 via the in-page Back button (step 1 itself has no title field) — the title
        // lives in AgreementEditorContext, above the remounting step, so it survives that trip.
        // Browser Back in that state should offer to save rather than exit.
        it("shows the Save-changes modal (not Exit) when a title was entered on step 2 before returning here", () => {
            blockerState = "blocked";
            mockSelectedProject = { id: 1, title: "Child Care Research" };
            mockAgreement = { name: "My New Agreement" };

            renderComponent();

            const modal = screen.getByTestId("save-changes-modal");
            expect(modal).toHaveTextContent("Save a draft before leaving?");
            expect(modal).toHaveTextContent(
                "Are you sure you want to exit creating a new agreement? If you leave without saving, this information will be lost."
            );
            expect(screen.getByRole("button", { name: "Save Draft" })).toBeInTheDocument();
            expect(screen.getByRole("button", { name: "Leave without saving" })).toBeInTheDocument();
            expect(screen.getByRole("button", { name: "Continue Editing" })).toBeInTheDocument();
            expect(screen.queryByTestId("confirmation-modal")).not.toBeInTheDocument();
        });

        it("still shows the Exit modal (not Save) when no title has been entered", () => {
            blockerState = "blocked";
            mockSelectedProject = { id: 1, title: "Child Care Research" };
            mockAgreement = { name: "" };

            renderComponent();

            expect(screen.getByTestId("confirmation-modal")).toBeInTheDocument();
            expect(screen.queryByTestId("save-changes-modal")).not.toBeInTheDocument();
        });

        // [S1] fix (OPS-1081, review round 4): showModal (opened directly by the page's own
        // Cancel button) and this effect's own blocked-navigation response were independent
        // triggers -- pressing browser Back while the Cancel confirmation was still open left
        // both ConfirmationModal and SaveChangesAndExitModal mounted at once, sharing the same
        // hardcoded ops-modal/ops-modal-heading/ops-modal-description ids and each with its own
        // Tab-trap.
        it("closes the Cancel confirmation once browser-back's own save modal takes over, instead of layering on top of it", async () => {
            const user = userEvent.setup();
            mockSelectedProject = { id: 1, title: "Child Care Research" };
            mockAgreement = { name: "My New Agreement" };
            const { rerender } = renderComponent();

            await user.click(screen.getByRole("button", { name: /cancel/i }));
            expect(screen.getByTestId("confirmation-modal")).toBeInTheDocument();

            blockerState = "blocked";
            rerender(
                <Provider store={store}>
                    <MemoryRouter>
                        <StepSelectProject {...defaultProps} />
                    </MemoryRouter>
                </Provider>
            );

            expect(screen.queryByTestId("confirmation-modal")).not.toBeInTheDocument();
            expect(screen.getByTestId("save-changes-modal")).toBeInTheDocument();
        });

        it("creates the agreement and resumes the original blocked navigation when Save is confirmed", async () => {
            const user = userEvent.setup();
            blockerState = "blocked";
            mockSelectedProject = { id: 1, title: "Child Care Research" };
            mockAgreement = { name: "My New Agreement", agreement_type: "CONTRACT", team_members: [] };
            renderComponent();

            await user.click(screen.getByRole("button", { name: "Save Draft" }));

            expect(mockAddAgreement).toHaveBeenCalledWith(expect.objectContaining({ name: "My New Agreement" }));
            expect(mockSetAlert).toHaveBeenCalledWith(expect.objectContaining({ type: "success" }));
            await vi.waitFor(() => expect(mockProceed).toHaveBeenCalled());
        });

        it("does not create the agreement again if it was somehow already saved (has an id)", async () => {
            const user = userEvent.setup();
            blockerState = "blocked";
            mockSelectedProject = { id: 1, title: "Child Care Research" };
            mockAgreement = { id: 42, name: "My New Agreement", agreement_type: "CONTRACT", team_members: [] };
            renderComponent();

            await user.click(screen.getByRole("button", { name: "Save Draft" }));

            expect(mockAddAgreement).not.toHaveBeenCalled();
            await vi.waitFor(() => expect(mockProceed).toHaveBeenCalled());
        });

        it("shows an error and stays put (resets the blocker) when saving fails", async () => {
            const user = userEvent.setup();
            blockerState = "blocked";
            mockSelectedProject = { id: 1, title: "Child Care Research" };
            mockAgreement = { name: "My New Agreement", agreement_type: "CONTRACT", team_members: [] };
            mockAddAgreement.mockReturnValueOnce({ unwrap: () => Promise.reject(new Error("save failed")) });
            renderComponent();

            await user.click(screen.getByRole("button", { name: "Save Draft" }));

            await vi.waitFor(() =>
                expect(mockSetAlert).toHaveBeenCalledWith(expect.objectContaining({ type: "error" }))
            );
            expect(mockReset).toHaveBeenCalled();
            expect(mockProceed).not.toHaveBeenCalled();
        });

        it("resumes the original blocked navigation when Leave without saving is chosen", async () => {
            const user = userEvent.setup();
            blockerState = "blocked";
            mockSelectedProject = { id: 1, title: "Child Care Research" };
            mockAgreement = { name: "My New Agreement" };
            renderComponent();

            await user.click(screen.getByRole("button", { name: "Leave without saving" }));

            expect(mockProceed).toHaveBeenCalled();
        });

        // OPS-1081: Continue Editing cancels out of the modal and stays put, same as closeModal
        // via Escape -- it neither saves nor discards.
        it("resets the blocker and does not save or proceed when Continue Editing is chosen", async () => {
            const user = userEvent.setup();
            blockerState = "blocked";
            mockSelectedProject = { id: 1, title: "Child Care Research" };
            mockAgreement = { name: "My New Agreement" };
            renderComponent();

            await user.click(screen.getByRole("button", { name: "Continue Editing" }));

            expect(mockReset).toHaveBeenCalled();
            expect(mockAddAgreement).not.toHaveBeenCalled();
            expect(mockProceed).not.toHaveBeenCalled();
        });

        it("still blocks further navigation while the Cancel confirmation dialog is already open", async () => {
            const user = userEvent.setup();
            mockSelectedProject = null;
            const { rerender } = renderComponent();

            // Select a project only after mount so hasProjectChanged is genuinely true —
            // a project selected before the first render would already pin it false,
            // independent of anything this test is meant to exercise.
            mockSelectedProject = { id: 1, title: "Child Care Research" };
            rerender(
                <Provider store={store}>
                    <MemoryRouter>
                        <StepSelectProject {...defaultProps} />
                    </MemoryRouter>
                </Provider>
            );

            await user.click(screen.getByRole("button", { name: /cancel/i }));

            // Opening the modal must not disable the guard itself — only confirming or
            // declining it (via handleCloseModal) should. Letting navigation slip through
            // just because the modal happens to be open would abandon it mid-flow.
            const shouldBlock = blockerCallback({
                currentLocation: { pathname: "/agreements/create" },
                nextLocation: { pathname: "/agreements" }
            });
            expect(shouldBlock).toBe(true);
            // Re-triggering the same confirmation while it's already open is a harmless
            // no-op, not a second stacked modal.
            expect(screen.getAllByTestId("confirmation-modal")).toHaveLength(1);
        });

        it("opens an Exit confirmation modal (not the Cancel wording) when browser Back is blocked in create mode", () => {
            blockerState = "blocked";
            mockSelectedProject = { id: 1, title: "Child Care Research" };

            renderComponent({
                cancelHeading: "Are you sure you want to cancel creating a new agreement?",
                exitHeading: "Are you sure you want to exit creating a new agreement?"
            });

            const modal = screen.getByTestId("confirmation-modal");
            expect(modal).toHaveTextContent("Are you sure you want to exit creating a new agreement?");
            expect(screen.getByRole("button", { name: "Exit" })).toBeInTheDocument();
            expect(screen.getByRole("button", { name: "Continue Editing" })).toBeInTheDocument();
            expect(screen.queryByRole("button", { name: "Cancel Agreement" })).not.toBeInTheDocument();
        });

        it("still shows the Cancel wording (not Exit) when browser Back is blocked in edit mode", () => {
            blockerState = "blocked";
            mockSelectedProject = { id: 1, title: "Child Care Research" };

            renderComponent({
                isEditMode: true,
                cancelHeading: "Are you sure you want to cancel editing this agreement?",
                exitHeading: "Are you sure you want to exit creating a new agreement?"
            });

            const modal = screen.getByTestId("confirmation-modal");
            expect(modal).toHaveTextContent("Are you sure you want to cancel editing this agreement?");
            expect(screen.getByRole("button", { name: "Cancel Agreement" })).toBeInTheDocument();
            expect(screen.queryByRole("button", { name: "Exit" })).not.toBeInTheDocument();
        });

        it("resets the blocked navigation and stays put when Continue Editing is clicked", async () => {
            const user = userEvent.setup();
            blockerState = "blocked";
            mockSelectedProject = { id: 1, title: "Child Care Research" };
            renderComponent();

            await user.click(screen.getByRole("button", { name: "Continue Editing" }));

            expect(mockReset).toHaveBeenCalled();
        });

        it("resets the blocked navigation and bypasses the blocker when Exit is confirmed", async () => {
            const user = userEvent.setup();
            blockerState = "blocked";
            mockSelectedProject = null;
            const { rerender } = renderComponent();

            // Select a project only after mount, and rerender, so hasProjectChanged is
            // genuinely true by the time Exit is confirmed below. If it were already
            // true before mount (as in an earlier version of this test), the final
            // assertion would pass regardless of isBypassingRef — hasProjectChanged alone
            // would already force the predicate to false, proving nothing about the bypass.
            mockSelectedProject = { id: 1, title: "Child Care Research" };
            rerender(
                <Provider store={store}>
                    <MemoryRouter>
                        <StepSelectProject {...defaultProps} />
                    </MemoryRouter>
                </Provider>
            );

            await user.click(screen.getByRole("button", { name: "Exit" }));

            expect(mockReset).toHaveBeenCalled();
            // isBypassingRef is now set — the predicate must no longer block, even though
            // hasProjectChanged is genuinely true at this point.
            const shouldBlock = blockerCallback({
                currentLocation: { pathname: "/agreements/create" },
                nextLocation: { pathname: "/agreements" }
            });
            expect(shouldBlock).toBe(false);
        });

        it("deletes the draft agreement when browser Back is blocked and Exit is confirmed", async () => {
            const user = userEvent.setup();
            blockerState = "blocked";
            mockSelectedProject = { id: 1, title: "Child Care Research" };
            renderComponent({ selectedAgreementId: 42, isEditMode: false, isReviewMode: false });

            await user.click(screen.getByRole("button", { name: "Exit" }));

            expect(mockDeleteAgreement).toHaveBeenCalledWith(42);
        });

        it("does not delete the agreement when confirming Cancel in edit mode via a blocked Back", async () => {
            const user = userEvent.setup();
            blockerState = "blocked";
            mockSelectedProject = { id: 1, title: "Child Care Research" };
            renderComponent({ selectedAgreementId: 42, isEditMode: true });

            await user.click(screen.getByRole("button", { name: "Cancel Agreement" }));

            expect(mockDeleteAgreement).not.toHaveBeenCalled();
        });
    });
});
