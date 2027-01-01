import { configureStore } from "@reduxjs/toolkit";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi, beforeEach } from "vitest";
import authSlice from "../../../components/Auth/authSlice";
import alertSlice from "../../../components/UI/Alert/alertSlice";
import EditAgreementAndBudgetLines from "./EditAgreementAndBudgetLines";

const navigateMock = vi.fn();

let blockerState = "idle";
let blockerLocation = null;
const blockerResetMock = vi.fn();
const blockerProceedMock = vi.fn();

vi.mock("react-router-dom", async () => {
    const actual = await vi.importActual("react-router-dom");
    return {
        ...actual,
        useNavigate: () => navigateMock,
        useBlocker: () => ({
            state: blockerState,
            location: blockerLocation,
            proceed: blockerProceedMock,
            reset: blockerResetMock
        })
    };
});

const mockAgreement = {
    id: 42,
    name: "Test Agreement",
    project_officer_id: 100,
    alternate_project_officer_id: 101,
    budget_line_items: [],
    procurement_shop: { id: 1, abbr: "GCS" },
    is_awarded: false,
    _meta: { isEditable: true }
};

let mockAgreementResult = { data: mockAgreement, error: null, isLoading: false };
let mockServicesComponentsResult = { data: [], error: null, isLoading: false };
let mockGrantNumbersResult = { data: [], error: null, isLoading: false };

// Spy + result for the new single-mutation save path. Tests can override
// `nextBundleResult` to either resolve with a body or reject with an error.
const updateBundleMock = vi.fn();
let nextBundleResult = { resolveWith: { ok: true } };

// Spy + result for the separate de-obligation bundle endpoint (OPS-6552). Only
// called when CreateBLIsAndSCs' bundleSliceRef reports pending de-obligations.
const submitDeObligationBundleMock = vi.fn();
let nextDeObligationBundleResult = { resolveWith: {} };

vi.mock("../../../api/opsAPI", () => ({
    useGetAgreementByIdQuery: () => mockAgreementResult,
    useGetServicesComponentsListQuery: () => mockServicesComponentsResult,
    useGetGrantNumbersListQuery: () => mockGrantNumbersResult,
    useUpdateAgreementEditBundleMutation: () => [
        (...args) => {
            updateBundleMock(...args);
            return {
                unwrap: () => {
                    if (nextBundleResult.rejectWith) {
                        return Promise.reject(nextBundleResult.rejectWith);
                    }
                    return Promise.resolve(nextBundleResult.resolveWith);
                }
            };
        }
    ],
    useSubmitDeObligationBundleMutation: () => [
        (...args) => {
            submitDeObligationBundleMock(...args);
            return {
                unwrap: () => {
                    if (nextDeObligationBundleResult.rejectWith) {
                        return Promise.reject(nextDeObligationBundleResult.rejectWith);
                    }
                    return Promise.resolve(nextDeObligationBundleResult.resolveWith);
                }
            };
        }
    ]
}));

vi.mock("../../../api/getUser", () => ({
    getUser: vi.fn().mockResolvedValue({ id: 100, full_name: "Test Officer" })
}));

vi.mock("../../../App", () => ({
    default: ({ breadCrumbName, children }) => (
        <div>
            <span data-testid="breadcrumb-name">{breadCrumbName}</span>
            {children}
        </div>
    )
}));

// Captures the reseed-key props on every render so tests can assert whether a failure
// reseeded a given slice (discarding its unsaved edits) or left it alone (OPS-6552).
const editAgreementProviderPropsMock = vi.fn();

vi.mock("../../../components/Agreements/AgreementEditor/AgreementEditorContext", () => ({
    EditAgreementProvider: ({ children, ...props }) => {
        editAgreementProviderPropsMock(props);
        return <div data-testid="edit-agreement-provider">{children}</div>;
    }
}));

// Each child mock immediately registers a `getSlice` getter on the bundleSliceRef so
// the page can read its slice when the user clicks Save Changes. Tests can override
// the static slices to assert what the page sends in the bundle payload.
let agreementSlice = { name: "Edited Agreement" };
let blisSlice = {
    services_components: { create: [], update: [], delete: [] },
    budget_line_items: { create: [], update: [], delete: [] }
};
// Tests set this to simulate a staged de-obligation on the Budget Lines child.
let blisDeObligations = [];
// OPS-6552 follow-up (S0): asserts the page confirms a budget-line create as persisted
// right after the edit-bundle call that sent it succeeds, before firing the separate
// de-obligation bundle call.
const confirmBudgetLineItemsCreatedMock = vi.fn();

// simulateProcurementShopChange is set by tests to trigger onProcurementShopChangeStateChange.
let simulateProcurementShopChange = false;
// simulateCorChange is set by tests to trigger onCorChangeStateChange (OPS-3153).
let simulateCorChange = false;

vi.mock("../../../components/Agreements/AgreementEditor/AgreementEditForm", async () => {
    const { useEffect } = await vi.importActual("react");
    function MockAgreementEditForm({
        hideFooterButtons,
        isReviewMode,
        bundleSliceRef,
        onProcurementShopChangeStateChange,
        onCorChangeStateChange
    }) {
        useEffect(() => {
            if (bundleSliceRef) {
                bundleSliceRef.current = { getSlice: () => agreementSlice };
            }
        });
        useEffect(() => {
            if (onProcurementShopChangeStateChange) {
                onProcurementShopChangeStateChange(
                    simulateProcurementShopChange
                        ? { shouldRequestChange: true, oldProcurementShop: { id: 1 }, newProcurementShop: { id: 2 } }
                        : { shouldRequestChange: false, oldProcurementShop: null, newProcurementShop: null }
                );
            }
        }, [onProcurementShopChangeStateChange]);
        useEffect(() => {
            onCorChangeStateChange?.(simulateCorChange);
        }, [onCorChangeStateChange]);
        return (
            <div data-testid="agreement-edit-form">
                <span data-testid="agreement-edit-form-hide-footer">{String(!!hideFooterButtons)}</span>
                <span data-testid="agreement-edit-form-review-mode">{String(!!isReviewMode)}</span>
            </div>
        );
    }
    return { default: MockAgreementEditForm };
});

// simulateFinancialChange and simulateUnsavedChanges are set by tests to trigger
// the corresponding callbacks from the CreateBLIsAndSCs mock.
let simulateFinancialChange = false;
let simulateUnsavedChanges = false;
// OPS-3072 (Modified LOE): simulates CreateBLIsAndSCs reporting that pending edits
// require a contract modification (Awarded agreement).
let simulateContractModification = false;

vi.mock("../../../components/BudgetLineItems/CreateBLIsAndSCs", async () => {
    const { useEffect } = await vi.importActual("react");
    function MockCreateBLIsAndSCs({
        hideFooterButtons,
        hideWizardChrome,
        isReviewMode,
        isAgreementAwarded,
        bundleSliceRef,
        onFinancialChangeStateChange,
        onContractModificationStateChange,
        onHasUnsavedChangesChange
    }) {
        useEffect(() => {
            if (bundleSliceRef) {
                bundleSliceRef.current = {
                    getSlice: () => blisSlice,
                    getDeObligations: () => blisDeObligations,
                    confirmBudgetLineItemsCreated: confirmBudgetLineItemsCreatedMock
                };
            }
        });
        // Report financial change state; dependency array mirrors the real component.
        useEffect(() => {
            if (onFinancialChangeStateChange) {
                onFinancialChangeStateChange(simulateFinancialChange);
            }
        }, [onFinancialChangeStateChange]);
        useEffect(() => {
            if (onContractModificationStateChange) {
                onContractModificationStateChange(simulateContractModification);
            }
        }, [onContractModificationStateChange]);
        useEffect(() => {
            if (onHasUnsavedChangesChange) {
                onHasUnsavedChangesChange(simulateUnsavedChanges);
            }
        }, [onHasUnsavedChangesChange]);
        return (
            <div data-testid="create-blis-and-scs">
                <span data-testid="blis-hide-footer">{String(!!hideFooterButtons)}</span>
                <span data-testid="blis-hide-chrome">{String(!!hideWizardChrome)}</span>
                <span data-testid="blis-review-mode">{String(!!isReviewMode)}</span>
                <span data-testid="blis-agreement-awarded">{String(!!isAgreementAwarded)}</span>
            </div>
        );
    }
    return { default: MockCreateBLIsAndSCs };
});

// Stand-in for the RTK Query slice, so a test can mark a request as pending.
const idleOpsApi = { queries: {}, mutations: {} };
const opsApiReducer = (state = idleOpsApi, action) => (action.type === "test/setOpsApi" ? action.payload : state);

const buildStore = () =>
    configureStore({
        reducer: { auth: authSlice, alert: alertSlice, opsApi: opsApiReducer },
        preloadedState: {
            auth: { activeUser: { id: 1, roles: [] } },
            alert: { isActive: false, type: "", heading: "", message: "" }
        }
    });

const renderPage = (initialEntry = "/agreements/review/42/edit", store = buildStore()) => {
    const page = () => (
        <Provider store={store}>
            <MemoryRouter initialEntries={[initialEntry]}>
                <Routes>
                    <Route
                        path="/agreements/review/:id/edit"
                        element={<EditAgreementAndBudgetLines />}
                    />
                </Routes>
            </MemoryRouter>
        </Provider>
    );
    const utils = render(page());
    // Re-render the same tree, e.g. after changing a mocked query result.
    const rerenderPage = () => utils.rerender(page());
    return { ...utils, store, rerenderPage };
};

describe("EditAgreementAndBudgetLines", () => {
    beforeEach(() => {
        navigateMock.mockReset();
        updateBundleMock.mockReset();
        submitDeObligationBundleMock.mockReset();
        editAgreementProviderPropsMock.mockReset();
        blockerResetMock.mockReset();
        blockerProceedMock.mockResolvedValue(undefined);
        blockerState = "idle";
        blockerLocation = null;
        nextBundleResult = { resolveWith: { ok: true } };
        nextDeObligationBundleResult = { resolveWith: {} };
        simulateFinancialChange = false;
        simulateProcurementShopChange = false;
        simulateCorChange = false;
        simulateUnsavedChanges = false;
        simulateContractModification = false;
        agreementSlice = { name: "Edited Agreement" };
        blisSlice = {
            services_components: { create: [], update: [], delete: [] },
            budget_line_items: { create: [], update: [], delete: [] }
        };
        blisDeObligations = [];
        confirmBudgetLineItemsCreatedMock.mockClear();
        mockAgreementResult = { data: mockAgreement, error: null, isLoading: false };
        mockServicesComponentsResult = { data: [], error: null, isLoading: false };
        mockGrantNumbersResult = { data: [], error: null, isLoading: false };
    });

    // The editor seeds its draft once on mount. Re-entering this page with cached data refetches it
    // (refetchOnMountOrArgChange) with isLoading false, so mounting the editor then would freeze the cached
    // draft, and saving would write it back over the refetched values.
    describe("waiting for fresh data before mounting the editor", () => {
        it.each([
            ["the agreement", () => (mockAgreementResult = { ...mockAgreementResult, isFetching: true })],
            [
                "the services components",
                () => (mockServicesComponentsResult = { ...mockServicesComponentsResult, isFetching: true })
            ],
            ["the grant numbers", () => (mockGrantNumbersResult = { ...mockGrantNumbersResult, isFetching: true })]
        ])("waits while %s refetch", (_label, startRefetch) => {
            startRefetch();
            const { rerenderPage } = renderPage();

            expect(screen.queryByTestId("edit-agreement-provider")).not.toBeInTheDocument();
            expect(screen.getByRole("heading", { name: "Loading..." })).toBeInTheDocument();

            mockAgreementResult = { ...mockAgreementResult, isFetching: false };
            mockServicesComponentsResult = { ...mockServicesComponentsResult, isFetching: false };
            mockGrantNumbersResult = { ...mockGrantNumbersResult, isFetching: false };
            rerenderPage();

            expect(screen.getByTestId("edit-agreement-provider")).toBeInTheDocument();
        });

        // RTK Query holds a refetch while any other request in the slice is in flight.
        it("waits while any other API request is pending", () => {
            const store = buildStore();
            store.dispatch({
                type: "test/setOpsApi",
                payload: { queries: { "getNotificationsByUserId(1)": { status: "pending" } }, mutations: {} }
            });
            renderPage(undefined, store);

            expect(screen.queryByTestId("edit-agreement-provider")).not.toBeInTheDocument();

            act(() => store.dispatch({ type: "test/setOpsApi", payload: idleOpsApi }));

            expect(screen.getByTestId("edit-agreement-provider")).toBeInTheDocument();
        });

        // If a request hangs, the page keeps waiting; tell the user how to get out of it.
        it("tells the user how to recover when the data takes too long", () => {
            vi.useFakeTimers();
            try {
                mockAgreementResult = { ...mockAgreementResult, isFetching: true };
                renderPage();
                expect(screen.getByRole("status")).toBeEmptyDOMElement();

                act(() => vi.advanceTimersByTime(10000));

                expect(screen.getByRole("status")).toHaveTextContent(/still loading/i);
                expect(screen.getByRole("status")).toHaveTextContent(/refresh the page/i);
                expect(screen.getByRole("heading", { level: 2, name: "Still loading" })).toBeInTheDocument();
            } finally {
                vi.useRealTimers();
            }
        });

        // Saving starts refetches while the save is still running; unmounting the editor would drop it.
        it("keeps the editor mounted when a refetch starts", () => {
            const { rerenderPage } = renderPage();
            expect(screen.getByTestId("edit-agreement-provider")).toBeInTheDocument();

            mockAgreementResult = { ...mockAgreementResult, isFetching: true };
            rerenderPage();

            expect(screen.getByTestId("edit-agreement-provider")).toBeInTheDocument();
        });
    });

    it("renders both edit sections with the correct props", () => {
        renderPage();

        expect(screen.getByText("Edit Agreement Details")).toBeInTheDocument();
        expect(screen.getByTestId("agreement-edit-form")).toBeInTheDocument();
        expect(screen.getByTestId("create-blis-and-scs")).toBeInTheDocument();
        expect(screen.getByTestId("agreement-edit-form-hide-footer")).toHaveTextContent("true");
        expect(screen.getByTestId("agreement-edit-form-review-mode")).toHaveTextContent("true");
        expect(screen.getByTestId("blis-hide-footer")).toHaveTextContent("true");
        expect(screen.getByTestId("blis-hide-chrome")).toHaveTextContent("true");
        expect(screen.getByTestId("blis-review-mode")).toHaveTextContent("true");
    });

    it("forwards is_awarded to CreateBLIsAndSCs so the CLIN column shows for an awarded contract", () => {
        mockAgreementResult = {
            data: { ...mockAgreement, is_awarded: true },
            error: null,
            isLoading: false
        };
        renderPage();
        expect(screen.getByTestId("blis-agreement-awarded")).toHaveTextContent("true");
    });

    it("defaults CreateBLIsAndSCs isAgreementAwarded to false for a non-awarded agreement", () => {
        renderPage();
        expect(screen.getByTestId("blis-agreement-awarded")).toHaveTextContent("false");
    });

    it("renders one page-level Save changes button", () => {
        renderPage();
        expect(screen.getByRole("button", { name: "Save changes" })).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    });

    it("navigates back to the review page when Cancel is clicked", () => {
        renderPage();
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
        expect(navigateMock).toHaveBeenCalledWith("/agreements/review/42");
    });

    it("returns to the sanitized returnTo path from the query string on Cancel", () => {
        renderPage("/agreements/review/42/edit?returnTo=%2Fagreements%2F42%2Fpre-award-approval");
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
        expect(navigateMock).toHaveBeenCalledWith("/agreements/42/pre-award-approval");
    });

    it("falls back to the default review path when returnTo is not a same-origin /agreements/ path", () => {
        renderPage("/agreements/review/42/edit?returnTo=https%3A%2F%2Fevil.example.com%2Fx");
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
        expect(navigateMock).toHaveBeenCalledWith("/agreements/review/42");
    });

    it("falls back to the default review path when returnTo contains path traversal", () => {
        renderPage("/agreements/review/42/edit?returnTo=%2Fagreements%2F..%2Fadmin");
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
        expect(navigateMock).toHaveBeenCalledWith("/agreements/review/42");
    });

    it("uses returnTo as the success alert redirect after saving", async () => {
        const { store } = renderPage("/agreements/review/42/edit?returnTo=%2Fagreements%2F42%2Fpre-award-approval");
        fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
        await waitFor(() => expect(updateBundleMock).toHaveBeenCalledTimes(1));
        await waitFor(() => {
            expect(screen.getByRole("button", { name: "Save changes" })).not.toBeDisabled();
        });
        expect(store.getState().alert.redirectUrl).toBe("/agreements/42/pre-award-approval");
    });

    it("fires a single edit-bundle mutation combining both child slices", async () => {
        renderPage();
        fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
        await waitFor(() => expect(updateBundleMock).toHaveBeenCalledTimes(1));
        expect(updateBundleMock).toHaveBeenCalledWith({
            id: 42,
            data: {
                agreement: { name: "Edited Agreement" },
                services_components: { create: [], update: [], delete: [] },
                budget_line_items: { create: [], update: [], delete: [] }
            }
        });
        await waitFor(() => {
            expect(screen.getByRole("button", { name: "Save changes" })).not.toBeDisabled();
        });
    });

    // OPS-6552 regression: a staged de-obligation is never part of getSlice()'s edit-bundle
    // payload (Obligated lines aren't editable through it), so this page must send it
    // separately or it's silently dropped even though the page reports "Changes Saved".
    describe("de-obligation bundle (OPS-6552)", () => {
        it("does not call the de-obligation endpoint when there are no pending de-obligations", async () => {
            renderPage();
            fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
            await waitFor(() => expect(updateBundleMock).toHaveBeenCalledTimes(1));
            expect(submitDeObligationBundleMock).not.toHaveBeenCalled();
        });

        it("sends staged de-obligations through the separate bundle endpoint after the edit-bundle succeeds", async () => {
            blisDeObligations = [{ id: 710, requestedAmount: 100000, lineDescription: "Reduced scope" }];
            renderPage();
            fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
            await waitFor(() => expect(updateBundleMock).toHaveBeenCalledTimes(1));
            await waitFor(() => expect(submitDeObligationBundleMock).toHaveBeenCalledTimes(1));
            expect(submitDeObligationBundleMock).toHaveBeenCalledWith([
                { id: 710, requestedAmount: 100000, lineDescription: "Reduced scope" }
            ]);
            await waitFor(() => {
                expect(screen.getByRole("button", { name: "Save changes" })).not.toBeDisabled();
            });
        });

        it("discloses that the edit-bundle already saved when the de-obligation call fails after it succeeds", async () => {
            blisDeObligations = [{ id: 710, requestedAmount: 100000, lineDescription: null }];
            // RTK Query hands back its errors frozen -- model that here so a fix that mutates
            // the rejection in place (throwing a TypeError instead of the real error) fails.
            nextDeObligationBundleResult = {
                rejectWith: Object.freeze({ status: 400, data: { error: "Amount too large" } })
            };
            const { store } = renderPage();
            fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
            await waitFor(() => expect(submitDeObligationBundleMock).toHaveBeenCalledTimes(1));
            await waitFor(() => expect(store.getState().alert.type).toBe("error"));
            expect(store.getState().alert.message).toBe(
                "Some of your agreement edits were saved. " +
                    "However, the de-obligation request could not be processed: Amount too large"
            );
        });

        // Regression (OPS-6552 review, S2): services components / grant numbers used to reseed
        // here unconditionally, even though they committed as part of the same edit-bundle call.
        // Reseeding pulls from the query's still-stale pre-save cache, so it would silently
        // revert the SC/grant-number edits that just saved -- orphaning what the bundle created
        // and making a retry re-send (and collide on) a create or delete that already landed.
        it("does not reseed anything (discarding the committed SC/grant-number edits or the rejected de-obligation input) when the edit-bundle already saved", async () => {
            blisDeObligations = [{ id: 710, requestedAmount: 100000, lineDescription: null }];
            nextDeObligationBundleResult = {
                rejectWith: Object.freeze({ status: 400, data: { error: "Amount too large" } })
            };
            renderPage();
            const before = editAgreementProviderPropsMock.mock.calls.at(-1)[0];
            fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
            await waitFor(() => expect(submitDeObligationBundleMock).toHaveBeenCalledTimes(1));
            const after = editAgreementProviderPropsMock.mock.calls.at(-1)[0];
            expect(after.servicesComponentsReseedKey).toBe(before.servicesComponentsReseedKey);
            expect(after.grantNumbersReseedKey).toBe(before.grantNumbersReseedKey);
            expect(after.budgetLinesReseedKey).toBe(before.budgetLinesReseedKey);
        });

        it("still reseeds everything when the edit-bundle itself fails (nothing committed)", async () => {
            nextBundleResult = { rejectWith: { data: { error: "boom" } } };
            renderPage();
            const before = editAgreementProviderPropsMock.mock.calls.at(-1)[0];
            fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
            await waitFor(() => expect(updateBundleMock).toHaveBeenCalledTimes(1));
            await waitFor(() => {
                const after = editAgreementProviderPropsMock.mock.calls.at(-1)[0];
                expect(after.budgetLinesReseedKey).toBe(before.budgetLinesReseedKey + 1);
                expect(after.servicesComponentsReseedKey).toBe(before.servicesComponentsReseedKey + 1);
                expect(after.grantNumbersReseedKey).toBe(before.grantNumbersReseedKey + 1);
            });
        });

        // OPS-6552 follow-up (S0): without this, a budget line the edit-bundle just created
        // would be re-sent as a create on a retry (e.g. after fixing a rejected de-obligation
        // and saving again), silently duplicating it -- budget_line_item has no unique
        // constraint to catch that.
        it("confirms budget lines as created right after the edit-bundle succeeds, before the de-obligation call", async () => {
            blisDeObligations = [{ id: 710, requestedAmount: 100000, lineDescription: null }];
            renderPage();
            fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
            await waitFor(() => expect(submitDeObligationBundleMock).toHaveBeenCalledTimes(1));
            expect(confirmBudgetLineItemsCreatedMock).toHaveBeenCalledTimes(1);
        });

        it("does not confirm budget lines as created when the edit-bundle itself fails", async () => {
            nextBundleResult = { rejectWith: { data: { error: "boom" } } };
            renderPage();
            fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
            await waitFor(() => expect(updateBundleMock).toHaveBeenCalledTimes(1));
            expect(confirmBudgetLineItemsCreatedMock).not.toHaveBeenCalled();
        });
    });

    it("omits the agreement section when the agreement slice is null", async () => {
        agreementSlice = null;
        renderPage();
        fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
        await waitFor(() => expect(updateBundleMock).toHaveBeenCalledTimes(1));
        const arg = updateBundleMock.mock.calls[0][0];
        expect(arg.data.agreement).toBeUndefined();
        expect(arg.data.services_components).toBeDefined();
        expect(arg.data.budget_line_items).toBeDefined();
    });

    it("re-enables the save button after a failure (no partial-state cleanup)", async () => {
        nextBundleResult = { rejectWith: { data: { error: "boom" } } };
        renderPage();
        fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
        await waitFor(() => expect(updateBundleMock).toHaveBeenCalledTimes(1));
        await waitFor(() => {
            expect(screen.getByRole("button", { name: "Save changes" })).not.toBeDisabled();
        });
    });

    it("shows the backend's validation reason when the save is refused (#3269)", async () => {
        const reason =
            "The COR change is in a contract modification that is in review, so the COR can't be changed until the modification is approved or declined.";
        nextBundleResult = {
            rejectWith: {
                status: 400,
                data: { message: "Validation failed", errors: { project_officer_id: [reason] } }
            }
        };
        const { store } = renderPage();
        fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
        await waitFor(() => expect(updateBundleMock).toHaveBeenCalledTimes(1));
        await waitFor(() =>
            expect(store.getState().alert.message).toBe(
                `An error occurred while saving. The COR change is in a contract modification that is in review, so the COR can&#39;t be changed until the modification is approved or declined.`
            )
        );
    });

    it("escapes backend error text shown in the alert", async () => {
        nextBundleResult = { rejectWith: { status: 400, data: { error: "Name <b>x</b> & y" } } };
        const { store } = renderPage();
        fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
        await waitFor(() => expect(updateBundleMock).toHaveBeenCalledTimes(1));
        await waitFor(() =>
            expect(store.getState().alert.message).toBe(
                "An error occurred while saving. Name &lt;b&gt;x&lt;/b&gt; &amp; y"
            )
        );
    });

    it("renders an access denied screen when the agreement is not editable", () => {
        mockAgreementResult = {
            data: { ...mockAgreement, _meta: { isEditable: false } },
            error: null,
            isLoading: false
        };
        renderPage();
        expect(screen.getByRole("heading", { name: "Access Denied" })).toBeInTheDocument();
    });

    it("renders a loading state while data is fetching", () => {
        mockAgreementResult = { data: undefined, error: null, isLoading: true };
        renderPage();
        expect(screen.getByText("Loading...")).toBeInTheDocument();
    });

    describe("financial-approval modal (DD-approval for PLANNED/IN_EXECUTION BLI edits)", () => {
        it("saves directly without modal when there are no financial-snapshot changes", async () => {
            // simulateFinancialChange is false by default — no PLANNED/IN_EXECUTION financial edits
            renderPage();
            fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
            await waitFor(() => expect(updateBundleMock).toHaveBeenCalledTimes(1));
            expect(
                screen.queryByText("Budget changes require approval from your Division Director.")
            ).not.toBeInTheDocument();
        });

        it("shows DD-approval modal instead of saving when CreateBLIsAndSCs reports financial changes", async () => {
            simulateFinancialChange = true;
            renderPage();
            fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
            // Modal should appear; bundle mutation should NOT have fired yet
            expect(
                await screen.findByText(
                    "Budget changes require approval from your Division Director. Do you want to send it to approval?"
                )
            ).toBeInTheDocument();
            expect(updateBundleMock).not.toHaveBeenCalled();
        });

        it("saves after the user confirms in the DD-approval modal", async () => {
            simulateFinancialChange = true;
            renderPage();
            fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
            const sendBtn = await screen.findByRole("button", { name: "Send to Approval" });
            fireEvent.click(sendBtn);
            await waitFor(() => expect(updateBundleMock).toHaveBeenCalledTimes(1));
        });

        it("dismisses the modal without saving when the user clicks Continue Editing", async () => {
            simulateFinancialChange = true;
            renderPage();
            fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
            await screen.findByText(
                "Budget changes require approval from your Division Director. Do you want to send it to approval?"
            );
            fireEvent.click(screen.getByRole("button", { name: "Continue Editing" }));
            expect(updateBundleMock).not.toHaveBeenCalled();
            expect(
                screen.queryByText(
                    "Budget changes require approval from your Division Director. Do you want to send it to approval?"
                )
            ).not.toBeInTheDocument();
        });

        it("shows the modal when both procurement-shop and financial changes are pending", async () => {
            simulateProcurementShopChange = true;
            simulateFinancialChange = true;
            renderPage();
            fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
            expect(
                await screen.findByText(
                    "Budget changes require approval from your Division Director. Do you want to send it to approval?"
                )
            ).toBeInTheDocument();
            expect(updateBundleMock).not.toHaveBeenCalled();
        });

        it("shows the modal when only a procurement-shop change is pending", async () => {
            simulateProcurementShopChange = true;
            renderPage();
            fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
            expect(
                await screen.findByText(
                    "Budget changes require approval from your Division Director. Do you want to send it to approval?"
                )
            ).toBeInTheDocument();
            expect(updateBundleMock).not.toHaveBeenCalled();
        });
    });

    describe("COR change modal (OPS-3153, Awarded agreements)", () => {
        const corCopy =
            "This agreement has already been awarded and any changes will require a contract modification. Changes on Awarded Agreements will be tracked on the Award & Modifications Tab where you can take further action.";

        it("confirms a COR change with no approval, then saves", async () => {
            simulateCorChange = true;
            renderPage();
            fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

            expect(await screen.findByText(corCopy)).toBeInTheDocument();
            expect(screen.queryByRole("button", { name: "Send to Approval" })).not.toBeInTheDocument();
            expect(updateBundleMock).not.toHaveBeenCalled();

            fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
            await waitFor(() => expect(updateBundleMock).toHaveBeenCalledTimes(1));
        });

        it("uses the approval copy when budget changes also need approval", async () => {
            simulateCorChange = true;
            simulateFinancialChange = true;
            renderPage();
            fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

            expect(
                await screen.findByText(
                    "Budget changes require approval from your Division Director. Do you want to send it to approval?"
                )
            ).toBeInTheDocument();
            expect(screen.getByRole("button", { name: "Send to Approval" })).toBeInTheDocument();
        });
    });

    describe("contract-modification modal (OPS-3072, Awarded agreements)", () => {
        const awardedContractModCopy =
            "This agreement has already been awarded and any changes will require a contract modification. Changes on Awarded Agreements will be tracked on the Award & Modifications Tab where you can take further action.";

        it("shows the contract-modification copy instead of the DD-approval copy when the agreement is Awarded", async () => {
            mockAgreementResult = { data: { ...mockAgreement, is_awarded: true }, error: null, isLoading: false };
            simulateContractModification = true;
            renderPage();
            fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
            expect(await screen.findByText(awardedContractModCopy)).toBeInTheDocument();
            expect(
                screen.queryByText(
                    "Budget changes require approval from your Division Director. Do you want to send it to approval?"
                )
            ).not.toBeInTheDocument();
            expect(screen.queryByRole("button", { name: "Send to Approval" })).not.toBeInTheDocument();
            expect(updateBundleMock).not.toHaveBeenCalled();
        });

        it("saves after the user confirms the contract-modification modal", async () => {
            mockAgreementResult = { data: { ...mockAgreement, is_awarded: true }, error: null, isLoading: false };
            simulateContractModification = true;
            renderPage();
            fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
            const saveBtn = await screen.findByRole("button", { name: "Save Changes" });
            fireEvent.click(saveBtn);
            await waitFor(() => expect(updateBundleMock).toHaveBeenCalledTimes(1));
        });

        // Regression: the copy keys off requiresContractModification (which accounts for the
        // ENABLE_MODIFIED_LOE_EDITS capability), not is_awarded alone. With the capability OFF, a
        // financial change on an Awarded agreement gets the plain DD-approval copy.
        it("shows the DD-approval copy for a financial change on an Awarded agreement that doesn't require a contract modification", async () => {
            mockAgreementResult = { data: { ...mockAgreement, is_awarded: true }, error: null, isLoading: false };
            simulateFinancialChange = true;
            renderPage();
            fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
            expect(
                await screen.findByText(
                    "Budget changes require approval from your Division Director. Do you want to send it to approval?"
                )
            ).toBeInTheDocument();
            expect(screen.queryByText(awardedContractModCopy)).not.toBeInTheDocument();
        });

        it("does not show any modal when the agreement is Awarded but there are no pending edits", async () => {
            mockAgreementResult = { data: { ...mockAgreement, is_awarded: true }, error: null, isLoading: false };
            renderPage();
            fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
            await waitFor(() => expect(updateBundleMock).toHaveBeenCalledTimes(1));
            expect(screen.queryByText(awardedContractModCopy)).not.toBeInTheDocument();
        });
    });

    describe("nav-away blocker modal", () => {
        beforeEach(() => {
            simulateUnsavedChanges = true;
            blockerState = "blocked";
            blockerLocation = { pathname: "/agreements/42" };
        });

        it("shows Save modal when blocker fires and proceeds to destination after confirming", async () => {
            renderPage();

            expect(await screen.findByText("Save changes before leaving?")).toBeInTheDocument();
            expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
            expect(screen.getByRole("button", { name: "Leave without saving" })).toBeInTheDocument();

            fireEvent.click(screen.getByRole("button", { name: "Save" }));
            await waitFor(() => expect(updateBundleMock).toHaveBeenCalledTimes(1));
            // After a successful save the blocker should proceed (navigate fired).
            await waitFor(() => expect(blockerProceedMock).toHaveBeenCalled());
        });

        it("proceeds without saving when Leave without saving is clicked", async () => {
            renderPage();

            expect(await screen.findByText("Save changes before leaving?")).toBeInTheDocument();
            fireEvent.click(screen.getByRole("button", { name: "Leave without saving" }));

            await waitFor(() => expect(blockerProceedMock).toHaveBeenCalled());
            expect(updateBundleMock).not.toHaveBeenCalled();
        });

        it("says a pending COR change will be tracked as a contract modification (OPS-3153)", async () => {
            simulateCorChange = true;
            renderPage();

            expect(
                await screen.findByText(
                    "You have unsaved changes. This agreement has already been awarded and any changes will require a contract modification. Changes on Awarded Agreements will be tracked on the Award & Modifications Tab where you can take further action. If you leave without saving, these changes will be lost."
                )
            ).toBeInTheDocument();
            expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
        });

        it("shows approval-copy modal when requiresApproval is true", async () => {
            simulateFinancialChange = true;
            renderPage();

            expect(
                await screen.findByText(
                    "You have unsaved changes and some will require approval from your Division Director if you save. If you leave without saving, these changes will be lost."
                )
            ).toBeInTheDocument();
            expect(screen.getByRole("button", { name: "Save & send to approval" })).toBeInTheDocument();
        });
    });
});
