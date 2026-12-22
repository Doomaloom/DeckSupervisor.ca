import { request } from "../../http/request";
import type { SwimmingSessionLibrary } from "../sessions/sessions";

export type AccountCapabilities = {
    accountId: string;
    emailConfirmed: boolean;
    roles: Array<{ role: string; programId: string | null; scopes: Array<{ centreId?: string; familyId?: string }> }>;
    designations: Array<{ programId: string }>;
    staffLinked: boolean;
};

export type AccountDataResponse = {
    capabilities?: AccountCapabilities;
    home?: SwimmingSessionLibrary;
    workflow_capabilities?: { instructor: boolean; supervisor: boolean };
    profile: {
        id: string;
        email: string;
        first_name: string;
        last_name: string;
        location?: string | null;
        preferred_location?: string | null;
        account_type?: "part_time" | "full_time";
    };
    invites?: Array<{
        id: string;
        team_id: string;
        status: string;
        teams?: { name: string } | null;
    }>;
    memberships?: Array<{
        team_id: string;
        role: string;
        teams?: { name: string } | null;
    }>;
};
export function fetchAccountData(include?: "home") {
    return request<AccountDataResponse>(include === "home" ? "/api/account?include=home" : "/api/account");
}
export function updateProfile(
    body: { first_name: string; last_name: string; location?: string | null; include?: "account" },
) {
    return request<Pick<AccountDataResponse, "profile" | "capabilities">>(
        "/api/profile",
        {
            method: "PUT",
            body,
        },
    );
}
