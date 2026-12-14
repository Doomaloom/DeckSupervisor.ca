export const MASTERLIST_FONT_SIZE_MIN = 8;

export const MASTERLIST_FONT_SIZE_MAX = 18;

export const SCHEMATIC_SCALE_MIN = 60;

export const SCHEMATIC_SCALE_MAX = 120;

export const SCHEMATIC_SCALE_STEP = 5;

export const clampMasterlistFontSize = (value: number) =>
    Math.min(
        MASTERLIST_FONT_SIZE_MAX,
        Math.max(MASTERLIST_FONT_SIZE_MIN, Math.round(value)),
    );

export const clampSchematicScalePercent = (value: number) => {
    if (!Number.isFinite(value)) {
        return 100;
    }
    const stepped = Math.round(value / SCHEMATIC_SCALE_STEP) *
        SCHEMATIC_SCALE_STEP;
    return Math.min(
        SCHEMATIC_SCALE_MAX,
        Math.max(SCHEMATIC_SCALE_MIN, stepped),
    );
};
