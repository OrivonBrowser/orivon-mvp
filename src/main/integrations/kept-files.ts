// Whether a record this version cannot read, which holds the files of a site, bears on adding an integration of the site again: only an entry that runs from files of the site does.
import type { Integration } from '../../contracts/index.js'
import { filesOf } from './install-plan.js'
import type { KeptHold } from './integrations-service.js'

/** Whether adding `declaration` again would be refused while a record holds the site's files: a record holds them, and the entry runs from files of the site (a library keeps its own copy, a search or an address needs none). */
export function needsKeptFiles (hold: Pick<KeptHold, 'bundle'>, declaration: Integration): boolean {
  return hold.bundle && declaration.type !== 'library' && filesOf(declaration).length > 0
}
