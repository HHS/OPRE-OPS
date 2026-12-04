import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import useReviewAgreement from "./ReviewAgreement.hooks";
import { actionOptions } from "./ReviewAgreement.constants";
import { POP_RANGE_ERROR_KEY } from "./suite";
import { buildTrailState } from "../../../helpers/breadcrumb.helpers";

const navigateMock = vi.fn();
const setAlertMock = vi.fn();
const updateBudgetLineItemMock = vi.fn();
const useGetAgreementByIdQueryMock = vi.fn();
const useGetServicesComponentsListQueryMock = vi.fn();
const useUpdateBudgetLineItemMutationMock = vi.fn();
const useGetVersionQueryMock = vi.fn();
const getUserFullNameFromIdMock = vi.fn();
const useIsUserSuperUserMock = vi.fn();
// Stable module-level reference so the grantNumbers decoration effect doesn't loop.
const EMPTY_GRANT_NUMBERS_RESULT = { data: [] };

// Change BL Status's location: a breadcrumb trail, when a test sets one.
let mockLocation = { pathname: "/agreements/review/77", state: null };

vi.mock("react-router-dom", async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        useNavigate: () => navigateMock,
        useLocation: () => mockLocation
    };
});

vi.mock("../../../api/opsAPI", () => ({
    useGetAgreementByIdQuery: (...args) => useGetAgreementByIdQueryMock(...args),
    useGetServicesComponentsListQuery: (...args) => useGetServicesComponentsListQueryMock(...args),
    // Stable reference — returning a fresh object each call would make the decoration
    // effect (which lists grantNumbers in its deps) re-run every render → infinite loop.
    useGetGrantNumbersListQuery: () => EMPTY_GRANT_NUMBERS_RESULT,
    useUpdateBudgetLineItemMutation: (...args) => useUpdateBudgetLineItemMutationMock(...args),
    useGetVersionQuery: (...args) => useGetVersionQueryMock(...args)
}));

vi.mock("../../../hooks/use-alert.hooks", () => ({
    __esModule: true,
    default: () => ({ setAlert: setAlertMock })
}));

vi.mock("../../../hooks/user.hooks", () => ({
    __esModule: true,
    default: (...args) => getUserFullNameFromIdMock(...args),
    useIsUserSuperUser: () => useIsUserSuperUserMock()
}));

const futureDate = () => {
    const value = new Date();
    value.setDate(value.getDate() + 5);
    return value.toISOString().slice(0, 10);
};

const makeAgreement = (overrides = {}) => ({
    id: 77,
    name: "Agreement Alpha",
    agreement_type: "CONTRACT",
    description: "Review agreement coverage",
    product_service_code: { name: "PSC" },
    procurement_shop: { abbr: "OPS" },
    agreement_reason: "NEW_REQ",
    project_officer_id: 11,
    alternate_project_officer_id: 22,
    contract_type: "Firm Fixed Price",
    team_members: [{ id: 1 }],
    is_awarded: false,
    _meta: { isEditable: true },
    budget_line_items: [
        {
            id: 101,
            amount: 1500,
            can_id: "CAN-001",
            services_component_id: 1,
            date_needed: futureDate(),
            status: "DRAFT",
            in_review: false
        },
        {
            id: 202,
            amount: 800,
            can_id: "CAN-002",
            services_component_id: 2,
            date_needed: futureDate(),
            status: "PLANNED",
            in_review: false
        },
        {
            id: 303,
            amount: 400,
            can_id: "CAN-003",
            services_component_id: 2,
            date_needed: futureDate(),
            status: "DRAFT",
            in_review: true
        }
    ],
    ...overrides
});

describe("useReviewAgreement", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useIsUserSuperUserMock.mockReturnValue(false);

        useGetAgreementByIdQueryMock.mockReturnValue({
            isSuccess: true,
            data: makeAgreement(),
            error: null,
            isLoading: false
        });
        useGetServicesComponentsListQueryMock.mockReturnValue({
            data: [
                { id: 1, number: 1 },
                { id: 2, number: 2, sub_component: "A" }
            ]
        });
        updateBudgetLineItemMock.mockReturnValue({
            unwrap: () => Promise.resolve({ ok: true })
        });
        useUpdateBudgetLineItemMutationMock.mockReturnValue([updateBudgetLineItemMock]);
        // Default: capability OFF and version query resolved.
        useGetVersionQueryMock.mockReturnValue({
            data: { version: "1.0.0", skip_cr_for_draft_planned: false },
            isSuccess: true
        });
        getUserFullNameFromIdMock.mockImplementation((id) => `User ${id}`);
    });

    it("builds grouped budget lines and marks only eligible rows actionable", async () => {
        const { result } = renderHook(() => useReviewAgreement(77));

        await waitFor(() => {
            expect(result.current.groupedBudgetLinesByServicesComponent).toHaveLength(2);
        });

        expect(result.current.projectOfficerName).toBe("User 11");
        expect(result.current.alternateProjectOfficerName).toBe("User 22");
        expect(result.current.anyBudgetLinesDraft).toBe(true);
        expect(result.current.anyBudgetLinePlanned).toBe(true);

        act(() => {
            result.current.handleActionChange(actionOptions.CHANGE_DRAFT_TO_PLANNED);
        });

        const draftGroup = result.current.groupedBudgetLinesByServicesComponent.find(
            (group) => group.servicesComponentNumber === 1
        );
        const plannedGroup = result.current.groupedBudgetLinesByServicesComponent.find(
            (group) => group.servicesComponentNumber === 2
        );

        expect(draftGroup.budgetLines[0]).toMatchObject({ id: 101, actionable: true, selected: false });
        expect(plannedGroup.budgetLines[0]).toMatchObject({ id: 202, actionable: false, selected: false });
        expect(plannedGroup.budgetLines[1]).toMatchObject({ id: 303, actionable: false, selected: false });

        act(() => {
            result.current.toggleSelectActionableBLIs(1);
        });

        expect(result.current.toggleStates[1]).toBe(true);
        expect(result.current.selectedBudgetLines.map((item) => item.id)).toEqual([101]);
        expect(result.current.isSubmissionReady).toBe(true);
        expect(result.current.changeRequestAction).toBe("DRAFT_TO_PLANNED");
        expect(result.current.changeTo.status).toEqual({ new: "PLANNED", old: "DRAFT" });
    });

    it("keeps the selected action's actionable rows when budget line data re-initializes", async () => {
        const { result, rerender } = renderHook(() => useReviewAgreement(77));

        await waitFor(() => {
            expect(result.current.groupedBudgetLinesByServicesComponent).toHaveLength(2);
        });

        act(() => {
            result.current.handleActionChange(actionOptions.CHANGE_PLANNED_TO_EXECUTING);
        });

        // a late-arriving query result (e.g. grant numbers) re-runs the init effect
        useGetServicesComponentsListQueryMock.mockReturnValue({
            data: [
                { id: 1, number: 1 },
                { id: 2, number: 2, sub_component: "A" }
            ]
        });
        rerender();

        const plannedGroup = result.current.groupedBudgetLinesByServicesComponent.find(
            (group) => group.servicesComponentNumber === 2
        );
        expect(plannedGroup.budgetLines[0]).toMatchObject({ id: 202, actionable: true, selected: false });
        expect(plannedGroup.budgetLines[1]).toMatchObject({ id: 303, actionable: false, selected: false });
    });

    it("aggregates agreement and budget line validation errors after selecting a row", async () => {
        useGetAgreementByIdQueryMock.mockReturnValue({
            isSuccess: true,
            data: makeAgreement({
                project_officer_id: 0,
                budget_line_items: [
                    {
                        id: 101,
                        amount: null,
                        can_id: "",
                        services_component_id: "",
                        date_needed: "",
                        status: "DRAFT",
                        in_review: false
                    }
                ]
            }),
            error: null,
            isLoading: false
        });

        const { result } = renderHook(() => useReviewAgreement(77));

        act(() => {
            result.current.handleActionChange(actionOptions.CHANGE_DRAFT_TO_PLANNED);
            result.current.handleSelectBLI(101);
        });

        await waitFor(() => {
            expect(result.current.isAlertActive).toBe(true);
        });

        expect(result.current.pageErrors).toHaveProperty("cor");
        // BLI error keys are normalized in validateBudgetLineItem
        expect(result.current.pageErrors).toHaveProperty("amount");
        expect(result.current.pageErrors).toHaveProperty("can");
        expect(result.current.hasBLIError).toBe(true);
        expect(result.current.isSubmissionReady).toBe(true);
    });

    describe("ALLOW_PAST_OBLIGATE_BY_DATES", () => {
        const selectPastDraft = async (allowPastObligateByDates) => {
            useGetVersionQueryMock.mockReturnValue({
                data: { version: "1.0.0", allow_past_obligate_by_dates: allowPastObligateByDates },
                isSuccess: true
            });
            useGetAgreementByIdQueryMock.mockReturnValue({
                isSuccess: true,
                data: makeAgreement({
                    budget_line_items: [
                        {
                            id: 101,
                            amount: 1500,
                            can_id: 5,
                            services_component_id: 1,
                            date_needed: "2020-06-21",
                            status: "DRAFT",
                            in_review: false
                        }
                    ]
                }),
                error: null,
                isLoading: false
            });
            const view = renderHook(() => useReviewAgreement(77));
            await waitFor(() =>
                expect(view.result.current.groupedBudgetLinesByServicesComponent.length).toBeGreaterThan(0)
            );
            act(() => {
                view.result.current.handleActionChange(actionOptions.CHANGE_DRAFT_TO_PLANNED);
                view.result.current.handleSelectBLI(101);
            });
            return view;
        };

        it("flags a past Obligate By date when the flag is off", async () => {
            const { result } = await selectPastDraft(false);

            await waitFor(() => expect(result.current.hasBLIError).toBe(true));
            expect(result.current.pageErrors).toHaveProperty("date_needed");
        });

        it("does not flag a past Obligate By date when the flag is on", async () => {
            const { result } = await selectPastDraft(true);

            await waitFor(() => expect(result.current.isSubmissionReady).toBe(true));
            expect(result.current.hasBLIError).toBe(false);
        });
    });

    it("shows a single POP-range message no matter how many BLs violate it", async () => {
        const isoDaysFromNow = (days) => {
            const d = new Date();
            d.setDate(d.getDate() + days);
            return d.toISOString().slice(0, 10);
        };

        useGetServicesComponentsListQueryMock.mockReturnValue({
            data: [{ id: 1, number: 1, period_start: isoDaysFromNow(10), period_end: isoDaysFromNow(100) }]
        });
        useGetAgreementByIdQueryMock.mockReturnValue({
            isSuccess: true,
            data: makeAgreement({
                budget_line_items: [
                    {
                        id: 202,
                        amount: 800,
                        can_id: "CAN-002",
                        services_component_id: 1,
                        date_needed: isoDaysFromNow(200), // after PoP end
                        status: "DRAFT",
                        in_review: false
                    },
                    {
                        id: 101,
                        amount: 1500,
                        can_id: "CAN-001",
                        services_component_id: 1,
                        date_needed: isoDaysFromNow(2), // before PoP start
                        status: "DRAFT",
                        in_review: false
                    }
                ]
            }),
            error: null,
            isLoading: false
        });

        const { result } = renderHook(() => useReviewAgreement(77));

        act(() => {
            result.current.handleActionChange(actionOptions.CHANGE_DRAFT_TO_PLANNED);
        });

        act(() => {
            result.current.handleSelectBLI(202);
        });

        await waitFor(() => {
            expect(result.current.selectedBudgetLines.map((item) => item.id)).toEqual([202]);
        });

        act(() => {
            result.current.handleSelectBLI(101);
        });

        await waitFor(() => {
            expect(result.current.isAlertActive).toBe(true);
        });

        expect(result.current.pageErrors[POP_RANGE_ERROR_KEY]).toEqual(["Budget Line Obligate By"]);
    });

    it("bypasses agreement and budget line validation for grant agreements (OPS-6013)", async () => {
        // Same invalid data that produces errors for a contract, but on a grant the validation is skipped.
        useGetAgreementByIdQueryMock.mockReturnValue({
            isSuccess: true,
            data: makeAgreement({
                agreement_type: "GRANT",
                project_officer_id: 0,
                budget_line_items: [
                    {
                        id: 101,
                        amount: null,
                        can_id: "",
                        grant_number_id: 0,
                        date_needed: "",
                        status: "DRAFT",
                        in_review: false
                    }
                ]
            }),
            error: null,
            isLoading: false
        });

        const { result } = renderHook(() => useReviewAgreement(77));

        await waitFor(() => {
            expect(result.current.isGrant).toBe(true);
        });

        act(() => {
            result.current.handleActionChange(actionOptions.CHANGE_DRAFT_TO_PLANNED);
            result.current.handleSelectBLI(101);
        });

        await waitFor(() => {
            expect(result.current.selectedBudgetLines.map((item) => item.id)).toEqual([101]);
        });

        // Neither agreement-field nor budget-line validation gates the submission for grants.
        expect(result.current.agreementValidationResults).toBeNull();
        expect(result.current.hasBLIError).toBe(false);
        expect(result.current.isAlertActive).toBe(false);
        expect(result.current.pageErrors).toEqual({});
        expect(result.current.isSubmissionReady).toBe(true);
    });

    it("submits selected budget lines for approval and sets a success alert", async () => {
        const { result } = renderHook(() => useReviewAgreement(77));

        act(() => {
            result.current.handleActionChange(actionOptions.CHANGE_DRAFT_TO_PLANNED);
            result.current.handleSelectBLI(101);
            result.current.setNotes("Ready for review");
        });

        await waitFor(() => {
            expect(result.current.selectedBudgetLines.map((item) => item.id)).toEqual([101]);
        });

        act(() => {
            result.current.handleSendToApproval();
        });

        await waitFor(() => {
            expect(updateBudgetLineItemMock).toHaveBeenCalledWith({
                id: 101,
                data: {
                    status: "PLANNED",
                    requestor_notes: "Ready for review"
                }
            });
        });

        await waitFor(() => {
            expect(setAlertMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: "success",
                    heading: "Changes Sent to Approval",
                    redirectUrl: "/agreements/77/budget-lines"
                })
            );
        });
    });

    it("escapes reviewer notes but keeps the Notes label", async () => {
        const { result } = renderHook(() => useReviewAgreement(77));

        act(() => {
            result.current.handleActionChange(actionOptions.CHANGE_DRAFT_TO_PLANNED);
            result.current.handleSelectBLI(101);
            result.current.setNotes("a <i>b</i>\nc");
        });

        await waitFor(() => {
            expect(result.current.selectedBudgetLines.map((item) => item.id)).toEqual([101]);
        });

        act(() => {
            result.current.handleSendToApproval();
        });

        await waitFor(() => {
            expect(setAlertMock).toHaveBeenCalledWith(expect.objectContaining({ heading: "Changes Sent to Approval" }));
        });
        expect(setAlertMock.mock.calls.at(-1)[0].message).toContain(
            "<strong>Notes:</strong> a &lt;i&gt;b&lt;/i&gt;\nc"
        );
    });

    it("escapes the agreement name in the updated alert", async () => {
        useGetAgreementByIdQueryMock.mockReturnValue({
            isSuccess: true,
            data: makeAgreement({ name: "Study <b>pilot</b> & Co" }),
            error: null,
            isLoading: false
        });
        useGetVersionQueryMock.mockReturnValue({
            data: { version: "1.0.0", skip_cr_for_draft_planned: true },
            isSuccess: true
        });

        const { result } = renderHook(() => useReviewAgreement(77));

        act(() => {
            result.current.handleActionChange(actionOptions.CHANGE_DRAFT_TO_PLANNED);
            result.current.handleSelectBLI(101);
        });

        await waitFor(() => {
            expect(result.current.selectedBudgetLines.map((item) => item.id)).toEqual([101]);
        });

        act(() => {
            result.current.handleSendToApproval();
        });

        await waitFor(() => {
            expect(setAlertMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    message: "The agreement Study &lt;b&gt;pilot&lt;/b&gt; &amp; Co has been successfully updated."
                })
            );
        });
    });

    it("clears notes when the action is switched, so stale notes aren't sent for the new action", async () => {
        const { result } = renderHook(() => useReviewAgreement(77));

        act(() => {
            result.current.handleActionChange(actionOptions.CHANGE_PLANNED_TO_EXECUTING);
            result.current.setNotes("Notes for Planned to Executing");
        });

        expect(result.current.notes).toBe("Notes for Planned to Executing");

        act(() => {
            result.current.handleActionChange(actionOptions.CHANGE_DRAFT_TO_PLANNED);
        });

        expect(result.current.notes).toBe("");

        act(() => {
            result.current.handleSelectBLI(101);
        });

        await waitFor(() => {
            expect(result.current.selectedBudgetLines.map((item) => item.id)).toEqual([101]);
        });

        act(() => {
            result.current.handleSendToApproval();
        });

        await waitFor(() => {
            expect(updateBudgetLineItemMock).toHaveBeenCalledWith({
                id: 101,
                data: {
                    status: "PLANNED",
                    requestor_notes: ""
                }
            });
        });
    });

    it("shows an error alert when any budget line update fails", async () => {
        updateBudgetLineItemMock.mockReturnValueOnce({
            unwrap: () => Promise.reject(new Error("save failed"))
        });

        const { result } = renderHook(() => useReviewAgreement(77));

        act(() => {
            result.current.handleActionChange(actionOptions.CHANGE_DRAFT_TO_PLANNED);
            result.current.handleSelectBLI(101);
        });

        await waitFor(() => {
            expect(result.current.selectedBudgetLines.map((item) => item.id)).toEqual([101]);
        });

        act(() => {
            result.current.handleSendToApproval();
        });

        await waitFor(() => {
            expect(setAlertMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: "error",
                    heading: "Error Sending Agreement Edits",
                    redirectUrl: "/error"
                })
            );
        });
    });

    it("labels the submit button 'Send to Approval' when the capability is OFF", async () => {
        const { result } = renderHook(() => useReviewAgreement(77));

        act(() => {
            result.current.handleActionChange(actionOptions.CHANGE_DRAFT_TO_PLANNED);
        });

        await waitFor(() => {
            expect(result.current.submitButtonText).toBe("Send to Approval");
        });
    });

    it("labels the submit button 'Change BL Status' for Draft→Planned when the capability is ON", async () => {
        useGetVersionQueryMock.mockReturnValue({
            data: { version: "1.0.0", skip_cr_for_draft_planned: true },
            isSuccess: true
        });

        const { result } = renderHook(() => useReviewAgreement(77));

        act(() => {
            result.current.handleActionChange(actionOptions.CHANGE_DRAFT_TO_PLANNED);
        });

        await waitFor(() => {
            expect(result.current.submitButtonText).toBe("Change BL Status");
        });
    });

    it("keeps 'Send to Approval' for Planned→Executing even when the capability is ON", async () => {
        useGetVersionQueryMock.mockReturnValue({
            data: { version: "1.0.0", skip_cr_for_draft_planned: true },
            isSuccess: true
        });

        const { result } = renderHook(() => useReviewAgreement(77));

        act(() => {
            result.current.handleActionChange(actionOptions.CHANGE_PLANNED_TO_EXECUTING);
        });

        await waitFor(() => {
            expect(result.current.submitButtonText).toBe("Send to Approval");
        });
    });

    it("shows the safe default label before the version query resolves", async () => {
        useGetVersionQueryMock.mockReturnValue({ data: undefined, isSuccess: false });

        const { result } = renderHook(() => useReviewAgreement(77));

        act(() => {
            result.current.handleActionChange(actionOptions.CHANGE_DRAFT_TO_PLANNED);
        });

        await waitFor(() => {
            expect(result.current.submitButtonText).toBe("Send to Approval");
        });
    });

    it("sets an applied-immediately success alert for Draft→Planned when the capability is ON", async () => {
        useGetVersionQueryMock.mockReturnValue({
            data: { version: "1.0.0", skip_cr_for_draft_planned: true },
            isSuccess: true
        });

        const { result } = renderHook(() => useReviewAgreement(77));

        act(() => {
            result.current.handleActionChange(actionOptions.CHANGE_DRAFT_TO_PLANNED);
            result.current.handleSelectBLI(101);
        });

        await waitFor(() => {
            expect(result.current.selectedBudgetLines.map((item) => item.id)).toEqual([101]);
        });

        act(() => {
            result.current.handleSendToApproval();
        });

        await waitFor(() => {
            expect(setAlertMock).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: "success",
                    heading: "Agreement Updated",
                    redirectUrl: "/agreements/77/budget-lines"
                })
            );
        });
        // Must NOT tell the user the change went to review.
        const alertArg = setAlertMock.mock.calls.at(-1)[0];
        expect(alertArg.message).not.toMatch(/Division Director/i);
    });

    // OPS-3072: Draft→Planned on an Awarded agreement requires a contract modification.
    // OPS-3072: Planned→Executing on an Awarded agreement requires a Contract Modification, so
    // it's blocked -- only with the capability ON, and never for superusers (matching the backend).
    it.each([
        [true, true, false, true],
        [true, false, false, false],
        [false, true, false, false],
        [true, true, true, false]
    ])(
        "blocksPlannedToExecuting when awarded=%s, capability=%s, superuser=%s is %s",
        (isAwarded, capabilityOn, isSuperUser, expected) => {
            useGetAgreementByIdQueryMock.mockReturnValue({
                isSuccess: true,
                data: makeAgreement({ is_awarded: isAwarded }),
                error: null,
                isLoading: false
            });
            useGetVersionQueryMock.mockReturnValue({
                data: { version: "1.0.0", skip_cr_for_draft_planned: false, enable_modified_loe_edits: capabilityOn },
                isSuccess: true
            });
            useIsUserSuperUserMock.mockReturnValue(isSuperUser);

            const { result } = renderHook(() => useReviewAgreement(77));

            expect(result.current.blocksPlannedToExecuting).toBe(expected);
        }
    );

    it("confirms a contract modification before sending Draft→Planned on an Awarded agreement", async () => {
        useGetAgreementByIdQueryMock.mockReturnValue({
            isSuccess: true,
            data: makeAgreement({ is_awarded: true }),
            error: null,
            isLoading: false
        });
        useGetVersionQueryMock.mockReturnValue({
            data: { version: "1.0.0", skip_cr_for_draft_planned: true, enable_modified_loe_edits: true },
            isSuccess: true
        });

        const { result } = renderHook(() => useReviewAgreement(77));

        act(() => {
            result.current.handleActionChange(actionOptions.CHANGE_DRAFT_TO_PLANNED);
            result.current.handleSelectBLI(101);
        });

        await waitFor(() => {
            expect(result.current.selectedBudgetLines.map((item) => item.id)).toEqual([101]);
        });
        expect(result.current.submitButtonText).toBe("Change BL Status");

        act(() => {
            result.current.handleSendToApproval();
        });

        expect(result.current.showModal).toBe(true);
        expect(result.current.modalProps.heading).toContain("will require a contract modification");
        expect(updateBudgetLineItemMock).not.toHaveBeenCalled();

        act(() => {
            result.current.modalProps.handleConfirm();
        });

        await waitFor(() => {
            expect(updateBudgetLineItemMock).toHaveBeenCalledWith({
                id: 101,
                data: { status: "PLANNED", requestor_notes: "" }
            });
        });
        await waitFor(() => {
            expect(setAlertMock).toHaveBeenCalledWith(
                expect.objectContaining({ type: "success", heading: "Agreement Updated" })
            );
        });
    });

    it("sends Draft→Planned on an Awarded agreement without the modal when the capability is OFF", async () => {
        useGetAgreementByIdQueryMock.mockReturnValue({
            isSuccess: true,
            data: makeAgreement({ is_awarded: true }),
            error: null,
            isLoading: false
        });

        const { result } = renderHook(() => useReviewAgreement(77));

        act(() => {
            result.current.handleActionChange(actionOptions.CHANGE_DRAFT_TO_PLANNED);
            result.current.handleSelectBLI(101);
        });

        await waitFor(() => {
            expect(result.current.selectedBudgetLines.map((item) => item.id)).toEqual([101]);
        });

        act(() => {
            result.current.handleSendToApproval();
        });

        expect(result.current.showModal).toBe(false);
        await waitFor(() => {
            expect(updateBudgetLineItemMock).toHaveBeenCalled();
        });
    });

    it("sends Draft→Planned on an Awarded agreement without the modal for a superuser, matching the backend bypass", async () => {
        useGetAgreementByIdQueryMock.mockReturnValue({
            isSuccess: true,
            data: makeAgreement({ is_awarded: true }),
            error: null,
            isLoading: false
        });
        useGetVersionQueryMock.mockReturnValue({
            data: { version: "1.0.0", skip_cr_for_draft_planned: true, enable_modified_loe_edits: true },
            isSuccess: true
        });
        useIsUserSuperUserMock.mockReturnValue(true);

        const { result } = renderHook(() => useReviewAgreement(77));

        act(() => {
            result.current.handleActionChange(actionOptions.CHANGE_DRAFT_TO_PLANNED);
            result.current.handleSelectBLI(101);
        });

        await waitFor(() => {
            expect(result.current.selectedBudgetLines.map((item) => item.id)).toEqual([101]);
        });

        act(() => {
            result.current.handleSendToApproval();
        });

        // A superuser's edit bypasses modification tracking on the backend (existing_bypass in
        // budget_line_items.py), so the "will require a contract modification" confirmation --
        // which promises Award & Modifications tracking -- must not be shown to them.
        expect(result.current.showModal).toBe(false);
        await waitFor(() => {
            expect(updateBudgetLineItemMock).toHaveBeenCalled();
        });
    });

    it("sends Draft→Planned without the contract modification modal when the agreement is not Awarded", async () => {
        const { result } = renderHook(() => useReviewAgreement(77));

        act(() => {
            result.current.handleActionChange(actionOptions.CHANGE_DRAFT_TO_PLANNED);
            result.current.handleSelectBLI(101);
        });

        await waitFor(() => {
            expect(result.current.selectedBudgetLines.map((item) => item.id)).toEqual([101]);
        });

        act(() => {
            result.current.handleSendToApproval();
        });

        expect(result.current.showModal).toBe(false);
        await waitFor(() => {
            expect(updateBudgetLineItemMock).toHaveBeenCalled();
        });
    });

    it("opens the cancel modal and navigates on confirm", async () => {
        const { result } = renderHook(() => useReviewAgreement(77));

        act(() => {
            result.current.handleCancel();
        });

        expect(result.current.showModal).toBe(true);
        expect(result.current.modalProps.heading).toContain("cancel this status change");

        act(() => {
            result.current.modalProps.handleConfirm();
        });

        expect(navigateMock).toHaveBeenCalledWith("/agreements/77/budget-lines");
    });

    it("keeps the breadcrumb trail when cancelling back to the agreement", () => {
        const budgetLines = { label: "Budget Lines", to: "/budget-lines" };
        mockLocation = {
            pathname: "/agreements/review/77",
            state: buildTrailState("/agreements/review/77", [
                budgetLines,
                { label: "Agreement 77", to: "/agreements/77/budget-lines" }
            ])
        };
        const { result } = renderHook(() => useReviewAgreement(77));

        act(() => {
            result.current.handleCancel();
        });
        act(() => {
            result.current.modalProps.handleConfirm();
        });

        // Back on the agreement, the trail ends just before it: "Budget Lines > Agreement 77".
        expect(navigateMock).toHaveBeenCalledWith("/agreements/77/budget-lines", {
            state: buildTrailState("/agreements/77/budget-lines", [budgetLines])
        });
        mockLocation = { pathname: "/agreements/review/77", state: null };
    });
});
