import React, { useEffect, useState } from 'react'
import { ChevronDownIcon, ChevronUpIcon } from '@heroicons/react/24/outline'
import { ClassBand } from './shared'
import './brief.css'

function BriefRow({ item, selected, choose, Compare, Actions }) {
    const [collapsed, setCollapsed] = useState(false)
    useEffect(() => {
        if (!selected) setCollapsed(false)
    }, [selected])

    const open = selected && !collapsed
    const Chevron = open ? ChevronUpIcon : ChevronDownIcon
    const checked = item.criteria.filter(skill => skill.ticked).length

    return (
        <div className="brief-row">
            <button type="button" className="brief-summary" data-issue={item.id}
                aria-expanded={open} onClick={() => {
                    setCollapsed(open)
                    if (!selected) choose(item.id)
                }}>
                <strong>{item.name}</strong>
                <span>{item.label}</span>
                <span className="brief-count">
                    {item.ignored && 'Ignored · '}{checked} checked · {item.criteria.length - checked} blank
                </span>
                <Chevron aria-hidden="true" />
            </button>
            {open && (
                <div className="brief-detail">
                    <Compare item={item} />
                    <Actions item={item} />
                </div>
            )}
        </div>
    )
}

export default function Brief({ groups, current, choose, Compare, Actions }) {
    return (
        <div className="brief-view">
            {groups.map(group => (
                <section className="panel" data-class={group.classId} key={group.classId}>
                    <ClassBand group={group} />
                    {group.items.map(item => (
                        <BriefRow key={item.id} item={item} selected={current.id === item.id}
                            choose={choose} Compare={Compare} Actions={Actions} />
                    ))}
                </section>
            ))}
        </div>
    )
}
