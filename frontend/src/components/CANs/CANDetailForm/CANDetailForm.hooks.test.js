import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import useCanDetailForm from "./CANDetailForm.hooks";

const setAlertMock = vi.fn();
const updateCanMock = vi.fn();

vi.mock("../../../api/opsAPI", () => ({
    useUpdateCanMutation: () => [updateCanMock]
}));

vi.mock("../../../hooks/use-alert.hooks", () => ({
    __esModule: true,
    default: () => ({ setAlert: setAlertMock })
}));

vi.mock("../../../hooks/useNavigationBlocker.hooks", () => ({
    default: () => ({
        showBlockerModal: false,
        setShowBlockerModal: vi.fn(),
        blockerModalProps: {},
        setIsCancelling: vi.fn()
    })
}));

vi.mock("../../../helpers/scrollToTop.helper", () => ({
    scrollToTop: vi.fn()
}));

describe("useCanDetailForm", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        updateCanMock.mockReturnValue({ unwrap: () => Promise.resolve({ ok: true }) });
    });

    it("escapes the can number in the updated alert", async () => {
        const { result } = renderHook(() =>
            useCanDetailForm(1, "CAN <b>1</b> & 2", "Nickname", "Description", 2, vi.fn())
        );

        await act(async () => {
            await result.current.handleSubmit({ preventDefault: vi.fn() });
        });

        expect(setAlertMock).toHaveBeenCalledWith({
            type: "success",
            heading: "CAN Updated",
            message: "The CAN CAN &lt;b&gt;1&lt;/b&gt; &amp; 2 has been successfully updated."
        });
    });
});
