import React, { useState } from 'react'
import { ChevronUpIcon } from '@heroicons/react/24/outline'
import './patterns.css'

function byCriterion(items) {
  const groups = new Map()
  for (const item of items) {
    const key = JSON.stringify([item.level, item.label])
    if (!groups.has(key)) groups.set(key, { key, ...item, swimmers: [] })
    groups.get(key).swimmers.push(item)
  }
  return [...groups.values()].sort((a, b) => b.swimmers.length - a.swimmers.length)
}

export default function Concept({ items, choose, Compare, Actions }) {
  const groups = byCriterion(items)
  const [selected, setSelected] = useState(() => groups[0].key)
  const open = groups.find(group => group.key === selected) ?? groups[0]

  function select(group, button) {
    setSelected(group.key)
    choose(group.swimmers[0].id)
    requestAnimationFrame(() => button.scrollIntoView({ block: 'nearest' }))
  }

  return (
    <div className="patterns-view">
      <nav className="panel" aria-label="Criteria by number of swimmers">
        <h2>Shared criteria</h2>
        {groups.map(group => (
          <button key={group.key} type="button" aria-pressed={group === open}
            onClick={event => select(group, event.currentTarget)}>
            <span>{group.label}<small>{group.level}</small></span>
            <strong aria-label={group.swimmers.length + ' swimmers'}>{group.swimmers.length}</strong>
          </button>
        ))}
      </nav>
      <section className="panel">
        <header>
          <div className="row">
            <span>{open.level}</span>
            <span>{open.swimmers.length} {open.swimmers.length === 1 ? 'swimmer' : 'swimmers'}</span>
          </div>
          <h2>{open.label}</h2>
        </header>
        {open.swimmers.map(item => (
          <article key={item.id} data-issue={item.id}>
            <div className="row">
              <h3>{item.name}</h3>
              {item.ignored && <span className="muted">Ignored</span>}
            </div>
            <div className="muted">{item.instructor} · {item.time} · #{item.code}</div>
            <Compare item={item}/>
            <Actions item={item}/>
          </article>
        ))}
        {groups.length > 1 && (
          <button type="button" className="demo-btn patterns-next" onClick={event => {
            const nav = event.currentTarget.closest('.patterns-view').querySelector('nav')
            nav.querySelector('[aria-pressed=true]').focus()
            nav.scrollIntoView({ block: 'start' })
          }}>Choose another criterion <ChevronUpIcon width={16}/></button>
        )}
      </section>
    </div>
  )
}
