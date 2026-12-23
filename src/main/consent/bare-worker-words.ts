// What a person reads about `bare.worker` (provisional): the row of the site's permissions, the notes under it, and the
// question a loopback page is asked. In one file with no imports of the shell, so the wording of grants
// (`./grant-prompt-render.ts`) and the consent (`./bare-worker-consent.ts`) say the same sentence.
import type { CapabilityKind } from '../../contracts/index.js'

export const BARE_WORKER: CapabilityKind = 'bare.worker'

/** The headline of the permission row, and the first line of the question's detail. */
export const BARE_WORKER_ROW_SENTENCE = 'Run a program on your computer with everything you can do on it'
/** What the row's warning means, as the grant dialogs word it under the row. */
export const BARE_WORKER_EXPLANATION = 'The program is not limited by Orivon: it can read and change your files, use the network and keep running while the page is open.'
/** The line under the row of a listed publisher's app. */
export const BARE_WORKER_LISTED_NOTE = "Granted by Orivon's list of known developers."
/** The line under the row once the person turned the pre-grant off. */
export const BARE_WORKER_OFF_NOTE = "You turned this off. Orivon's list of known developers would otherwise allow it."
/** The line under the row when the record of what the person turned off was lost, so whether they turned this one off is not known. */
export const BARE_WORKER_LOST_NOTE = 'Orivon could not read which programs you turned off, so this one is off until you turn it on.'
/** The line under the row in a private session, where the program is off until the person turns it on. */
export const BARE_WORKER_PRIVATE_NOTE = 'Off in a private window until you turn it on: the program can leave files on your computer that stay after the window closes.'

export const BARE_WORKER_QUESTION_TITLE = 'Let this page run a program on your computer?'
export const BARE_WORKER_QUESTION_MESSAGE = 'This page is not from a developer Orivon knows. The program it starts can do everything you can do on this computer, and no Orivon protection applies to it. Allow it only for code you are writing yourself.'
export const BARE_WORKER_SERVER_LINE = "Its files come from this page's own server, and Orivon does not check them"
/** Don't allow (also the way out) and Allow, which answers only on a double press. */
export const BARE_WORKER_BUTTONS = ["Don't allow", 'Allow (press twice)'] as const

/** The entries the question names before it says how many more there are. */
const ENTRIES_SHOWN = 8

/** The line naming what the page's manifest lets it start. */
export function bareWorkerEntriesLine (entries: readonly string[]): string {
  const shown = entries.slice(0, ENTRIES_SHOWN).join(', ')
  const more = entries.length - ENTRIES_SHOWN
  return `Programs it may start: ${shown}${more > 0 ? ` and ${String(more)} more` : ''}`
}
