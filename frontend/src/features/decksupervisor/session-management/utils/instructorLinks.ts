import type { RequestError } from "../../../../lib/http/request";

type InstructorLink = { account_id?: string | null; link_account_id?: string };

export function duplicateInstructorLink(rows: InstructorLink[]) {
    const assigned = new Map<string, number>();
    for (const [index, row] of rows.entries()) {
        const account = row.link_account_id ?? row.account_id;
        if (!account) continue;
        const previous = assigned.get(account);
        if (previous !== undefined) {
            return `Instructors ${previous + 1} and ${index + 1} share an account. Keep the link on only one row.`;
        }
        assigned.set(account, index);
    }
}

// An account may have been linked since the form loaded. That and a stale
// revision both return HTTP 409, with different API error codes.
export function instructorLinkConflict(error: unknown) {
    const failure = error as RequestError | undefined;
    if (failure?.status !== 409) return;
    try {
        if (JSON.parse(failure.message)?.error === "conflict") {
            return "This account is already linked in this session. Remove the pending link or choose another account.";
        }
    } catch {
        // Leave unrecognized 409 responses to the usual revision handler.
    }
}
