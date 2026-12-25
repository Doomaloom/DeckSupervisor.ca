export function render({ matches, option, choose }) {
  for (const person of matches) {
    const detail = person.pool || person.masked
    const initials = person.name.split(' ').map(part => part[0]).join('')
    const row = option(`${person.name}, ${detail}`, () => choose(person))
    row.innerHTML = `
      <span class="initials" aria-hidden="true">${initials}</span>
      <span class="identity"><strong>${person.name}</strong><small>${detail}</small></span>
    `
  }
}
