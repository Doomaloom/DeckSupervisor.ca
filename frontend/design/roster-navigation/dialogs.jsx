import { useLayoutEffect, useRef, useState } from 'react'
import LevelSelect from '../../src/features/decksupervisor/Rosters/LevelSelect/LevelSelect.component'

function Modal({ title, close, children }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} aria-label={title} onCancel={close} className="demo-modal">
    <h2>{title}</h2>
    {children}
  </dialog>
}

export function Popup({ popup, close, insert }) {
  const { row, message, type } = popup
  const [level, setLevel] = useState(row?.level)
  const [error, setError] = useState('')
  if (message) return <Modal title="Roster demo" close={close}>
    <p>{message}</p><div className="demo-actions"><button className="demo-btn" onClick={close}>Close</button></div>
  </Modal>
  if (type === 'print') return <Modal title={row.serviceName + ' · ' + row.time} close={close}>
    <p>{row.instructor || 'Unassigned'} · {row.customRosterId ? 'Custom roster' : '#' + row.code}</p>
    {row.students.map(s => <div className="demo-print-row" key={s.id}>
      <span>{s.name}</span><span>{s.waitlist ? 'Waitlist' : s.level}</span>
    </div>)}
    <div className="demo-actions">
      <button className="demo-btn" onClick={close}>Close</button>
      <button className="demo-btn primary" onClick={() => window.print()}>Print roster</button>
    </div>
  </Modal>
  function submit(event) {
    event.preventDefault()
    const name = new FormData(event.currentTarget).get('student').trim().replace(/\s+/g, ' ')
    if (!name) return setError('Enter a name.')
    if (row.students.some(s => s.name.toLowerCase() === name.toLowerCase())) return setError('This student is already in the class.')
    insert(row, { name, level, id: crypto.randomUUID(), manual: true, service_name: row.serviceName, time: row.time })
    close()
  }
  return <Modal title="Add student" close={close}>
    <form onSubmit={submit}>
      <p>Private Lesson #{row.code} · {row.instructor} · {row.time}</p>
      <p>Add a family member to the existing lesson. Use a fictional name for this demo.</p>
      <label>Student name<input name="student" required autoComplete="off" maxLength={80} onChange={() => setError('')}/></label>
      <label>Teaching level<LevelSelect value={level} onChange={setLevel}/></label>
      {error && <p role="alert">{error}</p>}
      <div className="demo-actions">
        <button type="button" className="demo-btn" onClick={close}>Cancel</button>
        <button className="demo-btn primary">Add student</button>
      </div>
    </form>
  </Modal>
}
