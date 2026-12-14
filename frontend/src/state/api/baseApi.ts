import { createApi, fakeBaseQuery } from "@reduxjs/toolkit/query/react";

/**
 * The one RTK Query API of the application. It has no endpoints yet; each resource adds its
 * own with `baseApi.injectEndpoints({ endpoints: (build) => ({ ... }) })` from its own module.
 *
 * - `fakeBaseQuery`: no hidden transport. Every endpoint supplies a `queryFn` that calls the
 *   existing service, catches its failures and returns `{ data }` or `{ error }` with a
 *   serializable, reviewed error (a safe code, never a raw error or response object).
 * - No persistence: the cache lives in memory only and is not rehydrated (no `extractRehydrationInfo`).
 * - `keepUnusedDataFor: 30` seconds (library default 60): data nobody subscribes to is dropped sooner.
 * - `refetchOnMountOrArgChange: true`: a new subscriber always asks again instead of rendering
 *   cached data of an earlier subscriber.
 * - `refetchOnFocus` and `refetchOnReconnect` are off, and `setupListeners` is never called.
 * - Tags: add an entry to `tagTypes` together with the endpoint that provides it (F4: `PrintUpdateMetadata`).
 */
export const baseApi = createApi({
    reducerPath: "api",
    baseQuery: fakeBaseQuery<{ code: string }>(),
    tagTypes: ["InstructorSessions", "PrintUpdateMetadata"],
    endpoints: () => ({}),
    keepUnusedDataFor: 30,
    refetchOnMountOrArgChange: true,
    refetchOnFocus: false,
    refetchOnReconnect: false,
});
