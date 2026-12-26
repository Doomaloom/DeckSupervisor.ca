import React, { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeftIcon, ArrowRightIcon, LinkIcon } from '@heroicons/react/24/outline'
import './linked.css'

function useRelatedTargets(root) {
    const [targets, setTargets] = useState([])
    useLayoutEffect(() => {
        const container = root.current
        let previous = []
        function sync() {
            const next = [...container.querySelectorAll('[data-related-class], [data-related-group]')]
            // Portal content also triggers mutations. Only update for changed mount points.
            if (next.length === previous.length && next.every((node, i) => node === previous[i])) return
            previous = next
            setTargets(next)
        }
        sync()
        const observer = new MutationObserver(sync)
        observer.observe(container, { childList: true, subtree: true })
        return () => observer.disconnect()
    }, [root])
    return targets
}

export default function Linked({ Shell, classes, custom, rows, groups, view, go, openClass, openGroup }) {
    const root = useRef(null)
    const targets = useRelatedTargets(root)
    const inClasses = view === 'classes'
    const destination = inClasses ? 'custom' : 'classes'

    function related(target) {
        const { relatedClass: code, relatedGroup: id } = target.dataset
        const group = groups.find(item => item.id === id)
        const links = code
            ? groups.filter(item => item.sourceCodes.includes(code))
            : rows.filter(row => group?.sourceCodes.includes(row.code))
        if (!links.length) return null

        return createPortal(
            <div className="linked-links">
                <span><LinkIcon aria-hidden="true" />{code ? 'Custom roster' : 'Source class'}{links.length > 1 && 's'}</span>
                {links.map(item => (
                    <button type="button" key={item.id ?? item.code}
                        onClick={() => code ? openGroup(item.id) : openClass(item.code)}>
                        {code ? item.serviceName + ' · ' + (item.instructor || 'Unassigned') : '#' + item.code + ' · ' + item.serviceName}
                    </button>
                ))}
            </div>,
            target,
            code ? 'class-' + code : 'group-' + id,
        )
    }

    return (
        <Shell title="Rosters">
            <div className="linked-nav" ref={root}>
                <button type="button" className="demo-btn linked-switch" data-nav={destination}
                    onClick={() => go(destination)}>
                    {inClasses
                        ? <>All Custom Rosters ({groups.length}) <ArrowRightIcon aria-hidden="true" /></>
                        : <><ArrowLeftIcon aria-hidden="true" /> Back to classes</>}
                </button>
                <div hidden={!inClasses}>{classes}</div>
                <div hidden={inClasses}>{custom}</div>
                {targets.map(related)}
            </div>
        </Shell>
    )
}
