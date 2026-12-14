/** What a completed sheet shows. Everything defaults to on except `highlights`. */
export type CompletedPrintOptions = {
    /** P/A over each [Day n] slot (default true). */
    attendance?: boolean;
    /** 0-3 check strokes in each mapped skill cell (default true). */
    skillChecks?: boolean;
    /** Handwritten C/I and the register-in level (default true). */
    completion?: boolean;
    /** Light yellow shading on mapped skill cells that are not fully complete (default false). */
    highlights?: boolean;
};

export type AttendancePrintStudent = {
    name: string;
    enrollmentId?: string;
    results?: {
        attendance: Record<string, "present" | "absent" | "unmarked">;
        /** Successful attempts per skill of the sheet's own (previous) curriculum, one entry per printed column. */
        successfulAttempts: Record<string, number>;
        /** Successful attempts per current curriculum skill; decides Complete/Incomplete and Register in. Derived from the column counts when absent. */
        currentAttempts?: Record<string, number>;
        /** The instructor's completion override: `pass` counts the level as complete, `nextLevel` (a curriculum level id) replaces Register in. */
        /** `hideResult`: the completed sheet prints no result, Register in or highlights for this student (skill checks and attendance still print). */
        outcome?: { pass?: boolean; nextLevel?: string; hideResult?: boolean };
    };
};

export type AttendancePrintRoster = {
    code: string;
    level: string;
    serviceName: string;
    time: string;
    instructor: string;
    location: string;
    schedule: string;
    students: AttendancePrintStudent[];
    completed?: {
        curriculumVersion: string;
        lessonDates: string[];
        unresolvedConflicts?: boolean;
        options?: CompletedPrintOptions;
    };
};

export type AttendancePrintItem = {
    template: string;
    roster: AttendancePrintRoster;
    /** Day number of the first [Day n] slot when a long session continues on another sheet. */
    firstDayNumber?: number;
};

export type AttendancePrintRequest = {
    session?: string;
    title?: string;
    roster?: AttendancePrintRoster;
    rosters?: AttendancePrintItem[];
    template?: string;
};

export type AttendancePrintResult =
    | { status: "printed" }
    | { status: "popup-blocked" }
    | { status: "failed"; error: Error };

export type AttendanceTemplateSections = {
    key: string;
    styles: string[];
    pageAttributes: Record<string, string>;
    frontFragment: HTMLElement;
    backFragment: HTMLElement;
};

export type AttendancePrintPage = {
    kind: "attendance-front" | "attendance-back" | "schematic-cover" | "blank";
    element: HTMLElement;
};

export type AttendanceSchematicCoverOptions = {
    request: import("../../../../shared/pdf/types").SchematicPdfRequest;
    highlightEachInstructor?: boolean;
    blankBack?: boolean;
};

export type AttendancePrintOptions = {
    schematicCover?: AttendanceSchematicCoverOptions;
};
