import { ChevronDownIcon, ChevronUpIcon } from '@heroicons/react/24/outline'
import './shared.css'

export function byClass(Concept) {
  return function ClassReview(props) {
    const groups = new Map()
    for (const item of props.items) {
      const {classId, level, code, time, instructor} = item
      if (!groups.has(classId)) {
        groups.set(classId, {classId, level, code, time, instructor, items: []})
      }
      groups.get(classId).items.push(item)
    }
    return <Concept {...props} groups={[...groups.values()]} />
  }
}

export function ClassBand({group, expanded, onClick}) {
  const {level, code, time, instructor, items} = group
  const Chevron = expanded ? ChevronUpIcon : ChevronDownIcon
  const title = <>
    <span className="band-title">
      <strong>{level} <span>#{code}</span></strong>
      <span>{time} · {instructor}</span>
    </span>
    <span className="band-count">{items.length} {items.length === 1 ? 'issue' : 'issues'}</span>
  </>
  if (!onClick) return <h2 className="class-band">{title}</h2>
  return <h2>
    <button className="class-band" type="button" aria-expanded={expanded} onClick={onClick}>
      {title}<Chevron width={20} aria-hidden="true" />
    </button>
  </h2>
}
