import { clearParticipantStorage } from "../lib/storage/participantStorage";
import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => {
    cleanup();
    clearParticipantStorage();
});
