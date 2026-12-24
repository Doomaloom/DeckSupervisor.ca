import { request } from "../../http/request";

export type Host = { id: string; hostToken: string; expiresAt: string };
export type Sharing = Host & { codes: { instructor: string; code: string }[] };

const base = "/api/device-shares";

export function publishExports(sessionId: string, packages: { instructorId: string; package: unknown }[], host?: Host) {
    return request<Sharing>(host ? `${base}/${encodeURIComponent(host.id)}/heartbeat` : base, {
        method: "POST",
        body: { sessionId, packages, hostToken: host?.hostToken },
    });
}

export function renewExports(sessionId: string, host: Host, signal: AbortSignal) {
    return request<void>(`${base}/${encodeURIComponent(host.id)}/heartbeat`, {
        method: "POST",
        body: { sessionId, hostToken: host.hostToken },
        signal,
    });
}

export function closeExports(host: Host, suspend = false) {
    return request<void>(`${base}/${encodeURIComponent(host.id)}/close`, {
        method: "POST",
        // Close uses only the host handle, including after sign-out or lock.
        credentials: "omit",
        keepalive: true,
        body: { hostToken: host.hostToken, suspend },
    });
}
