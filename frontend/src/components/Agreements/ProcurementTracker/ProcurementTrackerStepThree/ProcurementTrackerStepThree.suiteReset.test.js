import { renderHook, act } from "@testing-library/react";
import { vi, expect, describe, it, beforeEach } from "vitest";
import useProcurementTrackerStepThree from "./ProcurementTrackerStepThree.hooks";
import { useUpdateProcurementTrackerStepMutation } from "../../../../api/opsAPI";
import useAlert from "../../../../hooks/use-alert.hooks";

// Uses the real vest suite: it is shared module state, which is what this test is about.
vi.mock("../../../../hooks/user.hooks", () => ({ default: vi.fn(() => "") }));
vi.mock("../../../../api/opsAPI", () => ({ useUpdateProcurementTrackerStepMutation: vi.fn() }));
vi.mock("../../../../hooks/use-alert.hooks", () => ({ default: vi.fn() }));

describe("useProcurementTrackerStepThree validation state", () => {
    beforeEach(() => {
        useUpdateProcurementTrackerStepMutation.mockReturnValue([vi.fn(), { isLoading: false }]);
        useAlert.mockReturnValue({ setAlert: vi.fn() });
    });

    it("doesn't carry a solicitation date error into the next step 3 it renders", () => {
        const { result, rerender, unmount } = renderHook(() => useProcurementTrackerStepThree({ id: 1 }, vi.fn()));
        act(() => result.current.runValidate("solicitationPeriodStartDate", "1/5/2025"));
        rerender();
        expect(result.current.validatorRes.hasErrors()).toBe(true);

        unmount();

        const { result: nextResult } = renderHook(() => useProcurementTrackerStepThree({ id: 2 }, vi.fn()));
        expect(nextResult.current.validatorRes.hasErrors()).toBe(false);
    });
});
