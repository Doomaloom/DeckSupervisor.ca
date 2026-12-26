import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline'
import { ClassBand } from './shared'
import './pane.css'

export default function Pane({ groups, current, choose, small, Compare, Actions }) {
  const [opened, setOpened] = useState(false)
  const listPosition = useRef(null)
  const selected = useRef(null)
  const detail = useRef(null)
  const detailOnly = small && opened

  useLayoutEffect(() => {
    if (detail.current) detail.current.scrollTop = 0
    if (detailOnly) {
      detail.current.focus({ preventScroll: true })
      detail.current.scrollIntoView({ block: 'start' })
    } else if (listPosition.current !== null) {
      document.getElementById('main').scrollTop = listPosition.current
      listPosition.current = null
      selected.current.focus({ preventScroll: true })
      setOpened(false)
    } else if (!small) {
      selected.current.scrollIntoView({ block: 'nearest' })
    }
  }, [current.id, detailOnly, small])

  return <div className="pane-view">
    {!detailOnly && <div className="pane-list">
      {groups.map(group => (
        <section className="panel" data-class={group.classId} key={group.classId}>
          <ClassBand group={group} />
          {group.items.map(item => {
            const active = item.id === current.id
            return <button type="button" className="pane-row" key={item.id} data-issue={item.id}
              ref={active ? selected : null} aria-pressed={!small && active}
              onClick={() => {
                if (small) {
                  listPosition.current = document.getElementById('main').scrollTop
                  setOpened(true)
                }
                choose(item.id)
              }}>
              <strong>{item.name}</strong>
              <span>{item.label}</span>
              <ChevronRightIcon width={18} aria-hidden="true" />
            </button>
          })}
        </section>
      ))}
    </div>}
    {(!small || opened) && <section className="panel pane-detail" ref={detail}
      tabIndex={-1} aria-label="Selected discrepancy">
      {small && <button type="button" className="demo-btn" onClick={() => setOpened(false)}>
        <ArrowLeftIcon width={18} aria-hidden="true" /> Back to list
      </button>}
      <header aria-live="polite">
        <h2>{current.name}{current.ignored && ' · Ignored'}</h2>
        <div className="muted">{current.level} #{current.code} · {current.time} · {current.instructor}</div>
        <h3>{current.label}</h3>
      </header>
      <Compare item={current} />
      <Actions item={current} />
    </section>}
  </div>
}
