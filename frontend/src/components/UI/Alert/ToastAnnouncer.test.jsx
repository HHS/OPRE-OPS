import { configureStore as configureRealStore } from "@reduxjs/toolkit";
import { act, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import configureStore from "redux-mock-store";
import ToastAnnouncer from "./ToastAnnouncer";
import alertReducer, { setAlert } from "./alertSlice";

const mockStore = configureStore([]);

const renderWith = (alert) =>
    render(
        <Provider store={mockStore({ alert })}>
            <ToastAnnouncer />
        </Provider>
    );

describe("ToastAnnouncer", () => {
    it("is on the page, and empty, before any toast appears", () => {
        renderWith({ isActive: false, isToastMessage: false });

        expect(screen.getByRole("status")).toBeEmptyDOMElement();
        expect(screen.getByRole("alert")).toBeEmptyDOMElement();
    });

    it("announces a success toast politely, with its heading", () => {
        renderWith({
            isActive: true,
            isToastMessage: true,
            type: "success",
            heading: "Saved",
            message: "Budget line 1 was updated."
        });

        expect(screen.getByRole("status")).toHaveTextContent("Saved. Budget line 1 was updated.");
        expect(screen.getByRole("alert")).toBeEmptyDOMElement();
    });

    it("announces an error toast urgently", () => {
        renderWith({
            isActive: true,
            isToastMessage: true,
            type: "error",
            heading: "This services component can't be deleted",
            message: "It has Executing budget lines."
        });

        expect(screen.getByRole("alert")).toHaveTextContent(
            "This services component can't be deleted. It has Executing budget lines."
        );
        expect(screen.getByRole("status")).toBeEmptyDOMElement();
    });

    it("renders the message's markup like the visible toast, so no tags are read out", () => {
        renderWith({
            isActive: true,
            isToastMessage: true,
            type: "success",
            message: "<strong>Budget line 1</strong> was updated. Study &amp; Co"
        });

        expect(screen.getByRole("status")).toHaveTextContent("Budget line 1 was updated. Study & Co");
        expect(screen.getByRole("status")).not.toHaveTextContent("<strong>");
    });

    it("announces a toast again when the same message repeats", () => {
        const store = configureRealStore({ reducer: { alert: alertReducer } });
        const toast = { type: "success", message: "Budget line TBD was updated.", isToastMessage: true };
        render(
            <Provider store={store}>
                <ToastAnnouncer />
            </Provider>
        );

        act(() => {
            store.dispatch(setAlert(toast));
        });
        const first = screen.getByText("Budget line TBD was updated.");
        act(() => {
            store.dispatch(setAlert(toast));
        });

        // A new element, not the old one left in place, is what makes a screen reader read it again
        expect(screen.getByText("Budget line TBD was updated.")).not.toBe(first);
    });

    it("does not announce banners, which carry their own live role", () => {
        renderWith({ isActive: true, isToastMessage: false, type: "success", message: "Saved" });

        expect(screen.getByRole("status")).toBeEmptyDOMElement();
    });

    it("goes quiet once the toast is gone", () => {
        renderWith({ isActive: false, isToastMessage: true, type: "success", message: "Saved" });

        expect(screen.getByRole("status")).toBeEmptyDOMElement();
    });
});
