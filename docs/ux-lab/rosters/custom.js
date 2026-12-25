import { levels, instructors } from './session.js'
import { escape } from './html.js'

const slot = row => row.time + ' – ' + row.end
const options = (items, current) => items.map(item =>
  `<option ${item === current ? 'selected' : ''}>${escape(item)}</option>`).join('')

export function renderCustom({ root, all, state, refresh, print, announce }) {
  const example = all.filter(row => slot(row) === slot(all[0])).slice(1, 3)
  state.groups ??= [{
    code: 'C1', level: example[0].level, instructor: example[0].instructor,
    period: slot(example[0]), sources: example.map(row => row.code),
    ids: example.flatMap(row => row.students.slice(0, 2).map(student => student.id)),
  }]
  state.nextCode ??= 2

  const sources = group => all.filter(row => slot(row) === group.period && group.sources.includes(row.code))
  function members(group) {
    const students = sources(group).flatMap(row => row.students).filter(student => group.ids.includes(student.id))
    group.ids = students.map(student => student.id)
    return students
  }
  function openEditor(group) {
    state.draft = group
    refresh()
    root.querySelector('form').scrollIntoView({ block: 'start' })
    root.querySelector('[name=level]').focus()
  }
  function showGroups(code) {
    state.draft = null
    refresh()
    root.querySelector(code ? `[data-edit="${code}"]` : 'button.action').focus()
  }

  const draft = state.draft
  if (!draft) {
    root.innerHTML = `<div class="custom-bar"><h2>Custom Rosters</h2>
      <button class="action">Create New Custom Roster</button></div>
      <p class="muted">Combine students from classes at the same time. Original rosters stay unchanged.</p>
      ${state.groups.length ? '' : '<p>No custom rosters yet.</p>'}`
    root.querySelector('button').onclick = () => openEditor({
      period: slot(all[0]), level: '', instructor: '', sources: [], ids: [],
    })
    for (const group of state.groups) {
      const students = members(group)
      const rows = sources(group)
      const instructor = group.instructor || 'Unassigned'
      const card = document.createElement('article')
      card.className = 'panel'
      card.innerHTML = `<div class="custom-bar"><div><h3>${escape(group.level)} · ${escape(instructor)}</h3>
        <p>${escape(group.period)} · ${students.length} selected</p></div>
        <div class="custom-buttons"><button class="outline" ${students.length ? '' : 'disabled'}>Print</button>
        <button class="link" data-edit="${group.code}">Edit</button><button class="link danger">Delete</button></div></div>
        <p class="muted">Source classes · ${rows.map(row => '#' + escape(row.code)).join(', ')}</p>
        <p>${students.map(student => escape(student.name)).join(', ') || 'Edit this roster to select students.'}</p>`
      const [preview, edit, remove] = card.querySelectorAll('button')
      preview.onclick = () => print({ registered: 'Custom roster', code: group.code, level: group.level,
        instructor, time: rows[0].time, end: rows[0].end, students: members(group) })
      edit.onclick = () => openEditor(structuredClone(group))
      remove.onclick = () => {
        if (!confirm('Delete this custom roster? Original classes will stay unchanged.')) return
        state.groups = state.groups.filter(item => item !== group)
        showGroups()
        announce('Custom roster deleted')
      }
      root.append(card)
    }
    return
  }

  members(draft)
  const periods = [...new Set(all.map(slot))]
  const available = all.filter(row => slot(row) === draft.period)
  root.innerHTML = `<form class="panel">
    <div class="custom-bar"><h2>${draft.code ? 'Edit' : 'Create'} Custom Roster</h2>
      <button type="button" class="link">Cancel</button></div>
    <div class="custom-fields">
      <label>Level<select name="level" required><option value="">Choose a level</option>${options(levels, draft.level)}</select></label>
      <label>Instructor<select name="instructor"><option value="">Unassigned</option>${options(instructors, draft.instructor)}</select></label>
      <label>Class time<select name="period" ${draft.sources.length ? 'disabled' : ''}>${options(periods, draft.period)}</select></label>
    </div>
    <h3>Source classes</h3>
    <p class="muted">${draft.sources.length ? 'Clear all source classes to change the time.' : 'Only classes in this time slot are shown.'}</p>
    <div class="custom-grid">${available.map(row => `<label><input type="checkbox" name="sources"
      value="${escape(row.code)}" ${draft.sources.includes(row.code) ? 'checked' : ''}>
      <span>${escape(row.title)} · #${escape(row.code)}<small>${escape(row.instructor)}</small></span></label>`).join('')}</div>
    <h3>Select Students</h3>
    <div class="custom-grid">${sources(draft).map(row => `<section><strong>#${escape(row.code)} · ${escape(row.instructor)}</strong>
      ${row.students.map(student => `<label><input type="checkbox" name="ids" value="${escape(student.id)}"
        ${draft.ids.includes(student.id) ? 'checked' : ''}><span>${escape(student.name)}
        ${student.waitlist ? ' (waitlist)' : ''}${student.manual ? ' (added)' : ''}</span></label>`).join('')}</section>`).join('') ||
        '<p class="muted">Choose source classes to see students.</p>'}</div>
    <div class="custom-bar"><output aria-live="polite"></output>
      <button class="action" type="submit">${draft.code ? 'Save Changes' : 'Create Custom Roster'}</button></div>
  </form>`
  const form = root.querySelector('form')
  function count() {
    form.querySelector('output').textContent = draft.ids.length + ' selected'
    form.querySelector('[type=submit]').disabled = !draft.ids.length
  }
  count()
  form.querySelector('[type=button]').onclick = () => showGroups(draft.code)
  form.onchange = ({ target }) => {
    if (target.type === 'checkbox') draft[target.name] = new FormData(form).getAll(target.name)
    else draft[target.name] = target.value
    if (target.name === 'ids') return count()
    if (target.name === 'sources' || target.name === 'period') {
      refresh()
      const controls = root.querySelectorAll(`[name="${target.name}"]`)
      Array.from(controls).find(control => control.value === target.value)?.focus({ preventScroll: true })
    }
  }
  form.onsubmit = event => {
    event.preventDefault()
    if (!members(draft).length) return count()
    if (draft.code) state.groups = state.groups.map(group => group.code === draft.code ? draft : group)
    else {
      draft.code = 'C' + state.nextCode++
      state.groups.push(draft)
    }
    showGroups(draft.code)
    announce('Custom roster saved')
  }
}
