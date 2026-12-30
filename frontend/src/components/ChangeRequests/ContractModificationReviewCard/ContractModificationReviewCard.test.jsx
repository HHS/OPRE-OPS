import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import ContractModificationReviewCard from "./ContractModificationReviewCard";

vi.mock("../../../hooks/lookup.hooks", () => ({
    useGetAgreementName: () => "Agreement Name B"
}));

vi.mock("../../../hooks/user.hooks", () => ({
    default: () => "Sheila Celentano"
}));

const baseRequest = {
    id: 9,
    agreement_id: 42,
    created_by: 503,
    created_on: "2026-11-17",
    edits: [{ id: 1, modification_type: "MODIFIED_LOE" }],
    budget_line_items: []
};

const renderCard = (request = {}) => {
    const router = createMemoryRouter(
        [{ path: "/", element: <ContractModificationReviewCard request={{ ...baseRequest, ...request }} /> }],
        { initialEntries: ["/"] }
    );
    return render(<RouterProvider router={router} />);
};

describe("ContractModificationReviewCard", () => {
    afterEach(() => {
        vi.clearAllMocks();
    });

    it("renders Agreement, Requested by, and the request date", () => {
        renderCard();

        expect(screen.getByText("Contract Modification")).toBeInTheDocument();
        expect(screen.getByText("Agreement Name B")).toBeInTheDocument();
        expect(screen.getByText("Sheila Celentano")).toBeInTheDocument();
    });

    it.each([
        [[{ modification_type: "MODIFIED_LOE" }], ["Modified Level of Effort"]],
        [[{ modification_type: "AGREEMENT_POP" }], ["Agreement PoP"]],
        [[{ modification_type: "ADMIN_CHANGE" }], ["Admin Change"]],
        [[{ modification_type: "DE_OBLIGATION" }], ["De-obligation"]],
        [[], ["As-Is"]]
    ])("renders a tag for each modification type present in the edits (%j -> %j)", (edits, expectedLabels) => {
        renderCard({ edits });

        for (const label of expectedLabels) {
            expect(screen.getByText(label)).toBeInTheDocument();
        }
    });

    it("groups a request mixing multiple edit types into one card, with one tag per type, in a fixed order", () => {
        renderCard({
            edits: [
                { id: 1, modification_type: "DE_OBLIGATION" },
                { id: 2, modification_type: "MODIFIED_LOE" },
                { id: 3, modification_type: "ADMIN_CHANGE" },
                { id: 4, modification_type: "AGREEMENT_POP" }
            ]
        });

        const tags = screen.getAllByText(/Modified Level of Effort|Agreement PoP|Admin Change|De-obligation/);
        expect(tags.map((tag) => tag.textContent)).toEqual([
            "Modified Level of Effort",
            "Agreement PoP",
            "Admin Change",
            "De-obligation"
        ]);
    });

    it("has a 'Review agreement' link instead of quick approve/decline icons (OPS-6489)", () => {
        renderCard();

        expect(screen.getByRole("button", { name: /review agreement agreement name b/i })).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Decline" })).not.toBeInTheDocument();
    });

    it("navigates to the Modification Approval page for this agreement when clicked", async () => {
        const router = createMemoryRouter(
            [
                { path: "/", element: <ContractModificationReviewCard request={baseRequest} /> },
                {
                    path: "/agreements/:id/review-modification",
                    element: <div data-testid="mod-approval-page">Modification Approval</div>
                }
            ],
            { initialEntries: ["/"] }
        );
        render(<RouterProvider router={router} />);

        await userEvent.click(screen.getByRole("button", { name: /review agreement/i }));

        expect(await screen.findByTestId("mod-approval-page")).toBeInTheDocument();
    });
});
