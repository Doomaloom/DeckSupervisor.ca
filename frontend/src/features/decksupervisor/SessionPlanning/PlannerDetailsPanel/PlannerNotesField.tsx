import { useEffect, useRef, useState } from "react";

const NOTES_SAVE_DELAY_MS = 400;

// Keeps what the person is typing in local state and saves it after a short pause, so a slow shared-session
// round trip can never overwrite letters typed in the meantime.
export default function PlannerNotesField(props: {
    value: string;
    onCommit: (notes: string) => Promise<void> | void;
}) {
    const { value, onCommit } = props;
    const [draft, setDraft] = useState<string | null>(null);
    const draftRef = useRef<string | null>(null);
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const focusedRef = useRef(false);
    const commitRef = useRef(onCommit);
    commitRef.current = onCommit;

    const flush = () => {
        if (timerRef.current !== null) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
        }
        const sent = draftRef.current;
        if (sent === null) {
            return;
        }
        void Promise.resolve(commitRef.current(sent)).finally(() => {
            if (draftRef.current === sent && timerRef.current === null && !focusedRef.current) {
                draftRef.current = null;
                setDraft(null);
            }
        });
    };

    useEffect(
        () => () => {
            if (timerRef.current !== null) {
                flush();
            }
        },
        [],
    );

    return (
        <textarea
            className="min-h-20 rounded-xl border border-secondary/30 bg-bg px-3 py-2 text-sm text-secondary max-lg:text-base"
            value={draft ?? value}
            onFocus={() => {
                focusedRef.current = true;
            }}
            onChange={(event) => {
                draftRef.current = event.target.value;
                setDraft(event.target.value);
                if (timerRef.current !== null) {
                    clearTimeout(timerRef.current);
                }
                timerRef.current = setTimeout(flush, NOTES_SAVE_DELAY_MS);
            }}
            onBlur={() => {
                focusedRef.current = false;
                if (draftRef.current === null) {
                    return;
                }
                flush();
            }}
        />
    );
}
