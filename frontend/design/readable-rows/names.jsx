import React, { useEffect, useState } from 'react'
import { ChevronDownIcon, ChevronUpIcon } from '@heroicons/react/24/outline'
import { ClassBand } from './shared'
import './names.css'

function bySwimmer(items) {
    const swimmers = new Map()
    for (const item of items) {
        if (!swimmers.has(item.enrollmentId)) swimmers.set(item.enrollmentId, [])
        swimmers.get(item.enrollmentId).push(item)
    }
    return Array.from(swimmers.values())
}

export default function Names({ groups, current, choose, Compare, Actions }) {
    const [collapsed, setCollapsed] = useState(false)
    useEffect(() => setCollapsed(false), [current.id])

    return (
        <div className="names-view">
            {groups.map(group => (
                <section className="panel" data-class={group.classId} key={group.classId}>
                    <ClassBand group={group} />
                    {bySwimmer(group.items).map(issues => (
                        <div className="names-swimmer" key={issues[0].enrollmentId}>
                            <h3>{issues[0].name}</h3>
                            <div>
                                {issues.map(item => {
                                    const selected = current.id === item.id
                                    const open = selected && !collapsed
                                    const Chevron = open ? ChevronUpIcon : ChevronDownIcon
                                    return (
                                        <div className="names-issue" key={item.id}>
                                            <button type="button" data-issue={item.id}
                                                aria-expanded={open}
                                                aria-label={`${item.label}, ${item.name}${item.ignored ? ', ignored' : ''}`}
                                                onClick={() => {
                                                    setCollapsed(open)
                                                    if (!selected) choose(item.id)
                                                }}>
                                                <span>{item.ignored && <strong>Ignored · </strong>}{item.label}</span>
                                                <Chevron aria-hidden="true" />
                                            </button>
                                            {open && (
                                                <div className="names-detail">
                                                    <Compare item={current} />
                                                    <Actions item={current} />
                                                </div>
                                            )}
                                        </div>
                                    )
                                })}
                            </div>
                        </div>
                    ))}
                </section>
            ))}
        </div>
    )
}
