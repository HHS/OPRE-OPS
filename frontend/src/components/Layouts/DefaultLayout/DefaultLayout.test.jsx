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
});
