import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    useGetAgreementContractModificationEditsByIdQuery,
    useGetAgreementContractModificationsByIdQuery
} from "../../../api/opsAPI";
import ContractModificationEdits from "./ContractModificationEdits";

const mockNavigate = vi.fn();

vi.mock("../../../api/opsAPI", () => ({
    useGetAgreementContractModificationEditsByIdQuery: vi.fn(),
    useGetAgreementContractModificationsByIdQuery: vi.fn()
}));

vi.mock("react-router-dom", () => ({
    useNavigate: () => mockNavigate
}));

let mockCanEditByRole = true;
vi.mock("../../../hooks/user.hooks", () => ({
    useCanEditByRole: () => mockCanEditByRole,
    useGetUserDisplayNameFromId: (id) => (id ? `Requester-${id}` : "")
}));

vi.mock("../../../hooks/lookup.hooks", () => ({
    useGetNameForCanId: (id) => (id ? `CAN-${id}` : "unknown")
}));

const AMOUNT_EDIT = {
    id: 1,
    agreement_id: 42,
    modification_type: "MODIFIED_LOE",
    budget_line_item_id: 123458,
    field: "amount",
    old_value: 600000.0,
    new_value: 500000.0,
    requested_by: { id: 521, full_name: "First Last Name" },
    requested_on: "2024-12-01T14:03:00",
    change_request_id: 512,
    agreement_mod_id: null
};

const mockQuery = (result) =>
    useGetAgreementContractModificationEditsByIdQuery.mockReturnValue({
        data: undefined,
        isLoading: false,
        isError: false,
        ...result
    });

const getCards = () => screen.queryAllByRole("listitem");

/** True for a DisabledButtonWithTooltip: a disabled button inside a focusable, aria-disabled wrapper. */
const isDisabledWithReachableTooltip = (name) => {
    const matches = screen.getAllByRole("button", { name });
    const button = matches.find((el) => el.tagName === "BUTTON");
    const wrapper = matches.find((el) => el.tagName === "DIV");
    return (
        Boolean(button?.disabled) &&
        wrapper?.getAttribute("tabindex") === "0" &&
        wrapper?.getAttribute("aria-disabled") === "true"
    );
};

// Card definitions, in order: Requested by, Modification Type, BL ID, Change To, From, To.
const cardValues = (card) =>
    within(card)
        .getAllByRole("definition")
        .map((dd) => dd.textContent);

const mockRequests = (requests, isSuccess = true) =>
    useGetAgreementContractModificationsByIdQuery.mockReturnValue({ data: requests, isSuccess });

describe("ContractModificationEdits", () => {
    beforeEach(() => {
        useGetAgreementContractModificationEditsByIdQuery.mockReset();
        mockRequests([]);
        mockCanEditByRole = true;
    });

    afterEach(() => {
        vi.clearAllMocks();
    });

    it("renders the section heading, intro, and list label", () => {
        mockQuery({ data: [AMOUNT_EDIT] });

        render(
            <ContractModificationEdits
                agreementId={42}
                isAgreementEditable={true}
            />
        );

        expect(screen.getByRole("heading", { name: "Contract Modifications" })).toBeInTheDocument();
        expect(screen.getByText(/displayed below as a reference/i)).toBeInTheDocument();
        expect(screen.getByRole("heading", { name: "Edits That Require a Contract Modification" })).toBeInTheDocument();
        expect(useGetAgreementContractModificationEditsByIdQuery).toHaveBeenCalledWith(42, expect.anything());
    });

    it("starts a modification from the Start modification button", async () => {
        mockQuery({ data: [AMOUNT_EDIT] });

        render(
            <ContractModificationEdits
                agreementId={42}
                isAgreementEditable={true}
            />
        );
        await userEvent.click(screen.getByRole("button", { name: "Start modification" }));

        expect(mockNavigate).toHaveBeenCalledWith("/agreements/42/start-modification");
    });

    it.each([
        ["isn't on the agreement's team", { isAgreementEditable: false }],
        ["has a read-only role", { isAgreementEditable: true, readOnly: true }]
    ])("disables Start modification when the user %s", (_label, { isAgreementEditable, readOnly }) => {
        mockQuery({ data: [AMOUNT_EDIT] });
        mockCanEditByRole = !readOnly;

        render(
            <ContractModificationEdits
                agreementId={42}
                isAgreementEditable={isAgreementEditable}
            />
        );

        expect(isDisabledWithReachableTooltip("Start modification")).toBe(true);
    });

    it("disables Start modification and marks edits In Review while a modification is in review", () => {
        mockQuery({ data: [{ ...AMOUNT_EDIT, in_review: true }] });
        mockRequests([{ id: 9, status: "IN_REVIEW" }]);

        render(
            <ContractModificationEdits
                agreementId={42}
                isAgreementEditable={true}
            />
        );

        expect(isDisabledWithReachableTooltip("Start modification")).toBe(true);
        expect(within(getCards()[0]).getByText("In Review")).toBeInTheDocument();
    });

    it("disables Start modification while the agreement's current procurement can't take a new one (OPS-6513)", () => {
        mockQuery({ data: [AMOUNT_EDIT] });
        mockRequests([{ id: 9, status: "APPROVED" }]);

        render(
            <ContractModificationEdits
                agreementId={42}
                isAgreementEditable={true}
                isActiveContractModLocked={true}
            />
        );

        expect(isDisabledWithReachableTooltip("Start modification")).toBe(true);
        expect(
            screen.getByText(/current Procurement Tracker is complete and its award is approved/, { exact: false })
        ).toBeInTheDocument();
    });

    it("shows neither the In Review warning nor the review card here -- both live at the agreement level now (#6546)", () => {
        mockQuery({ data: [{ ...AMOUNT_EDIT, in_review: true }] });
        mockRequests([
            { id: 9, status: "IN_REVIEW", can_review: true, requestor_notes: null, edits: [], budget_line_item_ids: [] }
        ]);

        render(
            <ContractModificationEdits
                agreementId={42}
                isAgreementEditable={true}
            />
        );

        expect(screen.queryByRole("heading", { name: "Contract Modification Pending Your Review" })).toBeNull();
        expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
        expect(screen.queryByRole("heading", { name: "Contract Modification In Review" })).toBeNull();
    });

    it("renders a card for an amount edit", () => {
        mockQuery({ data: [AMOUNT_EDIT] });

        render(
            <ContractModificationEdits
                agreementId={42}
                isAgreementEditable={true}
            />
        );

        const [card] = getCards();
        expect(within(card).getByText("December 1, 2024")).toBeInTheDocument();
        expect(cardValues(card)).toEqual([
            "First Last Name",
            "Modified Level of Effort",
            "123458",
            "Amount",
            "$600,000.00",
            "$500,000.00"
        ]);
    });

    it("renders a de-obligation as a generic BL ID/Change To/From/To card, from original to net (OPS-6489, per Figma)", () => {
        mockQuery({
            data: [
                {
                    ...AMOUNT_EDIT,
                    modification_type: "DE_OBLIGATION",
                    field: "requested_de_obligation_amount",
                    old_value: 500000.0,
                    new_value: 100000.0
                }
            ]
        });

        render(
            <ContractModificationEdits
                agreementId={42}
                isAgreementEditable={true}
            />
        );

        const [card] = getCards();
        expect(cardValues(card)).toEqual([
            "First Last Name",
            "De-obligation",
            "123458",
            "Amount",
            "$500,000.00",
            "$400,000.00"
        ]);
    });

    it("renders one card per edit, including CAN and delete edits", () => {
        mockQuery({
            data: [
                AMOUNT_EDIT,
                { ...AMOUNT_EDIT, id: 2, field: "can_id", old_value: 500, new_value: 501 },
                { ...AMOUNT_EDIT, id: 3, field: "delete", old_value: 600000.0, new_value: "Deleted" }
            ]
        });

        render(
            <ContractModificationEdits
                agreementId={42}
                isAgreementEditable={true}
            />
        );

        const cards = getCards();
        expect(cards).toHaveLength(3);
        const [, canCard, deleteCard] = cards;
        expect(cardValues(canCard).slice(3)).toEqual(["CAN", "CAN-500", "CAN-501"]);
        expect(cardValues(deleteCard).slice(3)).toEqual(["Deleted", "$600,000.00", "Deleted"]);
    });

    it("renders a Services Component addition with the SC and no From/To (OPS-6440)", () => {
        const scEdit = { ...AMOUNT_EDIT, budget_line_item_id: null, services_component_id: 31 };
        mockQuery({
            data: [{ ...scEdit, id: 5, field: "services_component_create", old_value: null, new_value: "OSC3" }]
        });

        render(<ContractModificationEdits agreementId={42} />);

        const [addCard] = getCards();
        expect(cardValues(addCard)).toEqual(["First Last Name", "Modified Level of Effort", "OSC3", "Add SC"]);
        expect(within(addCard).getByText("SC")).toBeInTheDocument();
        expect(within(addCard).queryByText("BL ID")).not.toBeInTheDocument();
        expect(within(addCard).queryByText("From")).not.toBeInTheDocument();
    });

    it("renders a COR change as an Admin Change with the From and To names and no BL ID (OPS-3153)", () => {
        mockQuery({
            data: [
                {
                    ...AMOUNT_EDIT,
                    id: 6,
                    modification_type: "ADMIN_CHANGE",
                    budget_line_item_id: null,
                    change_request_id: null,
                    field: "project_officer_id",
                    old_value: 503,
                    new_value: 512,
                    old_display_name: "Sheila Celentano",
                    new_display_name: "Chris Fortunato"
                }
            ]
        });

        render(<ContractModificationEdits agreementId={42} />);

        const [corCard] = getCards();
        expect(cardValues(corCard)).toEqual([
            "First Last Name",
            "Admin Change",
            "COR",
            "Sheila Celentano",
            "Chris Fortunato"
        ]);
        expect(within(corCard).queryByText("BL ID")).not.toBeInTheDocument();
        expect(within(corCard).getByText("Change To")).toBeInTheDocument();
    });

    it("keeps a COR change listed and offers Start modification again after a decline (OPS-6673)", () => {
        mockQuery({
            data: [
                {
                    ...AMOUNT_EDIT,
                    id: 6,
                    modification_type: "ADMIN_CHANGE",
                    budget_line_item_id: null,
                    change_request_id: null,
                    field: "project_officer_id",
                    old_value: 503,
                    new_value: 512,
                    old_display_name: "Sheila Celentano",
                    new_display_name: "Chris Fortunato",
                    in_review: false
                }
            ]
        });
        mockRequests([{ id: 9, status: "DECLINED", can_review: false, budget_line_items: [], edits: [{ id: 6 }] }]);

        render(
            <ContractModificationEdits
                agreementId={42}
                isAgreementEditable={true}
            />
        );

        const [corCard] = getCards();
        expect(cardValues(corCard)).toEqual([
            "First Last Name",
            "Admin Change",
            "COR",
            "Sheila Celentano",
            "Chris Fortunato"
        ]);
        expect(screen.queryByText("In Review")).not.toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Start modification" })).toBeEnabled();
    });

    it("renders a direct-apply status edit with the colored BLI status tag, not plain text", () => {
        mockQuery({
            data: [{ ...AMOUNT_EDIT, id: 7, field: "status", old_value: "DRAFT", new_value: "PLANNED" }]
        });

        render(<ContractModificationEdits agreementId={42} />);

        const [card] = getCards();
        const [fromTag, toTag] = within(card).getAllByText(/^(Draft|Planned)$/);
        expect(fromTag).toHaveClass("bg-brand-data-viz-bl-by-status-1");
        expect(toTag).toHaveClass("bg-brand-data-viz-bl-by-status-2");
    });

    it("marks a Services Component addition In Review while its modification is in review", () => {
        const scEdit = { ...AMOUNT_EDIT, budget_line_item_id: null, services_component_id: 31 };
        mockQuery({
            data: [
                {
                    ...scEdit,
                    id: 5,
                    field: "services_component_create",
                    old_value: null,
                    new_value: "OSC3",
                    in_review: true
                }
            ]
        });

        render(<ContractModificationEdits agreementId={42} />);

        expect(within(getCards()[0]).getByText("In Review")).toBeInTheDocument();
    });

    const BUDGET_LINE_SUMMARY = {
        id: 123459,
        line_description: "Research support",
        amount: "250000.00",
        fiscal_year: 2044,
        can_display_name: "G994426"
    };

    it("renders an execute card for an in-review request's budget line, with the submitter and Planned->Executing (OPS-1008)", () => {
        mockQuery({ data: [] });
        mockRequests([
            {
                id: 9,
                status: "IN_REVIEW",
                can_review: false,
                created_by: 520,
                created_on: "2026-11-24T10:00:00",
                budget_line_items: [BUDGET_LINE_SUMMARY]
            }
        ]);
        mockCanEditByRole = false;

        render(
            <ContractModificationEdits
                agreementId={42}
                isAgreementEditable={false}
            />
        );

        expect(screen.getByRole("heading", { name: "Edits That Require a Contract Modification" })).toBeInTheDocument();
        const [card] = getCards();
        expect(cardValues(card)).toEqual([
            "Requester-520",
            "123459",
            "$250,000.00",
            "Status",
            "Planned",
            "Executing",
            "In Review"
        ]);
    });

    it("doesn't render an execute card when the in-review request has no budget lines", () => {
        mockQuery({ data: [] });
        mockRequests([{ id: 9, status: "IN_REVIEW", can_review: false, budget_line_items: [] }]);

        render(
            <ContractModificationEdits
                agreementId={42}
                isAgreementEditable={true}
            />
        );

        expect(screen.queryByRole("heading", { name: "Edits That Require a Contract Modification" })).toBeNull();
        expect(getCards()).toHaveLength(0);
    });

    it("doesn't render an execute card when no request is in review", () => {
        mockQuery({ data: [] });
        mockRequests([{ id: 9, status: "APPROVED", can_review: false, budget_line_items: [BUDGET_LINE_SUMMARY] }]);

        render(
            <ContractModificationEdits
                agreementId={42}
                isAgreementEditable={true}
            />
        );

        expect(screen.queryByRole("heading", { name: "Edits That Require a Contract Modification" })).toBeNull();
        expect(getCards()).toHaveLength(0);
    });

    it("still offers Start modification when there are no edits, to execute Planned budget lines as-is", () => {
        mockQuery({ data: [] });

        render(
            <ContractModificationEdits
                agreementId={42}
                isAgreementEditable={true}
            />
        );

        expect(screen.queryByRole("heading", { name: "Edits That Require a Contract Modification" })).toBeNull();
        expect(screen.getByRole("button", { name: "Start modification" })).toBeEnabled();
    });

    it("renders nothing while loading", () => {
        mockQuery({ isLoading: true });

        const { container } = render(
            <ContractModificationEdits
                agreementId={42}
                isAgreementEditable={true}
            />
        );

        expect(container).toBeEmptyDOMElement();
    });

    it("renders an error state", () => {
        mockQuery({ isError: true });

        render(
            <ContractModificationEdits
                agreementId={42}
                isAgreementEditable={true}
            />
        );

        expect(screen.getByText(/error loading edits/i)).toBeInTheDocument();
    });
});
