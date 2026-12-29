import { fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { screen } from "../../test/render";
import { customRender } from "../../test/render";
import CsvSessionImportModal from "./CsvSessionImportModal";

describe("CsvSessionImportModal", () => {
    it("identifies an existing evening session from a morning upload without applying the file", async () => {
        const select = vi.fn();
        const morning = {
            sessionKey: "am", sourceSessionKeys: ["am"], rawLocations: ["Main Pool"],
            dayOfWeek: "Sa", sessionSeason: "Fall", sessionYear: 2026,
            startDate: "2026-09-05", endDate: "2026-10-31", location: "Main Pool",
            sessionStartTime24: "09:00", sessionEndTime24: "11:00", classCount: 1,
            studentCount: 5, waitlistCount: 0, courseCodes: ["123456"], matchedSession: null,
        };
        const evening = {
            ...morning, sessionKey: "pm", sourceSessionKeys: ["pm"],
            sessionStartTime24: "17:00", sessionEndTime24: "19:00",
            classCount: 2, courseCodes: ["00234567", "345678"],
            matchedSession: {
                id: "pm", label: "Evening", ownedByUser: true,
                session: {
                    id: "pm", team_id: null, created_by: "owner", session_day: "Sa",
                    session_season: "Fall", session_year: 2026, start_date: morning.startDate,
                    end_date: morning.endDate, location: morning.location, source_locations: morning.rawLocations,
                    session_start_time24: "17:00", session_end_time24: "19:00", instructors: [],
                },
            },
        };
        const rosters = (codes: string[], time: string) => codes.map(code => ({
            code, serviceName: "Otter", day: "Sa", time, location: "Main Pool",
            schedule: "", instructor: "", students: [],
        }));
        customRender(
            <CsvSessionImportModal open loading={false} processing={false} error="" fileName="roster.csv"
                candidates={[morning, evening]} onClose={vi.fn()} onSelectCandidate={select}
                schematicRosters={{
                    am: rosters(morning.courseCodes, "09:00-09:30"),
                    pm: rosters(evening.courseCodes, "17:00-17:30"),
                }} />,
        );
        const input = screen.getByLabelText(/Schematic file/);
        fireEvent.change(input, { target: { files: [new File(["Sam,Jo\n234567,345678"], "grid.csv")] } });
        const hint = await screen.findByText(/2 of 2 class codes/);
        expect(hint).toHaveTextContent(/Fall 2026.*5:00 PM.*7:00 PM.*Main Pool/);
        expect(screen.getByText(/already exists.*creating a new session/)).toBeInTheDocument();
        expect(screen.queryByText(/0 of 1 classes matched/)).toBeNull();
        expect(screen.queryByText(/Unrecognized codes/)).toBeNull();
        expect(screen.queryByRole("button", { name: "Use schematic" })).toBeNull();
        expect(select).not.toHaveBeenCalled();

        fireEvent.change(input, { target: { files: [new File(["Sam\n999999"], "other.csv")] } });
        expect(await screen.findByText(/Check the class codes/)).toBeInTheDocument();
        expect(screen.queryByText(/already exists/)).toBeNull();
    });

    it("allows an unfamiliar facility without a centre selector", () => {
        const select = vi.fn();
        customRender(
            <CsvSessionImportModal
                open
                loading={false}
                processing={false}
                error=""
                fileName="roster.csv"
                candidates={[
                    {
                        sessionKey: "session-1",
                        sourceSessionKeys: ["raw-1", "raw-2"],
                        rawLocations: ["Big Pool", "Small Pool"],
                        dayOfWeek: "Sa",
                        sessionSeason: "Winter",
                        sessionYear: 2026,
                        startDate: "2026-01-01",
                        endDate: "2026-03-01",
                        location: "Main Pool",
                        sessionStartTime24: "09:00",
                        sessionEndTime24: "11:00",
                        classCount: 2,
                        studentCount: 18,
                        waitlistCount: 0,
                        courseCodes: ["100", "200"],
                        matchedSession: null,
                    },
                ]}
                onClose={vi.fn()}
                onSelectCandidate={select}
                centres={[{ id: "one", name: "North" }, { id: "two", name: "South" }]}
            />,
        );

        expect(screen.getByText("Includes: Big Pool, Small Pool"))
            .toBeInTheDocument();
        const button = screen.getByRole("button", { name: /Create new session/ });
        expect(button).toBeEnabled();
        expect(screen.getByText(/shared centre directory/i)).toBeInTheDocument();
        expect(screen.queryByRole("combobox")).toBeNull();
        fireEvent.click(button);
        expect(select).toHaveBeenCalledWith(expect.objectContaining({ location: "Main Pool" }));
    });
});
