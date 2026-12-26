import { createRoot } from 'react-dom/client'
import { Study } from '../report-review/study'
import { byClass } from './shared'
import Brief from './brief'
import Pairs from './pairs'
import Names from './names'
import Classes from './classes'
import Pane from './pane'

const variants = {
  brief: ['Brief', byClass(Brief)],
  pairs: ['Pairs', byClass(Pairs)],
  names: ['Names', byClass(Names)],
  classes: ['Classes', byClass(Classes)],
  pane: ['Pane', byClass(Pane)],
}

createRoot(document.getElementById('root')).render(
  <Study variants={variants} rowsOnly studyName="Rows preview" />
)
