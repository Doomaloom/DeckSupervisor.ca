import React, { useEffect, useState } from 'react'
import { ChevronDownIcon, ChevronUpIcon } from '@heroicons/react/24/outline'
import './rows.css'

function SkillColumn({ criteria, ticked }) {
    const skills = criteria.filter(skill => skill.ticked === ticked)
    return (
        <span className="rows-skills">
            <strong>{ticked ? 'Checked' : 'Blank'} ({skills.length})</strong>
            {skills.map(skill => (
                <span className="rows-skill" key={skill.skillName}>
                    <span>{skill.skillName}</span>
                    <span aria-label={skill.successfulMarks + ' successful marks in ' + skill.attempts + ' attempts'}>
                        {skill.successfulMarks}/{skill.attempts}
                    </span>
                </span>
            ))}
        </span>
    )
}

function ReviewRow({ item, selected, choose, Actions }) {
    const [collapsed, setCollapsed] = useState(false)
    useEffect(() => {
        if (!selected) setCollapsed(false)
    }, [selected])
    const open = selected && !collapsed
    const Chevron = open ? ChevronUpIcon : ChevronDownIcon

    return (
        <div className="rows-entry" data-open={open}>
            <button type="button" className="rows-grid" data-issue={item.id}
                aria-expanded={open} onClick={() => {
                    setCollapsed(open)
                    if (!selected) choose(item.id)
                }}>
                <span className="rows-swimmer">
                    <strong>{item.name}</strong>
                    <span>{item.level} · {item.code}</span>
                    <span>{item.time}</span>
                </span>
                <span className="rows-criterion">
                    {item.ignored && <strong>Ignored</strong>}
                    {item.label}
                </span>
                <SkillColumn criteria={item.criteria} ticked={true} />
                <SkillColumn criteria={item.criteria} ticked={false} />
                <Chevron aria-hidden="true" />
            </button>
            {open && <div className="rows-actions"><Actions item={item} /></div>}
        </div>
    )
}

export default function Concept({ items, choose, current, Actions }) {
    const groups = new Map()
    for (const item of items) {
        if (!groups.has(item.instructor)) groups.set(item.instructor, [])
        groups.get(item.instructor).push(item)
    }

    return (
        <div className="rows-view">
            {Array.from(groups, ([instructor, cases]) => (
                <section className="panel" key={instructor}>
                    <h2>{instructor}<span>{cases.length} {cases.length === 1 ? 'issue' : 'issues'}</span></h2>
                    <div className="rows-grid rows-head" aria-hidden="true">
                        <span>Swimmer / class</span>
                        <span>Repeated criterion</span>
                        <span>Checked skills</span>
                        <span>Blank skills</span>
                    </div>
                    {cases.map(item => (
                        <ReviewRow key={item.id}
                            item={item} selected={current.id === item.id} choose={choose} Actions={Actions} />
                    ))}
                </section>
            ))}
        </div>
    )
}
