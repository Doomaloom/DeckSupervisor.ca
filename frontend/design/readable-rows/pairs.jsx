import React, { useEffect, useState } from 'react'
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from '@heroicons/react/24/outline'
import { ClassBand } from './shared'
import './pairs.css'

function Evidence({ criteria }) {
    return (
        <span className="pairs-evidence">
            {[true, false].map(ticked => (
                <span className="pairs-line" key={String(ticked)}>
                    <span className="pairs-state" data-checked={ticked}>
                        <span aria-hidden="true">{ticked && <CheckIcon />}</span>
                        {ticked ? 'Checked' : 'Blank'}
                    </span>
                    <span className="pairs-skills">
                        {criteria.filter(skill => skill.ticked === ticked).map(skill => (
                            <span className="pairs-skill" key={skill.skillName}>
                                <span>{skill.skillName}</span>
                                <span aria-label={skill.successfulMarks + ' successful marks in ' + skill.attempts + ' attempts'}>
                                    {skill.successfulMarks}/{skill.attempts}
                                </span>
                            </span>
                        ))}
                    </span>
                </span>
            ))}
        </span>
    )
}

function PairRow({ item, selected, choose, Actions }) {
    const [collapsed, setCollapsed] = useState(false)
    useEffect(() => {
        if (!selected) setCollapsed(false)
    }, [selected])
    const open = selected && !collapsed
    const Chevron = open ? ChevronUpIcon : ChevronDownIcon

    function toggle() {
        setCollapsed(open)
        if (!selected) choose(item.id)
    }

    return (
        <div className="pairs-row" data-open={open}>
            <button type="button" className="pairs-toggle" data-issue={item.id}
                aria-expanded={open} onClick={toggle}>
                <span className="pairs-person">
                    <strong>{item.name}{item.ignored && ' · Ignored'}</strong>
                    <span>{item.label}</span>
                </span>
                <Evidence criteria={item.criteria} />
                <Chevron aria-hidden="true" />
            </button>
            {open && <div className="pairs-actions"><Actions item={item} /></div>}
        </div>
    )
}

export default function Pairs({ groups, current, choose, Actions }) {
    return (
        <div className="pairs-view">
            {groups.map(group => (
                <section className="panel" data-class={group.classId} key={group.classId}>
                    <ClassBand group={group} />
                    {group.items.map(item => (
                        <PairRow key={item.id} item={item} selected={current.id === item.id}
                            choose={choose} Actions={Actions} />
                    ))}
                </section>
            ))}
        </div>
    )
}
