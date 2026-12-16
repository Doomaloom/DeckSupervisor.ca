import { useEffect, useState } from "react";

export type DataVersion = "legacy" | "rebuilt" | "unknown";

export async function readDataVersion(signal: AbortSignal): Promise<DataVersion> {
    const response = await fetch("/api/health?include=data-version", { cache: "no-store", redirect: "error", signal });
    if (!response.ok) return "unknown";
    switch (response.headers.get("X-Data-Version")) {
        case "1": return "legacy";
        case "2": return "rebuilt";
        default: return "unknown";
    }
}

// Reject stale answers on the first render after an identity transition.
export function useDataVersion(identity: string) {
    const [answer, setAnswer] = useState<{ identity: string; mode: DataVersion }>();
    useEffect(() => {
        const controller = new AbortController();
        setAnswer(undefined);
        void readDataVersion(controller.signal).catch(() => "unknown" as const).then(mode => {
            if (!controller.signal.aborted) setAnswer({ identity, mode });
        });
        return () => controller.abort();
    }, [identity]);
    return answer?.identity === identity ? answer.mode : "loading";
}
