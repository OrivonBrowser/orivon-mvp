import type { Section } from '../model.js'
import { caretRows } from './rows/caret.js'
import { startupRows } from './rows/startup.js'
import { tabsRows } from './rows/tabs.js'

/** How the browser starts, how its windows and tabs act and how it is reached without a pointer: one group of rows each. The addresses `/startup`, `/accessibility` and `/tabs` open it at their group (router.ts). */
export const behavior: Section = {
  id: 'behavior',
  title: 'Behavior',
  rows: [...startupRows, ...caretRows, ...tabsRows]
}
