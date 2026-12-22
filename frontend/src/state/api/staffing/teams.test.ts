import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
    fetchCurrentTeams: vi.fn(),
    fetchSwimmingTeamPage: vi.fn(),
    fetchOwnedTeams: vi.fn(),
    fetchMemberTeams: vi.fn(),
    fetchTeamDetails: vi.fn(),
    fetchTeamMembers: vi.fn(),
    fetchAccountData: vi.fn(),
}));
vi.mock("../../../lib/serverApi", () => api);

import { resetSharedReads } from "../accounts/accountLoader";
import { readAccountData } from "../accounts/account";
import {
    invalidateTeams,
    onCurrentTeamsInvalidated,
    readCurrentTeams,
    readMemberTeams,
    readOwnedTeams,
    readSwimmingTeamPage,
    readTeamDetails,
    readTeamMembers,
} from "./teams";

const never = () => new Promise<never>(() => {});
beforeEach(() => {
    resetSharedReads();
    Object.values(api).forEach((fn) => fn.mockReset().mockImplementation(never));
});

describe("team and account reads: what scopes a read", () => {
    it("joins management reads only for the same account, role and team until invalidation", () => {
        void readCurrentTeams("a");
        void readSwimmingTeamPage("a", true, "first");
        void readSwimmingTeamPage("a", true, "first");
        void readSwimmingTeamPage("a", false, "first");
        void readSwimmingTeamPage("b", true, "first");
        void readSwimmingTeamPage("a", true, "second");
        expect(api.fetchSwimmingTeamPage).toHaveBeenCalledTimes(4);
        invalidateTeams("a", "teams/current");
        void readSwimmingTeamPage("a", true, "first");
        void readSwimmingTeamPage("b", true, "first");
        expect(api.fetchSwimmingTeamPage).toHaveBeenCalledTimes(5);
    });

    it("the same read of the same account joins; another account, another resource or another team does not", () => {
        void readCurrentTeams("a");
        void readCurrentTeams("a");
        expect(api.fetchCurrentTeams).toHaveBeenCalledTimes(1);
        void readCurrentTeams("b");
        expect(api.fetchCurrentTeams).toHaveBeenCalledTimes(2);
        void readOwnedTeams("a");
        void readMemberTeams("a");
        void readAccountData("a");
        void readAccountData("a");
        expect(api.fetchOwnedTeams).toHaveBeenCalledTimes(1);
        expect(api.fetchMemberTeams).toHaveBeenCalledTimes(1);
        expect(api.fetchAccountData).toHaveBeenCalledTimes(1);
        void readAccountData("b");
        expect(api.fetchAccountData).toHaveBeenCalledTimes(2);
    });

    it("details and members are keyed by team id", () => {
        void readTeamDetails("a", "t1");
        void readTeamDetails("a", "t1");
        void readTeamDetails("a", "t2");
        expect(api.fetchTeamDetails.mock.calls).toEqual([["t1"], ["t2"]]);
        void readTeamMembers("a", "t1");
        void readTeamMembers("a", "t2");
        void readTeamMembers("a", "t1");
        expect(api.fetchTeamMembers.mock.calls).toEqual([["t1"], ["t2"]]);
    });

    it("each read calls the service with exactly the arguments it always had (no signal, no extra argument)", () => {
        void readCurrentTeams("a");
        void readAccountData("a");
        void readOwnedTeams("a");
        expect(api.fetchCurrentTeams.mock.calls).toEqual([[]]);
        expect(api.fetchAccountData.mock.calls).toEqual([[]]);
        expect(api.fetchOwnedTeams.mock.calls).toEqual([[]]);
    });

    it("an invalidated read is not joined by the next caller, and current-team listeners hear only their own resource", () => {
        const heard = vi.fn();
        const stop = onCurrentTeamsInvalidated(heard);
        void readOwnedTeams("a");
        invalidateTeams("a", "teams/owned");
        void readOwnedTeams("a");
        expect(api.fetchOwnedTeams).toHaveBeenCalledTimes(2);
        expect(heard).not.toHaveBeenCalled();
        invalidateTeams("a", "teams/current");
        expect(heard).toHaveBeenCalledTimes(1);
        stop();
    });
});
