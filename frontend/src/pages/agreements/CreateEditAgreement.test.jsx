import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CreateEditAgreement } from "./CreateEditAgreement";

const setAlertMock = vi.fn();
const useEditAgreementMock = vi.fn();

vi.mock("../../hooks/use-alert.hooks", () => ({
    __esModule: true,
    default: () => ({ setAlert: setAlertMock })
}));

vi.mock("../../components/Agreements/AgreementEditor/AgreementEditorContext.hooks", () => ({
    useEditAgreement: () => useEditAgreementMock()
}));

vi.mock("./CreateAgreementFlow", () => ({
    __esModule: true,
    default: ({ children }) => <div>{children}</div>
}));

vi.mock("./StepSelectProject", () => ({
    __esModule: true,
    default: () => null
}));

vi.mock("./StepCreateAgreement", () => ({
    __esModule: true,
    default: () => null
}));

vi.mock("../../components/BudgetLineItems/CreateBLIsAndSCs", () => ({
    __esModule: true,
    default: ({ continueOverRide }) => <button onClick={continueOverRide}>Create Agreement</button>
}));

describe("CreateEditAgreement", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("escapes the agreement name in the created alert", () => {
        useEditAgreementMock.mockReturnValue({
            selected_project: {},
            selected_procurement_shop: {},
            agreement: { id: 5, name: "Study <b>pilot</b> & Co" }
        });
        render(
            <MemoryRouter>
                <CreateEditAgreement budgetLines={[]} />
            </MemoryRouter>
        );

        fireEvent.click(screen.getByRole("button", { name: "Create Agreement" }));

        expect(setAlertMock).toHaveBeenCalledWith(
            expect.objectContaining({
                message: "The agreement Study &lt;b&gt;pilot&lt;/b&gt; &amp; Co has been successfully created."
            })
        );
    });
});
