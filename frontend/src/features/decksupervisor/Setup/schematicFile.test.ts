import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { readSchematicFile } from "./schematicFile";
import { matchSchematic } from "./schematicMatch";

function workbook(row: string) {
    const bytes = zipSync({
        "xl/workbook.xml": strToU8(`<workbook xmlns:r="urn:relationships"><sheets>
            <sheet name="Monday" r:id="b"/><sheet name="Tuesday" r:id="a"/>
        </sheets></workbook>`),
        "xl/_rels/workbook.xml.rels": strToU8(`<Relationships>
            <Relationship Id="a" Type="urn:rel/worksheet" Target="/xl/worksheets/sheet1.xml"/>
            <Relationship Id="b" Type="urn:rel/worksheet" Target="worksheets/sheet2.xml"/>
        </Relationships>`),
        "xl/sharedStrings.xml": strToU8("<sst><si><r><t>Jos</t></r><r><t>é</t></r></si></sst>"),
        "xl/worksheets/sheet1.xml": strToU8(`<worksheet><sheetData><row>
            <c t="inlineStr"><is><t>Sam</t></is></c><c><f>2+3</f><v>10</v></c>
        </row></sheetData></worksheet>`),
        "xl/worksheets/sheet2.xml": strToU8(`<worksheet><sheetData>${row}</sheetData></worksheet>`),
    });
    return new File([new Uint8Array(bytes)], "Schedule.xlsx");
}

describe("readSchematicFile", () => {
    it("keeps workbook order, sparse positions, rich strings and cached numbers", async () => {
        const file = workbook(`<row r="6"><c r="B6" t="s"><v>0</v></c><c r="AA6"><v>12345</v></c></row>`);
        const sheets = await readSchematicFile(file);
        expect(sheets[0]).toEqual({
            name: "Monday",
            rows: [[], [], [], [], [], ["", "José", ...Array(24).fill(""), "12345"]],
        });
        expect(sheets[1]).toEqual({ name: "Tuesday", rows: [["Sam", "10"]] });
    });

    it("uses the instructor row above private lesson names, including blank instructor cells", async () => {
        const file = workbook(`
            <row r="5"><c r="B5" t="inlineStr"><is><t>Instructors / Level</t></is></c></row>
            <row r="6"><c r="C6" t="s"><v>0</v></c></row>
            <row r="9">
                <c r="B9" t="inlineStr"><is><t>Jamie</t></is></c>
                <c r="C9" t="inlineStr"><is><t>Taylor</t></is></c>
            </row>
            <row r="10"><c r="C10" t="inlineStr"><is><t>Private Lesson</t></is></c></row>
            <row r="11"><c r="B11"><v>123456.0</v></c><c r="C11"><v>234567.0</v></c></row>
        `);
        const sheets = await readSchematicFile(file);
        const [match] = matchSchematic(sheets, ["123456", "234567"].map(code => ({ code, serviceName: "Private Lesson" })));
        expect(match.columns).toEqual([
            { name: "", codes: ["123456"] },
            { name: "José", codes: ["234567"] },
        ]);
    });

    it("keeps sparse source coordinates and ignores fractional Excel times that resemble codes", async () => {
        const file = workbook(`
            <row r="4"><c r="C4" t="s"><v>0</v></c></row>
            <row r="5"><c r="A5"><v>0.123456</v></c><c r="C5" t="inlineStr"><is><t>Jo</t></is></c></row>
            <row r="8"><c r="C8"><v>123456</v></c></row>
        `);
        const sheets = await readSchematicFile(file);
        const [match] = matchSchematic(sheets, [{ code: "123456", serviceName: "Otter" }]);
        expect(match.worksheet).toEqual({ rows: sheets[0].rows, columns: [2], nameRow: 3 });
        expect(match.columns).toEqual([{ name: "José", codes: ["123456"] }]);
    });

    it("matches zero-padded Excel text to the original roster code", async () => {
        const file = workbook(`
            <row><c t="s"><v>0</v></c></row>
            <row><c t="inlineStr"><is><t>0000123456</t></is></c></row>
        `);
        const sheets = await readSchematicFile(file);
        const [match] = matchSchematic(sheets, [{ code: "0123456", serviceName: "Otter" }]);
        expect(match.columns).toEqual([{ name: "José", codes: ["0123456"] }]);
    });

    it("matches quoted names below unrelated numeric references in a CSV with a BOM", async () => {
        const file = new File(['\uFEFF999999,,\r\n"Lee, Sam",,"López, Ana"\r\n123456,,234567'], "Tuesday.CSV");
        const sheets = await readSchematicFile(file);
        expect(sheets[0].rows[1]).toEqual(["Lee, Sam", "", "López, Ana"]);
        const [match] = matchSchematic(sheets, ["123456", "234567"].map(code => ({ code, serviceName: "Otter" })));
        expect(match.columns).toEqual([
            { name: "Lee, Sam", codes: ["123456"] },
            { name: "López, Ana", codes: ["234567"] },
        ]);
        expect(match.unmatchedCodes).toEqual(["999999"]);
    });

    it("preserves blank CSV rows around names and counts quoted multiline cells as one row", async () => {
        const file = new File(['\r\nSam\r\n\r\n"123456\r\n234567"\r\n'], "Monday.csv");
        const sheets = await readSchematicFile(file);
        const [match] = matchSchematic(sheets, ["123456", "234567"].map(code => ({ code, serviceName: "Otter" })));
        expect(match.worksheet).toEqual({
            rows: [[""], ["Sam"], [""], ["123456\r\n234567"]],
            columns: [0],
            nameRow: 1,
        });
        expect(match.columns).toEqual([{ name: "Sam", codes: ["123456", "234567"] }]);
    });

    it("accepts a single column with a multiline quoted cell and escaped quotes", async () => {
        const file = new File(['Sam\n"123456\n""234567""; notes"'], "one.csv");
        expect(await readSchematicFile(file)).toEqual([{ name: "one", rows: [["Sam"], ['123456\n"234567"; notes']] }]);
    });

    it("rejects an unclosed quote instead of merging class assignments", async () => {
        const file = new File(['Time,Sam,Jo\n4pm,"123456,234567'], "broken.csv");
        await expect(readSchematicFile(file)).rejects.toThrow("unclosed quote");
    });

    it.each([";", "\t", "|"])("rejects a schematic using %j between columns", async delimiter => {
        const file = new File([`Sam${delimiter}Jo\n123456${delimiter}234567`], "other.csv");
        await expect(readSchematicFile(file)).rejects.toThrow("comma-separated");
    });

    it("rejects unsupported and damaged files", async () => {
        await expect(readSchematicFile(new File([], "old.xls"))).rejects.toThrow("Choose");
        await expect(readSchematicFile(new File(["broken"], "bad.xlsx"))).rejects.toThrow("Could not read");
    });

    it.each(["XFD1", "B1048576"])("rejects sparse extremes at %s", async ref => {
        const file = workbook(`<row r="${ref.match(/\d+/)?.[0]}"><c r="${ref}"><v>1</v></c></row>`);
        await expect(readSchematicFile(file)).rejects.toThrow("too large");
    });
});
