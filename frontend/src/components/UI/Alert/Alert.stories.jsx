import Alert from "./Alert";

export default {
    title: "UI/Alert",
    component: Alert,
    parameters: {
        docs: {
            description: {
                component:
                    "Redux-driven alert. Reads state from the alert slice. Banners auto-dismiss after 6 seconds; " +
                    "toasts stay until closed or the page changes. Seed state via parameters.store.preloadedState."
            }
        }
    }
};

const alertState = (overrides) => ({
    parameters: {
        store: {
            preloadedState: {
                alert: {
                    isActive: true,
                    type: "success",
                    heading: "Success",
                    message: "Your changes have been saved.",
                    redirectUrl: "",
                    isCloseable: true,
                    isToastMessage: false,
                    ...overrides
                }
            }
        }
    }
});

/** Success alert — auto-dismisses after 6 seconds. */
export const Success = {
    ...alertState({ type: "success", heading: "Saved", message: "Agreement saved successfully." })
};

/** Error alert with alert role for screen readers. */
export const Error = {
    ...alertState({ type: "error", heading: "Error", message: "Could not save changes. Please try again." })
};

/** Closeable alert with dismiss button. */
export const Closeable = {
    ...alertState({
        type: "info",
        heading: "Note",
        message: "This alert can be dismissed.",
        isCloseable: true
    })
};

/**
 * Toast message — floats at the bottom center of the window. It always has a close button (even with
 * isCloseable: false), stays until closed, and closes with Escape. Screen reader announcements come from ToastAnnouncer
 * in DefaultLayout, not shown here.
 */
export const ToastMessage = {
    ...alertState({
        type: "success",
        heading: "Copied",
        message: "Link copied to clipboard.",
        isCloseable: false,
        isToastMessage: true
    })
};
