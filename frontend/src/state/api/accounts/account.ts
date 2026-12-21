import { fetchAccountData } from "../../../lib/serverApi";
import { invalidateShared, sharedKey, sharedRead, type SharedReadOptions } from "./accountLoader";

/**
 * The account read (`GET /api/account`): profile with name and email, pending invitations and
 * memberships with team names. Personal data: it stays OUTSIDE Redux, in the shared loader, and
 * the only thing derived from it for the store is the pair of capability flags (accountCapabilities.ts).
 *
 * Two readers used to ask for it independently (the auth provider's profile load and the Account page);
 * both go through here, so reads that overlap in time are one request. After a write (accept an
 * invitation, save the profile) the reader asks with `fresh`, so it never joins a read that began earlier.
 */
export const ACCOUNT_RESOURCE = "account";

export function readAccountData(userId: string, options?: SharedReadOptions & { includeHome?: boolean }) {
    return sharedRead(sharedKey(userId, ACCOUNT_RESOURCE),
        () => options?.includeHome ? fetchAccountData("home") : fetchAccountData(), options);
}

/** The account changed (a write succeeded): reads in flight are no longer joinable and mounted readers may reload. */
export function invalidateAccountData(userId: string) {
    invalidateShared(userId, ACCOUNT_RESOURCE);
}
