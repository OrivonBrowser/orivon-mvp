// The per-provider switch "Use its block list", as `web3.scoreFilterOff` holds it: the ids of the providers whose block list
// is off, one per line. A provider is on until named, so a new one has its list used. Pure.
import { MAX_LISTED_IDS } from '../settings/list-checks.js'

export const FILTER_OFF_SETTING = 'web3.scoreFilterOff'

/** The ids the setting names. */
export function filterOffIds (text: string): ReadonlySet<string> {
  return new Set(text === '' ? [] : text.split('\n'))
}

/**
 * The setting's text with `id` switched on or off, or undefined when it cannot be: naming one more provider than the
 * setting holds. The others keep their place.
 */
export function withFilterSwitch (text: string, id: string, on: boolean): string | undefined {
  const named = [...filterOffIds(text)]
  const without = named.filter((each) => each !== id)
  const next = on ? without : [...without, id]
  return next.length > MAX_LISTED_IDS ? undefined : next.join('\n')
}
