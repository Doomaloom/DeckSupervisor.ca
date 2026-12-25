export function render({ matches, query, option, choose }) {
  const search = query.trim().toLowerCase()
  for (const person of matches) {
    const cue = person.pool
      ? [person.pool, person.classes.split(' · ')[0]].join(' · ')
      : person.masked
    const row = option(`${person.name}, ${cue}`, () => choose(person))
    const name = document.createElement('span')
    const start = person.name.toLowerCase().indexOf(search)
    if (start >= 0 && search) {
      const match = document.createElement('strong')
      match.textContent = person.name.slice(start, start + search.length)
      name.append(person.name.slice(0, start), match, person.name.slice(start + search.length))
    } else {
      name.textContent = person.name
    }
    const detail = document.createElement('span')
    detail.className = 'list-detail'
    detail.textContent = cue
    row.append(name, detail)
  }
}
