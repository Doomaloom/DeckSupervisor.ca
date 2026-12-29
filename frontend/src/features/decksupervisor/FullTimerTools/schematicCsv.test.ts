import { describe, expect, it } from "vitest";
import { parseSchematicMakerCsv, readSchematicMakerCsv } from "./schematicCsv";

const header = "GroupName,ID,MainFacility,Day,Starts,Ends,Private\r\n";
const row = "Splash,123,Pool,Mo,09:00,09:30,";
const upload = (text: string) => new File([text], "classes.csv");

describe("schematic CSV reader", () => {
    it("discards large private columns and validates through EOF beyond 500 rows", async () => {
        const text = header + (row + "private".repeat(320) + "\r\n").repeat(501);
        const classes = await readSchematicMakerCsv(upload(text));
        expect(classes).toHaveLength(501);
        expect(JSON.stringify(classes)).not.toContain("private");
        await expect(readSchematicMakerCsv(upload(text + row + '"secret'))).rejects.toThrow(
            /^Malformed schematic CSV quoting\.$/,
        );
        await expect(readSchematicMakerCsv(upload(text + row + "secret,extra"))).rejects.toThrow(
            /^Invalid column count in row 503\.$/,
        );
    });

    it.each(['""', "é", "\r\n"])("preserves %j split between chunks", async split => {
        const prefix = header + row;
        const padding = "x".repeat(65536 - prefix.length - 5);
        const text = prefix + padding + '\r\n"A' + split + 'Splash",456,Pool,Mo,10:00,10:30,private';
        const classes = await readSchematicMakerCsv(upload(text));
        expect(classes[1].label).toBe('A' + (split === '""' ? '"Splash' : split + "Splash"));
        expect(classes).toEqual(parseSchematicMakerCsv(text));
    });

    it("uses the preferred aliases and the last duplicate header", () => {
        const text = "\uFEFFcode,ID,id,label,GroupName,Facility,DayOfTheWeek,start,end,Booked,Max\n" +
            "1,2,3,Other,Splash,Pool,Mo,09:00,09:30,4,-2";
        expect(parseSchematicMakerCsv(text)).toEqual([{
            code: "3", label: "Splash", location: "Pool", start: "09:00", end: "09:30",
            capacity: 0, registered: 4,
        }]);
    });

    it("stops when cancelled during a read", async () => {
        const controller = new AbortController();
        const pending = readSchematicMakerCsv(upload(header + row), controller.signal);
        controller.abort();
        await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    });
});
