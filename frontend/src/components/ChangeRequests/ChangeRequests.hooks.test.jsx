import { configureStore } from "@reduxjs/toolkit";
import { act, render, renderHook, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import alertReducer from "../UI/Alert/alertSlice";
import Alert from "../UI/Alert/Alert";
import { CHANGE_REQUEST_ACTION, CHANGE_REQUEST_TYPES } from "./ChangeRequests.constants";
import useChangeRequest from "./ChangeRequests.hooks";

const reviewCRMock = vi.fn();

vi.mock("../../api/opsAPI", () => ({
    useUpdateChangeRequestMutation: () => [reviewCRMock]
}));

const AGREEMENT_NAME = "Study <b>pilot</b> & Co";
const ESCAPED_AGREEMENT_NAME = "Study &lt;b&gt;pilot&lt;/b&gt; &amp; Co";
// A fragment as the review cards build it: bullets and a deliberate <br>, with its own value already escaped.
const CHANGE_MSG = "\u2022 BL 1<br>\u2022 CAN: A &amp; B to C";

const setup = () => {
    const store = configureStore({ reducer: { alert: alertReducer } });
    const wrapper = ({ children }) => (
        <Provider store={store}>
            <MemoryRouter>{children}</MemoryRouter>
        </Provider>
    );
    const { result } = renderHook(() => useChangeRequest(), { wrapper });
    return { store, result };
};

const confirmReview = async (result, action, reviewData) => {
    act(() => {
        result.current.handleReviewChangeRequest(1, action, "", reviewData);
    });
    await act(async () => {
        result.current.modalProps.handleConfirm();
        await Promise.resolve();
        await Promise.resolve();
    });
};

describe("useChangeRequest alert messages", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        reviewCRMock.mockReturnValue({ unwrap: () => Promise.resolve({ ok: true }) });
    });

    it.each([
        ["budget approve", CHANGE_REQUEST_ACTION.APPROVE, CHANGE_REQUEST_TYPES.BUDGET, "", "updated", "Approved"],
        ["budget decline", CHANGE_REQUEST_ACTION.REJECT, CHANGE_REQUEST_TYPES.BUDGET, "", "declined", "Declined"],
        [
            "planned approve",
            CHANGE_REQUEST_ACTION.APPROVE,
            CHANGE_REQUEST_TYPES.STATUS,
            "Planned",
            "updated",
            "Approved"
        ],
        [
            "planned decline",
            CHANGE_REQUEST_ACTION.REJECT,
            CHANGE_REQUEST_TYPES.STATUS,
            "Planned",
            "declined",
            "Declined"
        ],
        [
            "executing approve",
            CHANGE_REQUEST_ACTION.APPROVE,
            CHANGE_REQUEST_TYPES.STATUS,
            "Executing",
            "updated",
            "Approved"
        ],
        [
            "executing decline",
            CHANGE_REQUEST_ACTION.REJECT,
            CHANGE_REQUEST_TYPES.STATUS,
            "Executing",
            "declined",
            "Declined"
        ]
    ])(
        "escapes agreement name and keeps the strong heading: %s",
        async (_name, action, type, bliToStatus, verb, label) => {
            const { store, result } = setup();

            await confirmReview(result, action, {
                agreementName: AGREEMENT_NAME,
                type,
                bliToStatus,
                changeMsg: CHANGE_MSG
            });

            const { message } = store.getState().alert;
            expect(message).toContain(`have been ${verb} on the ${ESCAPED_AGREEMENT_NAME} agreement.`);
            expect(message).toContain(`<strong>Changes ${label}:</strong>`);
            expect(message).toContain(CHANGE_MSG);
            expect(message).not.toContain("&amp;amp;");
        }
    );

    it("shows the agreement name as plain text, not markup, when the message renders through the real Alert", async () => {
        const { store, result } = setup();

        await confirmReview(result, CHANGE_REQUEST_ACTION.APPROVE, {
            agreementName: AGREEMENT_NAME,
            type: CHANGE_REQUEST_TYPES.BUDGET,
            bliToStatus: "",
            changeMsg: CHANGE_MSG
        });

        render(
            <Provider store={store}>
                <MemoryRouter>
                    <Alert />
                </MemoryRouter>
            </Provider>
        );

        const alert = screen.getByRole("status");
        expect(alert).toHaveTextContent("on the Study <b>pilot</b> & Co agreement.");
        expect(screen.queryByText("pilot", { selector: "b" })).not.toBeInTheDocument();
        expect(alert).toHaveTextContent("CAN: A & B to C");
    });
});
