import { configureStore as configureRealStore } from "@reduxjs/toolkit";
import { act, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import configureStore from "redux-mock-store";
import ToastAnnouncer from "./ToastAnnouncer";
import alertReducer, { setAlert } from "./alertSlice";

const mockStore = configureStore([]);

/** @param {Record<string, unknown>} alert */
const renderWith = (alert) =>
    render(
        <Provider store={mockStore({ alert: { id: 1, ...alert } })}>
            <ToastAnnouncer />
        </Provider>
    );

// What a screen reader would hear from all the announcer's regions.
const spoken = () =>
    screen
        .getAllByRole("alert")
        .map((region) => region.textContent)
        .join("");

describe("ToastAnnouncer", () => {
    it("is on the page, and empty, before any toast appears", () => {
        renderWith({ isActive: false, isToastMessage: false });

        expect(screen.getAllByRole("alert")).toHaveLength(2);
        expect(spoken()).toBe("");
    });

    it("announces a success toast with its heading, assertively, so VoiceOver doesn't drop it while describing the button just pressed", () => {
        renderWith({
            isActive: true,
            isToastMessage: true,
            type: "success",
            heading: "Saved",
            message: "Budget line 1 was updated."
        });

        expect(spoken()).toBe("Saved. Budget line 1 was updated.");
        expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    it("announces an error toast", () => {
        renderWith({
            isActive: true,
            isToastMessage: true,
            type: "error",
            heading: "This services component can't be deleted",
            message: "It has Executing budget lines."
        });

        expect(spoken()).toBe("This services component can't be deleted. It has Executing budget lines.");
    });

    it("renders the message's markup like the visible toast, so no tags are read out", () => {
        renderWith({
            isActive: true,
            isToastMessage: true,
            type: "success",
            message: "<strong>Budget line 1</strong> was updated. Study &amp; Co"
        });

        expect(spoken()).toBe("Budget line 1 was updated. Study & Co");
    });

    it("speaks the screen reader message instead of the visible one, which may not suit listening", () => {
        renderWith({
            isActive: true,
            isToastMessage: true,
            type: "success",
            heading: "Saved",
            message: "Budget line TBD was updated.",
            screenReaderMessage: "Budget line created. There are now 6 budget lines."
        });

        expect(spoken()).toBe("Budget line created. There are now 6 budget lines.");
    });

    it("reads the screen reader message as plain text, so user-entered values can't inject markup", () => {
        renderWith({
            isActive: true,
            isToastMessage: true,
            type: "success",
            message: "Saved",
            screenReaderMessage: "Created <b>Study & Co</b>."
        });

        expect(spoken()).toBe("Created <b>Study & Co</b>.");
    });

    it("carries a screen reader message through setAlert, and drops it when the alert is replaced", () => {
        const store = configureRealStore({ reducer: { alert: alertReducer } });
        render(
            <Provider store={store}>
                <ToastAnnouncer />
            </Provider>
        );

        act(() => {
            store.dispatch(
                setAlert({
                    type: "success",
                    message: "Visible text.",
                    isToastMessage: true,
                    screenReaderMessage: "Spoken text."
                })
            );
        });
        expect(spoken()).toBe("Spoken text.");

        act(() => {
            store.dispatch(setAlert({ type: "success", message: "Visible text.", isToastMessage: true }));
        });
        expect(spoken()).toBe("Visible text.");
    });

    it("puts a repeated message in the other region, because VoiceOver skips a repeat in the same one", () => {
        const store = configureRealStore({ reducer: { alert: alertReducer } });
        const toast = { type: "success", message: "Budget line TBD was updated.", isToastMessage: true };
        render(
            <Provider store={store}>
                <ToastAnnouncer />
            </Provider>
        );
        const regions = screen.getAllByRole("alert");

        act(() => {
            store.dispatch(setAlert(toast));
        });
        const first = regions.findIndex((region) => region.textContent === "Budget line TBD was updated.");
        act(() => {
            store.dispatch(setAlert(toast));
        });

        expect(regions).toHaveLength(2);
        expect(regions[1 - first]).toHaveTextContent("Budget line TBD was updated.");
        expect(regions[first]).toBeEmptyDOMElement();
    });

    it("does not announce banners, which carry their own live role", () => {
        renderWith({ isActive: true, isToastMessage: false, type: "success", message: "Saved" });

        expect(spoken()).toBe("");
    });

    it("goes quiet once the toast is gone", () => {
        renderWith({ isActive: false, isToastMessage: true, type: "success", message: "Saved" });

        expect(spoken()).toBe("");
    });
});
