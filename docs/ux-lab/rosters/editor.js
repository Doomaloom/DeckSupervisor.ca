import { escape } from './html.js'
import { icon } from '../report-cards/icons.js'
import { levels } from './session.js'

function options(level) {
  return levels.map(item => `<option${item === level ? ' selected' : ''}>${item}</option>`).join('')
}

export function roster(row, highlight) {
  const { code, instructor, level, registered, students, time, end } = row
  const waiting = students.filter(s => s.waitlist)
  const mixed = students.some(s => !s.waitlist && s.level !== level)
  const people = students.map((student, i) => {
    const selected = highlight(student.name) ? ' sheet-match' : ''
    const different = student.level !== level
    const id = student.id
    return `<div class="sheet-row${selected}" data-name="${escape(student.name)}">
      <div class="student-name">${escape(student.name)}
        ${student.manual ? `<div class="manual-tools">Added manually
          <button data-remove="${student.id}" aria-label="Remove ${escape(student.name)}">Remove</button>
        </div>` : ''}
      </div>
      ${student.waitlist ? '<span class="muted">Waitlist</span>' :
        `<select data-id="${id}" data-index="${i}" aria-label="Level for ${escape(student.name)}"
           class="${different ? 'own' : ''}">
          <option value=""${different ? '' : ' selected'}>Class level</option>
          ${options(different ? student.level : '')}
        </select>`}
    </div>`
  })
  return `<article class="sheet panel" data-code="${code}" aria-label="Roster for ${code}">
    <div class="sheet-top">
      <div><h2>${registered} <span class="muted">#${code}</span></h2>
        <p>${instructor} · ${time.replace(' AM','')} – ${end}</p></div>
      <button class="outline" data-print="${code}">${icon('print',16)} Print</button>
    </div>
    <label class="sheet-level">
      <span>Class level${mixed ? '<small>Mixed levels</small>' : ''}</span>
      <select data-id="${code}" aria-label="Class level for ${code}">${options(level)}</select>
    </label>
    <div class="sheet-caption">Enrolled · ${students.length - waiting.length}</div>
    ${people.slice(0, students.length - waiting.length).join('')}
    ${registered === 'Private Lesson' ? `<div class="member-add">
      <button class="outline" data-add="${code}">${icon('plus',17)} Add student</button>
    </div>` : ''}
    ${waiting.length ? `<div class="sheet-caption">Waitlist · ${waiting.length}</div>${people.slice(-waiting.length).join('')}` : ''}
  </article>`
}

export function edit(row, input) {
  if (input.dataset.index !== undefined) {
    const person = row.students[Number(input.dataset.index)]
    person.level = input.value || row.level
    return person.name + ' · ' + person.level
  }
  const same = row.students.filter(student => student.level === row.level)
  for (const student of same) student.level = input.value
  row.level = input.value
  return '#' + row.code + ' · ' + row.level + ' · Individual levels kept'
}

export function preview(dialog, row) {
  dialog.innerHTML = `<div class="preview-tools">
    <strong>Print preview</strong>
    <button class="outline" id="close-preview">Close</button>
  </div>
  <h2>${row.registered} · #${row.code}</h2>
  <p>${row.instructor} · ${row.time} – ${row.end}</p>
  <div class="sheet-caption">Class level · ${row.level}</div>
  ${row.students.map(s => `<div class="sheet-row"><span>${escape(s.name)}</span><span>${s.waitlist ? 'Waitlist' : s.level}</span></div>`).join('')}
  <button class="action" id="print-sheet">${icon('print')} Print roster</button>`
  dialog.querySelector('#close-preview').onclick = () => dialog.close()
  dialog.querySelector('#print-sheet').onclick = () => window.print()
  dialog.showModal()
}
