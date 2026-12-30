import { useEffect, useRef } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useLocation } from "react-router-dom";
import { clearState } from "./alertSlice";

/**
 * Clears a toast when the user moves to another page. Mounted in RootLayout, which stays mounted across pages.
 * @component
 * @returns {null}
 */
const ToastClearer = () => {
    const { pathname } = useLocation();
    const isToastMessage = useSelector((state) => state.alert?.isToastMessage);
    const dispatch = useDispatch();
    const previousPathname = useRef(pathname);

    useEffect(() => {
        if (previousPathname.current === pathname) return;
        previousPathname.current = pathname;
        if (isToastMessage) {
            dispatch(clearState());
        }
    }, [pathname, isToastMessage, dispatch]);

    return null;
};

export default ToastClearer;
