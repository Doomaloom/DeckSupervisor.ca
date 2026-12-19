import { fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { screen } from "../../test/render";
import { customRender } from "../../test/render";
import CsvSessionImportModal from "./CsvSessionImportModal";

describe("CsvSessionImportModal", () => {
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
