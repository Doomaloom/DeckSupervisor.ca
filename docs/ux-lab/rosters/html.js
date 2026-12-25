const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

export function escape(value) {
  return String(value).replace(/[&<>"']/g, char => entities[char])
}
