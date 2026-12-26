import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { readSchematicFile } from "./schematicFile";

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

    it("reads a quoted CSV with a BOM", async () => {
        const file = new File(['\uFEFF"Lee, Sam",,00123\r\n'], "Tuesday.CSV");
        expect(await readSchematicFile(file)).toEqual([{ name: "Tuesday", rows: [["Lee, Sam", "", "00123"]] }]);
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
