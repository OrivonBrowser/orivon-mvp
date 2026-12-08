// What the package's page shows and does, apart from the page's elements: the words of the carry, the form's values and what saving one does. Pure, so a unit test reads it whole;
// `gui.ts` only joins it to the document.
import { HELD_WORDS } from './held.js'
import { ORIVON_SERVERS } from './servers.js'
import type { CarryNote, ServerChain, ServerSettings } from './servers.js'
import { HOME_NETWORK_WORDS, settingsProblem } from './server-checks.js'

export const CARRIED_WORDS = 'Your servers were carried over from the earlier settings.'
export const NOT_CARRIED_WORDS = `A server on your home network was not carried over: ${HOME_NETWORK_WORDS}`
export const WAITING_WORDS = 'Helios is waiting: choose servers below to start it.'
/** A site that runs on its own tunnel is served by a copy of the package that keeps nothing of this page's choice, so it reads Ethereum and Gnosis Chain through Orivon's servers. */
export const TUNNEL_WORDS = "Your servers are not used for a site that runs on its own tunnel: it reads Ethereum and Gnosis Chain through Orivon's servers, through that tunnel."

/** Whether the person has servers of their own: a choice of theirs that fills a field, or one that waits for an address. */
const hasOwnServers = (settings: ServerSettings): boolean =>
  settings.choice === 'custom' && (settings.rpcs.trim() !== '' || settings.beacon.trim() !== '' || settings.pending.length > 0)

/**
 * The lines the page says of a choice the browser holds, of the carry, of a choice that waits for the person and of what their own servers do not reach: nothing when there is nothing to say.
 * A site on its own tunnel reads Ethereum and Gnosis Chain, so the tunnel's words follow either chain's choice.
 */
export function carryLines (note: CarryNote | undefined, settings: ServerSettings, gnosis: ServerSettings = ORIVON_SERVERS, held: ReadonlySet<ServerChain> = new Set()): string[] {
  return [
    ...(held.size > 0 ? [HELD_WORDS] : []),
    ...(note === undefined ? [] : [CARRIED_WORDS, ...note.skipped.map((address) => `${NOT_CARRIED_WORDS} (${address})`)]),
    ...(settings.pending.length > 0 || gnosis.pending.length > 0 ? [WAITING_WORDS] : []),
    ...(hasOwnServers(settings) || hasOwnServers(gnosis) ? [TUNNEL_WORDS] : [])
  ]
}

export interface FormValues {
  readonly choice: 'orivon' | 'custom'
  readonly rpcs: string
  readonly beacon: string
}

/** The settings a form saves: its values, whole, with nothing left waiting; or why it cannot be saved. A choice the browser holds saves nothing, whatever the form says. */
export function submitted (form: FormValues, held = false): { readonly ok: true, readonly settings: ServerSettings } | { readonly ok: false, readonly problem: string } {
  if (held) return { ok: false, problem: HELD_WORDS }
  if (form.choice === 'custom') {
    const problem = settingsProblem(form.rpcs, form.beacon)
    if (problem !== undefined) return { ok: false, problem }
  }
  return { ok: true, settings: { choice: form.choice, rpcs: form.rpcs.trim(), beacon: form.beacon.trim(), pending: [] } }
}
