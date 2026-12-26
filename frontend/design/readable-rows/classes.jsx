import React, { useEffect, useState } from 'react'
import { ChevronDownIcon, ChevronUpIcon } from '@heroicons/react/24/outline'
import { ClassBand } from './shared'
import './classes.css'

export default function Classes({ groups, current, choose, Compare, Actions }) {
    const [collapsed, setCollapsed] = useState(null)
    useEffect(() => setCollapsed(null), [current.id, current.ignored])

    function select(item) {
        setCollapsed(null)
        choose(item.id)
    }

    return (
        <div className="classes-view">
            {groups.map(group => {
                const expanded = current.classId === group.classId && collapsed !== 'class'
                return (
                    <section className="panel" data-class={group.classId} key={group.classId}>
                        <ClassBand group={group} expanded={expanded}
                            onClick={() => expanded ? setCollapsed('class') : select(group.items[0])} />
                        {expanded && group.items.map(item => {
                            const open = current.id === item.id && collapsed !== 'issue'
                            const Chevron = open ? ChevronUpIcon : ChevronDownIcon
                            return (
                                <div className="classes-entry" key={item.id}>
                                    <button type="button" data-issue={item.id} aria-expanded={open}
                                        onClick={() => open ? setCollapsed('issue') : select(item)}>
                                        <strong>{item.name}</strong>
                                        <span>{item.ignored && <b>Ignored · </b>}{item.label}</span>
                                        <Chevron width={20} aria-hidden="true" />
                                    </button>
                                    {open && (
                                        <div className="classes-evidence">
                                            <Compare item={current} />
                                            <Actions item={current} />
                                        </div>
                                    )}
                                </div>
                            )
                        })}
                    </section>
                )
            })}
        </div>
    )
}
