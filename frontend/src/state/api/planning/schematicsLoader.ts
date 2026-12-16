import { fetchSchematic, fetchSchematics } from "../../../lib/serverApi";
import { type LoaderScope, sessionReadKey, sharedRead } from "../sessions/sessionsLoader";

/**
 * Schematic reads through the shared loader (see `sessionsLoader.ts`). A schematic holds instructor names inside
 * its layout, so nothing is cached: concurrent identical reads share one request, and the answer is gone once
 * delivered. Key: generation, user, session id (or the id list, in the caller's order: the request is the same only for the same list), write epoch.
 */
export const loadSchematic = (scope: LoaderScope, sessionId: string) =>
    sharedRead(sessionReadKey(scope, "schematic", sessionId), () => fetchSchematic(sessionId));

export const loadSchematics = (scope: LoaderScope, sessionIds: string[]) =>
    sharedRead(sessionReadKey(scope, "schematics", JSON.stringify(sessionIds)), () => fetchSchematics(sessionIds));
