import type { buildRosterGroups } from "../Rosters/utils";

export const concatPdfs = async (
    pdfs: Array<{ blob: Blob; filename: string }>,
    options: { filename: string; title: string },
) => {
    const { mergePdfs } = await import("../../../shared/pdf");
    return mergePdfs(pdfs.map((pdf) => pdf.blob), options);
};

export const groupRostersByInstructor = (
    rosterGroups: ReturnType<typeof buildRosterGroups>,
) => {
    const grouped = new Map<string, typeof rosterGroups>();
    rosterGroups.forEach((roster) => {
        const name = roster.instructor?.trim();
        if (!name) {
            return;
        }
        const existing = grouped.get(name);
        if (existing) {
            existing.push(roster);
        } else {
            grouped.set(name, [roster]);
        }
    });
    return grouped;
};
