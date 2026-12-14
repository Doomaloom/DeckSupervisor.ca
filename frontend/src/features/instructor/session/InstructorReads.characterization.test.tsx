// F5 (instructor reads), characterization: the provider as it was BEFORE the migration. No store, ids like "s1".
// Committed before any change; the same scenarios later run again on the migrated path in InstructorReads.uuid.test.tsx.
import { expect, vi } from "vitest";
import { defineInstructorReadScenarios } from "./instructorReads.scenarios";

const api = vi.hoisted(() => ({ fetchInstructorSessions: vi.fn(), fetchInstructorClasses: vi.fn() }));
const auth = vi.hoisted(() => ({ userId: "user-a" }));
vi.mock("../../../app/AuthContext", () => ({ useAuth: () => ({ user: { id: auth.userId } }) }));
vi.mock("../../../lib/serverApi", () => api);

defineInstructorReadScenarios("no store, original reads", {
    api,
    auth,
    ids: { a: "s1", b: "s2" },
    wrap: (children) => children,
    prepare: () => {},
    switchAccount: (userId) => { auth.userId = userId; },
    // Before F5, StrictMode ran the sessions effect twice and ignored the first answer; the classes effect starts after the answer.
    strict: { sessions: 2, classes: 1 },
    sessionsArgs: (args) => expect(args).toEqual([]),
});
