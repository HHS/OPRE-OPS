import { configureStore } from "@reduxjs/toolkit";
import { act, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { vi } from "vitest";
import alertReducer, { setAlert } from "../../UI/Alert/alertSlice";
import DefaultLayout from "./DefaultLayout";

vi.mock("../../UI/Header", () => ({ default: () => <header>Header</header> }));

const setupLayout = () => {
    const store = configureStore({ reducer: { alert: alertReducer } });
    render(
        <Provider store={store}>
            <MemoryRouter>
                <DefaultLayout>
                    <button type="button">Save & Exit</button>
                </DefaultLayout>
            </MemoryRouter>
        </Provider>
    );
    return store;
};

const isBefore = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe("DefaultLayout", () => {
    it("puts a toast after the page, matching where it shows at the bottom of the window", () => {
        const store = setupLayout();
        act(() => {
            store.dispatch(
                setAlert({ type: "success", heading: "Saved", message: "Line added.", isToastMessage: true })
            );
        });

        const page = screen.getByRole("button", { name: "Save & Exit" });
        const close = screen.getByRole("button", { name: "Close notification" });
        expect(isBefore(page, close)).toBe(true);
    });

    it("reads a toast out through the layout's announcer", () => {
        const store = setupLayout();
        act(() => {
            store.dispatch(
                setAlert({ type: "success", heading: "Saved", message: "Line added.", isToastMessage: true })
            );
        });

        const spoken = screen.getAllByRole("alert").map((region) => region.textContent);
        expect(spoken).toContain("Saved. Line added.");
    });

    it("keeps a banner above the page", () => {
        const store = setupLayout();
        act(() => {
            store.dispatch(setAlert({ type: "success", heading: "Saved", message: "Agreement saved." }));
        });

        const page = screen.getByRole("button", { name: "Save & Exit" });
        expect(isBefore(screen.getByText("Agreement saved."), page)).toBe(true);
    });

    describe("a repeated banner", () => {
        const saveFailed = { type: "error", heading: "Error", message: "The agreement could not be saved." };

        afterEach(() => {
            vi.useRealTimers();
        });

        it("gets its own full six seconds instead of the first one's timer", () => {
            vi.useFakeTimers();
            const store = setupLayout();
            act(() => {
                store.dispatch(setAlert(saveFailed));
            });
            act(() => {
                vi.advanceTimersByTime(4000);
            });

            act(() => {
                store.dispatch(setAlert(saveFailed));
            });
            act(() => {
                vi.advanceTimersByTime(4000);
            });
            expect(screen.getByText("The agreement could not be saved.")).toBeInTheDocument();

            act(() => {
                vi.advanceTimersByTime(2000);
            });
            expect(screen.queryByText("The agreement could not be saved.")).not.toBeInTheDocument();
        });

        it("is a new live region, so a screen reader reads it again even when the text is the same", () => {
            const store = setupLayout();
            act(() => {
                store.dispatch(setAlert(saveFailed));
            });
            const first = screen.getByTestId("alert");

            act(() => {
                store.dispatch(setAlert(saveFailed));
            });
            const second = screen.getByTestId("alert");

            expect(second).not.toBe(first);
            expect(second).toHaveAttribute("role", "alert");
            expect(first).not.toBeInTheDocument();
        });
    });
});
