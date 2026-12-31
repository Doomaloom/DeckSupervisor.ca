import { useEffect, useId, useMemo, useRef, useState } from "react";
import { TableCellsIcon } from "@heroicons/react/24/outline";
import type { ClassRoster } from "../../../types/app";
import { planClasses, schematicAssignments } from "../../../shared/csv/sessionImport";
import { matchSchematic, worksheetName, type SheetMatch } from "./schematicMatch";
import InstructorLinkGrid, { type LinkLookup } from "./InstructorLinkGrid";
import type { LinkChoice } from "./StartingDraft";
import WorksheetPicker, { columnLetter } from "./WorksheetPicker";

type Links = (LinkChoice | null)[];
type Props = {
    lookup?: LinkLookup;
    rosters: ClassRoster[];
    onImport: (choice: SheetMatch | undefined, names: string[], draft?: boolean, links?: Links) => void;
    disabled: boolean;
    savedDraft?: PreparationDraft;
    onBack?: (draft: PreparationDraft) => void;
    getSessionHint?: (codes: ReadonlySet<string>) => { summary: string; existing: boolean } | undefined;
};

type Draft = { names: string[]; sources: (number | null)[] };
// Only the active candidate needs a parsed workbook. Reopen its file on return.
export type PreparationDraft = {
    source?: { file: File };
    index: number;
    excel: boolean;
    manual?: Draft;
    linksBySource?: Record<string, Links>;
    histories: Record<number, Draft[]>;
};

const panel = "min-w-0 space-y-3 rounded-lg border border-secondary/20 bg-accent p-3 sm:p-5";
const primary = "min-h-11 rounded bg-primary px-4 py-2 font-semibold text-accent disabled:opacity-50 max-sm:w-full";
const action = "min-h-11 rounded border border-primary px-3 py-2 font-semibold text-primary disabled:opacity-50 max-sm:w-full";

function codes(values: string[]) {
    return values.slice(0, 6).join(", ") + (values.length > 6 ? ` and ${values.length - 6} more` : "");
}

function classCount(codes: string[] = []) {
    return `${codes.length} ${codes.length === 1 ? "class" : "classes"}`;
}

function prepare(rosters: ClassRoster[], choice?: SheetMatch) {
    try {
        const { extra, rows } = planClasses(rosters, [], [], choice?.columns);
        const names = extra.map((_, i) => choice?.columns[i]?.name ?? "");
        const sources = choice?.columns.map(column => column.name ? choice.worksheet?.nameRow ?? null : null) ?? [];
        const classCodes = extra.map(slot => rows.filter(row => row.session_instructor_id === slot).map(row => row.code));
        return { names, sources, classCodes };
    } catch (reason) {
        return { error: reason instanceof Error ? reason.message : "Could not plan instructor assignments." };
    }
}

export default function SchematicUpload({ lookup, rosters, onImport, disabled, getSessionHint, savedDraft, onBack }: Props) {
    const input = useRef<HTMLInputElement>(null);
    const errorId = useId();
    const [source, setSource] = useState(savedDraft?.source);
    const fileName = source?.file.name;
    const [matches, setMatches] = useState<SheetMatch[]>();
    const [error, setError] = useState("");
    const [index, setIndex] = useState(savedDraft?.index ?? 0);
    const [excel, setExcel] = useState(savedDraft?.excel ?? false);
    const [expanded, setExpanded] = useState(false);
    const [manual, setManual] = useState(savedDraft?.manual);
    const [histories, setHistories] = useState(savedDraft?.histories ?? {});

    const [linksBySource, setLinksBySource] = useState(savedDraft?.linksBySource ?? {});
    const confirm = useRef<HTMLDialogElement>(null);
    const [saveForLater, setSaveForLater] = useState(false);

    function switchToManualEntry() {
        setExpanded(false);
        setExcel(false);
    }

    function replaceFile(file: File) {
        setSource({ file });
        setMatches(undefined);
        setError("");
        setIndex(0);
        setHistories({});
        setLinksBySource({ manual: linksBySource.manual ?? [] });
        setExcel(true);
        setExpanded(false);
    }

    useEffect(() => {
        if (!source) return;
        let cancelled = false;
        async function read(file: File) {
            try {
                const { readSchematicFile } = await import("./schematicFile");
                if (cancelled) return;
                const sheets = await readSchematicFile(file);
                if (!cancelled) setMatches(matchSchematic(sheets, rosters));
            } catch (reason) {
                if (!cancelled) setError(reason instanceof Error ? reason.message : "Could not open this file.");
            }
        }
        void read(source.file);
        return () => { cancelled = true; };
    }, [source, rosters]);

    const choices = matches?.filter(sheet => sheet.matched > 0) ?? [];
    const hint = matches && !choices.length
        ? getSessionHint?.(new Set(matches.flatMap(sheet => sheet.unmatchedCodes)))
        : undefined;
    const choice = excel ? choices[index] : undefined;
    const review = choice ?? matches?.[0];
    const blankCodes = useMemo(() => choice ? schematicAssignments(rosters, choice.columns).blankCodes : [], [rosters, choice]);
    const sheetPlan = useMemo(() => choice && prepare(rosters, choice), [rosters, choice]);
    const usingSheet = !!sheetPlan?.names;
    const manualPlan = useMemo(() => prepare(rosters), [rosters]);
    const plan = usingSheet ? sheetPlan : manualPlan;
    const initial = plan.names ? plan : undefined;
    const needsManualChoice = excel && !usingSheet;
    const history = histories[index] ?? [];
    const draft = initial && ((usingSheet ? history[history.length - 1] : manual) ?? initial);
    const names = draft?.names.map(name => name.trim()) ?? [];
    // PostgreSQL char_length counts code points. Stop at 201 even for large worksheet notes.
    const tooLong = names.map(name => /^.{201}/su.test(name));
    const filled = names.filter(Boolean).length;
    const cannotSave = disabled || !filled || tooLong.some(Boolean);

    const sourceKey = usingSheet ? index : "manual";
    const links = names.map((_, i) => lookup ? linksBySource[sourceKey]?.[i] ?? null : null);
    const linked = links.filter(Boolean).length;

    function updateLinks(next: Links) {
        setLinksBySource({ ...linksBySource, [sourceKey]: next });
    }

    // Undo restores worksheet names only. A changed name or cell needs a fresh link.
    function retainUnchanged(next: Draft) {
        updateLinks(links.map((link, i) =>
            next.names[i] === draft?.names[i] && next.sources[i] === draft?.sources[i] ? link : null));
    }

    function closeConfirmation() {
        const dialog = confirm.current!;
        if (dialog.close) dialog.close();
        else dialog.open = false;
    }

    function submit(later: boolean) {
        if (linked) {
            setSaveForLater(later);
            const dialog = confirm.current!;
            if (dialog.showModal) dialog.showModal();
            else dialog.open = true;
        } else if (later) onImport(choice, names, true);
        else onImport(choice, names);
    }

    function edit(next: Draft) {
        retainUnchanged(next);
        if (usingSheet) setHistories({ ...histories, [index]: [...history.slice(-49), next] });
        else setManual(next);
    }

    function select(sources: (number | null)[], column?: number) {
        const sheet = choice?.worksheet;
        if (!sheet || !draft) return;
        const names = [...draft.names];
        sheet.columns.forEach((sourceColumn, i) => {
            if (column !== undefined && i !== column) return;
            const row = sources[i];
            names[i] = row == null ? "" : worksheetName(sheet.rows[row]?.[sourceColumn] ?? "");
        });
        edit({ sources, names });
    }

    return (
        <div className="grid min-w-0 gap-4">
            <section className={panel}>
                <div className="flex flex-wrap items-center gap-3">
                    <div className="grid min-w-0 flex-1 basis-72 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1">
                        <TableCellsIcon aria-hidden="true" className="size-6 text-primary" />
                        <h2 className="truncate text-lg font-semibold" title={excel ? fileName : undefined}>
                            {excel ? fileName : "Import from Excel"}
                        </h2>
                        <p className="col-span-2 text-sm text-secondary/80 sm:col-span-1 sm:col-start-2">
                            {!excel ? "Use a schematic (.xlsx or CSV) to fill in instructor names and class assignments."
                                : usingSheet ? "Review the names below. If needed, select the correct cells in the worksheet or type a name directly."
                                : "You can also enter instructor names manually below."}
                        </p>
                    </div>
                    {excel ? <div className="flex w-full flex-wrap gap-3">
                        {choice?.worksheet && usingSheet && <button type="button" className={action} disabled={disabled}
                            aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                            {expanded ? "Hide worksheet" : "Make assignment corrections"}
                        </button>}
                        <button type="button" className={action} disabled={disabled} onClick={() => input.current?.click()}>Change schematic</button>
                        {usingSheet && <button type="button" className={action} disabled={disabled} onClick={switchToManualEntry}>Use manual entry</button>}
                    </div> : (
                        <button type="button" className={primary} disabled={disabled}
                            onClick={() => fileName ? setExcel(true) : input.current?.click()}>
                            {fileName ? "Resume Excel import" : "Upload schematic"}
                        </button>
                    )}
                    <input type="file" aria-label="Schematic file (Excel .xlsx or CSV)" accept=".xlsx,.csv" disabled={disabled}
                        ref={input} hidden onChange={event => {
                            const next = event.currentTarget.files?.[0];
                            event.currentTarget.value = "";
                            if (next) replaceFile(next);
                        }} />
                </div>
                {excel && <div className="space-y-2 text-sm">
                    {error && <p role="alert" className="text-danger">{error}</p>}
                    {choices.length > 1 && (
                        <label className="block font-semibold">
                            Worksheet
                            <select className="mt-1 block min-h-11 w-full rounded border border-secondary/20 bg-accent px-2"
                                value={index} disabled={disabled} onChange={event => {
                                    setIndex(Number(event.target.value));
                                    setExpanded(false);
                                }}>
                                {choices.map((sheet, i) => (
                                    <option key={i} value={i}>{sheet.name} ({sheet.matched} of {rosters.length})</option>
                                ))}
                            </select>
                        </label>
                    )}
                    <div role="status">
                        {!matches && !error && "Reading schematic…"}
                        {hint && <>
                            <p>No matching classes for this session.</p>
                            <p className="font-semibold">{hint.summary}</p>
                            {hint.existing && <p>That session already exists. Schematic uploads are only available when creating a new session.</p>}
                        </>}
                        {matches && !choices.length && !hint && <p>No matching classes. Check the class codes or choose another file.</p>}
                        {review && !hint && <p className="font-semibold">{review.name} · {review.matched} of {rosters.length} classes matched</p>}
                    </div>
                    {!!review?.ambiguousCodes.length && <p>Ambiguous codes skipped: {codes(review.ambiguousCodes)}</p>}
                    {!hint && !!review?.unmatchedCodes.length && <p>Unrecognized codes: {codes(review.unmatchedCodes)}</p>}
                    {!!blankCodes.length && <p>Classes going into blank instructor columns · {blankCodes.join(", ")}</p>}
                    {choice?.worksheet && usingSheet && draft && expanded && (
                        <WorksheetPicker key={index} sheet={choice} sources={draft.sources} disabled={disabled} onChange={select} />
                    )}
                    {sheetPlan?.error && <p role="alert" className="text-danger">{sheetPlan.error}</p>}
                    {choice && <details open={!!sheetPlan?.error}>
                        <summary className="cursor-pointer py-2 font-medium">Class assignments</summary>
                        <ul className="space-y-1 [overflow-wrap:anywhere]">
                            {choice.columns.map(({ name, codes }, i) => (
                                <li key={i}>
                                    <span className="font-medium">{(usingSheet ? draft?.names[i] : name) || `Instructor ${i + 1}`} · {classCount(codes)}</span>
                                    <span className="text-secondary/80"> · {codes.join(", ")}</span>
                                </li>
                            ))}
                        </ul>
                    </details>}
                </div>}
            </section>
            {!excel && <div className="flex items-center gap-3 text-sm font-medium text-secondary/75">
                <hr className="flex-1 border-secondary/20" />OR<hr className="flex-1 border-secondary/20" />
            </div>}
            {plan.error && <p role="alert" className="text-danger">{plan.error}</p>}
            {draft && initial && <section className={panel}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-lg font-semibold">{usingSheet ? "Review instructor names" : "Enter names manually"}</h2>
                    <span className="text-sm text-secondary/80">{filled} of {names.length} filled</span>
                    {usingSheet && <div className="flex gap-2">
                        <button type="button" disabled={disabled || !history.length} className={action}
                            onClick={() => {
                                retainUnchanged(history[history.length - 2] ?? initial);
                                setHistories({ ...histories, [index]: history.slice(0, -1) });
                            }}>Undo</button>
                        <button type="button" disabled={disabled || draft === initial} className={action}
                            onClick={() => edit(initial)}>Reset to auto</button>
                    </div>}
                </div>
                {needsManualChoice && <p className="text-sm text-secondary/80">
                    Choose “Use manual entry” to continue with these names without the schematic.
                </p>}
                <InstructorLinkGrid key={sourceKey} lookup={lookup} names={names} links={links} disabled={disabled}
                    onLink={(slot, account) => updateLinks(links.map((link, i) => i === slot ? account : link))}
                    renderField={i => (
                        <div key={i} className="flex items-end gap-2">
                            <label className="min-w-0 flex-1 text-sm font-medium">
                                Instructor {i + 1}
                                {usingSheet && <span className="font-normal text-secondary/75">
                                    {draft.sources[i] != null && choice?.worksheet
                                        ? ` · ${columnLetter(choice.worksheet.columns[i])}${draft.sources[i] + 1}`
                                        : " · Manual"}
                                    {" · "}{classCount(initial.classCodes[i])}
                                </span>}
                                <input aria-label={`Instructor ${i + 1}`} className="mt-1 block min-h-11 w-full rounded border border-secondary/30 bg-accent px-3 text-base"
                                    aria-invalid={tooLong[i] || undefined} aria-describedby={tooLong[i] ? `${errorId}-${i}` : undefined}
                                    placeholder="Enter name" disabled={disabled} value={draft.names[i]} onChange={event => edit({
                                        names: draft.names.map((value, j) => j === i ? event.target.value : value),
                                        sources: draft.sources.map((row, j) => j === i ? null : row),
                                    })} />
                                {tooLong[i] && <span id={`${errorId}-${i}`} role="alert" className="block text-danger">
                                    Instructor {i + 1} must be 200 characters or fewer.
                                </span>}
                            </label>
                            {i >= initial.names.length && <button type="button" className="min-h-11 text-sm underline"
                                aria-label={`Remove instructor ${i + 1}`} disabled={disabled}
                                onClick={() => {
                                    setManual({ ...draft, names: draft.names.filter((_, j) => j !== i) });
                                    updateLinks(links.filter((_, j) => j !== i));
                                }}>Remove</button>}
                        </div>
                    )} />
                {!usingSheet && names.length < 100 && <button type="button" disabled={disabled} className="min-h-11 text-sm font-semibold underline"
                    onClick={() => edit({ ...draft, names: [...draft.names, ""] })}>+ Add another instructor</button>}
                {filled < names.length && <p className="text-sm text-secondary/80">
                    {filled ? "Blank columns will stay unassigned." : "Enter a name to continue."}
                </p>}
                {needsManualChoice ? (
                    <button type="button" className={action} disabled={disabled} onClick={switchToManualEntry}>Use manual entry</button>
                ) : <div className="flex flex-wrap items-center gap-3">
                    <button type="button" className={primary} disabled={cannotSave}
                        onClick={() => submit(false)}>Create session and continue to schedule</button>
                    <button type="button" disabled={cannotSave} className="min-h-11 font-semibold underline disabled:opacity-50 max-sm:w-full"
                        onClick={() => submit(true)}>Save for later</button>
                </div>}
                {!!linked && <dialog ref={confirm} aria-label="Confirm instructor access"
                    className="m-auto max-h-[90dvh] w-[min(32rem,94vw)] space-y-4 overflow-y-auto rounded-lg bg-accent p-5 text-text backdrop:bg-black/50">
                    <h2 className="text-xl font-semibold">Confirm instructor access</h2>
                    <p>{linked} {linked === 1 ? "account will" : "accounts will"} get access to their assigned classes. Unlinked instructors keep their names on the schedule.</p>
                    <ul className="space-y-2 [overflow-wrap:anywhere]">
                        {links.map((account, i) => account && <li key={i}>
                            Instructor {i + 1} · <strong>{names[i]}</strong> → {account.display_name}{account.detail && ` · ${account.detail}`}
                            <p className="text-sm text-secondary/80">
                                {classCount(initial.classCodes[i])}
                                {!!initial.classCodes[i]?.length && ` · ${initial.classCodes[i].join(", ")}`}
                            </p>
                        </li>)}
                    </ul>
                    <div className="flex flex-wrap gap-2">
                        <button type="button" className={action} onClick={closeConfirmation}>Keep reviewing</button>
                        <button type="button" className={primary} disabled={cannotSave} onClick={() => {
                            closeConfirmation();
                            onImport(choice, names, saveForLater, links);
                        }}>
                            {saveForLater ? "Confirm and save for later" : "Confirm and create session"}
                        </button>
                    </div>
                </dialog>}
            </section>}
            {onBack && <button type="button" disabled={disabled}
                onClick={() => onBack({ source, index, excel, manual, histories, linksBySource })}
                className="min-h-11 justify-self-start rounded border border-secondary/25 bg-accent px-4 font-semibold disabled:opacity-50">
                Back to sessions
            </button>}
        </div>
    );
}
