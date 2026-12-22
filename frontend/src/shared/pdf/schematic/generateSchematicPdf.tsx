import { renderPdfArtifact } from "../renderPdf";
import type { SchematicPdfRequest } from "../types";
import { SchematicDocument } from "./SchematicDocument";

export async function renderSchematicPages(request: SchematicPdfRequest) {
    if (!request.columns?.length) {
        throw new Error("No schematic data found for the selected day.");
    }
    return renderPdfArtifact(
        <SchematicDocument request={request} />,
        {
            title: "Schematic",
            filename: `schematic-${new Date().toISOString().slice(0, 10)}.pdf`,
        },
    );
}

export async function generateSchematicPdf(request: SchematicPdfRequest) {
    const artifact = await renderSchematicPages(request);
    if (request.rotateCounterClockwise90) {
        const { rotatePdf } = await import("../pdfUtils");
        artifact.blob = await rotatePdf(artifact.blob, 270);
    }
    return artifact;
}
