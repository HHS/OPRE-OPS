import { renderHook } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { describe, expect, it } from "vitest";
import alertReducer, { setAlert } from "./alertSlice";
import useClearToastOnUnmount from "./useClearToastOnUnmount";

const renderWithAlert = (alert) => {
    const store = configureStore({ reducer: { alert: alertReducer } });
    const { unmount } = renderHook(() => useClearToastOnUnmount(), {
        wrapper: ({ children }) => <Provider store={store}>{children}</Provider>
    });
    store.dispatch(setAlert(alert));
    return { store, unmount };
};

describe("useClearToastOnUnmount", () => {
    it("clears a toast raised while mounted when the component goes away", () => {
        const { store, unmount } = renderWithAlert({
            type: "success",
            message: "Budget line TBD was updated.",
            isToastMessage: true
        });

        unmount();

        expect(store.getState().alert.isActive).toBe(false);
    });

    it("leaves a banner in place, such as the success message after Save & Exit", () => {
        const { store, unmount } = renderWithAlert({
            type: "success",
            heading: "Agreement updated",
            message: "Your changes were saved."
        });

        unmount();

        expect(store.getState().alert).toEqual(
            expect.objectContaining({ isActive: true, heading: "Agreement updated" })
        );
    });
});
