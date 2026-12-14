/**
 * Module-level memory that must not outlive an identity (for example failure text a resource keeps
 * outside the store). A resource registers its sweeper once at module load; the identity middleware
 * runs every sweeper on a real identity change.
 */
const sweepers = new Set<() => void>();

export function registerIdentitySweeper(sweep: () => void) {
    sweepers.add(sweep);
}

export function sweepOnIdentityChange() {
    for (const sweep of sweepers) {
        try {
            sweep();
        } catch {
            // contained: a failing sweeper must not stop the reset
        }
    }
}
