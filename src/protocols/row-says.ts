// What a row an installed integration brought says of itself. Its declaration words the row (`source`, `note`, `offer`, `yes`), and those are the integration's own
// text: a surface that shows them names the integration as every screen does (`integrationLabel`) and quotes the words, so a row can never read as one of the browser's
// own. The browser's own rows have their words in `load-order.ts` and are not touched here. Pure.
import { quotedWords } from '../trust/quoted-words.js'
import { ROW_WORDS, GENERIC_YES, rowWordsOf } from './resolution/load-order.js'
import type { InstalledRows } from './resolution/load-order.js'
import { integrationLabel } from './scheme-claims.js'

/** The words an installed row's declaration gave, with the integration that gave them. */
export interface RowSays {
  /** The integration by the name every screen gives it: its name, then the site that offered it. */
  readonly integration: string
  /** What loading through the row proves or costs, as the integration put it. */
  readonly note: string
  /** The button the integration worded, when it did. */
  readonly offer?: string
  /** Whether the integration is one the build comes with: a surface says so instead of calling it the person's. */
  readonly preinstalled?: true
}

/** The words of the installed row `id`, or undefined for a built-in row, a row no integration worded and an id no integration brought. */
export function installedSaysOf (id: string, installed: InstalledRows | undefined): RowSays | undefined {
  if (installed === undefined || Object.hasOwn(ROW_WORDS, id) || !Object.hasOwn(installed, id)) return undefined
  const own = installed[id]
  if (own?.note === undefined) return undefined
  return { integration: integrationLabel({ name: own.name, ...(own.site === undefined ? {} : { site: own.site }) }), note: own.note, ...(own.offer === undefined ? {} : { offer: own.offer }), ...(own.preinstalled === true ? { preinstalled: true as const } : {}) }
}

/** Why a site is loaded through row `id` after the person said yes to it for one load: a built-in row's own words, the browser's generic line, or an installed integration's words attributed to it and quoted. */
export function yesReasonOf (id: string, installed: InstalledRows | undefined): string {
  const own = installed !== undefined && !Object.hasOwn(ROW_WORDS, id) && Object.hasOwn(installed, id) ? installed[id] : undefined
  if (own === undefined) return rowWordsOf(id, installed)?.yes ?? GENERIC_YES
  const said = installedSaysOf(id, installed)
  return said === undefined || own.yes === undefined ? GENERIC_YES : `${said.integration} says: ${quotedWords(own.yes)}`
}
