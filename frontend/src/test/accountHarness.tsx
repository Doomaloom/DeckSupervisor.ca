import { useLayoutEffect } from "react";
import { jsonResponse, gate, installFakeBackend, textResponse } from "./fakeBackend";
import { useAuth } from "../app/providers/AuthContext";
import { useDay } from "../app/providers/DayContext";
import { useCurrentSession } from "../app/hooks/useCurrentSession";
import { useCurrentTeam } from "../app/hooks/useCurrentTeam";
import { useCurrentTerm } from "../app/hooks/useCurrentTerm";

export type Account = {
    id: string;
    email: string;
    first: string;
    last: string;
    sessionId: string;
    location: string;
    teamId: string;
    teamName: string;
};

export const PASSWORD = "correct-horse";

/**
 * A synthetic account backend on top of the fake fetch. Responses are computed when a request
 * arrives (for whoever is signed in at that moment) and may be held back and delivered later, so
 * a test can make a read or write of account A settle after account B signed in.
 */
export function createAccountBackend(accounts: Account[], options: { sessionExtras?: Record<string, unknown> } = {}) {
    const fake = installFakeBackend();
    let current: Account | null = null;
    let outage = false;
    let refreshTo: Account | null | undefined;
    const holds = new Map<string, ReturnType<typeof gate<void>>[]>();
    const writes: { key: string; user: string | null; body: unknown }[] = [];
    const sessionBody = (a: Account) => ({
        token_type: "bearer",
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: a.id, email: a.email },
        ...options.sessionExtras,
    });
    const held = async (key: string, response: Response) => {
        const next = holds.get(key)?.shift();
        if (next) await next.promise;
        return response;
    };
    fake.setFallback(async (req) => {
        const key = `${req.method} ${req.path.startsWith("/api/sessions/current/") ? "/api/sessions/current/:id" : req.path}`;
        if (outage && key !== "POST /api/auth/sign-out") return held(key, textResponse("provider unavailable", 503));
        switch (key) {
            case "GET /api/health?include=data-version":
                return new Response('{"status":"ok"}', { headers: { "X-Data-Version": "1" } });
            case "GET /api/auth/session":
                return held(key, current ? jsonResponse({ session: sessionBody(current) }) : textResponse("Unauthorized", 401));
            case "POST /api/auth/sign-in": {
                const body = req.body as { email: string; password: string };
                const account = accounts.find((a) => a.email === body.email);
                if (!account || body.password !== PASSWORD) {
                    return held(key, textResponse("Invalid login credentials", 401));
                }
                current = account;
                return held(key, jsonResponse({ session: sessionBody(account) }));
            }
            case "POST /api/auth/sign-out":
                current = null;
                return new Response(null, { status: 204 });
            case "GET /api/account":
                return held(
                    key,
                    current
                        ? jsonResponse({
                            capabilities: {
                                accountId: current.id,
                                emailConfirmed: true,
                                roles: [{ role: "instructor", programId: null, scopes: [] }],
                                designations: [{ programId: "00000000-0000-0000-0000-000000005001" }],
                                staffLinked: true,
                            },
                            profile: {
                                id: current.id,
                                email: current.email,
                                first_name: current.first,
                                last_name: current.last,
                                account_type: "part_time",
                            },
                        })
                        : textResponse("Unauthorized", 401),
                );
            case "PUT /api/profile":
                writes.push({ key, user: current?.id ?? null, body: req.body });
                return held(key, jsonResponse({ profile: { id: current?.id } }));
            case "GET /api/teams/current":
                return held(
                    key,
                    current
                        ? jsonResponse({ teams: [{ id: current.teamId, name: current.teamName, available_locations: [] }] })
                        : textResponse("Unauthorized", 401),
                );
            case "GET /api/sessions/current/:id": {
                const id = decodeURIComponent(req.path.split("/").pop() ?? "");
                const owner = accounts.find((a) => a.sessionId === id);
                if (!current || owner?.id !== current.id) return held(key, jsonResponse({ session: null, access: { mode: "none", allowRosterEdits: false } }));
                return held(
                    key,
                    jsonResponse({
                        session: {
                            id: current.sessionId,
                            team_id: current.teamId,
                            weekday: 1, season: "fall", year: 2026,
                            start_date: "2026-09-07", end_date: "2026-12-14",
                            centre_name: current.location,
                            start_time: "09:00", end_time: "09:30",
                        },
                        instructors: [], classes: [], pools: [],
                        access: { mode: "responsible" },
                    }),
                );
            }
        }
        return undefined;
    });
    return {
        fake,
        writes,
        /** Who the server currently considers signed in (what its cookie says). */
        setServerUser(account: Account | null) {
            current = account;
        },
        serverUser: () => current,
        setOutage(value: boolean) {
            outage = value;
        },
        /** Hold the next request for "METHOD /path" until release(). The answer is computed when it arrives. */
        hold(key: string) {
            const g = gate<void>();
            holds.set(key, [...(holds.get(key) ?? []), g]);
            return { release: () => g.release() };
        },
        refreshTo,
    };
}

export type DisplayLog = string[];

/** Reads every facade and logs each committed display line. */
export type ProbeHandles = { auth?: ReturnType<typeof useAuth> };

export function FacadeProbe({ log, handles }: { log: DisplayLog; handles: ProbeHandles }) {
    const auth = useAuth();
    handles.auth = auth;
    const session = useCurrentSession();
    const team = useCurrentTeam();
    const term = useCurrentTerm();
    const day = useDay();
    const line = JSON.stringify({
        user: auth.user?.id ?? null,
        loading: auth.loading,
        profile: auth.profile ? `${auth.profile.first_name} ${auth.profile.last_name}` : null,
        sessionId: session.sessionId,
        sessionLocation: session.session?.location ?? null,
        team: team.currentTeam?.name ?? null,
        teamId: team.currentTeamId,
        term: term.currentTermKey,
        day: day.selectedDay,
    });
    useLayoutEffect(() => {
        log.push(line);
    }, [line, log]);
    return <button type="button" onClick={() => void auth.signOut()}>probe</button>;
}

