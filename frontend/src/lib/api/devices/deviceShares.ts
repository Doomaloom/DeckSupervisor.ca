import { request } from "../../http/request";

export type DeviceShareStarted = {
    id: string;
    hostToken: string;
    codes: Array<{ instructor: string; code: string }>;
    expiresAt: string;
};
export function createDeviceShare(
    packages: Array<{ instructor: string; package: unknown }>,
    sessionId?: string,
    signal?: AbortSignal,
) {
    return request<DeviceShareStarted>("/api/device-shares", {
        method: "POST",
        body: { packages, ...(sessionId ? { sessionId } : {}) },
        ...(signal ? { signal } : {}),
    });
}
export function heartbeatDeviceShare(id: string, hostToken: string, signal?: AbortSignal) {
    return request<{ expiresAt: string }>(
        `/api/device-shares/${encodeURIComponent(id)}/heartbeat`,
        { method: "POST", body: { hostToken }, ...(signal ? { signal } : {}) },
    );
}
export function closeDeviceShare(id: string, hostToken: string) {
    return request<void>(`/api/device-shares/${encodeURIComponent(id)}/close`, {
        method: "POST",
        body: { hostToken },
        keepalive: true,
    });
}
