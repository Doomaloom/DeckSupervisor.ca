import { levels } from './session.js'

let nextId = 1

export function addStudent(row, onChange) {
  const dialog = document.getElementById('member')
  const form = dialog.querySelector('form')
  const { student, teaching } = form.elements
  document.getElementById('member-class').textContent =
    `Private Lesson #${row.code} · ${row.instructor} · ${row.time}`
  student.value = ''
  student.setCustomValidity('')
  student.oninput = () => student.setCustomValidity('')
  teaching.replaceChildren(new Option(`Class level · ${row.level}`, ''))
  for (const level of levels) {
    if (level !== row.level) teaching.add(new Option(level))
  }
  form.onsubmit = event => {
    event.preventDefault()
    const name = student.value.trim().replace(/\s+/g, ' ')
    const duplicate = row.students.some(s => s.name.toLowerCase() === name.toLowerCase())
    if (!name || duplicate) {
      student.setCustomValidity(duplicate ? 'This student is already on this roster.' : 'Enter a name.')
      student.reportValidity()
      return
    }
    row.students.push({ id: 'manual-' + nextId++, name, level: teaching.value || row.level, manual: true, waitlist: false })
    dialog.close()
    onChange(name + ' added to #' + row.code)
  }
  document.getElementById('cancel-member').onclick = () => dialog.close()
  dialog.showModal()
}

export function removeStudent(row, id, onChange) {
  const index = row.students.findIndex(student => student.manual && student.id === id)
  if (index < 0) return
  const name = row.students[index].name
  if (!window.confirm(`Remove ${name} from Private Lesson #${row.code} and any custom rosters?`)) return
  row.students.splice(index, 1)
  onChange(name + ' removed from #' + row.code)
}
