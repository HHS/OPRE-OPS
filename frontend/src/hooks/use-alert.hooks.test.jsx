import { configureStore } from "@reduxjs/toolkit";
import { act, renderHook } from "@testing-library/react";
import { Provider } from "react-redux";
import alertReducer from "../components/UI/Alert/alertSlice";
import useAlert from "./use-alert.hooks";

describe("useAlert", () => {
    it("keeps the same setAlert across renders, so effects that depend on it don't raise a toast twice", () => {
        const store = configureStore({ reducer: { alert: alertReducer } });
        const wrapper = ({ children }) => <Provider store={store}>{children}</Provider>;
        const { result, rerender } = renderHook(() => useAlert(), { wrapper });
        const first = result.current.setAlert;

        act(() => result.current.setAlert({ type: "success", message: "Saved", isToastMessage: true }));
        rerender();

        expect(result.current.setAlert).toBe(first);
        expect(store.getState().alert.id).toBe(1);
        expect(result.current.isAlertActive).toBe(true);
    });
});
