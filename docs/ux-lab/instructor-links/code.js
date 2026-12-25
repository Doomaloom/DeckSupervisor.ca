export function render(root, { matches, choose }) {
  root.innerHTML = `
    <div class="code-filter">
      <label>Staff code (optional)
        <input class="field" type="text" inputmode="numeric" maxlength="4"
          autocomplete="off" placeholder="4 digits">
      </label>
      <p class="muted">Ask the instructor for their code to confirm a match.</p>
    </div>
    <p class="code-count" role="status"></p>
    <div class="code-list"></div>`

  const input = root.querySelector('input')
  const status = root.querySelector('.code-count')
  const list = root.querySelector('.code-list')

  function filter() {
    input.value = input.value.replace(/[^0-9]/g, '')
    const people = matches.filter(person => person.code.startsWith(input.value))
    status.textContent = people.length
      ? `${people.length} ${people.length === 1 ? 'match' : 'matches'}`
      : 'No matching code. Check the digits or clear the code.'
    list.replaceChildren(...people.map(person => {
      const row = document.createElement('div')
      row.className = 'code-row'
      row.innerHTML = '<strong></strong><span></span><button type="button" class="outline">Select</button>'
      row.querySelector('strong').textContent = person.name
      row.querySelector('span').textContent = person.code
      const button = row.querySelector('button')
      button.setAttribute('aria-label', `Select ${person.name}, staff code ${person.code.split('').join(' ')}`)
      button.addEventListener('click', () => choose(person, `Staff code ${person.code}`))
      return row
    }))
  }

  input.addEventListener('input', filter)
  filter()
}
