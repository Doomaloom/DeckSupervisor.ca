export function render({ matches, option, choose, icon, state, refresh }) {
  const groups = new Map()
  for (const person of matches) {
    if (!groups.has(person.name)) groups.set(person.name, [])
    groups.get(person.name).push(person)
  }

  for (const [name, people] of groups) {
    if (people.length === 1) {
      option(name, () => choose(people[0])).textContent = name
      continue
    }

    const open = state.group === name
    const heading = option(`${name}, ${open ? 'hide' : 'show'} accounts`, () => {
      state.group = open ? null : name
      refresh()
    })
    heading.innerHTML = `<span>${name}</span><span class="group-cue">${people.length} accounts ${icon(open ? 'down' : 'right', 16)}</span>`
    if (!open) continue

    for (const person of people) {
      const cue = person.pool || person.masked
      const row = option([name, cue, person.classes].filter(Boolean).join(', '), () => choose(person))
      row.classList.add('group-member')
      row.innerHTML = `<span>${cue}</span><small>${person.classes}</small>`
    }
  }
}
