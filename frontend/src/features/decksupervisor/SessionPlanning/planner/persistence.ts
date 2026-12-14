import type { PlannerDataset } from "../../../../types/planner";
import { getStoredItem, setStoredItem } from "../../../../lib/storage/browserStorage";
import { getScopedKey } from "../../../../lib/storage/storageScope";
import { normalizePlannerDataset } from "./dataset";

const plannerDatasetKey = () => getScopedKey("sessionPlannerDataset");

export function loadPlannerDataset(): PlannerDataset | null {
    if (typeof window === "undefined") {
        return null;
    }
    const stored = getStoredItem(plannerDatasetKey());
    if (!stored) {
        return null;
    }
    try {
        return normalizePlannerDataset(JSON.parse(stored) as PlannerDataset);
    } catch (error) {
        console.error("Failed to parse planner dataset", error);
        return null;
    }
}

export function savePlannerDataset(dataset: PlannerDataset) {
    if (typeof window === "undefined") {
        return;
    }
    setStoredItem(
        plannerDatasetKey(),
        JSON.stringify(normalizePlannerDataset(dataset)),
    );
}
