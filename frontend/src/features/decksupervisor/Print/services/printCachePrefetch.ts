import type { SessionRecord } from "../../../../app/hooks/useCurrentSession";
import type { CurrentTerm } from "../../../../app/hooks/useCurrentTerm";
import { ensureCachedSchematicPdf } from "../../../../lib/cache/printPdfCache";
import type { CustomRoster } from "../../../../types/app";
import type { StoredCourseLayout } from "../../Schematic/utils/layout";
import { buildSchematicPrefetchPayloads } from "../utils/printPayloads";
import { fetchSchematicPdf } from "./printApi";

type PrefetchSchematicPdfsArgs = {
    day: string;
    sessionId: string;
    session: SessionRecord | null;
    term?: CurrentTerm | null;
    storedLayout?: StoredCourseLayout | null;
    customRostersOverride?: CustomRoster[];
};

export async function prefetchSchematicPdfs({
    day,
    sessionId,
    session,
    term,
    storedLayout,
    customRostersOverride,
}: PrefetchSchematicPdfsArgs): Promise<void> {
    if (!day || !sessionId) {
        return;
    }

    const payloads = buildSchematicPrefetchPayloads({
        day,
        sessionId,
        session,
        term,
        storedLayout,
        customRostersOverride,
    });

    await Promise.all(
        payloads.map(({ requestKey, payload }) =>
            ensureCachedSchematicPdf(
                sessionId,
                day,
                requestKey,
                () => fetchSchematicPdf(payload),
            )
        ),
    );
}
