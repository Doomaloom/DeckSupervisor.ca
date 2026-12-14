// The order swimmers are listed in on Rosters and the blank attendance sheets.
// Attendance and Results reuses it so completed sheets list rows the same way.
export function compareStudentNames(
    a: { name: string },
    b: { name: string },
) {
    return a.name.localeCompare(b.name, "en", { sensitivity: "base" });
}
