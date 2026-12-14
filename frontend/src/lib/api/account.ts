import { request } from "../http/request";

export type AccountDataResponse = {
    workflow_capabilities: { instructor: boolean; supervisor: boolean };
    profile: {
        id: string;
        email: string;
        first_name: string;
        last_name: string;
        location?: string | null;
        account_type: "part_time" | "full_time";
    };
    invites: Array<{
        id: string;
        team_id: string;
        status: string;
        teams?: { name: string } | null;
    }>;
    memberships: Array<{
        team_id: string;
        role: string;
        teams?: { name: string } | null;
    }>;
};
export function fetchAccountData() {
    return request<AccountDataResponse>("/api/account");
}
export function updateProfile(
    body: { first_name: string; last_name: string; location?: string | null },
) {
    return request<{ profile: AccountDataResponse["profile"] }>(
        "/api/profile",
        {
            method: "PUT",
            body,
        },
    );
}
