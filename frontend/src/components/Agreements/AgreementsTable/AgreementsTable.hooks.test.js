import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useHandleDeleteAgreement } from "./AgreementsTable.hooks";

const setAlertMock = vi.fn();
const deleteAgreementMock = vi.fn();

vi.mock("react-router-dom", () => ({
    useNavigate: () => vi.fn()
}));

vi.mock("../../../api/opsAPI", () => ({
    useDeleteAgreementMutation: () => [deleteAgreementMock]
}));

vi.mock("../../../hooks/use-alert.hooks", () => ({
    __esModule: true,
    default: () => ({ setAlert: setAlertMock })
}));

describe("useHandleDeleteAgreement", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        deleteAgreementMock.mockReturnValue({ unwrap: () => Promise.resolve({}) });
    });

    it("escapes the agreement name in the deleted alert", async () => {
        const { result } = renderHook(() => useHandleDeleteAgreement());

        act(() => {
            result.current.handleDeleteAgreement(7, "Study <b>pilot</b> & Co");
        });
        await act(async () => {
            await result.current.modalProps.handleConfirm();
        });

        expect(deleteAgreementMock).toHaveBeenCalledWith(7);
        expect(setAlertMock).toHaveBeenCalledWith(
            expect.objectContaining({
                message: "The agreement Study &lt;b&gt;pilot&lt;/b&gt; &amp; Co has been successfully deleted."
            })
        );
    });
});
