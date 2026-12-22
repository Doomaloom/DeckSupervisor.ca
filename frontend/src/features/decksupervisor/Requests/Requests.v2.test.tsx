import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type AccountCapabilities, fetchCsvAnalyze, requestAssignmentsV2Api, sessionMatchApi } from "../../../lib/serverApi";
import { SWIMMING } from "../../../state/api/accounts/accountCapabilities";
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
    } as AccountCapabilities,
}));

vi.mock("../../../app/providers/AuthContext", () => ({
    useAuth: () => authState,
}));

vi.mock("../../../lib/serverApi", async (importOriginal) => {
    const actual = await importOriginal<typeof import("../../../lib/serverApi")>();
    return {
        ...actual,
        fetchCsvAnalyze: vi.fn(),
        createRequestAssignment: vi.fn(),
        updateRequestAssignment: vi.fn(),
        deleteRequestAssignment: vi.fn(),
        sessionMatchApi: { match: vi.fn() },
        requestAssignmentsV2Api: {
            list: vi.fn(),
            create: vi.fn(),
            update: vi.fn(),
            remove: vi.fn(),
        },
    };
});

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
                includeCentres: true,
            })
        );

        const requestsCsv = [
            "First Name,Last Name,Instructor Requested,Day Of Week",
            "Alice,Smith,Coach Alex,Saturday",
            "Bob,Jones,Coach Lee,Saturday",
        ].join("\n");
        const rosterCsv = [
            "EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName",
            '101,Swimmer 1,Saturday,9:00 AM - 9:30 AM,From 2026-09-12 to 2026-11-14,Loafer\'s Lake,"Smith, Alice"',
            '102,Swimmer 1,Saturday,9:00 AM - 9:30 AM,From 2026-09-12 to 2026-11-14,Lake,"Jones, Bob"',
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
        expect(await screen.findByText(/Matched 2 request entries/)).toBeVisible();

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
        expect(requestAssignmentsV2Api.create).toHaveBeenCalledTimes(1);
        expect(await screen.findByText(/Skipped.*102 .*Lake/)).toBeVisible();
    });

    const assignment = {
        id: "assign-1", program_id: SWIMMING, centre_id: CENTRE_ID, event_id: "101",
        term: "Fall 2026", instructor_label: "Coach Alex",
    };
    const session = {
        id: SESSION_ID, program_id: SWIMMING, centre_id: CENTRE_ID, centre_name: "Cedar",
        weekday: 6, start_date: "2026-09-12", end_date: "2026-11-14", start_time: "08:30", end_time: "12:00",
    };

    it("retains the schedule conflict guard when the facility name is unique", async () => {
        vi.mocked(sessionMatchApi.match).mockResolvedValue({ sessions: [session, { ...session, id: "second" }] });
        vi.spyOn(console, "error").mockImplementation(() => {});
        const user = userEvent.setup();
        render(<Requests />);
        const csv = [
            "EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName",
            '101,Swimmer 1,Saturday,9:00 AM - 9:30 AM,From 2026-09-12 to 2026-11-14,Cedar,"Jones, Bob"',
        ].join("\n");
        await user.upload(document.querySelectorAll<HTMLInputElement>('input[type="file"]')[1], new File([csv], "roster.csv", { type: "text/csv" }));
        expect(await screen.findByText(/Multiple sessions match this CSV/)).toBeVisible();
        expect(requestAssignmentsV2Api.create).not.toHaveBeenCalled();
        vi.restoreAllMocks();
    });

    it("respects an empty centre projection without retrying a larger schedule read", async () => {
        vi.mocked(requestAssignmentsV2Api.list).mockResolvedValue({ assignments: [assignment], centres: [] });
        const user = userEvent.setup();
        render(<Requests />);
        await user.click(screen.getByRole("button", { name: "Assignments" }));
        expect(await screen.findByText(CENTRE_ID)).toBeVisible();
        expect(sessionMatchApi.match).not.toHaveBeenCalled();
    });

    it.each([true, false])("keeps direct and family centres visible with centre projection %s", async projected => {
        authState.capabilities.roles[0].scopes.push({ familyId: "family" });
        const sessions = [
            session, { ...session, id: "second", centre_id: "other", centre_name: "Maple" },
        ];
        vi.mocked(sessionMatchApi.match).mockResolvedValue({ sessions });
        vi.mocked(requestAssignmentsV2Api.list).mockResolvedValue({
            assignments: [assignment, { ...assignment, id: "assign-2", centre_id: "other", event_id: "102" }],
            centres: projected ? sessions.map(({ centre_id, centre_name }) => ({ centre_id, centre_name })) : undefined,
        });
        const user = userEvent.setup();
        render(<Requests />);
        await user.click(screen.getByRole("button", { name: "Assignments" }));
        expect(await screen.findByText("Cedar")).toBeVisible();
        expect(screen.getByText("Maple")).toBeVisible();
        expect(requestAssignmentsV2Api.list).toHaveBeenCalledWith({
            programId: SWIMMING,
            centreId: undefined,
            includeCentres: true,
        });
        expect(sessionMatchApi.match).toHaveBeenCalledTimes(projected ? 0 : 1);
        const csv = [
            "EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName",
            '102,Swimmer 1,Saturday,9:00 AM - 9:30 AM,From 2026-09-12 to 2026-11-14,Maple,"Jones, Bob"',
        ].join("\n");
        await user.upload(document.querySelectorAll<HTMLInputElement>('input[type="file"]')[1], new File([csv], "roster.csv", { type: "text/csv" }));
        expect(await screen.findByText(/Loaded 1 classes locally/)).toBeVisible();
        expect(sessionMatchApi.match).toHaveBeenCalledTimes(projected ? 1 : 2);
        expect(sessionMatchApi.match).toHaveBeenLastCalledWith({ programId: SWIMMING, centreId: undefined });
        expect(screen.getByText("Cedar")).toBeVisible();
        expect(screen.getByText("Maple")).toBeVisible();
    });

    it.each([true, false])("preserves edits and rejects ambiguous aliases with centre projection %s", async projected => {
        const user = userEvent.setup();
        authState.capabilities.roles[0].scopes.push({ familyId: "family" });
        const sessions = [
            session,
            { ...session, id: "second", centre_id: "other", centre_name: "Maple" },
            { ...session, id: "third", centre_id: "third", centre_name: " MAPLE " },
        ];
        vi.mocked(sessionMatchApi.match).mockResolvedValue({ sessions });
        vi.mocked(requestAssignmentsV2Api.list).mockResolvedValue({
            assignments: [assignment],
            centres: projected ? sessions.map(({ centre_id, centre_name }) => ({ centre_id, centre_name })) : undefined,
        });
        vi.mocked(requestAssignmentsV2Api.update).mockResolvedValue({ assignment });
        vi.mocked(requestAssignmentsV2Api.create).mockResolvedValue({ assignment: { ...assignment, event_id: "102", id: "new" } });
        render(<Requests />);
        await user.click(screen.getByRole("button", { name: "Assignments" }));
        await user.click(await screen.findByRole("button", { name: "Edit" }));
        const location = screen.getByLabelText("Location");
        expect(location).toHaveAttribute("readonly");
        expect(location).toHaveValue("Cedar");
        expect(screen.getByText(/delete this assignment and recreate/i)).toBeVisible();
        await user.click(screen.getByRole("button", { name: "Update Assignment" }));
        expect(requestAssignmentsV2Api.update).toHaveBeenCalledWith("assign-1", {
            event_id: "101", term: "Fall 2026", instructor_label: "Coach Alex",
        });
        expect(screen.getByText("Cedar")).toBeVisible();
        expect(location).not.toHaveAttribute("readonly");
        await user.type(screen.getByLabelText("Event ID"), "102");
        await user.type(screen.getByLabelText("Term"), "Fall 2026");
        await user.type(screen.getByLabelText("Instructor"), "Coach Alex");
        for (const value of ["Unknown", "Maple"]) {
            await user.type(location, value);
            await user.click(screen.getByRole("button", { name: "Save Assignment" }));
            expect(await screen.findByText(/Enter a unique centre/)).toBeVisible();
            expect(requestAssignmentsV2Api.create).not.toHaveBeenCalled();
            await user.clear(location);
        }
        await user.type(location, "Cedar");
        await user.click(screen.getByRole("button", { name: "Save Assignment" }));
        expect(requestAssignmentsV2Api.create).toHaveBeenCalledWith(expect.objectContaining({ centre_id: CENTRE_ID }));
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
