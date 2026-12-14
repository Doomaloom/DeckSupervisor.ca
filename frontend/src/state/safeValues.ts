// Guards for values that are allowed into the store. Selection values are identifiers or
// keys only (session id, team id, term key such as "fall-2026", weekday name). Anything that
// could carry free text, a name, an email, a phone number or a token is turned into "".
const SAFE_KEY = /^[A-Za-z0-9_.:-]{0,200}$/;

export function safeKey(value: unknown): string {
    return typeof value === "string" && SAFE_KEY.test(value) ? value : "";
}

export function safeFlag(value: unknown): boolean {
    return value === true;
}
