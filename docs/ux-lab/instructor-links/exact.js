function normalize(value) {
  return value.trim().toLowerCase()
}

export function render(root, { matches, choose }) {
  const groups = new Map()
  for (const person of matches) {
    const key = normalize(person.name)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(person)
  }

  root.replaceChildren()
  for (const group of groups.values()) {
    const [first] = group
    if (group.length === 1) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'exact-person'
      button.textContent = first.name
      const verb = document.createElement('span')
      verb.textContent = 'Choose'
      button.append(verb)
      button.onclick = () => choose(first, 'Selected by name')
      root.append(button)
      continue
    }

    const form = document.createElement('form')
    form.noValidate = true
    form.innerHTML = `
      <div class="exact-heading"><strong></strong><span></span></div>
      <label>Enter the instructor’s full account email
        <input type="email" class="field" autocomplete="off" autocapitalize="none"
          spellcheck="false" required>
      </label>
      <button class="action" type="submit">Check and choose</button>
      <p role="alert"></p>`
    form.querySelector('strong').textContent = first.name
    form.querySelector('span').textContent = group.length + ' accounts'
    const input = form.querySelector('input')
    const error = form.querySelector('p')
    error.id = 'exact-error-' + first.id
    input.setAttribute('aria-describedby', error.id)
    input.oninput = () => {
      error.textContent = ''
      input.removeAttribute('aria-invalid')
    }
    form.onsubmit = event => {
      event.preventDefault()
      const email = normalize(input.value)
      const found = email && group.filter(person => normalize(person.email) === email)
      if (found.length === 1) {
        choose(found[0], 'Matched email · ' + email)
        return
      }
      error.textContent = !email || !input.validity.valid
        ? 'Enter a complete email address.'
        : 'No single match for this name and email. Check the address and try again.'
      input.setAttribute('aria-invalid', 'true')
      input.focus()
    }
    root.append(form)
  }
}
