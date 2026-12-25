import { useState } from 'react';
import { ViewColumnsIcon } from '@heroicons/react/24/outline';
import './split.css';

export default function Split({ Shell, classes, custom, small, view, go }) {
    const [paired, setPaired] = useState(true);
    const both = !small && paired;
    const mode = both ? 'both' : view;

    function select(next) {
        if (!small) setPaired(next === 'both');
        if (next !== 'both' && next !== view) go(next);
    }

    return (
        <Shell title="Rosters" independent>
            <div className="split-nav">
                <div className="split-controls" role="group" aria-label="Visible rosters">
                    <button type="button" data-nav="classes" aria-pressed={mode === 'classes'}
                        onClick={() => select('classes')}>
                        Classes
                    </button>
                    {!small && (
                        <button type="button" aria-pressed={both} onClick={() => select('both')}>
                            <ViewColumnsIcon width={18} aria-hidden="true" />
                            Side by side
                        </button>
                    )}
                    <button type="button" data-nav="custom" aria-pressed={mode === 'custom'}
                        onClick={() => select('custom')}>
                        Custom Rosters
                    </button>
                </div>
                <div className="split-space">
                    <div className="split-panes" data-mode={mode}>
                        <section aria-label="Class rosters" tabIndex={0} hidden={mode === 'custom'}>
                            {classes}
                        </section>
                        <section aria-label="Custom rosters" tabIndex={0} hidden={mode === 'classes'}>
                            {custom}
                        </section>
                    </div>
                </div>
            </div>
        </Shell>
    );
}
