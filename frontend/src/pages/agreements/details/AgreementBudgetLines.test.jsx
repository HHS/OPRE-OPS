import { act, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import AgreementBudgetLines from "./AgreementBudgetLines";
import { Router } from "react-router-dom";
import { createMemoryHistory } from "history";
import TestApplicationContext from "../../../applicationContext/TestApplicationContext";
import { configureStore } from "@reduxjs/toolkit";
import { vi } from "vitest";
import { USER_ROLES } from "../../../components/Users/User.constants";
import userEvent from "@testing-library/user-event";
import { buildTrailState, getTrailFromState } from "../../../helpers/breadcrumb.helpers";
import { handleExport } from "../../../helpers/budgetLines.helpers";
import { useEditAgreement } from "../../../components/Agreements/AgreementEditor/AgreementEditorContext.hooks";

const history = createMemoryHistory();
const mockFn = TestApplicationContext.helpers().mockFn;
const useGetServicesComponentsListQueryMock = vi.fn();
const useGetGrantNumbersListQueryMock = vi.fn();
const useGetVersionQueryMock = vi.fn();

// Mock the hooks and API calls
vi.mock("../../../api/opsAPI", () => ({
    useGetServicesComponentsListQuery: (...args) => useGetServicesComponentsListQueryMock(...args),
    useGetGrantNumbersListQuery: (...args) => useGetGrantNumbersListQueryMock(...args),
    useGetVersionQuery: (...args) => useGetVersionQueryMock(...args),
    useLazyGetServicesComponentByIdQuery: () => [vi.fn(), { data: [], isLoading: false }],
    useLazyGetBudgetLineItemsQuery: () => [vi.fn(), { data: [], isLoading: false }],
    useLazyGetPortfolioByIdQuery: () => [vi.fn(), { data: null, isLoading: false }],
    useLazyGetCansQuery: () => [
        vi.fn().mockResolvedValue({ unwrap: () => Promise.resolve({ cans: [], count: 0 }) }),
        { isLoading: false, isError: false }
    ]
}));

// Mock BudgetLinesTable so column-gating tests assert the showClinColumn prop AgreementBudgetLines
// passes, without pulling in the real table's hook chain (useGetAllCans, procurement shops, users).
vi.mock("../../../components/BudgetLineItems/BudgetLinesTable", () => ({
    default: (props) => <div data-testid="budget-lines-table">show-clin:{String(!!props.showClinColumn)}</div>
}));

// Stand-in for the edit wizard that reports what the editor context was seeded with, so tests can
// check the provider's state without the real wizard's hook chain.
vi.mock("../../../components/BudgetLineItems/CreateBLIsAndSCs", () => ({
    default: function EditWizardStub() {
        const {
            services_components: servicesComponents = [],
            grant_numbers: grantNumbers = [],
            budget_line_items: budgetLineItems = []
        } = useEditAgreement() || {};
        return (
            <div data-testid="edit-wizard">
                scs:{servicesComponents.length} grants:{grantNumbers.length} amounts:
                {budgetLineItems.map((bli) => bli.amount).join(",")}
            </div>
        );
    }
}));

vi.mock("../../../helpers/budgetLines.helpers", async (importOriginal) => ({
    ...(await importOriginal()),
    handleExport: vi.fn()
}));

vi.mock("react-router-dom", async () => {
    const actual = await vi.importActual("react-router-dom");
    return {
        ...actual,
        useNavigate: () => mockFn
    };
});

// This will reset all mocks after each test
afterEach(() => {
    vi.resetAllMocks();
});

beforeEach(() => {
    useGetServicesComponentsListQueryMock.mockReturnValue({
        data: [],
        isLoading: false
    });
    useGetGrantNumbersListQueryMock.mockReturnValue({
        data: [],
        isLoading: false
    });
    useGetVersionQueryMock.mockReturnValue({ data: { enable_modified_loe_edits: false } });
});

describe("AgreementBudgetLines", () => {
    const mockAgreement = {
        id: 1,
        name: "Test Agreement",
        description: "Test Description",
        agreement_type: "CONTRACT",
        budget_line_items: [],
        team_leaders: [],
        division_directors: [],
        procurement_shop: null,
        _meta: {
            isEditable: true
        }
    };

    const defaultProps = {
        agreement: mockAgreement,
        budgetLineItems: [],
        isReviewMode: false,
        canUserEditBudgetLines: true,
        allBudgetLinesInReview: false,
        isAgreementNotaContract: false
    };

    // OPS-6672: a saved de-obligation is already off `amount`, and is counted once.
    test("counts a saved de-obligation once in the agreement subtotal and total", () => {
        const store = configureStore({
            reducer: { auth: () => ({ activeUser: { id: 1, roles: [{ name: USER_ROLES.VIEWER_EDITOR }] } }) }
        });
        const agreement = {
            ...mockAgreement,
            budget_line_items: [
                {
                    id: 10,
                    status: "OBLIGATED",
                    amount: 400000,
                    requested_de_obligation_amount: 100000,
                    total_de_obligated_to_date: 100000,
                    date_needed: "2045-01-15",
                    fees: 0
                },
                { id: 11, status: "PLANNED", amount: 50000, date_needed: "2045-03-15", fees: 0 }
            ]
        };

        render(
            <Provider store={store}>
                <Router
                    location={history.location}
                    navigator={history}
                >
                    <AgreementBudgetLines
                        {...defaultProps}
                        agreement={agreement}
                    />
                </Router>
            </Provider>
        );

        // $450,000 subtotal, not the $550,000 gross -- and the Budget Lines by Fiscal Year card
        // beside it (both lines are in FY 2045) nets the same way.
        expect(screen.getAllByText("$450,000.00")).toHaveLength(2);
        expect(screen.queryByText("$550,000.00")).not.toBeInTheDocument();
        // Agreement Total renders dollars and cents in separate spans.
        const totalCard = screen.getByTestId("currency-summary-card-total");
        expect(totalCard).toHaveTextContent("$ 450,000");
        expect(totalCard).not.toHaveTextContent("550,000");
    });

    test("super user can edit budget lines on GRANT agreements", () => {
        // Create a test store with super user
        const testStore = configureStore({
            reducer: {
                auth: () => ({
                    activeUser: {
                        id: 1,
                        full_name: "Super User",
                        email: "super@example.com",
                        roles: [USER_ROLES.SUPER_USER]
                    }
                })
            }
        });

        const grantAgreement = {
            ...mockAgreement,
            agreement_type: "GRANT"
        };

        render(
            <Provider store={testStore}>
                <Router
                    location={history.location}
                    navigator={history}
                >
                    <AgreementBudgetLines
                        {...defaultProps}
                        agreement={grantAgreement}
                        isAgreementNotaContract={true}
                    />
                </Router>
            </Provider>
        );

        // Should render the component without errors
        expect(screen.getByText("Budget Lines")).toBeInTheDocument();
    });

    describe("Grant agreements", () => {
        // A real super user so the Edit/Request buttons render (regular users would hide them entirely)
        const superUserStore = configureStore({
            reducer: {
                auth: () => ({
                    activeUser: {
                        id: 1,
                        full_name: "Super User",
                        email: "super@example.com",
                        roles: [{ name: USER_ROLES.SUPER_USER }],
                        is_superuser: true
                    }
                })
            }
        });

        const renderAgreement = (agreement) =>
            render(
                <Provider store={superUserStore}>
                    <Router
                        location={history.location}
                        navigator={history}
                    >
                        <AgreementBudgetLines
                            {...defaultProps}
                            agreement={agreement}
                            isAgreementNotDeveloped={false}
                            isAgreementAwarded={false}
                            isEditMode={false}
                            setIsEditMode={vi.fn()}
                        />
                    </Router>
                </Provider>
            );

        test("enables the Edit button for a grant agreement", () => {
            renderAgreement({ ...mockAgreement, agreement_type: "GRANT" });

            // The clickable Edit button (a real <button>) renders for grants, not the disabled span variant
            const editButton = screen.getByRole("button", { name: /edit/i });
            expect(editButton).not.toHaveAttribute("aria-disabled");
        });

        test("enables the Change BL Status button for a grant agreement", () => {
            renderAgreement({ ...mockAgreement, agreement_type: "GRANT" });

            const requestLink = screen.getByRole("link", { name: "Change BL Status" });
            expect(requestLink).toHaveAttribute("data-cy", "bli-continue-btn");
        });

        test("keeps the Edit and Change BL Status buttons enabled for a contract agreement", () => {
            renderAgreement({ ...mockAgreement, agreement_type: "CONTRACT" });

            const editButton = screen.getByRole("button", { name: /edit/i });
            expect(editButton).not.toHaveAttribute("aria-disabled");

            const requestLink = screen.getByRole("link", { name: "Change BL Status" });
            expect(requestLink).toHaveAttribute("data-cy", "bli-continue-btn");
        });
    });

    describe("Change BL Status breadcrumb trail", () => {
        const superUserStore = configureStore({
            reducer: {
                auth: () => ({
                    activeUser: {
                        id: 1,
                        full_name: "Super User",
                        email: "super@example.com",
                        roles: [{ name: USER_ROLES.SUPER_USER }],
                        is_superuser: true
                    }
                })
            }
        });

        // A fresh history per test, so following the link doesn't move the shared one.
        const renderWithHistory = (testHistory) =>
            render(
                <Provider store={superUserStore}>
                    <Router
                        location={testHistory.location}
                        navigator={testHistory}
                    >
                        <AgreementBudgetLines
                            {...defaultProps}
                            isAgreementNotDeveloped={false}
                            isAgreementAwarded={false}
                            isEditMode={false}
                            setIsEditMode={vi.fn()}
                        />
                    </Router>
                </Provider>
            );

        test("carries Agreements > <agreement> to the change request page when no trail was carried here", async () => {
            const testHistory = createMemoryHistory({ initialEntries: ["/agreements/1/budget-lines"] });
            renderWithHistory(testHistory);

            await userEvent.click(screen.getByRole("link", { name: "Change BL Status" }));

            expect(testHistory.location.pathname).toBe("/agreements/review/1");
            expect(getTrailFromState(testHistory.location.state)).toEqual({
                targetPath: "/agreements/review/1",
                ancestors: [
                    { label: "Agreements", to: "/agreements" },
                    { label: "Test Agreement", to: "/agreements/1/budget-lines" }
                ]
            });
        });

        test("keeps the trail carried to the agreement, then adds the agreement crumb", async () => {
            const testHistory = createMemoryHistory({
                initialEntries: [
                    {
                        pathname: "/agreements/1/budget-lines",
                        state: buildTrailState("/agreements/1", [
                            { label: "Projects", to: "/projects" },
                            { label: "Project Alpha", to: "/projects/10/spending?fy=2025" }
                        ])
                    }
                ]
            });
            renderWithHistory(testHistory);

            await userEvent.click(screen.getByRole("link", { name: "Change BL Status" }));

            expect(getTrailFromState(testHistory.location.state)).toEqual({
                targetPath: "/agreements/review/1",
                ancestors: [
                    { label: "Projects", to: "/projects" },
                    { label: "Project Alpha", to: "/projects/10/spending?fy=2025" },
                    { label: "Test Agreement", to: "/agreements/1/budget-lines" }
                ]
            });
        });
    });

    describe("Grant number metadata wiring", () => {
        // A real super user so the grant accordion section renders in full.
        const superUserStore = configureStore({
            reducer: {
                auth: () => ({
                    activeUser: {
                        id: 1,
                        full_name: "Super User",
                        email: "super@example.com",
                        roles: [{ name: USER_ROLES.SUPER_USER }],
                        is_superuser: true
                    }
                })
            }
        });

        const renderGrantAgreement = (agreement) =>
            render(
                <Provider store={superUserStore}>
                    <Router
                        location={history.location}
                        navigator={history}
                    >
                        <AgreementBudgetLines
                            {...defaultProps}
                            agreement={agreement}
                            isAgreementNotDeveloped={false}
                            isAgreementAwarded={false}
                            isEditMode={false}
                            setIsEditMode={vi.fn()}
                        />
                    </Router>
                </Provider>
            );

        test("resolves award-time fields from the grant number onto the rendered accordion", () => {
            useGetGrantNumbersListQueryMock.mockReturnValue({
                data: [
                    {
                        id: 10,
                        number: 1,
                        description: "Test grant description",
                        period_start: "2026-01-15",
                        period_end: "2026-06-30",
                        grantee_name: "University of Example",
                        organization_type: "Educational Institution",
                        state: "NY"
                    }
                ],
                isLoading: false
            });

            renderGrantAgreement({
                ...mockAgreement,
                agreement_type: "GRANT",
                budget_line_items: []
            });

            expect(screen.getByText("Test grant description")).toBeInTheDocument();
            expect(screen.getByText("University of Example")).toBeInTheDocument();
            expect(screen.getByText("Educational Institution")).toBeInTheDocument();
            expect(screen.getByText("NY")).toBeInTheDocument();
            expect(screen.getByText("1/15/2026")).toBeInTheDocument();
            expect(screen.getByText("6/30/2026")).toBeInTheDocument();
        });

        test("falls back to TBD when the grant number has no award-time fields yet", () => {
            useGetGrantNumbersListQueryMock.mockReturnValue({
                data: [{ id: 10, number: 1 }],
                isLoading: false
            });

            renderGrantAgreement({
                ...mockAgreement,
                agreement_type: "GRANT",
                budget_line_items: []
            });

            // PoP Start, PoP End, Grantee Recipient, Organization Type, State all fall back to "TBD"
            expect(screen.getAllByText("TBD")).toHaveLength(5);
        });
    });

    describe("Grant lifecycle locks", () => {
        // A super user so the Edit button would be enabled if editing were allowed; the lock, not the
        // user's permission, is what disables it. The button is always shown (disabled with a tooltip).
        const superUserStore = configureStore({
            reducer: {
                auth: () => ({
                    activeUser: {
                        id: 1,
                        full_name: "Super User",
                        email: "super@example.com",
                        roles: [{ name: USER_ROLES.SUPER_USER }],
                        is_superuser: true
                    }
                })
            }
        });

        const grantAgreement = { ...mockAgreement, agreement_type: "GRANT", _meta: { isEditable: true } };

        const renderWithLock = (lockProps) =>
            render(
                <Provider store={superUserStore}>
                    <Router
                        location={history.location}
                        navigator={history}
                    >
                        <AgreementBudgetLines
                            {...defaultProps}
                            agreement={grantAgreement}
                            isAgreementNotDeveloped={false}
                            isAgreementAwarded={false}
                            isEditMode={false}
                            setIsEditMode={vi.fn()}
                            isPreAwardInReview={false}
                            isAwardInReview={false}
                            isPostPreAwardLocked={false}
                            {...lockProps}
                        />
                    </Router>
                </Provider>
            );

        test("disables the Edit button for a grant when pre-award is in review", () => {
            renderWithLock({ isPreAwardInReview: true });
            const editButton = screen.getByRole("button", { name: /edit/i });
            expect(editButton).toHaveAttribute("aria-disabled", "true");
            expect(editButton).toHaveAttribute("data-cy", "edit-disabled");
        });

        test("disables the Edit button for a grant when award is in review", () => {
            renderWithLock({ isAwardInReview: true });
            const editButton = screen.getByRole("button", { name: /edit/i });
            expect(editButton).toHaveAttribute("aria-disabled", "true");
            expect(editButton).toHaveAttribute("data-cy", "edit-disabled");
        });

        test("disables the Edit button for a grant when post-pre-award locked", () => {
            renderWithLock({ isPostPreAwardLocked: true });
            const editButton = screen.getByRole("button", { name: /edit/i });
            expect(editButton).toHaveAttribute("aria-disabled", "true");
            expect(editButton).toHaveAttribute("data-cy", "edit-disabled");
        });

        test("enables the Edit button for a grant when no lifecycle lock is active", () => {
            renderWithLock({});
            const editButton = screen.getByRole("button", { name: /edit/i });
            expect(editButton).not.toHaveAttribute("aria-disabled");
        });
    });

    test("shows the grouped table skeleton while services components are loading", () => {
        useGetServicesComponentsListQueryMock.mockReturnValue({
            data: undefined,
            isLoading: true
        });

        const testStore = configureStore({
            reducer: {
                auth: () => ({
                    activeUser: {
                        id: 1,
                        full_name: "Regular User",
                        email: "user@example.com",
                        roles: [USER_ROLES.VIEWER_EDITOR]
                    }
                })
            }
        });

        render(
            <Provider store={testStore}>
                <Router
                    location={history.location}
                    navigator={history}
                >
                    <AgreementBudgetLines
                        {...defaultProps}
                        agreement={{
                            ...mockAgreement,
                            budget_line_items: [
                                {
                                    id: 1,
                                    amount: 100,
                                    fees: 5,
                                    date_needed: "2026-02-01",
                                    status: "PLANNED",
                                    services_component_id: 101,
                                    line_description: "Test budget line",
                                    can: { number: "CAN-001" },
                                    _meta: { isEditable: true }
                                }
                            ]
                        }}
                        isAgreementNotDeveloped={false}
                        isAgreementAwarded={false}
                        isEditMode={false}
                        setIsEditMode={vi.fn()}
                    />
                </Router>
            </Provider>
        );

        expect(screen.getByRole("table", { name: "Loading budget lines" })).toBeInTheDocument();
        expect(screen.queryByText("You have not added any Budget Lines yet.")).not.toBeInTheDocument();
    });

    test("super user can edit budget lines when agreement is not editable", () => {
        // Create a test store with super user
        const testStore = configureStore({
            reducer: {
                auth: () => ({
                    activeUser: {
                        id: 1,
                        full_name: "Super User",
                        email: "super@example.com",
                        roles: [USER_ROLES.SUPER_USER]
                    }
                })
            }
        });

        const nonEditableAgreement = {
            ...mockAgreement,
            _meta: {
                isEditable: false
            }
        };

        render(
            <Provider store={testStore}>
                <Router
                    location={history.location}
                    navigator={history}
                >
                    <AgreementBudgetLines
                        {...defaultProps}
                        agreement={nonEditableAgreement}
                        isAgreementNotaContract={false}
                    />
                </Router>
            </Provider>
        );

        // Should render the component without errors
        expect(screen.getByText("Budget Lines")).toBeInTheDocument();
    });

    test("regular user cannot edit budget lines on non-contract agreements", () => {
        // Create a test store with regular user (no super user role)
        const testStore = configureStore({
            reducer: {
                auth: () => ({
                    activeUser: {
                        id: 1,
                        full_name: "Regular User",
                        email: "user@example.com",
                        roles: [USER_ROLES.VIEWER_EDITOR]
                    }
                })
            }
        });

        const grantAgreement = {
            ...mockAgreement,
            agreement_type: "GRANT"
        };

        render(
            <Provider store={testStore}>
                <Router
                    location={history.location}
                    navigator={history}
                >
                    <AgreementBudgetLines
                        {...defaultProps}
                        agreement={grantAgreement}
                        isAgreementNotaContract={true}
                    />
                </Router>
            </Provider>
        );

        // Should render the component but without edit capabilities for regular users
        expect(screen.getByText("Budget Lines")).toBeInTheDocument();
    });

    test("regular user cannot edit budget lines when agreement is not editable", () => {
        // Create a test store with regular user (no super user role)
        const testStore = configureStore({
            reducer: {
                auth: () => ({
                    activeUser: {
                        id: 1,
                        full_name: "Regular User",
                        email: "user@example.com",
                        roles: [USER_ROLES.VIEWER_EDITOR]
                    }
                })
            }
        });

        const nonEditableAgreement = {
            ...mockAgreement,
            _meta: {
                isEditable: false
            }
        };

        render(
            <Provider store={testStore}>
                <Router
                    location={history.location}
                    navigator={history}
                >
                    <AgreementBudgetLines
                        {...defaultProps}
                        agreement={nonEditableAgreement}
                        isAgreementNotaContract={false}
                    />
                </Router>
            </Provider>
        );

        // Should render the component but without edit capabilities for regular users
        expect(screen.getByText("Budget Lines")).toBeInTheDocument();
    });

    describe("Read-Only User Permissions", () => {
        const readOnlyStore = configureStore({
            reducer: {
                auth: () => ({
                    activeUser: {
                        id: 1,
                        full_name: "Read Only User",
                        email: "readonly@example.com",
                        roles: [{ name: USER_ROLES.READ_ONLY }]
                    }
                })
            }
        });

        const renderReadOnly = (props = {}) =>
            render(
                <Provider store={readOnlyStore}>
                    <Router
                        location={history.location}
                        navigator={history}
                    >
                        <AgreementBudgetLines
                            {...defaultProps}
                            {...props}
                        />
                    </Router>
                </Provider>
            );

        // NOTE: match /Edit/i, not /^edit$/i. The enabled button's FontAwesomeIcon has title="edit",
        // so its accessible name is "editEdit" — an anchored regex silently matches nothing and the
        // assertion passes even when the button is on screen.
        test("does not show the Edit button for a read-only user on an editable agreement", () => {
            renderReadOnly();

            expect(screen.queryByRole("button", { name: /Edit/i })).not.toBeInTheDocument();
        });

        // _meta.isEditable reflects team-member association, not role, so it can be true for a
        // read-only user who is on the agreement's team. Without a role gate that renders a fully
        // clickable Edit button.
        // The disabled variant is also role="button" with the accessible name "Edit", so this single
        // query covers both the enabled and the disabled button.
        test("does not show an enabled Edit button for a read-only user who is a team member", () => {
            renderReadOnly({
                agreement: { ...mockAgreement, _meta: { isEditable: true } }
            });

            expect(screen.queryByRole("button", { name: /Edit/i })).not.toBeInTheDocument();
        });

        test("does not show the disabled Edit button for a read-only user on a non-editable agreement", () => {
            renderReadOnly({
                agreement: { ...mockAgreement, _meta: { isEditable: false } }
            });

            expect(screen.queryByRole("button", { name: /Edit/i })).not.toBeInTheDocument();
        });

        test("does not show the Change BL Status button for a read-only user", () => {
            renderReadOnly({ canUserEditBudgetLines: true });

            expect(screen.queryByText("Change BL Status")).not.toBeInTheDocument();
        });

        test("does not show the disabled Change BL Status button for a read-only user on a non-editable agreement", () => {
            renderReadOnly({
                agreement: { ...mockAgreement, _meta: { isEditable: false } }
            });

            expect(screen.queryByText("Change BL Status")).not.toBeInTheDocument();
        });

        // `roles` is a list, so a user can hold READ_ONLY alongside SUPER_USER. The superuser
        // override wins here, as it does for every other editability check on this page.
        test("keeps the Edit and Change BL Status buttons for a user who holds both READ_ONLY and SUPER_USER", () => {
            const readOnlySuperUserStore = configureStore({
                reducer: {
                    auth: () => ({
                        activeUser: {
                            id: 1,
                            full_name: "Read Only Super User",
                            email: "readonly.super@example.com",
                            roles: [{ name: USER_ROLES.READ_ONLY }, { name: USER_ROLES.SUPER_USER }],
                            is_superuser: true
                        }
                    })
                }
            });

            render(
                <Provider store={readOnlySuperUserStore}>
                    <Router
                        location={history.location}
                        navigator={history}
                    >
                        <AgreementBudgetLines
                            {...defaultProps}
                            agreement={{ ...mockAgreement, _meta: { isEditable: false } }}
                        />
                    </Router>
                </Provider>
            );

            expect(screen.getByRole("button", { name: /Edit/i })).toBeInTheDocument();
            expect(screen.getByText("Change BL Status")).toBeInTheDocument();
        });
    });

    test("super user permissions override agreement restrictions", () => {
        // Create a test store with super user
        const testStore = configureStore({
            reducer: {
                auth: () => ({
                    activeUser: {
                        id: 1,
                        full_name: "Super User",
                        email: "super@example.com",
                        roles: [USER_ROLES.SUPER_USER]
                    }
                })
            }
        });

        const restrictedAgreement = {
            ...mockAgreement,
            agreement_type: "GRANT",
            _meta: {
                isEditable: false
            }
        };

        render(
            <Provider store={testStore}>
                <Router
                    location={history.location}
                    navigator={history}
                >
                    <AgreementBudgetLines
                        {...defaultProps}
                        agreement={restrictedAgreement}
                        isAgreementNotaContract={true}
                    />
                </Router>
            </Provider>
        );

        // Should render the component for super users even with restrictions
        expect(screen.getByText("Budget Lines")).toBeInTheDocument();
    });

    describe("post-pre-award lock", () => {
        const regularUserStore = configureStore({
            reducer: {
                auth: () => ({
                    activeUser: {
                        id: 1,
                        full_name: "Regular User",
                        email: "user@example.com",
                        roles: [{ name: USER_ROLES.VIEWER_EDITOR }]
                    }
                })
            }
        });
        const superUserStore = configureStore({
            reducer: {
                auth: () => ({
                    activeUser: {
                        id: 1,
                        full_name: "Super User",
                        email: "super@example.com",
                        roles: [{ name: USER_ROLES.SUPER_USER }],
                        is_superuser: true
                    }
                })
            }
        });
        const defaultProps = {
            agreement: { ...mockAgreement, _meta: { isEditable: true } },
            isEditMode: false,
            setIsEditMode: vi.fn(),
            isAgreementNotDeveloped: false,
            isAgreementAwarded: false,
            isPreAwardInReview: false,
            isAwardInReview: false,
            isPostPreAwardLocked: true
        };
        const renderWith = (store, props = {}) =>
            render(
                <Provider store={store}>
                    <Router
                        location={history.location}
                        navigator={history}
                    >
                        <AgreementBudgetLines
                            {...defaultProps}
                            {...props}
                        />
                    </Router>
                </Provider>
            );

        test("Edit button is disabled for regular user when isPostPreAwardLocked is true", () => {
            renderWith(regularUserStore);
            const editButton = screen.getByRole("button", { name: /edit/i });
            expect(editButton).toHaveAttribute("aria-disabled", "true");
            expect(editButton).toHaveAttribute("data-cy", "edit-disabled");
        });

        test("Change BL Status button is disabled for regular user when isPostPreAwardLocked is true", () => {
            renderWith(regularUserStore);
            const requestButton = screen.getByText("Change BL Status");
            expect(requestButton).toHaveAttribute("aria-disabled", "true");
            expect(requestButton).toHaveAttribute("data-cy", "bli-continue-btn-disabled");
        });

        test("Change BL Status says Pre-Execution while a contract mod's approval is in review", () => {
            renderWith(regularUserStore, {
                isPostPreAwardLocked: false,
                isPreAwardInReview: true,
                isContractMod: true
            });
            const requestButton = screen.getByText("Change BL Status");
            expect(requestButton).toHaveAttribute("aria-disabled", "true");
            expect(requestButton).toHaveAccessibleDescription(
                "This agreement is In Review for Pre-Execution Approval. Edits or changes cannot be made at this time"
            );
        });

        test("Change BL Status says Pre-Execution once a contract mod's approval locks it", () => {
            renderWith(regularUserStore, { isContractMod: true });
            expect(screen.getByText("Change BL Status")).toHaveAccessibleDescription(
                "This agreement has completed Pre-Execution Approval and is locked from further edits"
            );
        });

        test("Change BL Status keeps Pre-Award once an initial award's approval locks it", () => {
            renderWith(regularUserStore);
            expect(screen.getByText("Change BL Status")).toHaveAccessibleDescription(
                "This agreement has completed Pre-Award Approval and is locked from further edits"
            );
        });

        test("Change BL Status keeps Pre-Award while an initial award's approval is in review", () => {
            renderWith(regularUserStore, { isPostPreAwardLocked: false, isPreAwardInReview: true });
            const requestButton = screen.getByText("Change BL Status");
            expect(requestButton).toHaveAccessibleDescription(
                "This agreement is In Review for Pre-Award Approval. Edits or changes cannot be made at this time"
            );
        });

        test("super user is also locked (Edit disabled) when isPostPreAwardLocked is true", () => {
            renderWith(superUserStore);
            const editButton = screen.getByRole("button", { name: /edit/i });
            expect(editButton).toHaveAttribute("aria-disabled", "true");
            expect(editButton).toHaveAttribute("data-cy", "edit-disabled");
        });
    });

    describe("Modified LOE: Change BL Status button guard (OPS-3072)", () => {
        const regularUserStore = configureStore({
            reducer: {
                auth: () => ({
                    activeUser: {
                        id: 1,
                        full_name: "Regular User",
                        email: "user@example.com",
                        roles: [{ name: USER_ROLES.VIEWER_EDITOR }]
                    }
                })
            }
        });
        const superUserStore = configureStore({
            reducer: {
                auth: () => ({
                    activeUser: {
                        id: 1,
                        full_name: "Super User",
                        email: "super@example.com",
                        roles: [{ name: USER_ROLES.SUPER_USER }],
                        is_superuser: true
                    }
                })
            }
        });
        const defaultProps = {
            agreement: { ...mockAgreement, _meta: { isEditable: true } },
            isEditMode: false,
            setIsEditMode: vi.fn(),
            isAgreementNotDeveloped: false,
            isAgreementAwarded: true,
            isPreAwardInReview: false,
            isAwardInReview: false,
            isPostPreAwardLocked: false
        };
        const awardedNoDraftAgreement = {
            ...mockAgreement,
            _meta: { isEditable: true },
            budget_line_items: [
                { id: 1, status: "OBLIGATED" },
                { id: 2, status: "PLANNED" }
            ]
        };

        beforeEach(() => {
            useGetVersionQueryMock.mockReturnValue({ data: { enable_modified_loe_edits: true } });
        });

        const renderWith = (props = {}, store = regularUserStore) =>
            render(
                <Provider store={store}>
                    <Router
                        location={history.location}
                        navigator={history}
                    >
                        <AgreementBudgetLines
                            {...defaultProps}
                            {...props}
                        />
                    </Router>
                </Provider>
            );

        test("Change BL Status is disabled when Awarded with no Draft BLIs", () => {
            renderWith({
                agreement: {
                    ...mockAgreement,
                    _meta: { isEditable: true },
                    budget_line_items: [
                        { id: 1, status: "OBLIGATED" },
                        { id: 2, status: "PLANNED" }
                    ]
                }
            });
            const requestButton = screen.getByText("Change BL Status");
            expect(requestButton).toHaveAttribute("aria-disabled", "true");
            expect(requestButton).toHaveAttribute("data-cy", "bli-continue-btn-disabled");
        });

        test("Change BL Status remains enabled when Awarded with a Draft BLI", () => {
            renderWith({
                agreement: {
                    ...mockAgreement,
                    _meta: { isEditable: true },
                    budget_line_items: [
                        { id: 1, status: "DRAFT" },
                        { id: 2, status: "OBLIGATED" }
                    ]
                }
            });
            const requestButton = screen.getByText("Change BL Status");
            expect(requestButton).toHaveAttribute("data-cy", "bli-continue-btn");
        });

        test("Change BL Status is disabled when Awarded and the only Draft BLI is in review", () => {
            renderWith({
                agreement: {
                    ...mockAgreement,
                    _meta: { isEditable: true },
                    budget_line_items: [
                        { id: 1, status: "DRAFT", in_review: true },
                        { id: 2, status: "PLANNED", in_review: false }
                    ]
                }
            });
            const requestButton = screen.getByText("Change BL Status");
            expect(requestButton).toHaveAttribute("aria-disabled", "true");
            expect(requestButton).toHaveAttribute("data-cy", "bli-continue-btn-disabled");
        });

        test("Change BL Status remains enabled when not Awarded, regardless of Draft BLIs", () => {
            renderWith({
                isAgreementAwarded: false,
                agreement: {
                    ...mockAgreement,
                    _meta: { isEditable: true },
                    budget_line_items: [{ id: 1, status: "OBLIGATED" }]
                }
            });
            const requestButton = screen.getByText("Change BL Status");
            expect(requestButton).toHaveAttribute("data-cy", "bli-continue-btn");
        });

        test("Change BL Status remains enabled when Awarded with no Draft BLIs and the capability is OFF", () => {
            useGetVersionQueryMock.mockReturnValue({ data: { enable_modified_loe_edits: false } });
            renderWith({ agreement: awardedNoDraftAgreement });
            const requestButton = screen.getByText("Change BL Status");
            expect(requestButton).toHaveAttribute("data-cy", "bli-continue-btn");
        });

        test("Change BL Status remains enabled for a super user when Awarded with no Draft BLIs", () => {
            renderWith({ agreement: awardedNoDraftAgreement }, superUserStore);
            const requestButton = screen.getByText("Change BL Status");
            expect(requestButton).toHaveAttribute("data-cy", "bli-continue-btn");
        });
    });

    describe("CLIN column", () => {
        const editorStore = configureStore({
            reducer: {
                auth: () => ({
                    activeUser: {
                        id: 1,
                        full_name: "Regular User",
                        email: "user@example.com",
                        roles: [{ name: USER_ROLES.VIEWER_EDITOR }]
                    }
                })
            }
        });

        const budgetLineWithClin = {
            id: 5,
            amount: 1000,
            fees: 0,
            date_needed: "2044-02-01",
            status: "PLANNED",
            services_component_id: 101,
            line_description: "Test budget line",
            can: { number: "CAN-001" },
            clin: { id: 9, number: 42 },
            _meta: { isEditable: true }
        };

        const renderContract = ({ agreementType = "CONTRACT", isAgreementAwarded = true } = {}) => {
            useGetServicesComponentsListQueryMock.mockReturnValue({
                data: [{ id: 101, number: 1, sub_component: null }],
                isLoading: false
            });

            return render(
                <Provider store={editorStore}>
                    <Router
                        location={history.location}
                        navigator={history}
                    >
                        <AgreementBudgetLines
                            {...defaultProps}
                            agreement={{
                                ...mockAgreement,
                                agreement_type: agreementType,
                                budget_line_items: [budgetLineWithClin]
                            }}
                            isAgreementNotDeveloped={false}
                            isAgreementAwarded={isAgreementAwarded}
                            isEditMode={false}
                            setIsEditMode={vi.fn()}
                        />
                    </Router>
                </Provider>
            );
        };

        test("passes showClinColumn=true to the table for an awarded contract agreement", () => {
            renderContract({ agreementType: "CONTRACT", isAgreementAwarded: true });

            expect(screen.getByText("show-clin:true")).toBeInTheDocument();
        });

        test("passes showClinColumn=false for a contract agreement that is not awarded", () => {
            renderContract({ agreementType: "CONTRACT", isAgreementAwarded: false });

            expect(screen.getByText("show-clin:false")).toBeInTheDocument();
        });

        test("passes showClinColumn=false for an awarded grant agreement", () => {
            renderContract({ agreementType: "GRANT", isAgreementAwarded: true });

            expect(screen.getByText("show-clin:false")).toBeInTheDocument();
        });
    });

    describe("Export", () => {
        const editorStore = configureStore({
            reducer: {
                auth: () => ({
                    activeUser: {
                        id: 1,
                        full_name: "Regular User",
                        email: "user@example.com",
                        roles: [{ name: USER_ROLES.VIEWER_EDITOR }]
                    }
                })
            }
        });

        const obeBudgetLine = {
            id: 6,
            amount: 1000,
            fees: 0,
            date_needed: "2044-02-01",
            status: "PLANNED",
            services_component_id: 101,
            line_description: "OBE budget line",
            can: { number: "CAN-001" },
            is_obe: true,
            _meta: { isEditable: true }
        };

        test("asks handleExport to include OBE budget lines", async () => {
            const user = userEvent.setup();
            useGetServicesComponentsListQueryMock.mockReturnValue({
                data: [{ id: 101, number: 1, sub_component: null }],
                isLoading: false
            });

            render(
                <Provider store={editorStore}>
                    <Router
                        location={history.location}
                        navigator={history}
                    >
                        <AgreementBudgetLines
                            {...defaultProps}
                            agreement={{
                                ...mockAgreement,
                                agreement_type: "CONTRACT",
                                budget_line_items: [obeBudgetLine]
                            }}
                            isAgreementNotDeveloped={false}
                            isAgreementAwarded={false}
                            isEditMode={false}
                            setIsEditMode={vi.fn()}
                        />
                    </Router>
                </Provider>
            );

            await user.click(screen.getByRole("button", { name: "Export" }));

            expect(handleExport).toHaveBeenCalledTimes(1);
            // enableObe (issue #6542) is handleExport's 10th argument.
            expect(handleExport.mock.calls[0][9]).toBe(true);
        });
    });
    describe("edit wizard seeding", () => {
        // Stand-in for the RTK Query slice, so a test can mark an unrelated request as pending.
        const idleOpsApi = { queries: {}, mutations: {} };
        const opsApiReducer = (state = idleOpsApi, action) =>
            action.type === "test/setOpsApi" ? action.payload : state;
        const superUserStore = configureStore({
            reducer: {
                opsApi: opsApiReducer,
                auth: () => ({
                    activeUser: {
                        id: 1,
                        full_name: "Super User",
                        email: "super@example.com",
                        roles: [{ name: USER_ROLES.SUPER_USER }],
                        is_superuser: true
                    }
                })
            }
        });

        beforeEach(() => {
            superUserStore.dispatch({ type: "test/setOpsApi", payload: idleOpsApi });
        });

        const ui = (agreement, props = {}) => (
            <Provider store={superUserStore}>
                <Router
                    location={history.location}
                    navigator={history}
                >
                    <AgreementBudgetLines
                        {...defaultProps}
                        agreement={agreement}
                        isAgreementNotDeveloped={false}
                        isAgreementAwarded={false}
                        isEditMode={true}
                        setIsEditMode={vi.fn()}
                        {...props}
                    />
                </Router>
            </Provider>
        );

        // The editor context seeds from its props only on mount, so mounting it while the
        // query is in flight would freeze an empty list and drop SCs the agreement already has.
        test("waits for the services components to load before mounting the edit wizard", () => {
            useGetServicesComponentsListQueryMock.mockReturnValue({ data: undefined, isLoading: true });
            const { rerender } = render(ui(mockAgreement));

            expect(screen.queryByTestId("edit-wizard")).not.toBeInTheDocument();

            useGetServicesComponentsListQueryMock.mockReturnValue({
                data: [{ id: 101, number: 1, agreement_id: 1 }],
                isLoading: false
            });
            rerender(ui(mockAgreement));

            expect(screen.getByTestId("edit-wizard")).toHaveTextContent("scs:1");
        });

        test("waits for the grant numbers to load before mounting the edit wizard", () => {
            const grantAgreement = { ...mockAgreement, agreement_type: "GRANT" };
            useGetGrantNumbersListQueryMock.mockReturnValue({ data: undefined, isLoading: true });
            const { rerender } = render(ui(grantAgreement));

            expect(screen.queryByTestId("edit-wizard")).not.toBeInTheDocument();

            useGetGrantNumbersListQueryMock.mockReturnValue({
                data: [{ id: 7, number: 1, agreement_id: 1 }],
                isLoading: false
            });
            rerender(ui(grantAgreement));

            expect(screen.getByTestId("edit-wizard")).toHaveTextContent("grants:1");
        });

        // Save nulls any budget line link it can't resolve against these lists, so opening the
        // editor after a failed load would unlink every existing budget line.
        test("shows an error instead of the edit wizard when the services components fail to load", () => {
            useGetServicesComponentsListQueryMock.mockReturnValue({ data: undefined, isLoading: false, isError: true });
            render(ui(mockAgreement));

            expect(screen.queryByTestId("edit-wizard")).not.toBeInTheDocument();
            expect(screen.getByRole("alert")).toHaveTextContent(/services components could not be loaded/i);
        });

        test("shows an error instead of the edit wizard when the grant numbers fail to load", () => {
            useGetGrantNumbersListQueryMock.mockReturnValue({ data: undefined, isLoading: false, isError: true });
            render(ui({ ...mockAgreement, agreement_type: "GRANT" }));

            expect(screen.queryByTestId("edit-wizard")).not.toBeInTheDocument();
            expect(screen.getByRole("alert")).toHaveTextContent(/grant numbers could not be loaded/i);
        });

        // After a save, the mutations only invalidate the cache, so view mode briefly shows the
        // pre-save agreement while it refetches (isLoading stays false). The editor seeds once on
        // mount, so opening it then would freeze the stale budget lines, and the next save would
        // PATCH the old values back over the ones just saved.
        describe("while the editor's data is refetching", () => {
            const staleAgreement = { ...mockAgreement, budget_line_items: [{ id: 11, amount: 100 }] };
            const freshAgreement = { ...mockAgreement, budget_line_items: [{ id: 11, amount: 200 }] };

            test("waits for the agreement refetch before mounting the edit wizard", () => {
                const { rerender } = render(ui(staleAgreement, { isAgreementFetching: true }));

                expect(screen.queryByTestId("edit-wizard")).not.toBeInTheDocument();

                rerender(ui(freshAgreement, { isAgreementFetching: false }));

                expect(screen.getByTestId("edit-wizard")).toHaveTextContent("amounts:200");
            });

            test("waits for a services components refetch before mounting the edit wizard", () => {
                useGetServicesComponentsListQueryMock.mockReturnValue({
                    data: [{ id: 101, number: 1, agreement_id: 1 }],
                    isLoading: false,
                    isFetching: true
                });
                const { rerender } = render(ui(mockAgreement));

                expect(screen.queryByTestId("edit-wizard")).not.toBeInTheDocument();

                useGetServicesComponentsListQueryMock.mockReturnValue({
                    data: [
                        { id: 101, number: 1, agreement_id: 1 },
                        { id: 102, number: 2, agreement_id: 1 }
                    ],
                    isLoading: false,
                    isFetching: false
                });
                rerender(ui(mockAgreement));

                expect(screen.getByTestId("edit-wizard")).toHaveTextContent("scs:2");
            });

            test("waits for a grant numbers refetch before mounting the edit wizard", () => {
                const grantAgreement = { ...mockAgreement, agreement_type: "GRANT" };
                useGetGrantNumbersListQueryMock.mockReturnValue({
                    data: [{ id: 7, number: 1, agreement_id: 1 }],
                    isLoading: false,
                    isFetching: true
                });
                const { rerender } = render(ui(grantAgreement));

                expect(screen.queryByTestId("edit-wizard")).not.toBeInTheDocument();

                useGetGrantNumbersListQueryMock.mockReturnValue({
                    data: [
                        { id: 7, number: 1, agreement_id: 1 },
                        { id: 8, number: 2, agreement_id: 1 }
                    ],
                    isLoading: false,
                    isFetching: false
                });
                rerender(ui(grantAgreement));

                expect(screen.getByTestId("edit-wizard")).toHaveTextContent("grants:2");
            });

            // Saving from the open editor triggers refetches while the save is still running;
            // unmounting the editor then would drop the save mid-flight.
            test("keeps an open edit wizard mounted when a refetch starts", () => {
                const { rerender } = render(ui(freshAgreement));
                expect(screen.getByTestId("edit-wizard")).toHaveTextContent("amounts:200");

                rerender(ui(freshAgreement, { isAgreementFetching: true }));

                expect(screen.getByTestId("edit-wizard")).toHaveTextContent("amounts:200");
            });

            // RTK Query (invalidationBehavior "delayed") holds a save's tag invalidation while any other
            // request in the slice is in flight, so the agreement refetch may not have started yet even
            // though none of the editor's own queries is fetching.
            test("waits while any other API request is pending before mounting the edit wizard", () => {
                act(() =>
                    superUserStore.dispatch({
                        type: "test/setOpsApi",
                        payload: {
                            queries: { "getAgreementContractModificationsById(1)": { status: "pending" } },
                            mutations: {}
                        }
                    })
                );
                const { rerender } = render(ui(staleAgreement));

                expect(screen.queryByTestId("edit-wizard")).not.toBeInTheDocument();

                // When that request settles, RTK flushes the held invalidation and starts the agreement
                // refetch in the same dispatch, so the slice never looks idle while the data is stale.
                act(() =>
                    superUserStore.dispatch({
                        type: "test/setOpsApi",
                        payload: { queries: { "getAgreementById(1)": { status: "pending" } }, mutations: {} }
                    })
                );
                expect(screen.queryByTestId("edit-wizard")).not.toBeInTheDocument();

                rerender(ui(freshAgreement));
                act(() => superUserStore.dispatch({ type: "test/setOpsApi", payload: idleOpsApi }));

                expect(screen.getByTestId("edit-wizard")).toHaveTextContent("amounts:200");
            });

            test("waits while an API mutation is pending before mounting the edit wizard", () => {
                act(() =>
                    superUserStore.dispatch({
                        type: "test/setOpsApi",
                        payload: { queries: {}, mutations: { "mutation-1": { status: "pending" } } }
                    })
                );
                const { rerender } = render(ui(staleAgreement));

                expect(screen.queryByTestId("edit-wizard")).not.toBeInTheDocument();

                rerender(ui(freshAgreement));
                act(() => superUserStore.dispatch({ type: "test/setOpsApi", payload: idleOpsApi }));

                expect(screen.getByTestId("edit-wizard")).toHaveTextContent("amounts:200");
            });

            // If a request hangs, the editor keeps waiting; tell the user how to get out of it.
            test("tells the user how to recover when the editor's data takes too long", () => {
                vi.useFakeTimers();
                try {
                    act(() =>
                        superUserStore.dispatch({
                            type: "test/setOpsApi",
                            payload: {
                                queries: { "getNotificationsByUserId(1)": { status: "pending" } },
                                mutations: {}
                            }
                        })
                    );
                    render(ui(staleAgreement));
                    // The live region is there from the start, so screen readers announce the note when it appears.
                    expect(screen.getByRole("status")).toBeEmptyDOMElement();

                    act(() => vi.advanceTimersByTime(9999));
                    expect(screen.getByRole("status")).toBeEmptyDOMElement();

                    act(() => vi.advanceTimersByTime(1));
                    expect(screen.getByRole("status")).toHaveTextContent(/still loading/i);
                    expect(screen.getByRole("status")).toHaveTextContent(/refresh the page/i);
                    expect(screen.getByRole("heading", { level: 3, name: "Still loading" })).toBeInTheDocument();
                    expect(screen.queryByTestId("edit-wizard")).not.toBeInTheDocument();

                    act(() => superUserStore.dispatch({ type: "test/setOpsApi", payload: idleOpsApi }));

                    expect(screen.getByTestId("edit-wizard")).toBeInTheDocument();
                    expect(screen.queryByText(/still loading/i)).not.toBeInTheDocument();
                } finally {
                    vi.useRealTimers();
                }
            });

            test("waits for the refetch again after a load error clears while in edit mode", () => {
                const { rerender } = render(ui(staleAgreement));
                expect(screen.getByTestId("edit-wizard")).toBeInTheDocument();

                useGetServicesComponentsListQueryMock.mockReturnValue({ data: [], isLoading: false, isError: true });
                rerender(ui(staleAgreement));
                expect(screen.queryByTestId("edit-wizard")).not.toBeInTheDocument();

                useGetServicesComponentsListQueryMock.mockReturnValue({ data: [], isLoading: false, isFetching: true });
                rerender(ui(staleAgreement, { isAgreementFetching: true }));

                expect(screen.queryByTestId("edit-wizard")).not.toBeInTheDocument();

                useGetServicesComponentsListQueryMock.mockReturnValue({
                    data: [],
                    isLoading: false,
                    isFetching: false
                });
                rerender(ui(freshAgreement));

                expect(screen.getByTestId("edit-wizard")).toHaveTextContent("amounts:200");
            });

            test("waits again after edit mode is left and re-entered during a refetch", () => {
                const { rerender } = render(ui(staleAgreement));
                expect(screen.getByTestId("edit-wizard")).toBeInTheDocument();

                rerender(ui(staleAgreement, { isEditMode: false, isAgreementFetching: true }));
                rerender(ui(staleAgreement, { isEditMode: true, isAgreementFetching: true }));

                expect(screen.queryByTestId("edit-wizard")).not.toBeInTheDocument();

                rerender(ui(freshAgreement, { isEditMode: true, isAgreementFetching: false }));

                expect(screen.getByTestId("edit-wizard")).toHaveTextContent("amounts:200");
            });
        });
    });
});
