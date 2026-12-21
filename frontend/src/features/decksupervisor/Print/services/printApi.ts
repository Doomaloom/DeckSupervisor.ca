import type { MasterlistPdfRequest, SchematicPdfRequest, } from "../../../../shared/pdf/types";

type SchematicPdfPayload = Record<string, unknown>;
type MasterlistPayload = Record<string, unknown>;

export async function fetchSchematicPdf(
    payload: SchematicPdfPayload,
): Promise<Blob> {
    const { generateSchematicPdf } = await import("../../../../shared/pdf/schematic/generateSchematicPdf");
    return (await generateSchematicPdf(payload as SchematicPdfRequest)).blob;
}

export async function fetchMasterlistPdf(
    body: MasterlistPayload,
): Promise<Blob> {
    const { generateMasterlistPdf } = await import("../../../../shared/pdf/masterlist/generateMasterlistPdf");
    return (await generateMasterlistPdf(
        body as unknown as MasterlistPdfRequest,
    ))
        .blob;
}

export async function fetchMasterlistPreviewPdf(
    body: MasterlistPayload,
): Promise<Blob> {
    return fetchMasterlistPdf(body);
}

export async function fetchBlankPdf(payload: {
    orientation: "portrait" | "landscape";
    rotateCounterClockwise90?: boolean;
}): Promise<Blob> {
    const { createBlankPdf } = await import("../../../../shared/pdf");
    return createBlankPdf(payload);
}
