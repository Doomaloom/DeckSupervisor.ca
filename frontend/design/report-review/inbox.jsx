import React, { useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline'
import './inbox.css'

export default function Concept({ items, choose, current, Compare, Actions, small }) {
    const [opened, setOpened] = useState(false)
    const selected = useRef(null)
    const heading = useRef(null)
    const returning = useRef(false)
    const detailOnly = small && opened

    useLayoutEffect(() => {
        if (detailOnly) {
            heading.current?.focus()
            heading.current?.scrollIntoView({ block: 'nearest' })
        } else if (returning.current) {
            selected.current?.focus()
            returning.current = false
        } else if (!small && selected.current) {
            const row = selected.current
            const list = row.parentElement
            if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop
            else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) {
                list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight
            }
        }
    }, [current.id, detailOnly, small])

    return (
        <div className="inbox-view">
            {!detailOnly && (
                <div className="panel inbox-list" role="group" aria-label="Inconsistencies">
                    {items.map(item => {
                        const active = item.id === current.id
                        return (
                            <button key={item.id} data-issue={item.id}
                                ref={active ? selected : null}
                                aria-current={active && !small ? 'true' : undefined}
                                onClick={() => {
                                    choose(item.id)
                                    setOpened(small)
                                }}>
                                <strong>{item.name}</strong>
                                <span className="inbox-label">{item.label}</span>
                                <span className="muted">
                                    {item.ignored && 'Ignored · '}{item.level} · #{item.code}
                                </span>
                                <ChevronRightIcon width={17} aria-hidden="true" />
                            </button>
                        )
                    })}
                </div>
            )}
            {(!small || opened) && (
                <section className="panel inbox-detail" aria-label="Selected inconsistency">
                    {small && (
                        <button className="demo-btn" onClick={() => {
                            returning.current = true
                            setOpened(false)
                        }}>
                            <ArrowLeftIcon width={16} aria-hidden="true" /> Back to list
                        </button>
                    )}
                    <header>
                        <h2 ref={heading} tabIndex={-1}>{current.name}</h2>
                        <div>{current.level} · #{current.code}</div>
                        <div className="muted">{current.instructor} · {current.time}</div>
                    </header>
                    <h3>{current.label}</h3>
                    <Compare item={current} />
                    <Actions item={current} />
                </section>
            )}
        </div>
    )
}
