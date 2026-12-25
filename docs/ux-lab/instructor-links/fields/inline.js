export function render({ matches, option, choose, icon, state, refresh }) {
  const index = state.index ?? 0
  const person = matches[index]
  const cue = person.pool || person.masked
  const suggestion = option(`${person.name}, ${cue}`, () => choose(person))
  suggestion.innerHTML = `<strong>${person.name}</strong><span>· ${cue}</span>`

  if (matches.length === 1) return
  const next = option(`Next suggestion, currently ${index + 1} of ${matches.length}`, () => {
    state.index = (index + 1) % matches.length
    refresh()
  })
  next.classList.add('cycle')
  next.innerHTML = `${index + 1} / ${matches.length} ${icon('right', 15)}`
}
