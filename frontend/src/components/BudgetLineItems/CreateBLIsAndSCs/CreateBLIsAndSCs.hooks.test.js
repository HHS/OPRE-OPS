import { renderHook, act, waitFor, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildTrailState } from "../../../helpers/breadcrumb.helpers";
import useCreateBLIsAndSCs from "./CreateBLIsAndSCs.hooks";
import { isDeletionRoutedToApproval } from "./CreateBLIsAndSCs.helpers";

const setAlertMock = vi.fn();
const navigateMock = vi.fn();
const useSelectorMock = vi.fn();

const addAgreementMock = vi.fn();
const deleteAgreementMock = vi.fn();
const updateAgreementEditBundleMock = vi.fn();
const submitDeObligationBundleMock = vi.fn();
const useGetVersionQueryMock = vi.fn();
const useGetServicesComponentsListQueryMock = vi.fn(() => ({ data: [] }));

const goBackMock = vi.fn();
const setIsEditModeMock = vi.fn();
const editAgreementMockData = {
    agreement: { id: 1, team_members: [] },
    services_components: [{ id: 11, number: 1 }],
    deleted_services_components_ids: [],
    grant_numbers: [],
    deleted_grant_numbers_ids: [],
    budget_line_items: [],
    deleted_budget_line_items_ids: []
};

vi.mock("react-redux", () => ({
    useSelector: (selector) => useSelectorMock(selector)
}));

let mockLocation = { pathname: "/agreements/1/budget-lines", search: "", state: null };
// Captures the predicate passed to useBlocker so tests can evaluate it directly (OPS-1081),
// without changing the mock's returned shape — existing tests never read this.
let lastBlockerPredicate;
// Lets tests flip the blocker into "blocked" on a rerender (OPS-1081 mutual-exclusion test),
// without changing the mock's returned shape for every other test.
let mockBlockerState = "unblocked";
vi.mock("react-router-dom", async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        useNavigate: () => navigateMock,
        useLocation: () => mockLocation,
        useBlocker: (predicate) => {
            lastBlockerPredicate = predicate;
            return {
                state: mockBlockerState,
                proceed: vi.fn(),
                reset: vi.fn(),
                location: { pathname: "/agreements/1" }
            };
        }
    };
});

vi.mock("../../../api/opsAPI", () => ({
    useAddAgreementMutation: () => [addAgreementMock],
    useDeleteAgreementMutation: () => [deleteAgreementMock],
    useUpdateAgreementEditBundleMutation: () => [updateAgreementEditBundleMock],
    useSubmitDeObligationBundleMutation: () => [submitDeObligationBundleMock],
    useGetVersionQuery: (...args) => useGetVersionQueryMock(...args),
    useGetServicesComponentsListQuery: (...args) => useGetServicesComponentsListQueryMock(...args)
}));

vi.mock("../../../helpers/agreement.helpers", async (importOriginal) => ({
    // The real check, so the De-obligate gate is tested against the actual supported types.
    isContractOrAaAgreement: (await importOriginal()).isContractOrAaAgreement,
    cleanAgreementForApi: vi.fn(() => ({ cleanData: {} })),
    cleanBudgetLineItemForApi: vi.fn((bli) => ({ id: bli.id, data: bli })),
    cleanBudgetLineItemsForApi: vi.fn((blis) => blis),
    formatTeamMember: vi.fn((tm) => tm),
    isNotDevelopedYet: vi.fn((agreementType) => ["IAA", "DIRECT_OBLIGATION"].includes(agreementType)),
    CONTINUE_EDITING_BUTTON_TEXT: "Continue Editing",
    CREATE_AGREEMENT_UNSAVED_CHANGES_HEADING: "Save changes before leaving",
    CREATE_AGREEMENT_UNSAVED_CHANGES_MESSAGE: "Create agreement unsaved changes message",
    GO_BACK_BUTTON_TEXT: "Go back",
    LEAVE_WITHOUT_SAVING_BUTTON_TEXT: "Leave Without Saving",
    SAVE_CHANGES_BEFORE_LEAVING_HEADING: "Save changes before leaving?",
    UNSAVED_CHANGES_WILL_BE_LOST_MESSAGE: "Unsaved changes will be lost"
}));

vi.mock("../../../helpers/budgetLines.helpers", async (importOriginal) => ({
    // Real: the de-obligation cap is part of what's under test.
    getAmountBeforeDeObligation: (await importOriginal()).getAmountBeforeDeObligation,
    isBLIPermanent: (await importOriginal()).isBLIPermanent,
    BLI_STATUS: { DRAFT: "DRAFT", PLANNED: "PLANNED", EXECUTING: "IN_EXECUTION" },
    BLILabel: vi.fn((bli) => `${bli?.id ?? "Unknown"}`),
    budgetLinesTotal: vi.fn((blis) => blis.reduce((sum, bli) => sum + (bli.amount ?? 0), 0)),
    getNonDRAFTBudgetLines: vi.fn((blis) => blis.filter((bli) => bli.status !== "DRAFT")),
    groupByServicesComponent: vi.fn((blis) => blis.map((bli) => ({ budgetLines: [bli], servicesComponentNumber: 1 }))),
    groupByGrantNumber: vi.fn((blis) => blis.map((bli) => ({ budgetLines: [bli], grantNumberNumber: 1 })))
}));

vi.mock("../../../helpers/scrollToTop.helper", () => ({
    scrollToTop: vi.fn()
}));

vi.mock("../../../helpers/utils", async (importOriginal) => ({
    escapeHtml: (await importOriginal()).escapeHtml,
    extractBackendErrorMessage: vi.fn((error) =>
        Object.values(error?.data?.errors ?? {})
            .flat()
            .find((message) => typeof message === "string")
    ),
    formatDateForApi: vi.fn(() => "2026-01-01"),
    formatDateForScreen: vi.fn(() => "01/01/2026"),
    renderField: vi.fn(() => "field")
}));

vi.mock("../../../hooks/use-alert.hooks", () => ({
    __esModule: true,
    default: () => ({ setAlert: setAlertMock })
}));

vi.mock("../../../hooks/useGetAllCans", () => ({
    useGetAllCans: () => ({ cans: [{ id: 22, display_name: "CAN 22" }] })
}));

vi.mock("../../../hooks/user.hooks", () => ({
    useGetLoggedInUserFullName: () => "Reviewer User",
    useIsUserBudgetTeam: () => false
}));

const useEditAgreementMock = vi.fn(() => editAgreementMockData);
// dispatchMock applies the real reducer so context state evolves during tests
// (e.g. DELETE_BUDGET_LINE_ITEM moves a BLI into deleted_budget_line_items_ids).
const dispatchMock = vi.fn();
vi.mock("../../Agreements/AgreementEditor/AgreementEditorContext.hooks", async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        useEditAgreement: () => useEditAgreementMock(),
        useEditAgreementDispatch: () => (action) => {
            // eslint-disable-next-line react-hooks/rules-of-hooks
            const next = actual.editAgreementReducer(useEditAgreementMock(), action);
            useEditAgreementMock.mockReturnValue(next);
            dispatchMock(action);
        }
    };
});

vi.mock("../BudgetLinesForm/datePickerSuite", () => {
    const suite = vi.fn();
    suite.get = vi.fn(() => ({
        hasErrors: () => false,
        getErrors: () => []
    }));
    suite.reset = vi.fn();
    return { default: suite };
});

vi.mock("../BudgetLinesForm/suite", () => {
    const suite = vi.fn();
    suite.get = vi.fn(() => ({
        getErrors: () => ({}),
        hasErrors: () => false
    }));
    suite.reset = vi.fn();
    return { default: suite };
});

vi.mock("./suite", () => {
    const suite = vi.fn();
    suite.get = vi.fn(() => ({
        getErrors: () => ({}),
        hasErrors: () => false,
        isValid: () => true
    }));
    suite.run = vi.fn(() => ({
        getErrors: () => ({}),
        hasErrors: () => false,
        isValid: () => true
    }));
    suite.reset = vi.fn();
    return { default: suite };
});

describe("useCreateBLIsAndSCs", () => {
    beforeEach(() => {
        mockLocation = { pathname: "/agreements/1/budget-lines", search: "", state: null };
        mockBlockerState = "unblocked";
        vi.clearAllMocks();
        // vi.clearAllMocks() clears call history but not a mockReturnValue set by a prior test —
        // restore the module default here so tests that don't override useEditAgreementMock
        // themselves aren't affected by whatever the previous test configured it to return.
        useEditAgreementMock.mockImplementation(() => editAgreementMockData);
        useSelectorMock.mockImplementation((selector) =>
            selector({
                auth: {
                    activeUser: {
                        id: 1,
                        is_superuser: false,
                        roles: [{ name: "VIEWER_EDITOR" }]
                    }
                }
            })
        );
        deleteAgreementMock.mockReturnValue({ unwrap: () => Promise.resolve({}) });
        // Default: every save succeeds unless a test overrides these to reject.
        updateAgreementEditBundleMock.mockReturnValue({ unwrap: () => Promise.resolve({}) });
        submitDeObligationBundleMock.mockReturnValue({ unwrap: () => Promise.resolve({}) });
        // Default: capability OFF and version query resolved.
        useGetVersionQueryMock.mockReturnValue({
            data: { version: "1.0.0", skip_cr_for_draft_planned: false },
            isSuccess: true
        });
    });

    const renderSubject = (overrides = {}) => {
        // BLIs live in context (budget_line_items), not the budgetLines prop. Seed them
        // in the mock so tempBudgetLines is populated from context on mount.
        // `deletedBudgetLineIds` simulates BLIs deleted in this session: they stay in the
        // budgetLines prop but are removed from context.
        if (overrides.budgetLines?.length) {
            const deletedIds = overrides.deletedBudgetLineIds ?? [];
            useEditAgreementMock.mockReturnValue({
                ...editAgreementMockData,
                budget_line_items: overrides.budgetLines
                    .filter((bli) => !deletedIds.includes(bli.id))
                    .map((bli) => ({
                        ...bli,
                        services_component_number: bli.services_component_id ? 1 : 0,
                        serviceComponentGroupingLabel: bli.services_component_id ? "1" : "0"
                    })),
                deleted_budget_line_items_ids: deletedIds,
                services_components: overrides.servicesComponents ?? editAgreementMockData.services_components
            });
        }
        return renderHook(() =>
            useCreateBLIsAndSCs(
                true,
                overrides.isReviewMode ?? false,
                overrides.budgetLines ?? [],
                vi.fn(),
                goBackMock,
                "continueOverRide" in overrides ? overrides.continueOverRide : vi.fn(),
                {
                    id: 1,
                    agreement_type: "GRANT",
                    display_name: "AGR-1",
                    ...overrides.selectedAgreement
                },
                {
                    fee_percentage: 5,
                    abbr: "PSC"
                },
                setIsEditModeMock,
                overrides.workflow ?? "none",
                true,
                overrides.canUserEditBudgetLines ?? false,
                "Save & Exit",
                1
            )
        );
    };

    // OPS-6488: an Obligated line on a tracked, Awarded agreement can only be edited to de-obligate.
    describe("de-obligating an Obligated budget line", () => {
        const obligatedLine = { id: 701, status: "OBLIGATED", amount: 500000, created_on: "2024-01-01" };

        beforeEach(() => {
            useGetVersionQueryMock.mockReturnValue({
                data: { version: "1.0.0", skip_cr_for_draft_planned: false, enable_modified_loe_edits: true },
                isSuccess: true
            });
        });

        const startDeObligation = (result) => {
            act(() => {
                result.current.handleDeObligateBudgetLine(obligatedLine.id);
            });
            expect(result.current.showModal).toBe(true);
            expect(result.current.modalProps.actionButtonText).toBe("Yes, De-obligate Funding");
            act(() => {
                result.current.modalProps.handleConfirm();
            });
        };

        const stageDeObligation = (result, amount) => {
            act(() => {
                result.current.setEnteredAmount(amount);
            });
            act(() => {
                result.current.handleEditBLI({ preventDefault: vi.fn() });
            });
        };

        it.each([
            ["CONTRACT", true],
            ["AA", true],
            ["IAA", false],
            ["GRANT", false],
            ["DIRECT_OBLIGATION", false]
        ])("offers De-obligate on an Awarded %s agreement: %s", (agreementType, expected) => {
            const { result } = renderSubject({
                budgetLines: [obligatedLine],
                selectedAgreement: { agreement_type: agreementType, is_awarded: true }
            });

            // The backend only accepts de-obligations on Contract and AA agreements (OPS-6672 review).
            expect(result.current.tracksContractModifications).toBe(true);
            expect(result.current.canDeObligateBudgetLines).toBe(expected);
        });

        it("opens the form in de-obligation mode after the user confirms", () => {
            const { result } = renderSubject({
                budgetLines: [obligatedLine],
                selectedAgreement: { agreement_type: "CONTRACT", is_awarded: true }
            });

            startDeObligation(result);

            expect(result.current.isEditing).toBe(true);
            expect(result.current.isDeObligating).toBe(true);
            expect(result.current.budgetLineBeingEdited).toBe(obligatedLine.id);
            expect(result.current.enteredAmount).toBeNull();
        });

        it("stages the de-obligation without touching the obligated amount", () => {
            const { result } = renderSubject({
                budgetLines: [obligatedLine],
                selectedAgreement: { agreement_type: "CONTRACT", is_awarded: true }
            });
            startDeObligation(result);

            stageDeObligation(result, 100000);

            const staged = result.current.tempBudgetLines.find((bli) => bli.id === obligatedLine.id);
            expect(staged).toMatchObject({
                amount: 500000,
                requested_de_obligation_amount: 100000,
                deObligationChanged: true
            });
            expect(result.current.hasUnsavedChanges).toBe(true);
            expect(result.current.isDeObligating).toBe(false);
            expect(result.current.requiresContractModification).toBe(true);
        });

        it("does not stage an amount above the obligated amount", () => {
            const { result } = renderSubject({
                budgetLines: [obligatedLine],
                selectedAgreement: { agreement_type: "CONTRACT", is_awarded: true }
            });
            startDeObligation(result);

            stageDeObligation(result, 600000);

            const line = result.current.tempBudgetLines.find((bli) => bli.id === obligatedLine.id);
            expect(line.deObligationChanged).toBeUndefined();
            expect(result.current.isDeObligating).toBe(true);
        });

        // OPS-6672: a saved de-obligation is already off `amount`, so correcting it is capped at the
        // amount before it, and the staged line keeps the saved amount beside the new one.
        it("caps a correction at the amount before the saved de-obligation", () => {
            const savedLine = {
                ...obligatedLine,
                amount: 400000,
                requested_de_obligation_amount: 100000,
                total_de_obligated_to_date: 100000
            };
            const { result } = renderSubject({
                budgetLines: [savedLine],
                selectedAgreement: { agreement_type: "CONTRACT", is_awarded: true }
            });
            startDeObligation(result);
            expect(result.current.enteredAmount).toBe(100000);

            stageDeObligation(result, 500000.01);
            expect(result.current.isDeObligating).toBe(true);

            stageDeObligation(result, 500000);
            const staged = result.current.tempBudgetLines.find((bli) => bli.id === obligatedLine.id);
            expect(staged).toMatchObject({
                amount: 400000,
                _savedDeObligationAmount: 100000,
                requested_de_obligation_amount: 500000,
                deObligationChanged: true
            });
        });

        it("sends a staged de-obligation through its own bundle endpoint on save, excluded from the edit bundle", async () => {
            const { result } = renderSubject({
                budgetLines: [obligatedLine],
                servicesComponents: [],
                selectedAgreement: { agreement_type: "CONTRACT", is_awarded: true }
            });
            startDeObligation(result);
            stageDeObligation(result, 100000);

            await act(async () => {
                await result.current.handleSave(false);
            });

            expect(submitDeObligationBundleMock).toHaveBeenCalledWith([
                {
                    id: obligatedLine.id,
                    requestedAmount: 100000,
                    lineDescription: undefined
                }
            ]);
            const editBundleCall = updateAgreementEditBundleMock.mock.calls.at(-1)[0];
            expect(editBundleCall.data.budget_line_items.update).toEqual([]);
        });

        // OPS-6552: the edit-bundle and de-obligation bundle are each atomic on their own, but
        // not atomic with each other -- a rejected de-obligation bundle after the edit-bundle has
        // already committed must say so, not read like nothing was saved.
        it("discloses that the edit-bundle already saved when the de-obligation bundle then fails", async () => {
            // RTK Query hands back its errors frozen -- model that here so a fix that mutates
            // the rejection in place (throwing a TypeError instead of the real error) fails.
            const rtkError = Object.freeze({
                status: 400,
                data: { errors: { requested_de_obligation_amount: ["Amount too large"] } }
            });
            submitDeObligationBundleMock.mockReturnValue({ unwrap: () => Promise.reject(rtkError) });
            const { result } = renderSubject({
                budgetLines: [obligatedLine],
                servicesComponents: [],
                selectedAgreement: { agreement_type: "CONTRACT", is_awarded: true }
            });
            startDeObligation(result);
            stageDeObligation(result, 100000);

            await act(async () => {
                await result.current.handleSave(false);
            });

            expect(updateAgreementEditBundleMock).toHaveBeenCalled();
            expect(submitDeObligationBundleMock).toHaveBeenCalled();
            expect(setAlertMock).toHaveBeenLastCalledWith({
                type: "error",
                heading: "Error",
                message:
                    "Some of your agreement edits were saved. However, the de-obligation request could not be processed: Amount too large"
            });
        });

        // Regression: the finally block used to unconditionally exit edit mode and clear
        // hasUnsavedChanges on ANY error, including this one -- silently discarding the
        // rejected de-obligation input the alert above just told the user they could fix and
        // retry (AC2). It must stay in edit mode with that input intact instead.
        it("stays in edit mode with the rejected de-obligation input intact when the edit-bundle already saved", async () => {
            const rtkError = Object.freeze({
                status: 400,
                data: { errors: { requested_de_obligation_amount: ["Amount too large"] } }
            });
            submitDeObligationBundleMock.mockReturnValue({ unwrap: () => Promise.reject(rtkError) });
            const { result } = renderSubject({
                budgetLines: [obligatedLine],
                servicesComponents: [],
                selectedAgreement: { agreement_type: "CONTRACT", is_awarded: true }
            });
            startDeObligation(result);
            stageDeObligation(result, 100000);

            await act(async () => {
                await result.current.handleSave(false);
            });

            expect(setIsEditModeMock).not.toHaveBeenCalled();
            expect(result.current.hasUnsavedChanges).toBe(true);
        });

        // Regression (OPS-6552 review, S1): unlike the case above, nothing committed here -- the
        // edit-bundle itself was rejected, so `error.editBundleAlreadySaved` is false. The old
        // `finally` block keyed off that same flag for exiting edit mode, so it discarded the
        // user's staged de-obligation (and sent them toward /error) even though nothing was saved.
        it("stays in edit mode with unsaved changes intact when the edit-bundle itself is rejected", async () => {
            const rtkError = Object.freeze({
                status: 400,
                data: { errors: { services_component: ["Locked: in a modification in review."] } }
            });
            updateAgreementEditBundleMock.mockReturnValue({ unwrap: () => Promise.reject(rtkError) });
            const { result } = renderSubject({
                budgetLines: [obligatedLine],
                servicesComponents: [],
                selectedAgreement: { agreement_type: "CONTRACT", is_awarded: true }
            });
            startDeObligation(result);
            stageDeObligation(result, 100000);

            await act(async () => {
                await result.current.handleSave(false);
            });

            expect(submitDeObligationBundleMock).not.toHaveBeenCalled();
            expect(setAlertMock).toHaveBeenLastCalledWith({
                type: "error",
                heading: "Error",
                message: "Locked: in a modification in review."
            });
            expect(setIsEditModeMock).not.toHaveBeenCalled();
            expect(result.current.hasUnsavedChanges).toBe(true);
        });

        // OPS-6552 follow-up (S0): the edit-bundle commits a new budget line, then the de-obligation
        // bundle rejects and the component stays in edit mode with local state untouched (AC2) so
        // the user can fix and retry. Without patching the already-created line's real id/created_on
        // into local state, a retry would re-send it as a create and duplicate it server-side --
        // silently, since budget_line_item has no unique constraint to catch it.
        it("excludes a budget line already created by an earlier call when retrying after a partial de-obligation failure", async () => {
            const newBudgetLine = {
                id: "client-temp-id",
                amount: 1000,
                can_id: 5,
                date_needed: "2026-01-01",
                line_description: "new line",
                status: "DRAFT"
            };
            const rtkError = Object.freeze({
                status: 400,
                data: { errors: { requested_de_obligation_amount: ["Amount too large"] } }
            });
            submitDeObligationBundleMock.mockReturnValue({ unwrap: () => Promise.reject(rtkError) });
            updateAgreementEditBundleMock.mockReturnValue({
                unwrap: () =>
                    Promise.resolve({
                        created_budget_line_items: [{ id: 9001, created_on: "2026-01-02T00:00:00Z" }]
                    })
            });
            const { result, rerender } = renderSubject({
                budgetLines: [obligatedLine, newBudgetLine],
                servicesComponents: [],
                selectedAgreement: { agreement_type: "CONTRACT", is_awarded: true }
            });
            startDeObligation(result);
            stageDeObligation(result, 100000);

            await act(async () => {
                await result.current.handleSave(false);
            });

            const firstCall = updateAgreementEditBundleMock.mock.calls.at(-1)[0];
            expect(firstCall.data.budget_line_items.create).toEqual([
                expect.objectContaining({ line_description: "new line" })
            ]);
            // The response's created_budget_line_items gets patched into local state so a retry
            // can tell this line apart from a still-unsaved one (OPS-6552 follow-up, S1).
            expect(dispatchMock).toHaveBeenCalledWith({
                type: "CONFIRM_BUDGET_LINE_ITEMS_CREATED",
                payload: {
                    created: [{ tempId: "client-temp-id", id: 9001, created_on: "2026-01-02T00:00:00Z" }],
                    sentDeletedIds: []
                }
            });
            rerender();

            // Retry (e.g. the user fixed the de-obligation amount and clicked Save again): the
            // edit-bundle commits again, but the new budget line must not be re-sent as a create.
            await act(async () => {
                await result.current.handleSave(false);
            });

            const secondCall = updateAgreementEditBundleMock.mock.calls.at(-1)[0];
            expect(secondCall.data.budget_line_items.create).toEqual([]);
        });

        // Same correlation problem, and the same fix, as the budget-line case above, but for a
        // just-created SC (OPS-6552 review, S2): a not-yet-persisted SC has no id of its own, only
        // `number`, so CONFIRM_SERVICES_COMPONENTS_CREATED matches on that instead.
        it("dispatches CONFIRM_SERVICES_COMPONENTS_CREATED correlating a new SC by number", async () => {
            const newSc = { number: 7, optional: false, display_title: "SC 7" };
            updateAgreementEditBundleMock.mockReturnValue({
                unwrap: () =>
                    Promise.resolve({
                        created_services_components: [{ id: 501, created_on: "2026-02-01T00:00:00Z" }]
                    })
            });
            const { result } = renderSubject({
                budgetLines: [obligatedLine],
                servicesComponents: [newSc],
                selectedAgreement: { agreement_type: "CONTRACT", is_awarded: true }
            });

            await act(async () => {
                await result.current.handleSave(false);
            });

            expect(dispatchMock).toHaveBeenCalledWith({
                type: "CONFIRM_SERVICES_COMPONENTS_CREATED",
                payload: { created: [{ number: 7, id: 501, created_on: "2026-02-01T00:00:00Z" }], sentDeletedIds: [] }
            });
            // Dispatched even with nothing to confirm, since it's also what clears whichever
            // grant-number deletes were actually part of this same call's request.
            expect(dispatchMock).toHaveBeenCalledWith({
                type: "CONFIRM_GRANT_NUMBERS_CREATED",
                payload: { created: [], sentDeletedIds: [] }
            });
        });

        // Regression (OPS-6552 review, S1): a delete queued for a DIFFERENT, already-persisted SC
        // while an earlier save is still in flight must survive to the next save, not be silently
        // dropped just because deleted_services_components_ids holds it by the time that earlier
        // save's response arrives.
        it("preserves a delete queued for a different SC while an earlier save is still in flight", async () => {
            let resolveEditBundle;
            updateAgreementEditBundleMock.mockReturnValue({
                unwrap: () =>
                    new Promise((resolve) => {
                        resolveEditBundle = resolve;
                    })
            });
            useEditAgreementMock.mockReturnValue({
                ...editAgreementMockData,
                services_components: [{ id: 11, number: 1, created_on: "2026-01-01" }],
                deleted_services_components_ids: [99]
            });
            const { result, rerender } = renderSubject({
                selectedAgreement: { agreement_type: "CONTRACT", is_awarded: true }
            });

            let savePromise;
            act(() => {
                savePromise = result.current.handleSave(false);
            });

            // While that save is in flight, the user deletes a different, already-persisted SC.
            useEditAgreementMock.mockReturnValue({
                ...editAgreementMockData,
                services_components: [{ id: 11, number: 1, created_on: "2026-01-01" }],
                deleted_services_components_ids: [99, 200]
            });
            rerender();

            await act(async () => {
                resolveEditBundle({});
                await savePromise;
            });

            expect(dispatchMock).toHaveBeenCalledWith({
                type: "CONFIRM_SERVICES_COMPONENTS_CREATED",
                payload: { created: [], sentDeletedIds: [99] }
            });
            expect(useEditAgreementMock().deleted_services_components_ids).toEqual([200]);
        });

        // A budget line delete that committed in the edit-bundle must not be resent on a retry
        // after the de-obligation bundle fails (the backend would 404 the whole edit-bundle).
        it("clears a committed budget line delete so a retry after a failed de-obligation doesn't resend it", async () => {
            const rtkError = Object.freeze({
                status: 400,
                data: { errors: { requested_de_obligation_amount: ["Amount too large"] } }
            });
            submitDeObligationBundleMock.mockReturnValue({ unwrap: () => Promise.reject(rtkError) });
            const draftLine = { id: 99, status: "DRAFT", amount: 1000, created_on: "2024-01-01" };
            const { result, rerender } = renderSubject({
                budgetLines: [obligatedLine, draftLine],
                deletedBudgetLineIds: [draftLine.id],
                servicesComponents: [],
                selectedAgreement: { agreement_type: "CONTRACT", is_awarded: true }
            });
            startDeObligation(result);
            stageDeObligation(result, 100000);

            await act(async () => {
                await result.current.handleSave(false);
            });

            expect(updateAgreementEditBundleMock.mock.calls.at(-1)[0].data.budget_line_items.delete).toEqual([99]);
            expect(useEditAgreementMock().deleted_budget_line_items_ids).toEqual([]);
            rerender();

            await act(async () => {
                await result.current.handleSave(false);
            });

            expect(updateAgreementEditBundleMock.mock.calls.at(-1)[0].data.budget_line_items.delete).toEqual([]);
        });

        // OPS-6552 follow-up (S1): the id-exclusion alone (without patching local state) would
        // leave a just-created line permanently unable to be sent via create OR update, so any
        // further edit made to it before the next successful save is silently dropped -- the "Your
        // changes have been saved" alert would then be shown even though the edit never reached the
        // server. Patching the real id/created_on in makes the line flow through the normal
        // already-persisted `update` path instead.
        it("does not silently drop a further edit to a just-created line made before the retry succeeds", async () => {
            const newBudgetLine = {
                id: "client-temp-id",
                amount: 1000,
                can_id: 5,
                date_needed: "2026-01-01",
                line_description: "new line",
                status: "DRAFT"
            };
            const rtkError = Object.freeze({
                status: 400,
                data: { errors: { requested_de_obligation_amount: ["Amount too large"] } }
            });
            submitDeObligationBundleMock.mockReturnValue({ unwrap: () => Promise.reject(rtkError) });
            updateAgreementEditBundleMock.mockReturnValue({
                unwrap: () =>
                    Promise.resolve({
                        created_budget_line_items: [{ id: 9001, created_on: "2026-01-02T00:00:00Z" }]
                    })
            });
            const { result, rerender } = renderSubject({
                budgetLines: [obligatedLine, newBudgetLine],
                servicesComponents: [],
                selectedAgreement: { agreement_type: "CONTRACT", is_awarded: true }
            });
            startDeObligation(result);
            stageDeObligation(result, 100000);

            await act(async () => {
                await result.current.handleSave(false);
            });
            rerender();

            // The user edits the amount on the line that was just created by the failed attempt
            // above, then fixes the de-obligation and saves again.
            act(() => {
                result.current.handleSetBudgetLineForEditingById(9001);
            });
            act(() => {
                result.current.setEnteredAmount(2000);
            });
            act(() => {
                result.current.handleEditBLI({ preventDefault: vi.fn() });
            });
            rerender();

            await act(async () => {
                await result.current.handleSave(false);
            });

            const retryCall = updateAgreementEditBundleMock.mock.calls.at(-1)[0];
            expect(retryCall.data.budget_line_items.create).toEqual([]);
            expect(retryCall.data.budget_line_items.update).toEqual([
                expect.objectContaining({ id: 9001, amount: 2000 })
            ]);
        });

        // OPS-6489: putting a line back at its original amount ($0 de-obligated) isn't a
        // modification, so Save & Exit skips the "requires a contract modification" notice.
        describe("whether a staged de-obligation requires a contract modification", () => {
            const linePendingDeObligation = { ...obligatedLine, requested_de_obligation_amount: 100000 };

            it("does not for $0 on a line with a saved pending de-obligation, and still sends the $0", async () => {
                const { result } = renderSubject({
                    budgetLines: [linePendingDeObligation],
                    servicesComponents: [],
                    selectedAgreement: { agreement_type: "CONTRACT", is_awarded: true }
                });
                startDeObligation(result);
                stageDeObligation(result, 0);

                expect(result.current.hasUnsavedChanges).toBe(true);
                expect(result.current.requiresContractModification).toBe(false);

                await act(async () => {
                    await result.current.handleSave(false);
                });

                expect(submitDeObligationBundleMock).toHaveBeenCalledWith([
                    {
                        id: obligatedLine.id,
                        requestedAmount: 0,
                        lineDescription: undefined
                    }
                ]);
            });

            it("does not when an amount staged this session is changed back to $0", () => {
                const { result } = renderSubject({
                    budgetLines: [obligatedLine],
                    servicesComponents: [],
                    selectedAgreement: { agreement_type: "CONTRACT", is_awarded: true }
                });
                startDeObligation(result);
                stageDeObligation(result, 100000);
                expect(result.current.requiresContractModification).toBe(true);

                startDeObligation(result);
                stageDeObligation(result, 0);

                expect(result.current.requiresContractModification).toBe(false);
            });

            it("does not when the saved pending amount is re-entered unchanged", () => {
                const { result } = renderSubject({
                    budgetLines: [linePendingDeObligation],
                    servicesComponents: [],
                    selectedAgreement: { agreement_type: "CONTRACT", is_awarded: true }
                });
                startDeObligation(result);
                stageDeObligation(result, 100000);

                expect(result.current.requiresContractModification).toBe(false);
            });

            it("does when a saved pending amount is changed to another non-zero amount", () => {
                const { result } = renderSubject({
                    budgetLines: [linePendingDeObligation],
                    servicesComponents: [],
                    selectedAgreement: { agreement_type: "CONTRACT", is_awarded: true }
                });
                startDeObligation(result);
                stageDeObligation(result, 50000);

                expect(result.current.requiresContractModification).toBe(true);
            });

            it("still does for $0 alongside another edit that requires one", () => {
                const plannedLine = { id: 702, status: "PLANNED", amount: 1000, created_on: "2024-01-01" };
                const { result } = renderSubject({
                    budgetLines: [linePendingDeObligation, plannedLine],
                    deletedBudgetLineIds: [plannedLine.id],
                    servicesComponents: [],
                    selectedAgreement: { agreement_type: "CONTRACT", is_awarded: true }
                });
                startDeObligation(result);
                stageDeObligation(result, 0);

                expect(result.current.requiresContractModification).toBe(true);
            });
        });

        // Figma leaves Description editable on an Obligated line (OPS-6488).
        it("sends an edited description with the de-obligation", async () => {
            const { result } = renderSubject({
                budgetLines: [{ ...obligatedLine, line_description: "Old" }],
                servicesComponents: [],
                selectedAgreement: { agreement_type: "CONTRACT", is_awarded: true }
            });
            startDeObligation(result);
            expect(result.current.enteredDescription).toBe("Old");
            act(() => {
                result.current.setEnteredDescription("New description");
            });
            stageDeObligation(result, 100000);

            expect(result.current.tempBudgetLines.find((bli) => bli.id === obligatedLine.id).line_description).toBe(
                "New description"
            );

            await act(async () => {
                await result.current.handleSave(false);
            });

            expect(submitDeObligationBundleMock).toHaveBeenCalledWith([
                {
                    id: obligatedLine.id,
                    requestedAmount: 100000,
                    lineDescription: "New description"
                }
            ]);
        });
    });

    it("flags not-yet-developed agreement types", () => {
        const { result } = renderSubject();
        expect(result.current.isAgreementNotYetDeveloped).toBe(false);
    });

    it("resets validation suites on mount and unmount so stale errors do not leak (issue #5894)", async () => {
        const [pageSuite, budgetSuite, dateSuite] = await Promise.all([
            import("./suite"),
            import("../BudgetLinesForm/suite"),
            import("../BudgetLinesForm/datePickerSuite")
        ]);

        const { unmount } = renderSubject();

        // reset runs on mount to clear any result left by a prior mount/session
        expect(pageSuite.default.reset).toHaveBeenCalledTimes(1);
        expect(budgetSuite.default.reset).toHaveBeenCalledTimes(1);
        expect(dateSuite.default.reset).toHaveBeenCalledTimes(1);

        unmount();

        // and again on unmount, leaving suites clean for the next consumer
        expect(pageSuite.default.reset).toHaveBeenCalledTimes(2);
        expect(budgetSuite.default.reset).toHaveBeenCalledTimes(2);
        expect(dateSuite.default.reset).toHaveBeenCalledTimes(2);
    });

    it("clears a stale page-suite result left by a prior session on mount (issue #5894)", async () => {
        const pageSuite = (await import("./suite")).default;

        // Model the module-level singleton as actually stateful: a prior session left it
        // "dirty", so get() surfaces Budget line item errors until reset() is called.
        // This makes the assertion depend on the reset + state repaint working, not merely
        // on reset() having been invoked (the previous test's weakness).
        let dirty = true;
        const staleResult = {
            getErrors: () => ({ "Budget line item (stale-1)": ["This is required information"] }),
            hasErrors: () => true,
            isValid: () => false
        };
        const cleanResult = {
            getErrors: () => ({}),
            hasErrors: () => false,
            isValid: () => true
        };
        pageSuite.get.mockImplementation(() => (dirty ? staleResult : cleanResult));
        pageSuite.reset.mockImplementation(() => {
            dirty = false;
        });

        const { result } = renderSubject();

        // After the mount effect resets the suite and repaints from clean state,
        // the stale page errors must be gone without any user interaction.
        await waitFor(() => expect(result.current.budgetLinePageErrorsExist).toBe(false));
        expect(result.current.pageErrors).toEqual([]);
    });

    it("adds a budget line and raises success toast", () => {
        const { result } = renderSubject();

        act(() => {
            result.current.setServicesComponentNumber(1);
            result.current.setSelectedCan({ id: 22, display_name: "CAN 22" });
            result.current.setEnteredAmount(1000);
            result.current.setNeedByDate("01/01/2026");
            result.current.setEnteredDescription("Test budget line");
        });

        act(() => {
            result.current.handleAddBLI({ preventDefault: vi.fn() });
        });

        expect(dispatchMock).toHaveBeenCalledWith({
            type: "ADD_BUDGET_LINE_ITEM",
            payload: expect.objectContaining({ amount: 1000 })
        });
        expect(dispatchMock.mock.calls[0][0].payload.agreement).toEqual({
            procurement_shop: { fee_percentage: 5, abbr: "PSC", current_fee: { fee: 5 } }
        });
        expect(setAlertMock).toHaveBeenCalledWith(
            expect.objectContaining({
                type: "success",
                isToastMessage: true
            })
        );
    });

    it("tells screen readers the new budget line count, so each add sounds different", () => {
        const existing = [
            { id: 1, amount: 100, date_needed: "2026-01-01", can_id: 1, status: "DRAFT" },
            { id: 2, amount: 200, date_needed: "2026-01-01", can_id: 1, status: "DRAFT" }
        ];
        const { result } = renderSubject({ budgetLines: existing });

        act(() => {
            result.current.handleAddBLI({ preventDefault: vi.fn() });
        });

        expect(setAlertMock).toHaveBeenLastCalledWith(
            expect.objectContaining({
                screenReaderMessage:
                    "Budget line added. There are now 3 budget lines. When you're done editing, select Save & Exit."
            })
        );
    });

    it("says 1 budget line, not 1 budget lines, after the first add", () => {
        const { result } = renderSubject();

        act(() => {
            result.current.handleAddBLI({ preventDefault: vi.fn() });
        });

        expect(setAlertMock).toHaveBeenLastCalledWith(
            expect.objectContaining({
                screenReaderMessage:
                    "Budget line added. There is now 1 budget line. When you're done editing, select Save & Exit."
            })
        );
    });

    it("marks a duplicated budget line editable so its row icons stay enabled (issue #6020)", () => {
        // tempBudgetLines is sourced from useEditAgreement()'s budget_line_items, which dispatch()
        // would normally update via the AgreementEditorContext reducer. dispatch is mocked here, so
        // it doesn't mutate anything — simulate the reducer by feeding each dispatched payload back
        // into useEditAgreementMock and re-rendering.
        const { result, rerender } = renderSubject();

        // Seed a budget line to duplicate.
        act(() => {
            result.current.setServicesComponentNumber(1);
            result.current.setSelectedCan({ id: 22, display_name: "CAN 22" });
            result.current.setEnteredAmount(1000);
            result.current.setNeedByDate("01/01/2026");
            result.current.setEnteredDescription("Original budget line");
        });
        act(() => {
            result.current.handleAddBLI({ preventDefault: vi.fn() });
        });

        const original = dispatchMock.mock.calls[0][0].payload;
        useEditAgreementMock.mockReturnValue({
            ...editAgreementMockData,
            budget_line_items: [original]
        });
        rerender();

        act(() => {
            result.current.handleDuplicateBudgetLine(original.id);
        });

        const duplicate = dispatchMock.mock.calls[1][0].payload;
        useEditAgreementMock.mockReturnValue({
            ...editAgreementMockData,
            budget_line_items: [original, duplicate]
        });
        rerender();

        expect(result.current.tempBudgetLines).toHaveLength(2);
        // Without _meta.isEditable the row renders the disabled edit/delete/duplicate icons.
        expect(duplicate._meta).toEqual({ isEditable: true });
        expect(duplicate.id).not.toBe(original.id);
        expect(duplicate.amount).toBe(original.amount);
    });

    it("omits grant_number_id when duplicating a non-grant BLI (regression: issue #6163)", () => {
        // A persisted CONTRACT BLI carries grant_number_id: null (the field only ever applies to
        // GrantBudgetLineItem). Copying it verbatim into the duplicate's create payload sends an
        // invalid kwarg to the backend for a ContractBudgetLineItem and 500s on Save & Exit.
        const sourceBli = {
            id: "source",
            amount: 100000,
            date_needed: "2027-08-31",
            can_id: 1,
            status: "PLANNED",
            services_component_id: 11,
            grant_number_id: null,
            grant_number_number: null
        };
        const { result } = renderSubject({
            budgetLines: [sourceBli],
            selectedAgreement: { agreement_type: "CONTRACT" }
        });

        act(() => {
            result.current.handleDuplicateBudgetLine(sourceBli.id);
        });

        const duplicate = dispatchMock.mock.calls[0][0].payload;
        expect(duplicate).not.toHaveProperty("grant_number_id");
        expect(duplicate).not.toHaveProperty("grant_number_number");
    });

    it("carries over grant_number_id when duplicating a grant BLI", () => {
        const sourceBli = {
            id: "source",
            amount: 500,
            date_needed: "2026-01-01",
            can_id: 1,
            status: "PLANNED",
            grant_number_id: 10,
            grant_number_number: 1
        };
        // renderSubject defaults selectedAgreement.agreement_type to GRANT.
        const { result } = renderSubject({ budgetLines: [sourceBli] });

        act(() => {
            result.current.handleDuplicateBudgetLine(sourceBli.id);
        });

        const duplicate = dispatchMock.mock.calls[0][0].payload;
        expect(duplicate.grant_number_id).toBe(10);
        expect(duplicate.grant_number_number).toBe(1);
    });

    it("still requires DD approval for a Planned financial change when the capability is OFF", async () => {
        const plannedLine = {
            id: 501,
            status: "PLANNED",
            in_review: false,
            financialSnapshotChanged: true
        };
        // tempBudgetLines is sourced from useEditAgreement()'s budget_line_items, so seed the
        // context mock (not the budgetLines prop) for the flag-scoping logic to see the line.
        useEditAgreementMock.mockReturnValue({ ...editAgreementMockData, budget_line_items: [plannedLine] });
        const { result } = renderSubject();

        await waitFor(() => {
            expect(result.current.tempBudgetLines).toHaveLength(1);
        });
        expect(result.current.requiresFinancialApproval).toBe(true);
    });

    it("applies a Planned financial change immediately (no DD approval) when the capability is ON", async () => {
        useGetVersionQueryMock.mockReturnValue({
            data: { version: "1.0.0", skip_cr_for_draft_planned: true },
            isSuccess: true
        });
        const plannedLine = {
            id: 501,
            status: "PLANNED",
            in_review: false,
            financialSnapshotChanged: true
        };
        useEditAgreementMock.mockReturnValue({ ...editAgreementMockData, budget_line_items: [plannedLine] });
        const { result } = renderSubject();

        await waitFor(() => {
            expect(result.current.tempBudgetLines).toHaveLength(1);
        });
        // Capability ON + all changed lines PLANNED → applies directly, no approval UX.
        expect(result.current.requiresFinancialApproval).toBe(false);
    });

    it("applies an Executing financial change immediately (no DD approval) when the capability is ON", async () => {
        useGetVersionQueryMock.mockReturnValue({
            data: { version: "1.0.0", skip_cr_for_draft_planned: true },
            isSuccess: true
        });
        const executingLine = {
            id: 502,
            status: "IN_EXECUTION",
            in_review: false,
            financialSnapshotChanged: true
        };
        useEditAgreementMock.mockReturnValue({ ...editAgreementMockData, budget_line_items: [executingLine] });
        const { result } = renderSubject();

        await waitFor(() => {
            expect(result.current.tempBudgetLines).toHaveLength(1);
        });
        // Capability ON + all changed lines IN_EXECUTION → applies directly, no approval UX (OPS-6195).
        expect(result.current.requiresFinancialApproval).toBe(false);
    });

    it("applies a mixed Planned + Executing financial change immediately when the capability is ON", async () => {
        useGetVersionQueryMock.mockReturnValue({
            data: { version: "1.0.0", skip_cr_for_draft_planned: true },
            isSuccess: true
        });
        const changedLines = [
            { id: 503, status: "PLANNED", in_review: false, financialSnapshotChanged: true },
            { id: 504, status: "IN_EXECUTION", in_review: false, financialSnapshotChanged: true }
        ];
        useEditAgreementMock.mockReturnValue({ ...editAgreementMockData, budget_line_items: changedLines });
        const { result } = renderSubject();

        await waitFor(() => {
            expect(result.current.tempBudgetLines).toHaveLength(2);
        });
        expect(result.current.requiresFinancialApproval).toBe(false);
    });

    it("still requires DD approval for an Executing financial change when the capability is OFF", async () => {
        const executingLine = {
            id: 505,
            status: "IN_EXECUTION",
            in_review: false,
            financialSnapshotChanged: true
        };
        useEditAgreementMock.mockReturnValue({ ...editAgreementMockData, budget_line_items: [executingLine] });
        const { result } = renderSubject();

        await waitFor(() => {
            expect(result.current.tempBudgetLines).toHaveLength(1);
        });
        expect(result.current.requiresFinancialApproval).toBe(true);
    });

    describe("with the ENABLE_MODIFIED_LOE_EDITS capability ON", () => {
        beforeEach(() => {
            useGetVersionQueryMock.mockReturnValue({
                data: { version: "1.0.0", skip_cr_for_draft_planned: false, enable_modified_loe_edits: true },
                isSuccess: true
            });
        });

        // OPS-3072 (Modified LOE): on an Awarded agreement, saving a PLANNED financial change or
        // deleting a non-Draft BL requires a contract modification -- surfaced as a distinct
        // signal (requiresContractModification) alongside the existing requiresFinancialApproval.
        it("flags requiresContractModification for a PLANNED financial change when the agreement is Awarded", async () => {
            const plannedLine = {
                id: 601,
                status: "PLANNED",
                in_review: false,
                financialSnapshotChanged: true
            };
            useEditAgreementMock.mockReturnValue({
                ...editAgreementMockData,
                budget_line_items: [plannedLine],
                services_components: []
            });
            const { result } = renderSubject({ selectedAgreement: { is_awarded: true } });

            await waitFor(() => {
                expect(result.current.tempBudgetLines).toHaveLength(1);
            });
            expect(result.current.requiresContractModification).toBe(true);
        });

        it("does not flag requiresContractModification for the same PLANNED financial change when the agreement is not Awarded", async () => {
            const plannedLine = {
                id: 602,
                status: "PLANNED",
                in_review: false,
                financialSnapshotChanged: true
            };
            useEditAgreementMock.mockReturnValue({
                ...editAgreementMockData,
                budget_line_items: [plannedLine],
                services_components: []
            });
            const { result } = renderSubject({ selectedAgreement: { is_awarded: false } });

            await waitFor(() => {
                expect(result.current.tempBudgetLines).toHaveLength(1);
            });
            expect(result.current.requiresContractModification).toBe(false);
        });

        // Regression: deleting a never-saved BL leaves its temp id in the deleted list. It has no
        // match in the persisted budgetLines, so it must not count as a non-Draft deletion.
        it("does not flag requiresContractModification for a deleted never-saved BL on an Awarded agreement", () => {
            useEditAgreementMock.mockReturnValue({
                ...editAgreementMockData,
                budget_line_items: [],
                deleted_budget_line_items_ids: ["temp-abc123"],
                services_components: []
            });
            const { result } = renderSubject({ selectedAgreement: { is_awarded: true } });

            expect(result.current.requiresContractModification).toBe(false);
        });

        // OPS-3268 UX feedback item 5: SC add/delete is tracked on its own, with no budget lines
        // required, and still applies directly (no approval), so the save stays a direct save.
        it("flags requiresContractModification for services component changes without budget lines on an Awarded agreement", () => {
            useEditAgreementMock.mockReturnValue({
                ...editAgreementMockData,
                budget_line_items: [],
                deleted_services_components_ids: [77],
                services_components: [{ id: 11, number: 1, created_on: "2026-01-01", has_changed: true }, { number: 2 }]
            });
            const { result } = renderSubject({ selectedAgreement: { is_awarded: true } });

            expect(result.current.requiresContractModification).toBe(true);
        });

        describe("services component additions and blocked deletions (OPS-6440)", () => {
            const awardedContract = { is_awarded: true, agreement_type: "CONTRACT" };
            const savedSc = (overrides = {}) => ({
                id: 21,
                number: 2,
                display_name: "SC2",
                display_title: "Services Component 2",
                created_on: "2026-01-01",
                ...overrides
            });
            const lineOn = (scNumber, status, overrides = {}) => ({
                id: 700 + scNumber,
                status,
                in_review: false,
                services_component_number: scNumber,
                created_on: "2026-01-01",
                ...overrides
            });

            it("flags a new SC that has a Planned budget line", () => {
                useEditAgreementMock.mockReturnValue({
                    ...editAgreementMockData,
                    services_components: [{ number: 3, display_title: "Services Component 3" }],
                    budget_line_items: [lineOn(3, "PLANNED")]
                });
                const { result } = renderSubject({ selectedAgreement: awardedContract });

                expect(result.current.requiresContractModification).toBe(true);
            });

            it("flags a saved SC still awaiting approval of its addition once it has a Planned budget line", () => {
                useEditAgreementMock.mockReturnValue({
                    ...editAgreementMockData,
                    services_components: [savedSc({ awaiting_add_approval: true })],
                    budget_line_items: [lineOn(2, "PLANNED")]
                });
                const { result } = renderSubject({ selectedAgreement: awardedContract });

                expect(result.current.requiresContractModification).toBe(true);
            });

            it("flags a saved SC still awaiting approval of its addition even with only Draft budget lines (OPS-3268 UX feedback item 5)", () => {
                useEditAgreementMock.mockReturnValue({
                    ...editAgreementMockData,
                    services_components: [savedSc({ awaiting_add_approval: true })],
                    budget_line_items: [lineOn(2, "DRAFT")]
                });
                const { result } = renderSubject({ selectedAgreement: awardedContract });

                expect(result.current.requiresContractModification).toBe(true);
            });

            it.each([
                ["an addition already in review", { awaiting_add_approval: true, in_review: true }, "PLANNED"],
                ["an approved addition", { awaiting_add_approval: false }, "PLANNED"]
            ])("does not flag an SC with %s", (_label, scOverrides, status) => {
                useEditAgreementMock.mockReturnValue({
                    ...editAgreementMockData,
                    services_components: [savedSc(scOverrides)],
                    budget_line_items: [lineOn(2, status)]
                });
                const { result } = renderSubject({ selectedAgreement: awardedContract });

                expect(result.current.requiresContractModification).toBe(false);
            });

            const renderAwarded = (budgetLines = []) =>
                renderHook(() =>
                    useCreateBLIsAndSCs(
                        true,
                        false,
                        budgetLines,
                        vi.fn(),
                        goBackMock,
                        null,
                        { id: 1, display_name: "AGR-1", ...awardedContract },
                        { fee_percentage: 5, abbr: "PSC" },
                        setIsEditModeMock,
                        "none",
                        true,
                        false,
                        "Save & Exit",
                        1
                    )
                );

            it("saves a new SC addition directly, with the plain 'Agreement Updated' alert (OPS-3072)", async () => {
                useEditAgreementMock.mockReturnValue({
                    ...editAgreementMockData,
                    agreement: { id: 1, team_members: [], service_requirement_type: "NON_SEVERABLE" },
                    services_components: [{ number: 3, optional: false, display_title: "Services Component 3" }],
                    budget_line_items: [{ id: "temp-1", status: "PLANNED", services_component_number: 3 }]
                });
                const { result } = renderAwarded();

                await act(async () => {
                    await result.current.handleSave(false);
                });

                const alert = setAlertMock.mock.calls.at(-1)[0];
                expect(alert.heading).toBe("Agreement Updated");
                expect(alert.message).not.toContain("Services Component 3 Addition");
            });

            it("shows the backend's reason, not a success alert, when an SC delete is rejected", async () => {
                const reason = "Services Components with budget lines cannot be deleted on awarded agreements.";
                useEditAgreementMock.mockReturnValue({
                    ...editAgreementMockData,
                    services_components: [{ id: 11, number: 1 }],
                    deleted_services_components_ids: [21]
                });
                // RTK Query hands back its errors frozen.
                const rtkError = Object.freeze({
                    status: 400,
                    data: Object.freeze({ message: "Validation failed", errors: { services_component: [reason] } })
                });
                updateAgreementEditBundleMock.mockReturnValue({ unwrap: () => Promise.reject(rtkError) });
                const { result } = renderAwarded();

                await act(async () => {
                    await result.current.handleSave(false);
                });

                expect(setAlertMock).toHaveBeenCalledTimes(1);
                expect(setAlertMock).toHaveBeenCalledWith({ type: "error", heading: "Error", message: reason });
            });

            it("escapes backend error text shown in the delete-failure alert", async () => {
                useEditAgreementMock.mockReturnValue({
                    ...editAgreementMockData,
                    services_components: [{ id: 11, number: 1 }],
                    deleted_services_components_ids: [21]
                });
                const rtkError = { status: 400, data: { errors: { services_component: ["Name <b>x</b> & y"] } } };
                updateAgreementEditBundleMock.mockReturnValue({ unwrap: () => Promise.reject(rtkError) });
                const { result } = renderAwarded();

                await act(async () => {
                    await result.current.handleSave(false);
                });

                expect(setAlertMock).toHaveBeenCalledWith({
                    type: "error",
                    heading: "Error",
                    message: "Name &lt;b&gt;x&lt;/b&gt; &amp; y"
                });
            });

            it("escapes backend error text shown in the save-failure alert", async () => {
                useEditAgreementMock.mockReturnValue({
                    ...editAgreementMockData,
                    services_components: [{ id: 11, number: 1, created_on: "2026-01-01", has_changed: true }]
                });
                const rtkError = { status: 400, data: { errors: { services_component: ["Name <b>x</b> & y"] } } };
                updateAgreementEditBundleMock.mockReturnValue({ unwrap: () => Promise.reject(rtkError) });
                const { result } = renderAwarded();

                await act(async () => {
                    await result.current.handleSave(false);
                });

                expect(setAlertMock).toHaveBeenLastCalledWith({
                    type: "error",
                    heading: "Error",
                    message: "Name &lt;b&gt;x&lt;/b&gt; &amp; y"
                });
            });

            it.each([
                [
                    "shows the backend's reason, with no error-page redirect, when an SC update is rejected",
                    { status: 400, data: { errors: { services_component: ["Locked: in a modification in review."] } } },
                    { type: "error", heading: "Error", message: "Locked: in a modification in review." }
                ],
                [
                    "keeps an unexplained failure on the page, with no error-page redirect",
                    { status: 500, data: {} },
                    { type: "error", heading: "Error", message: "An error occurred while saving. Please try again." }
                ]
            ])("%s (OPS-3268)", async (_label, rejection, expectedAlert) => {
                useEditAgreementMock.mockReturnValue({
                    ...editAgreementMockData,
                    services_components: [{ id: 11, number: 1, created_on: "2026-01-01", has_changed: true }]
                });
                updateAgreementEditBundleMock.mockReturnValue({
                    unwrap: () => Promise.reject(Object.freeze(rejection))
                });
                const { result } = renderAwarded();

                await act(async () => {
                    await result.current.handleSave(false);
                });

                expect(setAlertMock).toHaveBeenLastCalledWith(expectedAlert);
            });

            // AC2: a failure with no reason (a bare 500 or a dropped connection) keeps the user on
            // the page with their edits, and the unsaved-changes guard stays on.
            it("keeps unsaved edits and the leave-page guard after an unexplained failure", async () => {
                useEditAgreementMock.mockReturnValue({
                    ...editAgreementMockData,
                    services_components: [{ id: 11, number: 1, created_on: "2026-01-01", has_changed: true }]
                });
                updateAgreementEditBundleMock.mockReturnValue({
                    unwrap: () => Promise.reject(Object.freeze({ status: 500, data: {} }))
                });
                const { result } = renderAwarded();
                act(() => {
                    result.current.setHasUnsavedChanges(true);
                });

                await act(async () => {
                    await result.current.handleSave(false);
                });

                expect(setAlertMock).toHaveBeenLastCalledWith({
                    type: "error",
                    heading: "Error",
                    message: "An error occurred while saving. Please try again."
                });
                expect(setIsEditModeMock).not.toHaveBeenCalledWith(false);
                expect(result.current.hasUnsavedChanges).toBe(true);
                expect(
                    lastBlockerPredicate({
                        currentLocation: { pathname: "/agreements/1/budget-lines" },
                        nextLocation: { pathname: "/agreements" }
                    })
                ).toBe(true);
            });

            // A backend-message failure also stays on the page with real unsaved changes, so the
            // blocker must still warn before the user navigates away.
            it("still blocks navigation after a backend-message failure", async () => {
                useEditAgreementMock.mockReturnValue({
                    ...editAgreementMockData,
                    services_components: [{ id: 11, number: 1, created_on: "2026-01-01", has_changed: true }]
                });
                updateAgreementEditBundleMock.mockReturnValue({
                    unwrap: () =>
                        Promise.reject(
                            Object.freeze({
                                status: 400,
                                data: { errors: { services_component: ["Locked: in a modification in review."] } }
                            })
                        )
                });
                const { result } = renderAwarded();
                act(() => {
                    result.current.setHasUnsavedChanges(true);
                });

                await act(async () => {
                    await result.current.handleSave(false);
                });

                expect(setAlertMock).toHaveBeenLastCalledWith({
                    type: "error",
                    heading: "Error",
                    message: "Locked: in a modification in review."
                });
                expect(result.current.hasUnsavedChanges).toBe(true);
                expect(
                    lastBlockerPredicate({
                        currentLocation: { pathname: "/agreements/1/budget-lines" },
                        nextLocation: { pathname: "/agreements" }
                    })
                ).toBe(true);
            });

            // Regression: deleting an SC with a non-Draft BL (OPS-3268) clears that BL's SC link
            // locally (editor reducer). That link clearing alone must not be sent as a BLI update:
            // the backend already nulls it via the FK as part of the SC delete, and for an
            // Obligated/Executing BL a non-superuser's update would be rejected outright, blocking
            // the whole save (including the SC delete itself). (The field-stripping/dirty-check
            // logic itself is buildEditBundleSlice's, covered in CreateBLIsAndSCs.helpers.test.js;
            // this just confirms the hook wires the live link-cleared state into the one bundle call.)
            it("does not include a budget line's services component link in the edit bundle when it was only cleared by its SC's deletion", async () => {
                const original = {
                    id: 710,
                    status: "OBLIGATED",
                    in_review: false,
                    created_on: "2026-01-01",
                    services_component_id: 21
                };
                const linkCleared = {
                    ...original,
                    services_component_id: null
                };
                useEditAgreementMock.mockReturnValue({
                    ...editAgreementMockData,
                    services_components: [{ id: 11, number: 1 }],
                    deleted_services_components_ids: [21],
                    budget_line_items: [linkCleared]
                });
                const { result } = renderAwarded([original]);

                await act(async () => {
                    await result.current.handleSave(false);
                });

                const { data } = updateAgreementEditBundleMock.mock.calls.at(-1)[0];
                expect(data.budget_line_items.update).toEqual([]);
                expect(data.services_components.delete).toEqual([21]);
            });

            // A genuine edit on the same line still goes through, alongside the SC delete.
            it("still includes a budget line's own change in the edit bundle even when its SC is also being deleted", async () => {
                const original = {
                    id: 710,
                    status: "IN_EXECUTION",
                    amount: 100000,
                    in_review: false,
                    created_on: "2026-01-01",
                    services_component_id: 21
                };
                const edited = {
                    ...original,
                    amount: 150000,
                    services_component_id: null
                };
                useEditAgreementMock.mockReturnValue({
                    ...editAgreementMockData,
                    services_components: [{ id: 11, number: 1 }],
                    deleted_services_components_ids: [21],
                    budget_line_items: [edited]
                });
                const { result } = renderAwarded([original]);

                await act(async () => {
                    await result.current.handleSave(false);
                });

                const { data } = updateAgreementEditBundleMock.mock.calls.at(-1)[0];
                expect(data.budget_line_items.update).toEqual([expect.objectContaining({ id: 710, amount: 150000 })]);
            });

            it("does not flag SC changes for a superuser", () => {
                useSelectorMock.mockImplementation((selector) =>
                    selector({ auth: { activeUser: { id: 1, is_superuser: true, roles: [{ name: "SYSTEM_OWNER" }] } } })
                );
                useEditAgreementMock.mockReturnValue({
                    ...editAgreementMockData,
                    services_components: [{ number: 3 }],
                    budget_line_items: [lineOn(3, "PLANNED")]
                });
                const { result } = renderSubject({ selectedAgreement: awardedContract });

                expect(result.current.requiresContractModification).toBe(false);
            });

            describe("period-of-performance edits (OPS-3268)", () => {
                const saved = savedSc({ period_start: "2043-01-01", period_end: "2043-12-31" });
                // An id, so the saved-SCs query isn't skipped.
                const awardedWithId = { ...awardedContract, id: 42 };

                beforeEach(() => {
                    useGetServicesComponentsListQueryMock.mockReturnValue({ data: [saved] });
                });

                it("flags a saved SC whose period of performance changed", () => {
                    useEditAgreementMock.mockReturnValue({
                        ...editAgreementMockData,
                        services_components: [{ ...saved, period_end: "2044-01-31", has_changed: true }],
                        budget_line_items: []
                    });
                    const { result } = renderSubject({ selectedAgreement: awardedWithId });

                    expect(result.current.requiresContractModification).toBe(true);
                    expect(result.current.locksServicesComponentNumbers).toBe(true);
                    expect(useGetServicesComponentsListQueryMock).toHaveBeenCalledWith(42, { skip: false });
                });

                it("does not flag a period changed and put back, or a description-only edit", () => {
                    useEditAgreementMock.mockReturnValue({
                        ...editAgreementMockData,
                        services_components: [{ ...saved, description: "new", has_changed: true }],
                        budget_line_items: []
                    });
                    const { result } = renderSubject({ selectedAgreement: awardedWithId });

                    expect(result.current.requiresContractModification).toBe(false);
                });

                it("does not flag it, or lock the SC number, for a superuser", () => {
                    useSelectorMock.mockImplementation((selector) =>
                        selector({
                            auth: { activeUser: { id: 1, is_superuser: true, roles: [{ name: "SYSTEM_OWNER" }] } }
                        })
                    );
                    useEditAgreementMock.mockReturnValue({
                        ...editAgreementMockData,
                        services_components: [{ ...saved, period_end: "2044-01-31", has_changed: true }],
                        budget_line_items: []
                    });
                    const { result } = renderSubject({ selectedAgreement: awardedWithId });

                    expect(result.current.requiresContractModification).toBe(false);
                    expect(result.current.locksServicesComponentNumbers).toBe(false);
                });
            });

            it("does not flag SC changes on an agreement that isn't Awarded", () => {
                useEditAgreementMock.mockReturnValue({
                    ...editAgreementMockData,
                    services_components: [{ number: 3 }],
                    budget_line_items: [lineOn(3, "PLANNED")]
                });
                const { result } = renderSubject({
                    selectedAgreement: { is_awarded: false, agreement_type: "CONTRACT" }
                });

                expect(result.current.requiresContractModification).toBe(false);
            });
        });

        it("does not flag requiresContractModification for a new Draft BL on an Awarded agreement", () => {
            useEditAgreementMock.mockReturnValue({
                ...editAgreementMockData,
                budget_line_items: [{ id: "temp-1", status: "DRAFT", in_review: false }],
                services_components: []
            });
            const { result } = renderSubject({ selectedAgreement: { is_awarded: true } });

            expect(result.current.requiresContractModification).toBe(false);
        });

        it.each([
            ["DRAFT", false],
            ["PLANNED", true]
        ])("for a deleted %s BL on an Awarded agreement, requiresContractModification is %s", (status, expected) => {
            const { result } = renderSubject({
                budgetLines: [{ id: 603, status, in_review: false, created_on: "2026-01-01" }],
                deletedBudgetLineIds: [603],
                servicesComponents: [],
                selectedAgreement: { is_awarded: true }
            });

            expect(result.current.requiresContractModification).toBe(expected);
        });

        it("does not flag requiresContractModification when there are no pending edits, even on an Awarded agreement", () => {
            useEditAgreementMock.mockReturnValue({
                ...editAgreementMockData,
                budget_line_items: [],
                services_components: []
            });
            const { result } = renderSubject({ selectedAgreement: { is_awarded: true } });

            expect(result.current.requiresContractModification).toBe(false);
        });

        it("does not flag requiresContractModification on an Awarded agreement when the capability is OFF", async () => {
            useGetVersionQueryMock.mockReturnValue({
                data: { version: "1.0.0", skip_cr_for_draft_planned: false, enable_modified_loe_edits: false },
                isSuccess: true
            });
            useEditAgreementMock.mockReturnValue({
                ...editAgreementMockData,
                budget_line_items: [{ id: 605, status: "PLANNED", in_review: false, financialSnapshotChanged: true }],
                services_components: []
            });
            const { result } = renderSubject({ selectedAgreement: { is_awarded: true } });

            await waitFor(() => {
                expect(result.current.tempBudgetLines).toHaveLength(1);
            });
            expect(result.current.requiresContractModification).toBe(false);
        });
    });

    it("edits a budget line, matching the original by id rather than a stale array index", () => {
        // tempBudgetLines and the `budgetLines` prop are independently-ordered arrays that can
        // drift out of index-alignment after any add/delete/duplicate — put the target BLI at a
        // different position in each to prove the lookup is id-based, not index-based (issue: the
        // old handleEditBLI indexed `budgetLines[budgetLineBeingEdited]` using an index derived
        // from a lookup into the unrelated tempBudgetLines array).
        useEditAgreementMock.mockReturnValue({
            ...editAgreementMockData,
            budget_line_items: [
                { id: "extra-1", amount: 1, date_needed: "2026-01-01", can_id: 1, status: "DRAFT" },
                { id: "target", amount: 500, date_needed: "2026-01-01", can_id: 1, status: "DRAFT" }
            ]
        });

        const { result } = renderHook(() =>
            useCreateBLIsAndSCs(
                true,
                false,
                [
                    { id: "target", amount: 500, date_needed: "2026-01-01", can_id: 1, status: "DRAFT" },
                    { id: "extra-1", amount: 1, date_needed: "2026-01-01", can_id: 1, status: "DRAFT" }
                ],
                vi.fn(),
                goBackMock,
                vi.fn(),
                { id: 1, agreement_type: "GRANT", display_name: "AGR-1" },
                { fee_percentage: 5, abbr: "PSC" },
                setIsEditModeMock,
                "none",
                true,
                true,
                "Save & Exit",
                1
            )
        );

        act(() => {
            result.current.handleSetBudgetLineForEditingById("target");
        });

        act(() => {
            result.current.setEnteredAmount(999);
        });

        act(() => {
            result.current.handleEditBLI({ preventDefault: vi.fn() });
        });

        expect(dispatchMock).toHaveBeenCalledWith({
            type: "UPDATE_BUDGET_LINE_ITEM",
            payload: expect.objectContaining({
                id: "target",
                financialSnapshot: expect.objectContaining({ originalAmount: 500 })
            })
        });
    });

    it("preserves a sub-component grouping label on edit when the SC number is unchanged (regression)", () => {
        // The BLI belongs to a sub-component SC ("2-A"), which is only representable via
        // serviceComponentGroupingLabel — services_component_number alone can't carry the
        // sub-component suffix. Editing an unrelated field (amount) must not clobber that
        // label with a bare "2", or addServiceComponentIdToBLI will fail to match the SC on
        // save and silently null out services_component_id.
        useEditAgreementMock.mockReturnValue({
            ...editAgreementMockData,
            budget_line_items: [
                {
                    id: "target",
                    amount: 500,
                    date_needed: "2026-01-01",
                    can_id: 1,
                    status: "DRAFT",
                    services_component_number: 2,
                    serviceComponentGroupingLabel: "2-A"
                }
            ]
        });

        const { result } = renderHook(() =>
            useCreateBLIsAndSCs(
                true,
                false,
                [
                    {
                        id: "target",
                        amount: 500,
                        date_needed: "2026-01-01",
                        can_id: 1,
                        status: "DRAFT",
                        services_component_number: 2,
                        serviceComponentGroupingLabel: "2-A"
                    }
                ],
                vi.fn(),
                goBackMock,
                vi.fn(),
                { id: 1, agreement_type: "CONTRACT", display_name: "AGR-1" },
                { fee_percentage: 5, abbr: "PSC" },
                setIsEditModeMock,
                "none",
                true,
                true,
                "Save & Exit",
                1
            )
        );

        act(() => {
            result.current.handleSetBudgetLineForEditingById("target");
        });

        act(() => {
            result.current.setEnteredAmount(999);
        });

        act(() => {
            result.current.handleEditBLI({ preventDefault: vi.fn() });
        });

        expect(dispatchMock).toHaveBeenCalledWith({
            type: "UPDATE_BUDGET_LINE_ITEM",
            payload: expect.objectContaining({
                id: "target",
                services_component_number: 2,
                serviceComponentGroupingLabel: "2-A"
            })
        });
    });

    it("opens cancel modal and navigates to budget lines on confirm", () => {
        const { result } = renderSubject();

        act(() => {
            result.current.handleCancel();
        });

        expect(result.current.showModal).toBe(true);
        expect(result.current.modalProps.actionButtonText).toBe("Cancel Edits");

        act(() => {
            result.current.modalProps.handleConfirm();
        });

        expect(setIsEditModeMock).toHaveBeenCalledWith(false);
        expect(navigateMock).toHaveBeenCalledWith("/agreements/1/budget-lines");
    });

    it("keeps the breadcrumb trail when cancelling back to the budget lines", () => {
        const trail = { targetPath: "/agreements/1", ancestors: [{ label: "Portfolios", to: "/portfolios" }] };
        mockLocation = {
            pathname: "/agreements/1/budget-lines",
            search: "",
            state: buildTrailState(trail.targetPath, trail.ancestors)
        };
        const { result } = renderSubject();

        act(() => {
            result.current.handleCancel();
        });
        act(() => {
            result.current.modalProps.handleConfirm();
        });

        expect(navigateMock).toHaveBeenCalledWith("/agreements/1/budget-lines", {
            state: buildTrailState(trail.targetPath, trail.ancestors)
        });
    });

    it("treats step 3 of the create-agreement wizard as a new agreement, not an edit, on cancel (OPS-6076)", () => {
        // Regression: the wizard passes workflow="agreement" but never passes
        // canUserEditBudgetLines, so isCreatingNewAgreement must not depend on that
        // prop alone or cancel wrongly falls into the edit-mode branch and navigates
        // to /agreements/undefined/budget-lines.
        //
        // The agreement isn't persisted until the user clicks "Create Agreement" on
        // this step, so selectedAgreement.id is still undefined here — cancel must
        // not call deleteAgreement(undefined) (DELETE /agreements/undefined -> 404).
        const { result } = renderHook(() =>
            useCreateBLIsAndSCs(
                false, // isEditMode
                false, // isReviewMode
                [],
                vi.fn(),
                goBackMock,
                vi.fn(),
                { agreement_type: "GRANT", display_name: "AGR-1" }, // no id yet
                { fee_percentage: 5, abbr: "PSC" },
                setIsEditModeMock,
                "agreement", // workflow
                true,
                false, // canUserEditBudgetLines
                "Create Agreement",
                3
            )
        );

        act(() => {
            result.current.handleCancel();
        });

        expect(result.current.modalProps.actionButtonText).toBe("Cancel Agreement");

        act(() => {
            result.current.modalProps.handleConfirm();
        });

        expect(deleteAgreementMock).not.toHaveBeenCalled();
        expect(setAlertMock).toHaveBeenCalledWith({
            type: "success",
            heading: "Create New Agreement Cancelled",
            message: "Your agreement has been cancelled.",
            redirectUrl: "/agreements"
        });
        expect(navigateMock).not.toHaveBeenCalled();
    });

    it("deletes the agreement and shows the cancel-agreement success alert if one was already persisted before reaching step 3", async () => {
        const { result } = renderHook(() =>
            useCreateBLIsAndSCs(
                false, // isEditMode
                false, // isReviewMode
                [],
                vi.fn(),
                goBackMock,
                vi.fn(),
                { id: 1, agreement_type: "GRANT", display_name: "AGR-1" },
                { fee_percentage: 5, abbr: "PSC" },
                setIsEditModeMock,
                "agreement", // workflow
                true,
                false, // canUserEditBudgetLines
                "Create Agreement",
                3
            )
        );

        act(() => {
            result.current.handleCancel();
        });

        await act(async () => {
            result.current.modalProps.handleConfirm();
        });

        expect(deleteAgreementMock).toHaveBeenCalledWith(1);
        expect(setAlertMock).toHaveBeenCalledWith({
            type: "success",
            heading: "Create New Agreement Cancelled",
            message: "Your agreement has been cancelled.",
            redirectUrl: "/agreements"
        });
        expect(navigateMock).not.toHaveBeenCalled();
    });

    it("uses the latest review-mode suite result for page validation", async () => {
        const suiteModule = await import("./suite");
        const reviewErrors = {
            "Budget line item (temp-id)": ["This is required information"]
        };
        suiteModule.default.run.mockImplementation(() => ({
            getErrors: () => reviewErrors,
            hasErrors: () => true,
            isValid: () => false
        }));

        const { result } = renderHook(() =>
            useCreateBLIsAndSCs(
                true,
                true,
                [],
                vi.fn(),
                goBackMock,
                vi.fn(),
                {
                    id: 1,
                    agreement_type: "GRANT",
                    display_name: "AGR-1"
                },
                {
                    fee_percentage: 5,
                    abbr: "PSC"
                },
                setIsEditModeMock,
                "agreement",
                true,
                true,
                "Save & Exit",
                1
            )
        );

        expect(suiteModule.default.run).toHaveBeenCalledWith({ budgetLines: [], agreement_type: "GRANT" }, false);
        expect(result.current.budgetLinePageErrorsExist).toBe(true);
    });

    it("suppresses the page-level error for a BLI in the unassociated (bucket-0) accordion (covered by its own message)", async () => {
        const suiteModule = await import("./suite");
        const helpers = await import("../../../helpers/budgetLines.helpers");
        // The bucket-0 accordion already surfaces its own message and red border for unassociated BLIs,
        // so the page-level message must not double up. Drive the real bucket-0 grouping path: group the
        // BLI under servicesComponentNumber 0, mirroring groupByServicesComponent's "unassociated" bucket.
        const defaultGroupBySc = helpers.groupByServicesComponent.getMockImplementation();
        helpers.groupByServicesComponent.mockImplementation((blis) =>
            blis.length ? [{ budgetLines: blis, servicesComponentNumber: 0, serviceComponentGroupingLabel: "0" }] : []
        );
        useEditAgreementMock.mockReturnValue({
            ...editAgreementMockData,
            budget_line_items: [{ id: 99, services_component_number: 0 }],
            deleted_budget_line_items_ids: []
        });
        suiteModule.default.run.mockImplementation(() => ({
            getErrors: () => ({ "Budget line item (99)": ["This is required information"] }),
            hasErrors: () => true,
            isValid: () => false
        }));

        try {
            const { result } = renderHook(() =>
                useCreateBLIsAndSCs(
                    true,
                    true,
                    [],
                    vi.fn(),
                    goBackMock,
                    vi.fn(),
                    { id: 1, agreement_type: "CONTRACT", display_name: "AGR-1" },
                    { fee_percentage: 5, abbr: "PSC" },
                    setIsEditModeMock,
                    "agreement",
                    true,
                    true,
                    "Save & Exit",
                    1
                )
            );

            expect(result.current.budgetLinePageErrorsExist).toBe(false);
        } finally {
            // Restore the shared factory mock so the override doesn't leak to later tests
            // (vi.clearAllMocks in beforeEach clears calls, not implementations).
            helpers.groupByServicesComponent.mockImplementation(defaultGroupBySc);
        }
    });

    it("keeps the page-level error for an associated BLI with invalid fields", async () => {
        const suiteModule = await import("./suite");
        useEditAgreementMock.mockReturnValue({
            ...editAgreementMockData,
            budget_line_items: [{ id: 99, services_component_number: 1, services_component_id: 11 }],
            deleted_budget_line_items_ids: []
        });
        suiteModule.default.run.mockImplementation(() => ({
            getErrors: () => ({ "Budget line item (99)": ["This is required information"] }),
            hasErrors: () => true,
            isValid: () => false
        }));

        const { result } = renderHook(() =>
            useCreateBLIsAndSCs(
                true,
                true,
                [],
                vi.fn(),
                goBackMock,
                vi.fn(),
                { id: 1, agreement_type: "CONTRACT", display_name: "AGR-1" },
                { fee_percentage: 5, abbr: "PSC" },
                setIsEditModeMock,
                "agreement",
                true,
                true,
                "Save & Exit",
                1
            )
        );

        expect(result.current.budgetLinePageErrorsExist).toBe(true);
    });

    it("validates each BLI against its current services component's PoP window (derived live)", async () => {
        const suiteModule = await import("./suite");
        suiteModule.default.run.mockImplementation(() => ({
            getErrors: () => ({}),
            hasErrors: () => false,
            isValid: () => true
        }));

        // A BLI linked to SC id 11, which carries a PoP window on the current services components.
        useEditAgreementMock.mockReturnValue({
            ...editAgreementMockData,
            services_components: [{ id: 11, number: 1, period_start: "2044-01-01", period_end: "2044-12-31" }],
            budget_line_items: [
                {
                    id: "bli-1",
                    services_component_id: 11,
                    date_needed: "2044-06-15",
                    can_id: 5,
                    amount: 100,
                    in_review: false
                }
            ]
        });

        renderHook(() =>
            useCreateBLIsAndSCs(
                true,
                true,
                [],
                vi.fn(),
                goBackMock,
                vi.fn(),
                { id: 1, agreement_type: "CONTRACT", display_name: "AGR-1" },
                { fee_percentage: 5, abbr: "PSC" },
                setIsEditModeMock,
                "agreement",
                true,
                true,
                "Save & Exit",
                1
            )
        );

        // The suite must receive the BLI enriched with its SC's PoP window, derived live from
        // the current services components (not baked into editor state) so SC edits stay in sync.
        expect(suiteModule.default.run).toHaveBeenCalledWith(
            {
                budgetLines: [
                    expect.objectContaining({
                        id: "bli-1",
                        sc_period_start: "2044-01-01",
                        sc_period_end: "2044-12-31"
                    })
                ],
                agreement_type: "CONTRACT"
            },
            false
        );
    });

    it("resolves the PoP window by services_component_number when it disagrees with a stale services_component_id", async () => {
        const suiteModule = await import("./suite");
        suiteModule.default.run.mockImplementation(() => ({
            getErrors: () => ({}),
            hasErrors: () => false,
            isValid: () => true
        }));

        // Reassignment case: handleEditBLI stamps services_component_number to the NEW SC (2) but
        // leaves services_component_id pointing at the OLD SC (1) until save time. The PoP window
        // must follow the number (SC 2's window), not the stale id — otherwise the BLI is validated
        // against the wrong SC while it's grouped under the new one.
        useEditAgreementMock.mockReturnValue({
            ...editAgreementMockData,
            services_components: [
                { id: 1, number: 1, period_start: "2044-01-01", period_end: "2044-06-30" },
                { id: 2, number: 2, period_start: "2044-07-01", period_end: "2044-12-31" }
            ],
            budget_line_items: [
                {
                    id: "bli-1",
                    services_component_id: 1,
                    services_component_number: 2,
                    date_needed: "2044-08-15",
                    can_id: 5,
                    amount: 100,
                    in_review: false
                }
            ]
        });

        renderHook(() =>
            useCreateBLIsAndSCs(
                true,
                true,
                [],
                vi.fn(),
                goBackMock,
                vi.fn(),
                { id: 1, agreement_type: "CONTRACT", display_name: "AGR-1" },
                { fee_percentage: 5, abbr: "PSC" },
                setIsEditModeMock,
                "agreement",
                true,
                true,
                "Save & Exit",
                1
            )
        );

        expect(suiteModule.default.run).toHaveBeenCalledWith(
            {
                budgetLines: [
                    expect.objectContaining({
                        id: "bli-1",
                        sc_period_start: "2044-07-01",
                        sc_period_end: "2044-12-31"
                    })
                ],
                agreement_type: "CONTRACT"
            },
            false
        );
    });

    it("does not send UI-only fields in services_components when creating a new agreement", async () => {
        useEditAgreementMock.mockReturnValue({
            agreement: { team_members: [] },
            services_components: [
                {
                    number: 1,
                    optional: false,
                    description: "Base period",
                    period_start: "2026-01-01",
                    period_end: "2026-12-31",
                    display_title: "Base Period 1",
                    has_changed: true,
                    popStartDate: "01/01/2026",
                    popEndDate: "12/31/2026",
                    mode: "edit"
                }
            ],
            deleted_services_components_ids: [],
            grant_numbers: [],
            deleted_grant_numbers_ids: [],
            budget_line_items: [],
            deleted_budget_line_items_ids: []
        });

        addAgreementMock.mockReturnValue({ unwrap: () => Promise.resolve({ id: 99 }) });

        const { result } = renderHook(() =>
            useCreateBLIsAndSCs(
                true,
                false,
                [],
                vi.fn(),
                goBackMock,
                vi.fn(),
                { agreement_type: "CONTRACT", display_name: "AGR-NEW" },
                { fee_percentage: 5, abbr: "PSC" },
                setIsEditModeMock,
                "none",
                true,
                false,
                "Save & Exit",
                1
            )
        );

        await act(async () => {
            await result.current.handleSave(false);
        });

        expect(addAgreementMock).toHaveBeenCalled();
        const payload = addAgreementMock.mock.calls[0][0];
        const sc = payload.services_components[0];

        expect(sc).not.toHaveProperty("has_changed");
        expect(sc).not.toHaveProperty("popStartDate");
        expect(sc).not.toHaveProperty("popEndDate");
        expect(sc).not.toHaveProperty("mode");
        expect(sc).toHaveProperty("number", 1);
        expect(sc).toHaveProperty("ref", "Base Period 1");
    });

    it("sends a correctly-shaped edit bundle (no UI-only fields) when editing an existing agreement", async () => {
        useEditAgreementMock.mockReturnValue({
            agreement: { id: 42, team_members: [] },
            services_components: [
                {
                    number: 1,
                    optional: false,
                    description: "New SC",
                    period_start: "2026-01-01",
                    period_end: "2026-12-31",
                    display_title: "Base Period 1",
                    popStartDate: "01/01/2026",
                    popEndDate: "12/31/2026",
                    mode: "add"
                },
                {
                    id: 77,
                    number: 2,
                    optional: true,
                    description: "Existing SC",
                    period_start: "2026-06-01",
                    period_end: "2027-05-31",
                    display_title: "Option Period 2",
                    created_on: "2026-01-15",
                    has_changed: true,
                    popStartDate: "06/01/2026",
                    popEndDate: "05/31/2027",
                    mode: "edit"
                }
            ],
            deleted_services_components_ids: [],
            grant_numbers: [],
            deleted_grant_numbers_ids: [],
            budget_line_items: [],
            deleted_budget_line_items_ids: []
        });

        const { result } = renderHook(() =>
            useCreateBLIsAndSCs(
                true,
                false,
                [],
                vi.fn(),
                goBackMock,
                vi.fn(),
                { id: 42, agreement_type: "CONTRACT", display_name: "AGR-42" },
                { fee_percentage: 5, abbr: "PSC" },
                setIsEditModeMock,
                "none",
                true,
                false,
                "Save & Exit",
                1
            )
        );

        await act(async () => {
            await result.current.handleSave(false);
        });

        expect(updateAgreementEditBundleMock).toHaveBeenCalled();
        const { id, data } = updateAgreementEditBundleMock.mock.calls[0][0];
        expect(id).toBe(42);

        const createdSc = data.services_components.create[0];
        expect(createdSc).not.toHaveProperty("has_changed");
        expect(createdSc).not.toHaveProperty("popStartDate");
        expect(createdSc).not.toHaveProperty("popEndDate");
        expect(createdSc).not.toHaveProperty("mode");
        expect(createdSc).not.toHaveProperty("display_title");
        expect(createdSc).toHaveProperty("number", 1);

        const updatedSc = data.services_components.update[0];
        expect(updatedSc).not.toHaveProperty("has_changed");
        expect(updatedSc).not.toHaveProperty("popStartDate");
        expect(updatedSc).not.toHaveProperty("popEndDate");
        expect(updatedSc).not.toHaveProperty("mode");
        expect(updatedSc).not.toHaveProperty("display_title");
        expect(updatedSc).toMatchObject({ id: 77, number: 2 });
    });

    describe("focus after editing and updating a budget line", () => {
        const savedLine = {
            id: 100,
            status: "DRAFT",
            created_on: "2026-01-15",
            amount: 1000,
            can_id: 22,
            date_needed: "2026-01-01"
        };

        it("moves focus to the form's first field when a row's Edit is pressed", () => {
            const page = document.createElement("div");
            page.innerHTML = `
                <form id="budget-line-form">
                    <select disabled></select>
                    <input aria-label="first editable field" />
                </form>`;
            document.body.append(page);
            const { result } = renderSubject({ budgetLines: [savedLine] });

            act(() => {
                result.current.handleSetBudgetLineForEditingById(100);
            });

            expect(screen.getByRole("textbox", { name: "first editable field" })).toHaveFocus();
            page.remove();
        });

        it("doesn't scroll for the Edit focus, so the row's smooth scroll to the form isn't cut short", () => {
            const page = document.createElement("div");
            page.innerHTML = `<form id="budget-line-form"><input aria-label="first editable field" /></form>`;
            document.body.append(page);
            const focus = vi.spyOn(screen.getByRole("textbox", { name: "first editable field" }), "focus");
            const { result } = renderSubject({ budgetLines: [savedLine] });

            act(() => {
                result.current.handleSetBudgetLineForEditingById(100);
            });

            expect(focus).toHaveBeenCalledWith({ preventScroll: true });
            page.remove();
        });

        it("lets the browser scroll to the row's Edit button after an update", () => {
            const page = document.createElement("div");
            page.innerHTML = `<button id="edit-100">Edit</button>`;
            document.body.append(page);
            const focus = vi.spyOn(screen.getByRole("button", { name: "Edit" }), "focus");
            const { result } = renderSubject({ budgetLines: [savedLine] });
            act(() => {
                result.current.handleSetBudgetLineForEditingById(100);
            });

            act(() => {
                result.current.handleEditBLI({ preventDefault: vi.fn() });
            });

            expect(focus).toHaveBeenCalledWith({ preventScroll: undefined });
            page.remove();
        });

        it("returns focus to the row's Edit button before raising the update toast", () => {
            const page = document.createElement("div");
            page.innerHTML = `<button id="edit-100">Edit</button>`;
            document.body.append(page);
            const editButton = screen.getByRole("button", { name: "Edit" });
            const { result } = renderSubject({ budgetLines: [savedLine] });
            act(() => {
                result.current.handleSetBudgetLineForEditingById(100);
            });
            let editFocusedWhenToastRaised = false;
            setAlertMock.mockClear();
            setAlertMock.mockImplementationOnce(() => {
                editFocusedWhenToastRaised = editButton.matches(":focus");
            });

            act(() => {
                result.current.handleEditBLI({ preventDefault: vi.fn() });
            });

            expect(editFocusedWhenToastRaised).toBe(true);
            expect(setAlertMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    screenReaderMessage: "Budget line 100 updated. When you're done editing, select Save & Exit."
                })
            );
            page.remove();
        });

        /** @param {{ current: any }} result @param {Array<number | string>} ids */
        const updateLines = (result, ids) => {
            setAlertMock.mockClear();
            for (const id of ids) {
                act(() => {
                    result.current.handleSetBudgetLineForEditingById(id);
                });
                act(() => {
                    result.current.handleEditBLI({ preventDefault: vi.fn() });
                });
            }
            return setAlertMock.mock.calls.map(([alert]) => alert.screenReaderMessage);
        };

        it("numbers each further update of the same line, since VoiceOver skips a repeated announcement", () => {
            const { result } = renderSubject({ budgetLines: [savedLine] });

            expect(updateLines(result, [100, 100, 100])).toEqual([
                "Budget line 100 updated. When you're done editing, select Save & Exit.",
                "Budget line 100 updated (change 2 this session). When you're done editing, select Save & Exit.",
                "Budget line 100 updated (change 3 this session). When you're done editing, select Save & Exit."
            ]);
        });

        it("numbers updates to two different unsaved lines too, which have no id to tell them apart", () => {
            const unsaved = { status: "DRAFT", amount: 500, can_id: 22, date_needed: "2026-01-01" };
            const { result } = renderSubject({
                budgetLines: [
                    { ...unsaved, id: "a" },
                    { ...unsaved, id: "b" }
                ]
            });

            expect(updateLines(result, ["a", "b"])).toEqual([
                "Budget line updated. When you're done editing, select Save & Exit.",
                "Budget line updated (change 2 this session). When you're done editing, select Save & Exit."
            ]);
        });

        it("falls back to Add Budget Line when the row's Edit button isn't on the page", () => {
            const addButton = document.createElement("button");
            document.body.append(addButton);
            const { result } = renderSubject({ budgetLines: [savedLine] });
            result.current.addButtonRef.current = addButton;
            act(() => {
                result.current.handleSetBudgetLineForEditingById(100);
            });
            let addFocusedWhenToastRaised = false;
            setAlertMock.mockClear();
            setAlertMock.mockImplementationOnce(() => {
                addFocusedWhenToastRaised = addButton.matches(":focus");
            });

            act(() => {
                result.current.handleEditBLI({ preventDefault: vi.fn() });
            });

            expect(addFocusedWhenToastRaised).toBe(true);
            addButton.remove();
        });
    });

    describe("delete routed to approval (issue #5819 / PR #5832)", () => {
        // BLI_STATUS is mocked above as { DRAFT: "DRAFT", PLANNED: "PLANNED", EXECUTING: "IN_EXECUTION" }.
        const superUserState = {
            auth: { activeUser: { id: 1, is_superuser: true, roles: [{ name: "SYSTEM_OWNER" }] } }
        };

        // A budget line as it would arrive from the API (has created_on → treated as existing).
        const existingBli = (status) => ({
            id: 100,
            status,
            created_on: "2026-01-15",
            amount: 1000,
            services_component_id: 11,
            can: { id: 22, display_name: "CAN 22" },
            can_id: 22,
            date_needed: "2026-01-01"
        });

        const deleteFirstTempBudgetLine = (result) => {
            const bliId = result.current.tempBudgetLines[0].id;
            act(() => {
                result.current.handleDeleteBudgetLine(bliId);
            });
            act(() => {
                result.current.modalProps.handleConfirm();
            });
        };

        it("moves focus to Add Budget Line before raising the delete toast, so screen readers don't drop the toast", () => {
            useEditAgreementMock.mockReturnValue({
                ...editAgreementMockData,
                budget_line_items: [existingBli("DRAFT")]
            });
            const { result } = renderSubject();
            const addButton = document.createElement("button");
            document.body.append(addButton);
            result.current.addButtonRef.current = addButton;
            let addFocusedWhenToastRaised = false;
            setAlertMock.mockImplementationOnce(() => {
                addFocusedWhenToastRaised = addButton.matches(":focus");
            });

            deleteFirstTempBudgetLine(result);

            expect(setAlertMock).toHaveBeenCalledTimes(1);
            expect(setAlertMock).toHaveBeenCalledWith(expect.objectContaining({ isToastMessage: true }));
            expect(addFocusedWhenToastRaised).toBe(true);
            addButton.remove();
        });

        it("tells screen readers the budget line count after a delete, so each delete sounds different", () => {
            useEditAgreementMock.mockReturnValue({
                ...editAgreementMockData,
                budget_line_items: [existingBli("DRAFT"), { ...existingBli("DRAFT"), id: 101 }]
            });
            const { result } = renderSubject();
            setAlertMock.mockClear();

            deleteFirstTempBudgetLine(result);

            expect(setAlertMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    screenReaderMessage:
                        "Budget line 100 deleted. There is now 1 budget line. When you're done editing, select Save & Exit."
                })
            );
        });

        it("leaves out the TBD placeholder when the deleted line was never saved", () => {
            const { result } = renderSubject();
            act(() => {
                result.current.handleAddBLI({ preventDefault: vi.fn() });
            });
            useEditAgreementMock.mockReturnValue({
                ...editAgreementMockData,
                budget_line_items: [dispatchMock.mock.calls[0][0].payload]
            });
            const { result: withNewLine } = renderSubject();
            setAlertMock.mockClear();

            deleteFirstTempBudgetLine(withNewLine);

            expect(setAlertMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    screenReaderMessage:
                        "Budget line deleted. There are now 0 budget lines. When you're done editing, select Save & Exit."
                })
            );
        });

        it("keeps the visible message for screen readers when a delete is queued for approval", () => {
            useEditAgreementMock.mockReturnValue({
                ...editAgreementMockData,
                budget_line_items: [existingBli("PLANNED")]
            });
            const { result } = renderSubject();
            setAlertMock.mockClear();

            deleteFirstTempBudgetLine(result);

            expect(setAlertMock.mock.calls[0][0]).not.toHaveProperty("screenReaderMessage");
        });

        it("leaves focus and the toast alone when the delete is cancelled", () => {
            useEditAgreementMock.mockReturnValue({
                ...editAgreementMockData,
                budget_line_items: [existingBli("DRAFT")]
            });
            const { result } = renderSubject();
            const addButton = document.createElement("button");
            document.body.append(addButton);
            result.current.addButtonRef.current = addButton;
            setAlertMock.mockClear();

            act(() => {
                result.current.handleDeleteBudgetLine(result.current.tempBudgetLines[0].id);
            });

            expect(addButton).not.toHaveFocus();
            expect(setAlertMock).not.toHaveBeenCalled();
            addButton.remove();
        });

        it("deleting a PLANNED line queues an approval message, not 'successfully deleted'", () => {
            useEditAgreementMock.mockReturnValue({
                ...editAgreementMockData,
                budget_line_items: [existingBli("PLANNED")]
            });
            const { result } = renderSubject();
            setAlertMock.mockClear();

            deleteFirstTempBudgetLine(result);

            expect(setAlertMock).toHaveBeenCalledTimes(1);
            const alert = setAlertMock.mock.calls[0][0];
            expect(alert.type).toBe("success");
            expect(alert.isToastMessage).toBe(true);
            expect(alert.message).toMatch(/approval/i);
            expect(alert.message).not.toMatch(/successfully deleted/i);
        });

        it("deleting a DRAFT line still reports an immediate deletion", () => {
            useEditAgreementMock.mockReturnValue({
                ...editAgreementMockData,
                budget_line_items: [existingBli("DRAFT")]
            });
            const { result } = renderSubject();
            setAlertMock.mockClear();

            deleteFirstTempBudgetLine(result);

            expect(setAlertMock).toHaveBeenCalledTimes(1);
            const alert = setAlertMock.mock.calls[0][0];
            expect(alert.message).toMatch(/successfully deleted/i);
            expect(alert.message).not.toMatch(/approval/i);
        });

        it("a super user's PLANNED delete reports an immediate deletion (hard delete)", () => {
            useSelectorMock.mockImplementation((selector) => selector(superUserState));
            useEditAgreementMock.mockReturnValue({
                ...editAgreementMockData,
                budget_line_items: [existingBli("PLANNED")]
            });
            const { result } = renderSubject();
            setAlertMock.mockClear();

            deleteFirstTempBudgetLine(result);

            const alert = setAlertMock.mock.calls[0][0];
            expect(alert.message).toMatch(/successfully deleted/i);
        });

        it("saving after a PLANNED delete shows 'Changes Sent to Approval', not 'Agreement Updated'", async () => {
            useEditAgreementMock.mockReturnValue({
                ...editAgreementMockData,
                budget_line_items: [existingBli("PLANNED")]
            });
            const { result, rerender } = renderSubject({
                // showSuccessMessage looks up each deleted id in the `budgetLines` prop (the
                // original, pre-edit list) to read its status — must include the line being deleted.
                budgetLines: [existingBli("PLANNED")],
                selectedAgreement: { id: 1, agreement_type: "CONTRACT" },
                continueOverRide: undefined
            });
            deleteFirstTempBudgetLine(result);
            // The delete handler dispatches DELETE_BUDGET_LINE_ITEM; dispatch is mocked and does not
            // mutate state, so simulate the reducer removing the line from budget_line_items and
            // recording its bare id in deleted_budget_line_items_ids (mirrors the real
            // AgreementEditorContext reducer, which stores action.payload.id), then rerender so
            // handleSave's closure sees the update before the save reads deletedBudgetLines.
            useEditAgreementMock.mockReturnValue({
                ...editAgreementMockData,
                budget_line_items: [],
                deleted_budget_line_items_ids: [existingBli("PLANNED").id]
            });
            rerender();
            setAlertMock.mockClear();

            await act(async () => {
                await result.current.handleSave(false);
            });

            const successCall = setAlertMock.mock.calls.map((c) => c[0]).find((a) => a.type === "success" && a.heading);
            expect(successCall).toBeDefined();
            expect(successCall.heading).toBe("Changes Sent to Approval");
            expect(successCall.redirectUrl).toBe("/agreements/1/budget-lines");
            const { data } = updateAgreementEditBundleMock.mock.calls.at(-1)[0];
            expect(data.budget_line_items.delete).toContain(existingBli("PLANNED").id);
        });

        it("saving after a DRAFT delete shows 'Agreement Updated'", async () => {
            useEditAgreementMock.mockReturnValue({
                ...editAgreementMockData,
                budget_line_items: [existingBli("DRAFT")]
            });
            const { result, rerender } = renderSubject({
                // showSuccessMessage looks up each deleted id in the `budgetLines` prop (the
                // original, pre-edit list) to read its status — must include the line being deleted.
                budgetLines: [existingBli("DRAFT")],
                selectedAgreement: { id: 1, agreement_type: "CONTRACT" },
                continueOverRide: undefined
            });
            deleteFirstTempBudgetLine(result);
            // See the PLANNED-delete test above for why this simulates the reducer directly and
            // rerenders so handleSave's closure sees the update.
            useEditAgreementMock.mockReturnValue({
                ...editAgreementMockData,
                budget_line_items: [],
                deleted_budget_line_items_ids: [existingBli("DRAFT").id]
            });
            rerender();
            setAlertMock.mockClear();

            await act(async () => {
                await result.current.handleSave(false);
            });

            const successCall = setAlertMock.mock.calls.map((c) => c[0]).find((a) => a.type === "success" && a.heading);
            expect(successCall).toBeDefined();
            expect(successCall.heading).toBe("Agreement Updated");
            expect(successCall.redirectUrl).toBe("/agreements/1/budget-lines");
        });

        it("showSuccessMessage uses blocker.location.pathname as redirectUrl when savedViaModal is true", async () => {
            const { result } = renderSubject({ continueOverRide: undefined });

            setAlertMock.mockClear();

            await act(async () => {
                await result.current.handleSave(true);
            });

            const successCall = setAlertMock.mock.calls.map((c) => c[0]).find((a) => a.type === "success");
            expect(successCall).toBeDefined();
            expect(typeof successCall.redirectUrl).toBe("string");
            expect(successCall.redirectUrl).toBe("/agreements/1");
        });

        // suppressSuccessAlert is used by the saveTrigger/onSaved batch-save path (CreateBLIsAndSCs.jsx),
        // which reports completion via its own `onSaved` callback rather than reading an alert.
        it("suppresses the success alert for the modal-confirm path when suppressSuccessAlert=true", async () => {
            useEditAgreementMock.mockReturnValue({
                agreement: { id: 1, team_members: [] },
                services_components: [],
                deleted_services_components_ids: [],
                grant_numbers: [],
                deleted_grant_numbers_ids: [],
                budget_line_items: [
                    {
                        id: 501,
                        status: "PLANNED",
                        created_on: "2026-01-01",
                        in_review: false,
                        financialSnapshotChanged: true,
                        grant_number_id: null
                    }
                ],
                deleted_budget_line_items_ids: []
            });

            const { result } = renderSubject({ continueOverRide: undefined });

            await waitFor(() => {
                expect(result.current.tempBudgetLines).toHaveLength(1);
            });

            setAlertMock.mockClear();

            let savePromise;
            act(() => {
                savePromise = result.current.handleSave(false, false, true);
            });

            await waitFor(() => {
                expect(result.current.showModal).toBe(true);
            });
            expect(result.current.modalProps.actionButtonText).toBe("Send to Approval");

            await act(async () => {
                await result.current.modalProps.handleConfirm();
            });

            await act(async () => {
                await savePromise;
            });

            expect(updateAgreementEditBundleMock).toHaveBeenCalled();
            expect(setAlertMock).not.toHaveBeenCalled();
        });

        // Regression: the footer button's contract-modification confirm passes approvalConfirmed.
        // It must skip the Division-Director modal but still redirect to the budget-lines URL,
        // not the blocker's (undefined) destination the savedViaModal path uses.
        it("handleSave with approvalConfirmed sends to approval without the modal and redirects to budget-lines", async () => {
            useEditAgreementMock.mockReturnValue({
                agreement: { id: 1, team_members: [] },
                services_components: [],
                deleted_services_components_ids: [],
                grant_numbers: [],
                deleted_grant_numbers_ids: [],
                budget_line_items: [
                    {
                        id: 501,
                        status: "PLANNED",
                        created_on: "2026-01-01",
                        in_review: false,
                        financialSnapshotChanged: true,
                        grant_number_id: null
                    }
                ],
                deleted_budget_line_items_ids: []
            });

            const { result } = renderSubject({ continueOverRide: undefined });

            await waitFor(() => {
                expect(result.current.tempBudgetLines).toHaveLength(1);
            });

            setAlertMock.mockClear();

            await act(async () => {
                await result.current.handleSave(false, false, false, true);
            });

            expect(result.current.showModal).toBe(false);
            expect(updateAgreementEditBundleMock).toHaveBeenCalled();
            const successCalls = setAlertMock.mock.calls.map((c) => c[0]).filter((a) => a.type === "success");
            expect(successCalls.length).toBeGreaterThan(0);
            successCalls.forEach((call) => {
                expect(call.heading).toBe("Changes Sent to Approval");
                expect(call.redirectUrl).toBe("/agreements/1/budget-lines");
            });
        });

        // Regression (OPS-6552): a rejected atomic save confirmed via the Division-Director modal
        // must propagate to handleSave's caller when suppressErrorAlert=true, without handleSave
        // itself setting any alert — the caller (e.g. the unsaved-changes blocker) owns that.
        it("rethrows without setting an alert when suppressErrorAlert=true and the edit bundle rejects via the modal confirm", async () => {
            updateAgreementEditBundleMock.mockReturnValue({ unwrap: () => Promise.reject(new Error("network error")) });

            useEditAgreementMock.mockReturnValue({
                agreement: { id: 1, team_members: [] },
                services_components: [],
                deleted_services_components_ids: [],
                grant_numbers: [],
                deleted_grant_numbers_ids: [],
                budget_line_items: [
                    {
                        id: 501,
                        status: "PLANNED",
                        created_on: "2026-01-01",
                        in_review: false,
                        financialSnapshotChanged: true,
                        grant_number_id: null
                    }
                ],
                deleted_budget_line_items_ids: []
            });

            const { result } = renderSubject({ continueOverRide: undefined });

            await waitFor(() => {
                expect(result.current.tempBudgetLines).toHaveLength(1);
            });

            setAlertMock.mockClear();

            let savePromise;
            act(() => {
                savePromise = result.current.handleSave(false, true, true);
                // Attach a catch immediately so Node doesn't flag this as an unhandled
                // rejection during the microtask window before the awaits below run.
                savePromise.catch(() => {});
            });

            await waitFor(() => {
                expect(result.current.showModal).toBe(true);
            });

            await act(async () => {
                await result.current.modalProps.handleConfirm();
            });

            await expect(savePromise).rejects.toThrow("network error");
            expect(setAlertMock).not.toHaveBeenCalled();
        });
    });

    it("redirects to the blocker's pending destination when saved via the unsaved-changes modal (regression: blocker.nextLocation typo)", async () => {
        const { result } = renderSubject({
            selectedAgreement: { id: 1, agreement_type: "CONTRACT" },
            continueOverRide: undefined
        });
        setAlertMock.mockClear();

        await act(async () => {
            await result.current.handleSave(true);
        });

        const successCall = setAlertMock.mock.calls.map((c) => c[0]).find((a) => a.type === "success" && a.heading);
        expect(successCall).toBeDefined();
        // The useBlocker mock (top of file) returns location.pathname "/agreements/1" — savedViaModal
        // should route the redirect through that pending destination, not the default budget-lines URL.
        expect(successCall.redirectUrl).toBe("/agreements/1");
    });

    it("sends grant number create, update, and delete in the same edit bundle when editing an existing grant agreement", async () => {
        useEditAgreementMock.mockReturnValue({
            agreement: { id: 42, team_members: [] },
            services_components: [],
            deleted_services_components_ids: [],
            grant_numbers: [
                {
                    number: 1,
                    description: "New GN",
                    period_start: "2026-01-01",
                    period_end: "2026-12-31",
                    display_title: "Grant 1",
                    popStartDate: "01/01/2026",
                    popEndDate: "12/31/2026",
                    mode: "add"
                },
                {
                    id: 55,
                    number: 2,
                    description: "Existing GN",
                    period_start: "2026-06-01",
                    period_end: "2027-05-31",
                    display_title: "Grant 2",
                    created_on: "2026-01-15",
                    has_changed: true,
                    popStartDate: "06/01/2026",
                    popEndDate: "05/31/2027",
                    mode: "edit"
                }
            ],
            deleted_grant_numbers_ids: [99],
            budget_line_items: [],
            deleted_budget_line_items_ids: []
        });

        const { result } = renderHook(() =>
            useCreateBLIsAndSCs(
                true,
                false,
                [],
                vi.fn(),
                goBackMock,
                vi.fn(),
                { id: 42, agreement_type: "GRANT", display_name: "AGR-42" },
                { fee_percentage: 5, abbr: "PSC" },
                setIsEditModeMock,
                "none",
                true,
                false,
                "Save & Exit",
                1
            )
        );

        await act(async () => {
            await result.current.handleSave(false);
        });

        const { data } = updateAgreementEditBundleMock.mock.calls.at(-1)[0];

        // New grant number created without UI-only fields.
        const createdGn = data.grant_numbers.create[0];
        expect(createdGn).not.toHaveProperty("has_changed");
        expect(createdGn).not.toHaveProperty("popStartDate");
        expect(createdGn).not.toHaveProperty("popEndDate");
        expect(createdGn).not.toHaveProperty("mode");
        expect(createdGn).not.toHaveProperty("display_title");
        expect(createdGn).toHaveProperty("number", 1);

        // Changed grant number included.
        const updatedGn = data.grant_numbers.update[0];
        expect(updatedGn).not.toHaveProperty("has_changed");
        expect(updatedGn).toMatchObject({ id: 55, number: 2 });

        // Removed grant number included.
        expect(data.grant_numbers.delete).toEqual([99]);
    });

    it("reassigns a grant BLI to the selected grant number on edit (regression: stale grant_number_id)", () => {
        // A persisted BLI linked to grant number #1 (grant_number_id 10). The user opens it for
        // editing and picks grant number #2 (id 20) in the dropdown. handleEditBLI must stamp the
        // NEW grant_number_id — spreading the original BLI alone would keep the stale id 10, and
        // both save paths key off grant_number_id (the non-bundle addGrantNumberIdToBLI resolves
        // by id; the bundle dirty-check compares it), silently dropping the reassignment.
        const targetBli = {
            id: "target",
            amount: 500,
            date_needed: "2026-01-01",
            can_id: 1,
            status: "DRAFT",
            grant_number_id: 10,
            grant_number_number: 1
        };
        useEditAgreementMock.mockReturnValue({
            ...editAgreementMockData,
            grant_numbers: [
                { id: 10, number: 1, created_on: "2026-01-01" },
                { id: 20, number: 2, created_on: "2026-01-01" }
            ],
            budget_line_items: [targetBli]
        });

        const { result } = renderHook(() =>
            useCreateBLIsAndSCs(
                true,
                false,
                [targetBli],
                vi.fn(),
                goBackMock,
                vi.fn(),
                { id: 1, agreement_type: "GRANT", display_name: "AGR-1" },
                { fee_percentage: 5, abbr: "PSC" },
                setIsEditModeMock,
                "none",
                true,
                true,
                "Save & Exit",
                1
            )
        );

        act(() => {
            result.current.handleSetBudgetLineForEditingById("target");
        });

        // Simulate the grant-number dropdown reassigning the BLI to grant number #2.
        act(() => {
            result.current.setGrantNumberNumber(2);
        });

        act(() => {
            result.current.handleEditBLI({ preventDefault: vi.fn() });
        });

        expect(dispatchMock).toHaveBeenCalledWith({
            type: "UPDATE_BUDGET_LINE_ITEM",
            payload: expect.objectContaining({
                id: "target",
                grant_number_number: 2,
                grant_number_id: 20
            })
        });
    });

    it("disassociates a grant BLI (saves with grant_number_id: null) when its grant number can't be resolved", async () => {
        // Grant agreement with a BLI that references grant number 7, which is no longer present
        // in grant_numbers (deleted mid-edit). The save should succeed and disassociate the BLI,
        // mirroring how addServiceComponentIdToBLI silently nulls an unresolved SC link.
        useEditAgreementMock.mockReturnValue({
            agreement: { id: 42, team_members: [] },
            services_components: [],
            deleted_services_components_ids: [],
            grant_numbers: [],
            deleted_grant_numbers_ids: [],
            budget_line_items: [],
            deleted_budget_line_items_ids: []
        });

        const { result } = renderHook(() =>
            useCreateBLIsAndSCs(
                true,
                false,
                [],
                vi.fn(),
                goBackMock,
                vi.fn(),
                { id: 42, agreement_type: "GRANT", display_name: "AGR-42" },
                { fee_percentage: 5, abbr: "PSC" },
                setIsEditModeMock,
                "none",
                true,
                false,
                "Save & Exit",
                1
            )
        );

        // Inject a NEW grant BLI (no created_on) carrying a grant_number_number that no persisted
        // grant number resolves to. This routes through addGrantNumberIdToBLI during creation.
        act(() => {
            result.current.tempBudgetLines.push({
                id: 100,
                grant_number_number: 7,
                amount: 500,
                status: "DRAFT"
            });
        });

        await act(async () => {
            await result.current.handleSave(false);
        });

        // BLI is saved with grant_number_id: null — disassociated, not errored.
        const { data } = updateAgreementEditBundleMock.mock.calls.at(-1)[0];
        expect(data.budget_line_items.create).toContainEqual(expect.objectContaining({ grant_number_id: null }));
        expect(setAlertMock).not.toHaveBeenCalledWith(expect.objectContaining({ type: "error" }));
    });

    // OPS-1081 review round 3, S0: the mutual-exclusion effect force-closes a pending
    // financial-approval ConfirmationModal when the browser-back blocker engages, so the user
    // can press Back while that modal is open, then confirm the resulting save-before-leaving
    // modal instead. Before this fix, force-closing it discarded handleFinancialSnapshotChanges'
    // Promise without resolving/rejecting it, so the handleSave call awaiting it hung forever
    // (its `finally` -- which clears hasUnsavedChanges -- never ran), and nothing stopped the
    // second handleSave the save-before-leaving modal fires from re-creating any new budget line
    // already created by the first, now-abandoned attempt.
    describe("browser-back blocker interrupts a pending financial-approval confirmation (OPS-1081 review round 3, S0)", () => {
        const plannedLineNeedingApproval = {
            id: 501,
            status: "PLANNED",
            created_on: "2026-01-01",
            in_review: false,
            financialSnapshotChanged: true,
            grant_number_id: null
        };

        it("settles handleSave instead of hanging forever when the blocker engages while the modal is open", async () => {
            useEditAgreementMock.mockReturnValue({
                agreement: { id: 1, team_members: [] },
                services_components: [],
                deleted_services_components_ids: [],
                grant_numbers: [],
                deleted_grant_numbers_ids: [],
                budget_line_items: [plannedLineNeedingApproval],
                deleted_budget_line_items_ids: []
            });

            const { result, rerender } = renderSubject({ continueOverRide: undefined });

            await waitFor(() => {
                expect(result.current.tempBudgetLines).toHaveLength(1);
            });

            let savePromise;
            act(() => {
                savePromise = result.current.handleSave(false, false, true);
            });

            await waitFor(() => {
                expect(result.current.showModal).toBe(true);
            });

            // Simulate pressing the browser Back button while the modal is still open.
            mockBlockerState = "blocked";
            rerender();

            expect(result.current.showModal).toBe(false);

            // Hangs (and the test times out) before the fix, since the Promise
            // handleFinancialSnapshotChanges returned was discarded, not settled.
            await act(async () => {
                await savePromise;
            });

            expect(result.current.hasUnsavedChanges).toBe(false);
            // Abandoned like "Continue Editing" — nothing was actually sent to approval.
            expect(updateAgreementEditBundleMock).not.toHaveBeenCalled();
        });
    });

    describe("ALLOW_PAST_OBLIGATE_BY_DATES", () => {
        it("reads the flag from version data and passes it to the page suite", async () => {
            const suiteModule = await import("./suite");
            useGetVersionQueryMock.mockReturnValue({
                data: { version: "1.0.0", allow_past_obligate_by_dates: true },
                isSuccess: true
            });

            const { result } = renderSubject({ isReviewMode: true });

            expect(result.current.allowPastObligateByDates).toBe(true);
            expect(suiteModule.default.run).toHaveBeenLastCalledWith(expect.any(Object), true);
        });
    });

    // OPS-1081: step 3's own unsaved-changes blocker must stay active during the real
    // multi-step creation wizard (previously disabled entirely once currentStep was non-zero —
    // the exact state the wizard always passes), and must block every navigation attempt while
    // creating a new agreement, not just once hasUnsavedChanges flips true.
    describe("useBlocker guard (OPS-1081)", () => {
        const renderBlockerSubject = (overrides = {}) =>
            renderHook(() =>
                useCreateBLIsAndSCs(
                    overrides.isEditMode ?? false,
                    overrides.isReviewMode ?? false,
                    overrides.budgetLines ?? [],
                    vi.fn(),
                    goBackMock,
                    overrides.continueOverRide ?? vi.fn(),
                    { id: 1, agreement_type: "GRANT", display_name: "AGR-1", ...overrides.selectedAgreement },
                    { fee_percentage: 5, abbr: "PSC" },
                    setIsEditModeMock,
                    overrides.workflow ?? "agreement",
                    true,
                    overrides.canUserEditBudgetLines ?? true,
                    "Create Agreement",
                    overrides.currentStep
                )
            );

        const invokePredicate = () =>
            lastBlockerPredicate({
                currentLocation: { pathname: "/agreements/create" },
                nextLocation: { pathname: "/agreements" }
            });

        it("blocks real wizard step 3 (currentStep=3) in create mode even with no unsaved changes", () => {
            renderBlockerSubject({ currentStep: 3 });

            expect(invokePredicate()).toBe(true);
        });

        it("does not block when workflow, mode or currentStep would route this blocker to the review screen", () => {
            // The review screen never passes currentStep at all.
            renderBlockerSubject({ currentStep: undefined });

            expect(invokePredicate()).toBe(false);
        });

        it("still requires hasUnsavedChanges for the standalone SCs & Budget Lines tab (workflow=none, currentStep=0)", () => {
            renderBlockerSubject({ workflow: "none", currentStep: 0 });

            expect(invokePredicate()).toBe(false);
        });

        it("still requires hasUnsavedChanges when isEditMode/isReviewMode are set, even with a real currentStep", () => {
            renderBlockerSubject({ currentStep: 3, isEditMode: true, isReviewMode: true });

            expect(invokePredicate()).toBe(false);
        });

        // [S1] fix (OPS-1081): an in-step confirmation (Delete/Cancel/De-obligate) and the
        // browser-back save modal are independent render conditions in CreateBLIsAndSCs.jsx
        // (`showModal` vs `blocker.state === "blocked"`), so both could mount at once -- e.g.
        // open Delete on a budget line, then press the browser Back button before resolving it.
        // Both real modal components hardcode the same ops-modal/ops-modal-heading/
        // ops-modal-description ids, so a second simultaneous dialog breaks aria-labelledby/
        // aria-describedby resolution. Closing the in-step confirmation as soon as the blocker
        // transitions to "blocked" prevents the double-mount instead of just not clobbering content.
        it("closes an open in-step confirmation (showModal) once the save-blocker becomes blocked", () => {
            const { result, rerender } = renderBlockerSubject({ currentStep: 3 });

            act(() => {
                result.current.setShowModal(true);
            });
            expect(result.current.showModal).toBe(true);

            mockBlockerState = "blocked";
            rerender();

            expect(result.current.showModal).toBe(false);
        });

        it("leaves showModal untouched when the save-blocker is not blocked", () => {
            const { result, rerender } = renderBlockerSubject({ currentStep: 3 });

            act(() => {
                result.current.setShowModal(true);
            });

            rerender();

            expect(result.current.showModal).toBe(true);
        });

        // [S0] fix (OPS-1081): isCreateMode forces this predicate to block every attempted
        // navigation unconditionally, with no hasUnsavedChanges-style reset after a successful
        // save -- so without an explicit bypass, the final "Create Agreement" submit's own
        // success redirect (via continueOverRide) was immediately re-intercepted, popping the
        // "unsaved changes" warning right after a successful save. Same bug class in the
        // Cancel-confirmation's own redirect, covered below.
        describe("bypasses its own unconditional create-mode block for an intentional exit", () => {
            it("bypasses the blocker before calling continueOverRide on a successful save", async () => {
                const continueOverRide = vi.fn();
                const { result } = renderBlockerSubject({ currentStep: 3, continueOverRide });

                await act(async () => {
                    await result.current.handleSave(false);
                });

                expect(continueOverRide).toHaveBeenCalled();
                expect(invokePredicate()).toBe(false);
            });

            it("bypasses the blocker before the Cancel confirmation's own redirect fires", () => {
                const { result } = renderBlockerSubject({ currentStep: 3 });

                act(() => {
                    result.current.handleCancel();
                });
                act(() => {
                    result.current.modalProps.handleConfirm();
                });

                expect(invokePredicate()).toBe(false);
            });
        });
    });
});

describe("isDeletionRoutedToApproval", () => {
    // Uses the real BLI_STATUS values (EXECUTING === "IN_EXECUTION"), mirrored in the mock above.
    it("returns true for a non-super user deleting a PLANNED line", () => {
        expect(isDeletionRoutedToApproval({ status: "PLANNED" }, false)).toBe(true);
    });

    it("returns true for a non-super user deleting an IN_EXECUTION line", () => {
        expect(isDeletionRoutedToApproval({ status: "IN_EXECUTION" }, false)).toBe(true);
    });

    it("returns false for a DRAFT line", () => {
        expect(isDeletionRoutedToApproval({ status: "DRAFT" }, false)).toBe(false);
    });

    it("returns false for an OBLIGATED line (not an approval-routed delete)", () => {
        expect(isDeletionRoutedToApproval({ status: "OBLIGATED" }, false)).toBe(false);
    });

    it("returns false for a super user regardless of status", () => {
        expect(isDeletionRoutedToApproval({ status: "PLANNED" }, true)).toBe(false);
        expect(isDeletionRoutedToApproval({ status: "IN_EXECUTION" }, true)).toBe(false);
    });

    it("returns false for a null/undefined budget line", () => {
        expect(isDeletionRoutedToApproval(undefined, false)).toBe(false);
        expect(isDeletionRoutedToApproval(null, false)).toBe(false);
    });

    describe("on an Awarded, tracked agreement (tracksContractModifications)", () => {
        it("returns false for a non-super user deleting a PLANNED line (still applies directly)", () => {
            expect(isDeletionRoutedToApproval({ status: "PLANNED" }, false, true)).toBe(false);
        });

        it("OPS-6652: returns true for a non-super user deleting an IN_EXECUTION line -- it's never a pre-approved immediate delete, since the backend blocks it outright instead", () => {
            expect(isDeletionRoutedToApproval({ status: "IN_EXECUTION" }, false, true)).toBe(true);
        });

        it("returns false for a super user regardless of status", () => {
            expect(isDeletionRoutedToApproval({ status: "IN_EXECUTION" }, true, true)).toBe(false);
            expect(isDeletionRoutedToApproval({ status: "PLANNED" }, true, true)).toBe(false);
        });
    });
});
