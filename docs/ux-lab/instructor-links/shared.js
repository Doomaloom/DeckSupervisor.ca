export function render(root, { matches, choose }) {
  function add(parent, tag, label = '') {
    const element = document.createElement(tag)
    element.textContent = label
    parent.append(element)
    return element
  }

  for (const shared of [true, false]) {
    const people = matches.filter(person => Boolean(person.pool) === shared)
    if (!people.length) continue

    const group = add(root, 'section')
    add(group, 'h3', shared ? 'Worked together' : 'Other instructors')
    for (const person of people) {
      const row = add(group, 'article')
      const info = add(row, 'div')
      add(info, 'strong', person.name)
      const detail = shared ? [person.pool, person.term].join(' · ') : person.handle
      add(info, 'p', detail)
      if (shared) {
        const details = add(info, 'details')
        add(details, 'summary', 'Shared classes')
        add(details, 'p', person.classes)
      }

      const select = add(row, 'button', 'Select')
      select.type = 'button'
      select.className = 'outline'
      select.setAttribute('aria-label', `Select ${person.name}, ${detail}`)
      select.addEventListener('click', () => choose(person, detail))
    }
  }
}
