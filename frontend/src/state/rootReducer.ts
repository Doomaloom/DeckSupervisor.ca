import { combineReducers } from "@reduxjs/toolkit";
import { baseApi } from "./api/baseApi";
import { authReducer } from "./slices/authSlice";
import { dirtyReducer } from "./slices/dirtySlice";
import { selectionReducer } from "./slices/selectionSlice";

/** Core reducers are plain functions of their own state, available before any hydration. */
export const rootReducer = combineReducers({
    auth: authReducer,
    selection: selectionReducer,
    dirty: dirtyReducer,
    [baseApi.reducerPath]: baseApi.reducer,
});
