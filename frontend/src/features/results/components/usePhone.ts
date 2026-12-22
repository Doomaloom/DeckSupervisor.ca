import { useEffect, useState } from 'react';

// Keep the row layout in sync with the md breakpoint used by the shared controls.
const phoneQuery = '(max-width: 767.98px)';

export function usePhone() {
    const [phone, setPhone] = useState(
        () => typeof window !== 'undefined' && !!window.matchMedia?.(phoneQuery).matches,
    );

    useEffect(() => {
        const media = window.matchMedia?.(phoneQuery);
        if (!media) return;
        const update = () => setPhone(media.matches);
        update();
        media.addEventListener?.('change', update);
        return () => media.removeEventListener?.('change', update);
    }, []);

    return phone;
}
