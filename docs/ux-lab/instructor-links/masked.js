export function render(root, { matches, choose }) {
  const list = document.createElement('ul')
  list.setAttribute('aria-label', 'Instructors by masked work email')

  for (const person of matches) {
    const row = document.createElement('li')
    const identity = document.createElement('div')
    const name = document.createElement('strong')
    name.textContent = person.name
    const email = document.createElement('p')
    email.textContent = person.masked
    identity.append(name, email)

    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'outline'
    button.textContent = 'Choose'
    button.setAttribute('aria-label', `Choose ${person.name}, ${person.masked}`)
    button.addEventListener('click', () => choose(person, person.masked))
    row.append(identity, button)
    list.append(row)
  }

  root.replaceChildren(list)
}
