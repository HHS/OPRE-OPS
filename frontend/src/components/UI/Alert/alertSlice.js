import { createSlice } from "@reduxjs/toolkit";

const initialState = {
    isActive: false,
    type: "",
    heading: "",
    message: "",
    redirectUrl: "",
    isCloseable: true,
    isToastMessage: false,
    // Copy meant to be read aloud by a screen reader
    screenReaderMessage: "",
    // Goes up with every setAlert, so a repeat of the same alert still counts as a new one.
    id: 0
};

const alertSlice = createSlice({
    name: "alert",
    initialState,
    reducers: {
        setAlert: (state, action) => {
            state.isActive = true;
            state.type = action.payload.type;
            state.heading = action.payload.heading;
            state.message = action.payload.message;
            state.redirectUrl = action.payload.redirectUrl;
            state.isCloseable = action.payload.isCloseable ?? true;
            state.isToastMessage = action.payload.isToastMessage ?? false;
            state.screenReaderMessage = action.payload.screenReaderMessage ?? "";
            state.id += 1;
        },
        setIsActive: (state, action) => {
            state.isActive = action.payload;
        },
        clearState: () => {
            return initialState;
        }
    }
});

export const { setAlert, setIsActive, clearState } = alertSlice.actions;

export default alertSlice.reducer;
