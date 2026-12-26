import React, { useLayoutEffect, useRef } from 'react'
import { ChevronLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline'
import './focus.css'

function Option({ item, direction, plan, preview }) {
    const { possible, operations, warnings } = plan(item, direction)
    const added = operations.filter(op => op.kind === 'attempt' && op.baseRevision === 0).length
    const edited = operations.length - added
    const label = direction === 'tick' ? 'Tick everywhere' : 'Untick everywhere'

    return (
        <section className="focus-option">
            <h3>{label}</h3>
            {edited > 0 && <span>Updates {edited} existing {edited === 1 ? 'attempt' : 'attempts'}</span>}
            {added > 0 && <span>Adds {added} supervisor {added === 1 ? 'attempt' : 'attempts'}</span>}
            {warnings.map(warning => <span className="focus-warning" key={warning}>{warning}</span>)}
            <button className="demo-btn" data-fix={direction} disabled={!possible}
                aria-label={`Preview correction – ${label}`} onClick={() => preview(item, direction)}>
                {possible ? 'Preview correction' : 'Unavailable'}
            </button>
        </section>
    )
}

export default function Concept({ items, choose, current, Compare, inspect, ignore, plan, preview }) {
    const index = items.findIndex(item => item.id === current.id)
    const panel = useRef(null)
    useLayoutEffect(() => {
        if (panel.current.getBoundingClientRect().top < 0) {
            panel.current.scrollIntoView({ block: 'start' })
        }
    }, [current.id])

    return (
        <article className="focus-view panel" ref={panel} data-issue={current.id}>
            <nav className="row" aria-label="Review navigation">
                <button className="demo-btn" disabled={index === 0} onClick={() => choose(items[index - 1].id)}>
                    <ChevronLeftIcon width={16} /> Previous
                </button>
                <strong aria-live="polite">{index + 1} of {items.length}</strong>
                <button className="demo-btn" disabled={index === items.length - 1} onClick={() => choose(items[index + 1].id)}>
                    Next <ChevronRightIcon width={16} />
                </button>
            </nav>
            <header aria-live="polite">
                <h2>{current.name}{current.ignored && ' · Ignored'}</h2>
                <div className="muted">{current.level} · #{current.code} · {current.time} · {current.instructor}</div>
                <h3>{current.label}</h3>
            </header>
            <Compare item={current} />
            {!current.ignored && (
                <div className="focus-options">
                    {['tick', 'untick'].map(direction => (
                        <Option key={direction} item={current} direction={direction} plan={plan} preview={preview} />
                    ))}
                </div>
            )}
            <footer className="row">
                <button className="link-btn" data-inspect onClick={() => inspect(current)}>Swimmer details</button>
                <button className="demo-btn" data-ignore onClick={() => ignore(current)}>
                    {current.ignored ? 'Restore' : 'Ignore'}
                </button>
            </footer>
        </article>
    )
}
