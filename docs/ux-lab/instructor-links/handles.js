export function render(root, { matches, choose }) {
  const list = document.createElement('fieldset')
  const legend = document.createElement('legend')
  legend.textContent = 'Select a staff handle to preview'
  list.append(legend)

  const footer = document.createElement('div')
  footer.className = 'handle-preview'
  const preview = document.createElement('p')
  preview.setAttribute('aria-live', 'polite')
  preview.textContent = 'Check the @handle before choosing.'
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'action'
  button.textContent = 'Choose instructor'
  button.disabled = true
  footer.append(preview, button)

  for (const person of matches) {
    const row = document.createElement('label')
    const radio = document.createElement('input')
    radio.type = 'radio'
    radio.name = 'staff-handle'
    radio.value = person.id
    const identity = document.createElement('span')
    const alias = document.createElement('strong')
    alias.textContent = person.alias
    const name = document.createElement('small')
    name.textContent = person.name
    identity.append(alias, name)
    const handle = document.createElement('b')
    handle.textContent = person.handle
    row.append(radio, identity, handle)
    list.append(row)

    radio.addEventListener('change', () => {
      preview.textContent = person.name + ' · ' + person.handle
      button.disabled = false
      button.onclick = () => choose(person, person.alias + ' · ' + person.handle)
    })
  }
  root.replaceChildren(list, footer)
}
