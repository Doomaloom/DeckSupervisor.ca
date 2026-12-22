import { generateMasterlistPdf } from "../../../../shared/pdf/masterlist/generateMasterlistPdf";
import { renderSchematicPages } from "../../../../shared/pdf/schematic/generateSchematicPdf";
import type { MasterlistPdfRequest, SchematicPdfRequest } from "../../../../shared/pdf/types";

export type PdfJob =
    | { kind: "masterlist"; body: MasterlistPdfRequest }
    | { kind: "schematic"; body: SchematicPdfRequest };
export type PdfRequest = PdfJob & { id: number };
export type PdfResponse = { id: number; blob?: Blob };

// Use the same document components, fonts and pagination as the main thread.
// Only the finished PDF crosses back to the page.
self.onmessage = async ({ data }: MessageEvent<PdfRequest>) => {
    const { id } = data;
    try {
        const { blob } = data.kind === "masterlist"
            ? await generateMasterlistPdf(data.body)
            : await renderSchematicPages(data.body);
        self.postMessage({ id, blob } satisfies PdfResponse);
    } catch {
        self.postMessage({ id } satisfies PdfResponse);
    }
};
