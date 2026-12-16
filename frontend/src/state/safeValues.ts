// Guards for values that are allowed into the store. A selection value is accepted only when it has
// the shape of the identifier or key it claims to be. Anything else (a name, an email, a phone
// number, a token, free text) becomes "". The guards run in the action creators (`prepare`), so a
// rejected value never appears in a dispatched action either.
//
// A shape check cannot tell a real id from a lookalike, so these are a last line of defence: the
// callers already pass ids and keys only.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Ids made in the browser when randomUUID is unavailable: `<epoch ms>-<hex>`.
const LOCAL_ID = /^\d{10,14}-[0-9a-f]{1,16}$/i;
// The grammar of `parseTermKey` in app/hooks/useCurrentTerm.ts (letters, a hyphen, four digits). A test pins the two together.
const TERM_KEY = /^[a-z]+-\d{4}$/i;
const WEEKDAYS = new Set([
    "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
    "mon", "tue", "wed", "thu", "fri", "sat", "sun",
]);

/** Session or team id (UUID, or the browser-made `<epoch ms>-<hex>` form). */
export function safeId(value: unknown): string {
    return typeof value === "string" && (UUID.test(value) || LOCAL_ID.test(value)) ? value : "";
}

/** Term key such as "fall-2026". */
export function safeTermKey(value: unknown): string {
    return typeof value === "string" && TERM_KEY.test(value) ? value : "";
}

/** Weekday name or its three-letter form, any case. */
export function safeDay(value: unknown): string {
    return typeof value === "string" && WEEKDAYS.has(value.toLowerCase()) ? value : "";
}

/** A guarded value and whether a non-empty input was refused (selected, but not representable in the store). */
export type Checked = { value: string; rejected: boolean };

function check(guard: (value: unknown) => string, input: unknown): Checked {
    const value = guard(input);
    const empty = input === undefined || input === null || input === "";
    return { value, rejected: value === "" && !empty };
}
export const checkId = (input: unknown) => check(safeId, input);
export const checkTermKey = (input: unknown) => check(safeTermKey, input);
export const checkDay = (input: unknown) => check(safeDay, input);

export function safeFlag(value: unknown): boolean {
    return value === true;
}
