import React from 'react'
import { ChevronLeftIcon, ChevronRightIcon, CheckIcon } from '@heroicons/react/24/outline'
import './swimmer.css'

function SkillMark({ criterion }) {
  const { ticked, successfulMarks, attempts } = criterion
  return (
    <div className="sw-mark">
      <strong className={ticked ? 'sw-ticked' : ''}>
        <span aria-hidden="true">{ticked && <CheckIcon />}</span>
        {ticked ? 'Ticked' : 'Blank'}
      </strong>
      <span className="muted">{successfulMarks} of {attempts} successful</span>
    </div>
  )
}

export default function Concept({ items, choose, current, Actions }) {
  const cards = new Map()
  for (const item of items) {
    if (!cards.has(item.enrollmentId)) cards.set(item.enrollmentId, [])
    cards.get(item.enrollmentId).push(item)
  }

  const swimmers = [...cards.values()]
  const card = cards.get(current.enrollmentId)
  const index = swimmers.indexOf(card)
  const sections = new Map()
  for (const item of card) {
    const key = JSON.stringify(item.criteria.map(c => c.skillName))
    if (!sections.has(key)) sections.set(key, [])
    sections.get(key).push(item)
  }

  return (
    <div className="swimmer-view">
      <nav className="sw-nav" aria-label="Swimmer navigation">
        <button className="demo-btn" aria-label="Previous swimmer" disabled={!index}
          onClick={() => choose(swimmers[index - 1][0].id)}><ChevronLeftIcon /></button>
        <select className="demo-btn" aria-label="Choose swimmer" value={card[0].id}
          onChange={event => choose(event.target.value)}>
          {swimmers.map(([first], i) => (
            <option key={first.id} value={first.id}>
              {i + 1} of {swimmers.length} · {first.name} · {first.code}
            </option>
          ))}
        </select>
        <button className="demo-btn" aria-label="Next swimmer" disabled={index === swimmers.length - 1}
          onClick={() => choose(swimmers[index + 1][0].id)}><ChevronRightIcon /></button>
      </nav>
      <article className="panel">
        <header className="sw-heading" aria-live="polite">
          <h2>{current.name} · {current.level}</h2>
          <div className="muted">{current.instructor} · {current.time} · Class {current.code}</div>
        </header>
        {[...sections.entries()].map(([key, group]) => (
          <section key={key} style={{ '--skills': group[0].criteria.length }}>
            <div className="sw-columns sw-headings" aria-hidden="true">
              {group[0].criteria.map(c => <strong key={c.skillName}>{c.skillName}</strong>)}
            </div>
            {group.map(item => (
              <div className="sw-issue" key={item.id} data-issue={item.id}>
                <h3>{item.label}{item.ignored && <span className="muted"> · Ignored</span>}</h3>
                <div className="sw-columns">
                  {item.criteria.map(c => (
                    <div key={c.skillName}>
                      <strong className="sw-skill">{c.skillName}</strong>
                      <SkillMark criterion={c} />
                    </div>
                  ))}
                </div>
                <Actions item={item} />
              </div>
            ))}
          </section>
        ))}
      </article>
    </div>
  )
}
