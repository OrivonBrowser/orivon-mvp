// What the package's page shows and does, apart from the page's elements: the words of the carry, the form's values and what saving one does. Pure, so a unit test reads it whole;
// `gui.ts` only joins it to the document.
import type { CarryNote, ServerSettings } from './servers.js'
import { HOME_NETWORK_WORDS, settingsProblem } from './server-checks.js'

export const CARRIED_WORDS = 'Your servers were carried over from the earlier settings.'
export const NOT_CARRIED_WORDS = `A server on your home network was not carried over: ${HOME_NETWORK_WORDS}`
export const WAITING_WORDS = 'Helios is waiting: choose servers below to start it.'

/** The lines the page says of the carry and of a choice that waits for the person: nothing when there is nothing to say. */
export function carryLines (note: CarryNote | undefined, settings: ServerSettings): string[] {
  return [
    ...(note === undefined ? [] : [CARRIED_WORDS, ...note.skipped.map((address) => `${NOT_CARRIED_WORDS} (${address})`)]),
    ...(settings.pending.length > 0 ? [WAITING_WORDS] : [])
  ]
}

export interface FormValues {
  readonly choice: 'orivon' | 'custom'
  readonly rpcs: string
  readonly beacon: string
}

/** The settings a form saves: its values, whole, with nothing left waiting; or why it cannot be saved. */
export function submitted (form: FormValues): { readonly ok: true, readonly settings: ServerSettings } | { readonly ok: false, readonly problem: string } {
  if (form.choice === 'custom') {
    const problem = settingsProblem(form.rpcs, form.beacon)
    if (problem !== undefined) return { ok: false, problem }
  }
  return { ok: true, settings: { choice: form.choice, rpcs: form.rpcs.trim(), beacon: form.beacon.trim(), pending: [] } }
}
