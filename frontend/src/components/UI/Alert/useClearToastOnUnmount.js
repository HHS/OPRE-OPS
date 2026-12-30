import { useEffect } from "react";
import { useDispatch, useStore } from "react-redux";
import { clearState } from "./alertSlice";

/**
 * Clears a toast when the calling component unmounts. Covers screens that close without changing the
 * page address, such as Cancel in the budget line editor, which ToastClearer can't see. Banners are left alone.
 * @returns {void}
 */
const useClearToastOnUnmount = () => {
    const store = useStore();
    const dispatch = useDispatch();

    useEffect(
        () => () => {
            if (store.getState().alert?.isToastMessage) dispatch(clearState());
        },
        [store, dispatch]
    );
};

export default useClearToastOnUnmount;
