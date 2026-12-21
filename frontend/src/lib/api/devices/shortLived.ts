import { request } from "../../http/request";

export type WorkspaceKeyKind = "roster" | "pending_edits";
export type WorkspaceKeyRevokeReason = "sign_out" | "authority_ended" | "coverage_ended";

export type WorkspaceKeyResponse = {
    key_ref: string;
    key: string;
    expires_at: string;
};

export const workspaceKeysApi = {
    rosters: (body: { account_id: string; work_ids: string[]; session_id?: string }) =>
        request<{ keys: { work_id: string; key: WorkspaceKeyResponse | null }[] }>(
            "/api/workspace-keys/rosters", { method: "POST", body },
        ),

    issue: (body: {
        kind: WorkspaceKeyKind;
        session_id: string;
        class_id?: string;
        original_at?: string;
    }) =>
        request<WorkspaceKeyResponse>("/api/workspace-keys", {
            method: "POST",
            body,
        }),

    release: (workId: string, kind: WorkspaceKeyKind) =>
        request<WorkspaceKeyResponse>(
            `/api/workspace-keys/${encodeURIComponent(workId)}/release`,
            {
                method: "POST",
                body: { kind },
            },
        ),

    revoke: (
        reason: WorkspaceKeyRevokeReason,
        kind?: WorkspaceKeyKind,
        workId?: string,
    ) =>
        request<{ revoked: number }>("/api/workspace-keys/revoke", {
            method: "POST",
            body: {
                reason,
                ...(kind !== undefined ? { kind } : {}),
                ...(workId !== undefined ? { work_id: workId } : {}),
            },
        }),
};

export type HandoffPrepareResponse = {
    handoff_id: string;
    ref: string;
    content_key: string;
    expires_at: string;
};

export type HandoffClaimResponse = {
    handoff_id: string;
    content_key: string;
    expires_at: string;
};

export type HandoffStatusResponse = {
    id: string;
    session_id: string;
    class_ids: string[];
    status: "pending" | "ready" | "claimed" | "cancelled" | "revoked" | "expired" | string;
    expires_at: string;
    created_at: string;
    content_stored: boolean;
};

export const handoffsApi = {
    prepare: (body: {
        session_id: string;
        class_ids: string[];
        recipient_account_id: string;
        field_scope: "roster_names";
        kind?: "device_package";
    }) =>
        request<HandoffPrepareResponse>("/api/handoffs", {
            method: "POST",
            body,
        }),

    storeContent: (handoffId: string, ciphertextBase64: string) =>
        request<void>(`/api/handoffs/${encodeURIComponent(handoffId)}/content`, {
            method: "PUT",
            body: { ciphertext: ciphertextBase64 },
        }),

    claim: (ref: string) =>
        request<HandoffClaimResponse>("/api/handoffs/claim", {
            method: "POST",
            body: { ref },
        }),

    readContent: (handoffId: string) =>
        request<{ ciphertext: string }>(
            `/api/handoffs/${encodeURIComponent(handoffId)}/content`,
        ),

    cancel: (handoffId: string) =>
        request<void>(`/api/handoffs/${encodeURIComponent(handoffId)}/cancel`, {
            method: "POST",
        }),

    startTablet: (handoffId: string, ref: string) =>
        request<{ code: string; expires_at: string; server_path: string }>(`/api/handoffs/${encodeURIComponent(handoffId)}/tablet-approval`, { method: "POST", body: { ref } }),
    tabletStatus: (handoffId: string) =>
        request<{ pending: boolean; attempt_id: string }>(`/api/handoffs/${encodeURIComponent(handoffId)}/tablet-approval`),
    confirmTablet: (handoffId: string, attemptId: string) =>
        request<void>(`/api/handoffs/${encodeURIComponent(handoffId)}/tablet-approval/confirm`, { method: "POST", body: { attempt_id: attemptId } }),

    status: (handoffId: string) =>
        request<HandoffStatusResponse>(
            `/api/handoffs/${encodeURIComponent(handoffId)}`,
        ),
};
