export function render({ matches, option, choose }) {
  for (const person of matches) {
    const clue = person.pool || person.masked
    const row = option(`${person.name}, ${clue}`, () => choose(person))
    row.classList.add('recipient')
    const name = document.createElement('strong')
    const detail = document.createElement('small')
    name.textContent = person.name
    detail.textContent = clue
    row.append(name, detail)
  }
}
