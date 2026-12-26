import { useEffect, useMemo, useState } from "react";
import type { ClassRoster } from "../../../types/app";
import type { SchematicSheet } from "./schematicFile";
import { matchSchematic, type SheetMatch } from "./schematicMatch";

type Props = {
    rosters: ClassRoster[];
    onImport: (choice: SheetMatch) => void;
    disabled: boolean;
};

function codes(values: string[]) {
    return values.slice(0, 6).join(", ") + (values.length > 6 ? ` and ${values.length - 6} more` : "");
}

export default function SchematicUpload({ rosters, onImport, disabled }: Props) {
    const [file, setFile] = useState<File>();
    const [sheets, setSheets] = useState<SchematicSheet[]>();
    const [error, setError] = useState("");
    const [index, setIndex] = useState(0);

    useEffect(() => {
        if (!file) return;
        let active = true;
        import("./schematicFile").then(reader => reader.readSchematicFile(file)).then(result => {
            if (active) setSheets(result);
        }).catch(reason => {
            if (active) setError((reason instanceof Error && reason.message) || "Could not open this file.");
        });
        return () => { active = false; };
    }, [file]);

    const matches = useMemo(() => sheets && matchSchematic(sheets, rosters), [sheets, rosters]);
    const choices = matches?.filter(sheet => sheet.matched > 0) ?? [];
    const choice = choices[index] ?? matches?.[0];

    return (
        <div className="space-y-2 border-t border-secondary/20 pt-3 text-sm">
            <label className="block font-semibold">
                Schematic file (Excel .xlsx or CSV)
                <input type="file" accept=".xlsx,.csv" disabled={disabled}
                    className="mt-1 block min-h-11 w-full font-normal file:mr-2 file:min-h-11 file:rounded file:border file:border-secondary/20 file:bg-accent file:px-3 file:font-semibold"
                    onChange={event => {
                        setFile(event.target.files?.[0]);
                        setSheets(undefined);
                        setError("");
                        setIndex(0);
                    }} />
            </label>
            {error && <p role="alert" className="text-danger">{error}</p>}
            {choices.length > 1 && (
                <label className="block font-semibold">
                    Worksheet
                    <select className="mt-1 block min-h-11 w-full rounded border border-secondary/20 bg-accent px-2"
                        value={index} disabled={disabled} onChange={event => setIndex(Number(event.target.value))}>
                        {choices.map((sheet, i) => (
                            <option key={i} value={i}>{sheet.name} ({sheet.matched} of {rosters.length})</option>
                        ))}
                    </select>
                </label>
            )}
            <div role="status" className="space-y-1">
                {file && !sheets && !error && "Reading schematic…"}
                {matches && !choices.length && <p>No matching classes. Check the class codes or choose another file.</p>}
                {choice && <>
                    <p className="font-semibold">{choice.name} · {choice.matched} of {rosters.length} classes matched</p>
                    <ul>
                        {choice.columns.map(({ name, codes }, i) => (
                            <li key={i}>{name || `Instructor ${i + 1} (add name next)`} · {codes.length} {codes.length === 1 ? "class" : "classes"}</li>
                        ))}
                    </ul>
                    {!!choice.ambiguousCodes.length && <p>Ambiguous codes skipped: {codes(choice.ambiguousCodes)}</p>}
                    {!!choice.unmatchedCodes.length && <p>Unrecognized codes: {codes(choice.unmatchedCodes)}</p>}
                    {choice.matched > 0 && choice.matched < rosters.length && <p>Unmatched classes will remain unassigned.</p>}
                </>}
            </div>
            {choice && choice.matched > 0 && (
                <button type="button" disabled={disabled} onClick={() => onImport(choice)}
                    className="min-h-11 w-full rounded bg-primary px-4 py-2 font-semibold text-accent disabled:opacity-60 sm:w-auto">
                    Use schematic
                </button>
            )}
        </div>
    );
}
