import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ModalShell, type ModalShellProps } from '../../../general-components';

/** Keep keyboard navigation inside the dialog while the results page is inert. */
export function ResultsDialog(props: ModalShellProps) {
    const root = useRef<HTMLDivElement>(null);
    // Capture before React makes the page inert. StrictMode may replay the focus effect.
    const [opener] = useState(() => document.activeElement);
    useEffect(() => {
        root.current?.querySelector('button')?.focus();
        return () => {
            // The opener can receive focus again after React removes inert.
            if (opener instanceof HTMLElement) opener.focus();
        };
    }, [opener]);

    function handleKey(event: KeyboardEvent<HTMLDivElement>) {
        if (event.key === 'Escape') {
            event.stopPropagation();
            props.onClose();
        }
        if (event.key !== 'Tab') return;
        const controls = event.currentTarget.querySelectorAll<HTMLElement>(
            'button:enabled, select:enabled, input:enabled, summary',
        );
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (event.target === (event.shiftKey ? first : last)) {
            event.preventDefault();
            (event.shiftKey ? last : first).focus();
        }
    }

    return (
        <div className="contents" ref={root} onKeyDown={handleKey}>
            <ModalShell {...props} />
        </div>
    );
}
