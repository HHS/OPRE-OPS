import { configureStore } from "@reduxjs/toolkit";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider, useSelector } from "react-redux";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import Alert from "./Alert";
import ToastClearer from "./ToastClearer";
import alertReducer, { setAlert } from "./alertSlice";

const Page = () => {
    const isActive = useSelector((state) => state.alert.isActive);
    return (
        <>
            <ToastClearer />
            <main
                id="main-content"
                tabIndex={-1}
            >
                {isActive && <Alert />}
                <button type="button">Add budget line</button>
                <button type="button">Save</button>
                <Link to="/other">Other page</Link>
            </main>
        </>
    );
};

const setupPage = () => {
    const store = configureStore({ reducer: { alert: alertReducer } });
    render(
        <Provider store={store}>
            <MemoryRouter initialEntries={["/start"]}>
                <Routes>
                    <Route
                        path="*"
                        element={<Page />}
                    />
                </Routes>
            </MemoryRouter>
        </Provider>
    );
    return store;
};

const showToast = (store, overrides = {}) =>
    act(() => {
        store.dispatch(
            setAlert({
                type: "success",
                message: "Budget line 1 was updated.",
                isCloseable: false,
                isToastMessage: true,
                ...overrides
            })
        );
    });

const showBanner = (store, overrides = {}) =>
    showToast(store, { isToastMessage: false, isCloseable: true, ...overrides });

describe("Alert as a toast", () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it("has a real close button with an accessible name, even when the caller says isCloseable: false", () => {
        const store = setupPage();
        showToast(store);

        const button = screen.getByRole("button", { name: "Close notification" });
        expect(button.tagName).toBe("BUTTON");
        expect(button).toHaveAttribute("data-cy", "close-alert");
    });

    it("stays on screen until it is closed", () => {
        vi.useFakeTimers();
        const store = setupPage();
        showToast(store);

        act(() => {
            vi.advanceTimersByTime(60_000);
        });

        expect(screen.getByText("Budget line 1 was updated.")).toBeInTheDocument();
    });

    it("is not a live region itself, so a screen reader does not read it twice", () => {
        const store = setupPage();
        showToast(store);

        expect(screen.queryByRole("status")).not.toBeInTheDocument();
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("is a landmark named Notifications, so screen reader users can jump to it", () => {
        const store = setupPage();
        showToast(store);

        expect(screen.getByRole("region", { name: "Notifications" })).toHaveTextContent("Budget line 1 was updated.");
    });

    it("can reach the close button with the keyboard in the normal page order", async () => {
        const user = userEvent.setup();
        const store = setupPage();
        screen.getByRole("button", { name: "Add budget line" }).focus();
        showToast(store);

        await user.tab({ shift: true });

        expect(screen.getByRole("button", { name: "Close notification" })).toHaveFocus();
    });

    it("closes with Enter on the close button", async () => {
        const user = userEvent.setup();
        const store = setupPage();
        screen.getByRole("button", { name: "Add budget line" }).focus();
        showToast(store);

        await user.tab({ shift: true });
        await user.keyboard("{Enter}");

        expect(screen.queryByText("Budget line 1 was updated.")).not.toBeInTheDocument();
    });

    it("closes with Escape", async () => {
        const user = userEvent.setup();
        const store = setupPage();
        showToast(store);

        await user.keyboard("{Escape}");

        expect(screen.queryByText("Budget line 1 was updated.")).not.toBeInTheDocument();
    });

    it("leaves a toast alone when Escape was already handled, for example by a menu", async () => {
        const user = userEvent.setup();
        const store = setupPage();
        showToast(store);
        const handler = (event) => event.preventDefault();
        // Capture phase, so it runs before the toast's listener, like a menu's handler would
        document.addEventListener("keydown", handler, true);

        await user.keyboard("{Escape}");
        document.removeEventListener("keydown", handler, true);

        expect(screen.getByText("Budget line 1 was updated.")).toBeInTheDocument();
    });

    it("leaves a toast alone when Escape is pressed with a dialog open", async () => {
        const user = userEvent.setup();
        const store = setupPage();
        showToast(store);
        const dialog = document.createElement("div");
        dialog.setAttribute("role", "dialog");
        document.body.appendChild(dialog);

        await user.keyboard("{Escape}");
        dialog.remove();

        expect(screen.getByText("Budget line 1 was updated.")).toBeInTheDocument();
    });

    it("returns focus to the control the user came from after a keyboard close", async () => {
        const user = userEvent.setup();
        const store = setupPage();
        const addButton = screen.getByRole("button", { name: "Add budget line" });
        addButton.focus();
        showToast(store);

        await user.tab({ shift: true });
        await user.keyboard("{Enter}");

        expect(addButton).toHaveFocus();
    });

    it("leaves focus alone when Escape closes the toast while focus is elsewhere", async () => {
        const user = userEvent.setup();
        const store = setupPage();
        showToast(store);
        expect(document.body).toHaveFocus();

        await user.keyboard("{Escape}");

        expect(screen.queryByText("Budget line 1 was updated.")).not.toBeInTheDocument();
        expect(document.body).toHaveFocus();
    });

    it("doesn't send focus elsewhere on the page when the control the user came from is gone", async () => {
        // On a real page the next control after the toast is near the top, so jumping there loses the user's place.
        const user = userEvent.setup();
        const store = setupPage();
        showToast(store);

        screen.getByRole("button", { name: "Close notification" }).focus();
        await user.keyboard("{Enter}");

        expect(screen.getByRole("button", { name: "Add budget line" })).not.toHaveFocus();
        expect(screen.getByRole("main")).not.toHaveFocus();
    });

    it("is cleared when the user leaves the page", async () => {
        const user = userEvent.setup();
        const store = setupPage();
        showToast(store);

        await user.click(screen.getByRole("link", { name: "Other page" }));

        expect(screen.queryByText("Budget line 1 was updated.")).not.toBeInTheDocument();
        expect(store.getState().alert.isActive).toBe(false);
    });
});

describe("Alert as a banner (not a toast)", () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it("still dismisses itself after six seconds", () => {
        vi.useFakeTimers();
        const store = setupPage();
        showToast(store, { isToastMessage: false, isCloseable: true });

        act(() => {
            vi.advanceTimersByTime(6000);
        });

        expect(screen.queryByText("Budget line 1 was updated.")).not.toBeInTheDocument();
    });

    it("keeps its live role", () => {
        const store = setupPage();
        showToast(store, { isToastMessage: false });

        expect(screen.getByRole("status")).toHaveTextContent("Budget line 1 was updated.");
    });

    it.each([
        ["error", "alert"],
        ["emergency", "alert"],
        ["warning", "alert"],
        ["success", "status"],
        ["info", "status"]
    ])("reads out a %s banner as a live region (role %s)", (type, role) => {
        const store = setupPage();
        showBanner(store, { type });

        expect(screen.getByRole(role)).toHaveTextContent("Budget line 1 was updated.");
    });

    it("has a real close button with an accessible name", () => {
        const store = setupPage();
        showBanner(store);

        const button = screen.getByRole("button", { name: "Close notification" });
        expect(button.tagName).toBe("BUTTON");
        expect(button).toHaveAttribute("type", "button");
        expect(button).toHaveAttribute("data-cy", "close-alert");
    });

    it("has no close button when the caller says isCloseable: false", () => {
        const store = setupPage();
        showBanner(store, { isCloseable: false });

        expect(screen.queryByRole("button", { name: "Close notification" })).not.toBeInTheDocument();
    });

    it("can reach the close button with the keyboard in the normal page order", async () => {
        const user = userEvent.setup();
        const store = setupPage();
        showBanner(store);

        await user.tab();

        expect(screen.getByRole("button", { name: "Close notification" })).toHaveFocus();
    });

    it.each([["{Enter}"], [" "]])("closes with %s on the close button", async (key) => {
        const user = userEvent.setup();
        const store = setupPage();
        showBanner(store);

        await user.tab();
        await user.keyboard(key);

        expect(screen.queryByText("Budget line 1 was updated.")).not.toBeInTheDocument();
        expect(store.getState().alert.isActive).toBe(false);
    });

    it("moves focus to the page content after it when there's no control to go back to", async () => {
        // Focus arrived from <body> (for example, a screen reader jumping to the button), so there's nowhere to return to.
        const user = userEvent.setup();
        const store = setupPage();
        showBanner(store);

        await user.tab();
        await user.keyboard("{Enter}");

        expect(screen.getByRole("button", { name: "Add budget line" })).toHaveFocus();
    });

    it("returns focus to the control the user came from after a keyboard close", async () => {
        const user = userEvent.setup();
        const store = setupPage();
        const addButton = screen.getByRole("button", { name: "Add budget line" });
        addButton.focus();
        showBanner(store);

        await user.tab({ shift: true });
        await user.keyboard("{Enter}");

        expect(addButton).toHaveFocus();
    });

    it("stays while the pointer is on it, then gets a fresh six seconds after the pointer leaves", () => {
        vi.useFakeTimers();
        const store = setupPage();
        showBanner(store);
        const banner = screen.getByTestId("alert");

        act(() => {
            vi.advanceTimersByTime(3000);
        });
        fireEvent.mouseEnter(banner);
        act(() => {
            vi.advanceTimersByTime(10_000);
        });
        expect(screen.getByText("Budget line 1 was updated.")).toBeInTheDocument();

        fireEvent.mouseLeave(banner);
        act(() => {
            vi.advanceTimersByTime(5999);
        });
        expect(screen.getByText("Budget line 1 was updated.")).toBeInTheDocument();

        act(() => {
            vi.advanceTimersByTime(1);
        });
        expect(screen.queryByText("Budget line 1 was updated.")).not.toBeInTheDocument();
    });

    it("stays while keyboard focus is inside it, then gets a fresh six seconds after focus leaves", () => {
        vi.useFakeTimers();
        const store = setupPage();
        showBanner(store);
        const close = screen.getByRole("button", { name: "Close notification" });

        act(() => {
            close.focus();
            vi.advanceTimersByTime(10_000);
        });
        expect(screen.getByText("Budget line 1 was updated.")).toBeInTheDocument();

        act(() => {
            screen.getByRole("button", { name: "Save" }).focus();
            vi.advanceTimersByTime(5999);
        });
        expect(screen.getByText("Budget line 1 was updated.")).toBeInTheDocument();

        act(() => {
            vi.advanceTimersByTime(1);
        });
        expect(screen.queryByText("Budget line 1 was updated.")).not.toBeInTheDocument();
    });

    it("keeps waiting while the pointer is still on it after focus leaves", () => {
        vi.useFakeTimers();
        const store = setupPage();
        showBanner(store);
        const banner = screen.getByTestId("alert");

        fireEvent.mouseEnter(banner);
        act(() => {
            screen.getByRole("button", { name: "Close notification" }).focus();
            screen.getByRole("button", { name: "Save" }).focus();
            vi.advanceTimersByTime(10_000);
        });

        expect(screen.getByText("Budget line 1 was updated.")).toBeInTheDocument();
    });
});
