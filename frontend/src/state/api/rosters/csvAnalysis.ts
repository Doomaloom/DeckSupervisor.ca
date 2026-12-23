import { registerIdentitySweeper } from "../../identityCleanup";

// Parsing happens on the device. Cancel pending reads and clear the chooser
// even if an account switch arrives before the next React render.
let identityEpoch = 0;
const sweepListeners = new Set<() => void>();

registerIdentitySweeper(() => {
    identityEpoch += 1;
    for (const listener of [...sweepListeners]) {
        try {
            listener();
        } catch {
            // contained: one failing listener must not stop other sweepers
        }
    }
});

export const currentCsvIdentityEpoch = () => identityEpoch;

export function onCsvIdentitySweep(listener: () => void): () => void {
    sweepListeners.add(listener);
    return () => void sweepListeners.delete(listener);
}
