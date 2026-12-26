import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeftIcon, ChevronRightIcon } from '@heroicons/react/24/outline'
import { ClassBand } from './shared'
import './pane.css'

function byStudent(items) {
  const students = new Map()
  for (const item of items) {
    if (!students.has(item.enrollmentId)) students.set(item.enrollmentId, [])
    students.get(item.enrollmentId).push(item)
  }
  return students
}

export default function Pane({ groups, current, choose, small, inspect, Compare, Actions }) {
  const [opened, setOpened] = useState(false)
  const listPosition = useRef(null)
  const selected = useRef(null)
  const detail = useRef(null)
  const focusedReview = useRef(null)
  const detailOnly = small && opened

  const classes = groups.map(group => ({ group, students: byStudent(group.items) }))
  const reviews = classes.find(({ group }) => group.classId === current.classId)
    .students.get(current.enrollmentId)

  useLayoutEffect(() => {
    if (detailOnly) {
      detail.current.focus({ preventScroll: true })
      detail.current.scrollIntoView({ block: 'start' })
    } else if (listPosition.current !== null) {
      document.getElementById('main').scrollTop = listPosition.current
      listPosition.current = null
      selected.current.focus({ preventScroll: true })
      setOpened(false)
    }
  }, [detailOnly])

  useLayoutEffect(() => {
    if (detail.current) detail.current.scrollTop = 0
    if (!small) selected.current.scrollIntoView({ block: 'nearest' })
  }, [current.id, small])

  useLayoutEffect(() => {
    // An action can remove its own card without changing the selected issue.
    if (!focusedReview.current || focusedReview.current.isConnected) return
    focusedReview.current = null
    if (document.activeElement === document.body) detail.current?.focus()
  })

  return <div className="pane-view">
    {!detailOnly && <div className="pane-list">
      {classes.map(({ group, students }) => (
        <section className="panel" data-class={group.classId} key={group.classId}>
          <ClassBand group={group} />
          {[...students.values()].map(issues => {
            const [item] = issues
            const active = issues === reviews
            return <button type="button" className="pane-row" key={item.enrollmentId}
              data-student={item.enrollmentId} data-issue={item.id}
              ref={active ? selected : null} aria-pressed={!small && active}
              onClick={() => {
                if (small) {
                  listPosition.current = document.getElementById('main').scrollTop
                  setOpened(true)
                }
                choose(item.id)
              }}>
              <strong>{item.name}</strong>
              <span>{issues.length} {issues.length === 1 ? 'issue' : 'issues'}</span>
              <ChevronRightIcon width={18} aria-hidden="true" />
            </button>
          })}
        </section>
      ))}
    </div>}
    {(!small || opened) && <section className="pane-detail" ref={detail}
      tabIndex={-1} aria-label="Selected swimmer">
      {small && <button type="button" className="demo-btn" onClick={() => setOpened(false)}>
        <ArrowLeftIcon width={18} aria-hidden="true" /> Back to list
      </button>}
      <header className="panel" aria-live="polite">
        <div className="pane-student">
          <h2>{current.name}{current.ignored && ' · Ignored'}</h2>
          <button className="demo-btn" data-inspect onClick={() => inspect(current)}>View progress</button>
        </div>
        <div className="muted">{current.level} #{current.code} · {current.time} · {current.instructor}</div>
      </header>
      {reviews.map(item => (
        <article className="panel pane-review" key={item.id} data-review={item.id} aria-label={item.label}
          onFocus={event => { focusedReview.current = event.currentTarget }}>
          <div className="pane-skills">
            {item.skills.map(skill => (
              <section key={skill.skillId}>
                <h3>{skill.skillName}</h3>
                <Compare skill={skill} />
              </section>
            ))}
          </div>
          <Actions item={item} showDetails={false} />
        </article>
      ))}
    </section>}
  </div>
}
