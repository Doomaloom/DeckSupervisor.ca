import { createRoot } from 'react-dom/client'
import { Study } from './study'
import Inbox from './inbox'
import Rows from './rows'
import Swimmer from './swimmer'
import Patterns from './patterns'
import Focus from './focus'

const variants = {
  inbox:['Inbox',Inbox], rows:['Rows',Rows], swimmer:['Swimmer',Swimmer],
  patterns:['Patterns',Patterns], focus:['Focus',Focus],
}
createRoot(document.getElementById('root')).render(<Study variants={variants}/>)
