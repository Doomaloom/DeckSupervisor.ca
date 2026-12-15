import { useLayoutEffect, useRef, useState } from "react";
import { ActionButton } from "../../general-components";
import type { ReportSubmission, ReportTemplateVersion } from "./types";
import { normalizeChoices, normalizeFieldType } from "./utils";

type ReportPrintButtonProps = {
    sessionId: string;
    templateId: string;
    submissionId: string;
    versionNo: number;
    onPrint: () => Promise<{ submission: ReportSubmission; version: ReportTemplateVersion }>;
    disabled?: boolean;
};

type PrintJob = { dispose?: () => void };

const PRINT_STYLE = `
    body { font: 11pt system-ui, sans-serif; color: #171717; margin: 24px; }
    h1 { font-size: 20pt; margin: 0 0 8px; }
    h2 { font-size: 12pt; margin: 16px 0 4px; break-after: avoid; }
    p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
    table { border-collapse: collapse; width: 100%; table-layout: fixed; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; }
    th, td {
        border: 1px solid #888; padding: 4px 6px; text-align: left;
        vertical-align: top; white-space: pre-wrap; overflow-wrap: anywhere;
    }
`;

function appendText<K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text: string) {
    const element = parent.ownerDocument.createElement(tag);
    element.textContent = text;
    parent.append(element);
    return element;
}

function choiceLabel(field: Parameters<typeof normalizeChoices>[0], value: string) {
    return normalizeChoices(field).find((choice) => choice.id === value)?.label ?? value;
}

function writeReport(doc: Document, submission: ReportSubmission, version: ReportTemplateVersion) {
    doc.title = version.title;
    appendText(doc.head, "style", PRINT_STYLE);
    appendText(doc.body, "h1", version.title);
    appendText(doc.body, "p", `Version V${version.version_no} · Revision ${submission.revision}`);

    for (const field of version.fields) {
        if (!Object.prototype.hasOwnProperty.call(submission.answers, field.id)) continue;
        const answer = submission.answers[field.id];
        appendText(doc.body, "h2", field.label);
        const type = normalizeFieldType(field.type);

        if (type === "table" && Array.isArray(answer)) {
            const columns = field.columns ?? [];
            const table = doc.createElement("table");
            doc.body.append(table);
            const header = table.createTHead().insertRow();
            for (const column of columns) {
                appendText(header, "th", column.label).scope = "col";
            }
            const body = table.createTBody();
            for (const cells of answer) {
                if (typeof cells !== "object" || cells === null) continue;
                const row = body.insertRow();
                for (const column of columns) {
                    const value = Object.prototype.hasOwnProperty.call(cells, column.id) ? cells[column.id] : undefined;
                    const text = typeof value === "string" && normalizeFieldType(column.type) === "choice"
                        ? choiceLabel(column, value)
                        : String(value ?? "");
                    appendText(row, "td", text);
                }
            }
        } else if (type === "multi_choice" && Array.isArray(answer)) {
            const choices = answer.filter((value): value is string => typeof value === "string");
            appendText(doc.body, "p", choices.map((value) => choiceLabel(field, value)).join(", "));
        } else if (typeof answer === "boolean") {
            appendText(doc.body, "p", answer ? "Yes" : "No");
        } else if (typeof answer === "string" || typeof answer === "number") {
            const text = type === "choice" && typeof answer === "string"
                ? choiceLabel(field, answer)
                : String(answer);
            appendText(doc.body, "p", text);
        }
    }
}

function ScopedReportPrintButton({
    sessionId, templateId, submissionId, versionNo, onPrint, disabled,
}: ReportPrintButtonProps) {
    const jobRef = useRef<PrintJob | null>(null);
    const [preparing, setPreparing] = useState(false);
    const [error, setError] = useState(false);

    useLayoutEffect(() => () => {
        const job = jobRef.current;
        jobRef.current = null;
        job?.dispose?.();
    }, []);

    async function handlePrint() {
        if (jobRef.current) return;
        const job: PrintJob = {};
        jobRef.current = job;
        setPreparing(true);
        setError(false);

        const finish = () => {
            job.dispose?.();
            if (jobRef.current !== job) return;
            jobRef.current = null;
            setPreparing(false);
        };

        try {
            const { submission, version } = await onPrint();
            if (jobRef.current !== job) return;
            if (submission.id !== submissionId || submission.session_id !== sessionId ||
                submission.template_id !== templateId || submission.version_no !== versionNo ||
                version.template_id !== templateId || version.version_no !== versionNo) {
                throw new Error("Report selection changed");
            }

            const frame = document.createElement("iframe");
            frame.title = "Report print preview";
            frame.tabIndex = -1;
            frame.setAttribute("aria-hidden", "true");
            frame.setAttribute("sandbox", "allow-same-origin allow-modals");
            Object.assign(frame.style, { position: "fixed", width: "1px", height: "1px", border: "0", clipPath: "inset(50%)" });
            document.body.append(frame);
            const printWindow = frame.contentWindow;
            let timeout: number | undefined;
            job.dispose = () => {
                window.clearTimeout(timeout);
                printWindow?.removeEventListener("afterprint", finish);
                frame.remove();
            };
            if (!printWindow || !frame.contentDocument) throw new Error("Print preview unavailable");

            writeReport(frame.contentDocument, submission, version);
            printWindow.addEventListener("afterprint", finish, { once: true });
            printWindow.print();
            if (jobRef.current === job) timeout = window.setTimeout(finish, 60_000);
        } catch {
            if (jobRef.current === job) setError(true);
            finish();
        }
    }

    return (
        <>
            <ActionButton
                size="sm"
                variant="outline"
                disabled={disabled || preparing}
                onClick={() => void handlePrint()}
            >
                {preparing ? "Preparing print…" : "Print Report"}
            </ActionButton>
            {error && <span role="alert" className="text-sm text-red-700">Unable to print this report.</span>}
        </>
    );
}

export function ReportPrintButton(props: ReportPrintButtonProps) {
    const key = JSON.stringify([props.sessionId, props.templateId, props.submissionId, props.versionNo]);
    return <ScopedReportPrintButton key={key} {...props} />;
}
