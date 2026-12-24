import { useCallback } from "react";
import { useDispatch, useSelector } from "react-redux";
import PropTypes from "prop-types";
import { setAlert as SetAlertAction } from "../components/UI/Alert/alertSlice";

/**
 * The shape of the object that represents alert data.
 * @typedef {Object} AlertData
 * @property {string} type - The type of alert to display.
 * @property {string} [heading] - The heading of the alert.
 * @property {string} message - The message to display in the alert.
 * @property {string} [redirectUrl] - The URL to redirect to when the alert is dismissed.
 * @property {boolean} [isCloseable] - Indicates if the alert can be closed manually.
 * @property {boolean} [isToastMessage] - Indicates if the alert is a toast message.
 * @property {string} [screenReaderMessage] - Plain text meant for screen readers. It can vary from what is displayed on screen. Currently, implemented for toasts only.
 */

/**
 * The shape of the object returned by the useAlert hook.
 * @typedef {Object} AlertHook
 * @property {function} showAlert - A function that sets the alert data in the Redux store.
 * @property {boolean} isAlertActive - A boolean indicating if an alert is active.
 */
const useAlert = () => {
    const dispatch = useDispatch();
    const isAlertActive = useSelector((state) => state.alert.isActive);

    const setAlert = useCallback(
        /**
         * Sets the alert data in the Redux store.
         * @param {AlertData} alertData - The data for the alert to be displayed.
         */
        (alertData) => {
            dispatch(SetAlertAction(alertData));
        },
        [dispatch]
    );

    return { setAlert, isAlertActive };
};

useAlert.propTypes = {
    setAlert: PropTypes.func.isRequired,
    isAlertActive: PropTypes.bool.isRequired
};
export default useAlert;
