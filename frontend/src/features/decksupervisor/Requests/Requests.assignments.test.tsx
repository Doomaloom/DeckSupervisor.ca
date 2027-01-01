import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type AccountCapabilities, requestAssignmentsApi, sessionMatchApi } from "../../../lib/serverApi";
import { SWIMMING } from "../../../state/api/accounts/accountCapabilities";
import Requests from "./Requests.component";

const CENTRE_ID = "00000000-0000-4000-8000-00000000c001";
const VERSION = "2026-03-05T09:30:00.123456+00:00";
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
    useAuth: () => ({ ...authState, user: { id: authState.capabilities.accountId } }),
}));

vi.mock("../../../lib/serverApi", async (importOriginal) => {
    const actual = await importOriginal<typeof import("../../../lib/serverApi")>();
    return {
        ...actual,
        sessionMatchApi: { match: vi.fn() },
        requestAssignmentsApi: {
            revision: () => 0,
            list: vi.fn(),
            create: vi.fn(),
            update: vi.fn(),
            remove: vi.fn(),
        },
    };
});

describe("Requests local matching & scoped assignments", () => {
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
        vi.mocked(requestAssignmentsApi.list).mockResolvedValue({ assignments: [] });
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

    it("reviews a tie locally, confirms one class, and reopens its lock", async () => {
        const user=userEvent.setup();
        vi.spyOn(window,"confirm").mockReturnValue(true);
        vi.mocked(requestAssignmentsApi.create).mockResolvedValue({assignment:{
            id:"new-lock",updated_at:VERSION,program_id:SWIMMING,centre_id:CENTRE_ID,event_id:"101",term:"Fall 2026",instructor_label:"Alex",
        }});
        vi.mocked(requestAssignmentsApi.remove).mockResolvedValue(undefined);
        render(<Requests/>);
        const files=document.querySelectorAll('input[type="file"]');
        await user.upload(files[0] as HTMLInputElement,new File([[
            "First Name,Last Name,Instructor Requested,Day Of Week",
            "Alice,Smith,Alex,Saturday","Bob,Jones,Alex,Saturday","Missing,Swimmer,Pat,Saturday",
        ].join("\n")],"requests.csv",{type:"text/csv"}));
        await user.upload(files[1] as HTMLInputElement,new File([[
            "EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName",
            '101,Swimmer 1,Saturday,9:00 AM - 9:30 AM,From 2026-09-12 to 2026-11-14,Loafer\'s Lake,"Smith, Alice"',
            '101,Swimmer 1,Saturday,9:00 AM - 9:30 AM,From 2026-09-12 to 2026-11-14,Loafer\'s Lake,"Davis, Kelly"',
            '102,Swimmer 2,Saturday,9:00 AM - 9:30 AM,From 2026-09-12 to 2026-11-14,Loafer\'s Lake,"Jones, Bob"',
        ].join("\n")],"roster.csv",{type:"text/csv"}));
        await screen.findByText(/Loaded 2 classes locally/);
        await user.click(screen.getByRole("button",{name:"Build Summary"}));
        expect(screen.getByRole("button",{name:"Auto Assign Missing"})).toBeDisabled();
        expect(screen.getByText(/Unmatched or ambiguous requests/)).toBeVisible();
        await user.click(screen.getByRole("button",{name:/View Swimmer 1 101/}));
        await user.click(screen.getByRole("button",{name:/Swimmer 1 101 Alex double-booked/}));
        expect(screen.getByText("Kelly Davis")).toBeVisible();
        await user.click(screen.getAllByRole("radio",{name:/Alex/})[0]);
        await user.click(screen.getByRole("button",{name:"Save for confirmation"}));
        expect(requestAssignmentsApi.create).not.toHaveBeenCalled();
        await user.click(screen.getByRole("button",{name:/Swimmer 1 101 Alex double-booked/}));
        await user.click(screen.getByRole("button",{name:"Confirm and lock"}));
        expect(await screen.findByText(/Confirmed and locked 1/)).toBeVisible();
        expect(requestAssignmentsApi.create).toHaveBeenCalledTimes(1);
        await user.click(screen.getByRole("button",{name:/Swimmer 1 101 Confirmed/}));
        await user.click(screen.getByRole("button",{name:"Reopen"}));
        expect(requestAssignmentsApi.remove).toHaveBeenCalledWith("new-lock", VERSION);
        vi.restoreAllMocks();
    });

    it("parses roster CSV locally without /api/analyzeCSV and creates scoped request assignments", async () => {
        const user = userEvent.setup();
        vi.mocked(requestAssignmentsApi.create).mockResolvedValue({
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
            expect(requestAssignmentsApi.list).toHaveBeenCalledWith({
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

        await user.click(screen.getByRole("button", { name: "Build Summary" }));
        expect(await screen.findByText(/Matched 2 request entries/)).toBeVisible();

        await user.click(screen.getByRole("button", { name: "Auto Assign Missing" }));
        await waitFor(() =>
            expect(requestAssignmentsApi.create).toHaveBeenCalledWith({
                program_id: SWIMMING,
                centre_id: CENTRE_ID,
                event_id: "101",
                term: "Fall 2026",
                instructor_label: "Coach Alex",
                weekday: 6, start_time: "09:00", end_time: "09:30",
            })
        );
        expect(requestAssignmentsApi.create).toHaveBeenCalledTimes(1);
        expect(await screen.findByText(/Skipped.*102 .*Lake/)).toBeVisible();
    });

    const assignment = {
        id: "assign-1", program_id: SWIMMING, centre_id: CENTRE_ID, event_id: "101",
        term: "Fall 2026", instructor_label: "Coach Alex", updated_at: VERSION,
    };
    const session = {
        id: SESSION_ID, program_id: SWIMMING, centre_id: CENTRE_ID, centre_name: "Cedar",
        weekday: 6, start_date: "2026-09-12", end_date: "2026-11-14", start_time: "08:30", end_time: "12:00",
    };

    it("keeps a managed centre with no sessions after upload and skips the unauthorized location", async () => {
        const user = userEvent.setup();
        vi.mocked(requestAssignmentsApi.list).mockResolvedValue({ assignments: [], centres: [session] });
        vi.mocked(sessionMatchApi.match).mockResolvedValue({ sessions: [] });
        vi.mocked(requestAssignmentsApi.create).mockResolvedValue({ assignment });
        render(<Requests />);
        const files = document.querySelectorAll<HTMLInputElement>('input[type="file"]');
        await user.upload(files[0], new File([[
            "First Name,Last Name,Instructor Requested,Day Of Week",
            "Alice,Smith,Coach Alex,Saturday", "Bob,Jones,Coach Lee,Saturday",
        ].join("\n")], "requests.csv", { type: "text/csv" }));
        await user.upload(files[1], new File([[
            "EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName",
            '101,Swimmer 1,Saturday,9:00 AM - 9:30 AM,From 2026-09-12 to 2026-11-14,Cedar,"Smith, Alice"',
            '102,Swimmer 2,Saturday,9:00 AM - 9:30 AM,From 2026-09-12 to 2026-11-14,Lake,"Jones, Bob"',
        ].join("\n")], "roster.csv", { type: "text/csv" }));
        await screen.findByText(/Loaded 2 classes locally/);
        await user.click(screen.getByRole("button", { name: "Build Summary" }));
        await user.click(screen.getByRole("button", { name: "Auto Assign Missing" }));
        expect(await screen.findByText(/Skipped.*102 .*Lake/)).toBeVisible();
        expect(requestAssignmentsApi.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
            centre_id: CENTRE_ID, event_id: "101", instructor_label: "Coach Alex",
        }));
    });

    it("retains a mixed-case term lock, lists registered swimmers only and refreshes a stale reopen", async () => {
        const user = userEvent.setup();
        const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
        vi.mocked(requestAssignmentsApi.list)
            .mockResolvedValueOnce({ assignments: [{ ...assignment, term: "fall   2026" }], centres: [session] })
            .mockResolvedValueOnce({ assignments: [{ ...assignment, instructor_label: "Lee" }], centres: [session] });
        vi.mocked(requestAssignmentsApi.remove).mockRejectedValueOnce(Object.assign(new Error(), { status: 403 }));
        vi.mocked(sessionMatchApi.match).mockResolvedValue({ sessions: [] });
        render(<Requests />);
        const files = document.querySelectorAll<HTMLInputElement>('input[type="file"]');
        await user.upload(files[0], new File([[
            "First Name,Last Name,Instructor Requested,Day Of Week",
            "Alice,Smith,Coach Alex,Saturday", "Bob,Jones,COACH   alex,Saturday", "Jo,Hall,Pat,Saturday",
        ].join("\n")], "requests.csv", { type: "text/csv" }));
        await user.upload(files[1], new File([[
            "EventID,ServiceName,DayOfTheWeek,EventTime,EventSchedule,Facility,AttendeeName,AttendeeStatus",
            '101,Swimmer 1,Saturday,9:00 AM - 9:30 AM,From 2026-09-12 to 2026-11-14,Cedar,"Smith, Alice",Booked',
            '101,Swimmer 1,Saturday,9:00 AM - 9:30 AM,From 2026-09-12 to 2026-11-14,Cedar,"Jones, Bob",Booked',
            '101,Swimmer 1,Saturday,9:00 AM - 9:30 AM,From 2026-09-12 to 2026-11-14,Cedar,"Hall, Jo",Waitlisted',
            '102,Swimmer 2,Saturday,9:00 AM - 9:30 AM,From 2026-09-12 to 2026-11-14,Cedar,"Smith, Alice",Waitlisted',
        ].join("\n")], "roster.csv", { type: "text/csv" }));
        await screen.findByText(/Loaded 2 classes locally/);
        await user.click(screen.getByRole("button", { name: "Build Summary" }));
        expect(screen.getByRole("button", { name: "Auto Assign Missing" })).toBeDisabled();
        await user.click(screen.getByText(/Unmatched or ambiguous requests/));
        expect(screen.getByText(/Waitlist only/)).toBeVisible();
        await user.type(screen.getByLabelText("Search requests"), "Bob Jones");
        await user.click(screen.getByText("2 requests"));
        expect(screen.getByText("Alice Smith, Bob Jones")).toBeVisible();
        await user.click(screen.getByRole("button", { name: /View Swimmer 1 101/ }));
        await user.click(screen.getByRole("button", { name: /Swimmer 1 101 Confirmed Coach Alex/ }));
        const dialog = within(screen.getByRole("dialog"));
        expect(dialog.getByText("Swimmers (2)")).toBeVisible();
        expect(dialog.queryByText("Jo Hall")).toBeNull();
        await user.click(dialog.getByRole("button", { name: "Reopen" }));
        expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Coach Alex"));
        confirm.mockRestore();
        expect(requestAssignmentsApi.remove).toHaveBeenCalledExactlyOnceWith(assignment.id, VERSION);
        expect(await screen.findByRole("button", { name: /Swimmer 1 101 Confirmed Lee/ })).toBeVisible();
        expect(screen.getByText(/assignment changed or is no longer available/i)).toBeVisible();
        expect(requestAssignmentsApi.create).not.toHaveBeenCalled();
    });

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
        expect(requestAssignmentsApi.create).not.toHaveBeenCalled();
        vi.restoreAllMocks();
    });

    it("respects an empty centre projection without retrying a larger schedule read", async () => {
        vi.mocked(requestAssignmentsApi.list).mockResolvedValue({ assignments: [assignment], centres: [] });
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
        vi.mocked(requestAssignmentsApi.list).mockResolvedValue({
            assignments: [assignment, { ...assignment, id: "assign-2", centre_id: "other", event_id: "102" }],
            centres: projected ? sessions.map(({ centre_id, centre_name }) => ({ centre_id, centre_name })) : undefined,
        });
        const user = userEvent.setup();
        render(<Requests />);
        await user.click(screen.getByRole("button", { name: "Assignments" }));
        expect(await screen.findByText("Cedar")).toBeVisible();
        expect(screen.getByText("Maple")).toBeVisible();
        expect(requestAssignmentsApi.list).toHaveBeenCalledWith({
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
        vi.mocked(requestAssignmentsApi.list).mockResolvedValue({
            assignments: [assignment],
            centres: projected ? sessions.map(({ centre_id, centre_name }) => ({ centre_id, centre_name })) : undefined,
        });
        vi.mocked(requestAssignmentsApi.update).mockResolvedValue({ assignment });
        vi.mocked(requestAssignmentsApi.create).mockResolvedValue({ assignment: { ...assignment, event_id: "102", id: "new" } });
        render(<Requests />);
        await user.click(screen.getByRole("button", { name: "Assignments" }));
        await user.click(await screen.findByRole("button", { name: "Edit" }));
        const location = screen.getByLabelText("Location");
        expect(location).toHaveAttribute("readonly");
        expect(location).toHaveValue("Cedar");
        expect(screen.getByText(/delete this assignment and recreate/i)).toBeVisible();
        await user.click(screen.getByRole("button", { name: "Update Assignment" }));
        expect(requestAssignmentsApi.update).toHaveBeenCalledWith("assign-1", {
            event_id: "101", term: "Fall 2026", instructor_label: "Coach Alex", expected_updated_at: VERSION,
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
            expect(requestAssignmentsApi.create).not.toHaveBeenCalled();
            await user.clear(location);
        }
        await user.type(location, "Cedar");
        await user.click(screen.getByRole("button", { name: "Save Assignment" }));
        expect(requestAssignmentsApi.create).toHaveBeenCalledWith(expect.objectContaining({ centre_id: CENTRE_ID }));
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
        expect(requestAssignmentsApi.create).not.toHaveBeenCalled();
    });
});
