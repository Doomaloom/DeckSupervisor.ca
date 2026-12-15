import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { requestAssignmentsV2Api, sessionMatchApi } from "../../../lib/api/rosters";
import { fetchCsvAnalyze } from "../../../lib/serverApi";
import type { AccountCapabilities } from "../../../lib/serverApi";
import { SWIMMING } from "../../../state/api/accountCapabilities";
import Requests from "./Requests.component";

const CENTRE_ID = "00000000-0000-4000-8000-00000000c001";
const SESSION_ID = "00000000-0000-4000-8000-000000001001";

const authState = vi.hoisted(() => ({
    capabilities: {
        accountId: "00000000-0000-4000-8000-0000000000a1",
        emailConfirmed: true,
        roles: [
            {
                role: "programmer",
                programId: "00000000-0000-0000-0000-000000005001",
                scopes: [{ centreId: "00000000-0000-4000-8000-00000000c001" }],
            },
        ],
        designations: [] as AccountCapabilities["designations"],
        staffLinked: true,
    },
}));

vi.mock("../../../app/AuthContext", () => ({
    useAuth: () => authState,
}));

vi.mock("../../../lib/api/rosters", async (importOriginal) => {
    const actual = await importOriginal<typeof import("../../../lib/api/rosters")>();
    return {
        ...actual,
        sessionMatchApi: { match: vi.fn() },
        requestAssignmentsV2Api: {
            list: vi.fn(),
            create: vi.fn(),
            update: vi.fn(),
            remove: vi.fn(),
        },
    };
});

vi.mock("../../../lib/serverApi", () => ({
    fetchCsvAnalyze: vi.fn(),
    createRequestAssignment: vi.fn(),
    updateRequestAssignment: vi.fn(),
    deleteRequestAssignment: vi.fn(),
}));

describe("Requests v2 local matching & scoped assignments", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        authState.capabilities = {
            accountId: "00000000-0000-4000-8000-0000000000a1",
            emailConfirmed: true,
            roles: [
                {
                    role: "programmer",
                    programId: SWIMMING,
                    scopes: [{ centreId: CENTRE_ID }],
                },
            ],
            designations: [] as AccountCapabilities["designations"],
            staffLinked: true,
        };
        vi.mocked(requestAssignmentsV2Api.list).mockResolvedValue({ assignments: [] });
        vi.mocked(sessionMatchApi.match).mockResolvedValue({
            sessions: [
                {
                    id: SESSION_ID,
                    program_id: SWIMMING,
                    centre_id: CENTRE_ID,
                    centre_name: "Loafer's Lake",
                    season: "Fall",
                    year: 2026,
                    weekday: 6,
                    start_date: "2026-09-12",
                    end_date: "2026-11-14",
                    start_time: "08:30",
                    end_time: "12:00",
                },
            ],
        });
    });

    it("parses roster CSV locally without /api/analyzeCSV and creates scoped v2 request assignments", async () => {
        const user = userEvent.setup();
        vi.mocked(requestAssignmentsV2Api.create).mockResolvedValue({
            assignment: {
                id: "assign-1",
                program_id: SWIMMING,
                centre_id: CENTRE_ID,
                event_id: "101",
                term: "Fall 2026",
                instructor_label: "Coach Alex",
            },
        });

        render(<Requests />);

        await waitFor(() =>
            expect(requestAssignmentsV2Api.list).toHaveBeenCalledWith({
                programId: SWIMMING,
                centreId: CENTRE_ID,
            })
        );

        const requestsCsv = [
            "First Name,Last Name,Instructor Requested,Day Of Week",
            "Alice,Smith,Coach Alex,Saturday",
        ].join("\n");
        const rosterCsv = [
            "EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName",
            '101,Swimmer 1,Saturday,9:00 AM - 9:30 AM,From 2026-09-12 to 2026-11-14,Loafer\'s Lake,"Smith, Alice"',
        ].join("\n");

        const fileInputs = document.querySelectorAll('input[type="file"]');
        await user.upload(
            fileInputs[0] as HTMLInputElement,
            new File([requestsCsv], "requests.csv", { type: "text/csv" }),
        );
        await user.upload(
            fileInputs[1] as HTMLInputElement,
            new File([rosterCsv], "roster.csv", { type: "text/csv" }),
        );

        await waitFor(() => expect(screen.getByRole("button", { name: "Build Summary" })).not.toBeDisabled());
        expect(fetchCsvAnalyze).not.toHaveBeenCalled();

        await user.click(screen.getByRole("button", { name: "Build Summary" }));
        expect(await screen.findByText(/Matched 1 request entries/)).toBeVisible();

        await user.click(screen.getByRole("button", { name: "Auto Assign Missing" }));
        await waitFor(() =>
            expect(requestAssignmentsV2Api.create).toHaveBeenCalledWith({
                program_id: SWIMMING,
                centre_id: CENTRE_ID,
                event_id: "101",
                term: "Fall 2026",
                instructor_label: "Coach Alex",
            })
        );
    });

    it("gates assignment mutations when caller lacks swimming programmer capability", async () => {
        const user = userEvent.setup();
        authState.capabilities = {
            accountId: "00000000-0000-4000-8000-0000000000a1",
            emailConfirmed: true,
            roles: [{ role: "instructor", programId: null as unknown as string, scopes: [] }],
            designations: [{ programId: SWIMMING }],
            staffLinked: true,
        };

        render(<Requests />);
        await user.click(screen.getByRole("button", { name: "Assignments" }));
        await user.type(screen.getByLabelText("Event ID"), "101");
        await user.type(screen.getByLabelText("Term"), "Fall 2026");
        await user.type(screen.getByLabelText("Location"), "Loafer's Lake");
        await user.type(screen.getByLabelText("Instructor"), "Coach Alex");
        await user.click(screen.getByRole("button", { name: /Save Assignment/i }));

        expect(await screen.findByText(/do not have permission/i)).toBeVisible();
        expect(requestAssignmentsV2Api.create).not.toHaveBeenCalled();
    });
});
