import React, { useId } from 'react'
import './tabs.css'

export default function Tabs({ Shell, classes, custom, rows, groups, view, go }) {
    const id = useId()
    const tabs = [
        { key: 'classes', label: 'Classes', count: rows.length, panel: classes },
        { key: 'custom', label: 'Custom Rosters', count: groups.length, panel: custom },
    ]

    function onKeyDown(event, index) {
        const next = {
            ArrowLeft: (index + tabs.length - 1) % tabs.length,
            ArrowRight: (index + 1) % tabs.length,
            Home: 0,
            End: tabs.length - 1,
        }[event.key]
        if (next === undefined) return
        event.preventDefault()
        const key = tabs[next].key
        document.getElementById(`${id}-tab-${key}`).focus({ preventScroll: true })
        if (view !== key) go(key)
    }

    return (
        <Shell title="Rosters">
            <div className="tabs-nav">
                <div role="tablist" aria-label="Roster views" className="tabs-bar">
                    {tabs.map(({ key, label, count }, index) => (
                        <button
                            type="button"
                            role="tab"
                            key={key}
                            data-nav={key}
                            id={`${id}-tab-${key}`}
                            aria-selected={view === key}
                            aria-controls={`${id}-panel-${key}`}
                            tabIndex={view === key ? 0 : -1}
                            onClick={() => view !== key && go(key)}
                            onKeyDown={event => onKeyDown(event, index)}
                        >
                            {label}
                            <span>{count}</span>
                        </button>
                    ))}
                </div>
                {tabs.map(({ key, panel }) => (
                    <div
                        key={key}
                        role="tabpanel"
                        id={`${id}-panel-${key}`}
                        aria-labelledby={`${id}-tab-${key}`}
                        hidden={view !== key}
                    >
                        {panel}
                    </div>
                ))}
            </div>
        </Shell>
    )
}
