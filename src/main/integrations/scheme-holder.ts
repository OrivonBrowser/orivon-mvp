// Who opens the links of a scheme now, outside the browser's own addresses: an app the person chose for it, or the program the
// operating system hands it to. A protocol integration that serves the scheme takes those links into the browser, so the person
// is asked before it does.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import { chosenRow } from './link-scheme-rows.js'

/** The name of the program the system hands the links of `scheme` to, or undefined when it hands them to none. */
export type SystemApp = (scheme: string) => string | undefined

/** The one that opens a scheme's links: an app the person chose, with the site it came from, or a program of the system. */
export type SchemeHolder =
  | { readonly kind: 'chosen', readonly name: string, readonly site: string }
  | { readonly kind: 'system', readonly name: string }

/** Who opens the links of `scheme` now, or undefined when nobody does and they only ask. A reader that throws is nobody. */
export function schemeHolder (entries: readonly IntegrationEntry[], scheme: string, systemApp: SystemApp | undefined): SchemeHolder | undefined {
  const chosen = chosenRow(entries, scheme)
  if (chosen?.origin !== undefined) return { kind: 'chosen', name: chosen.name, site: formatOriginForDisplay(chosen.origin) }
  let name: string | undefined
  try {
    name = systemApp?.(scheme)
  } catch {
    name = undefined
  }
  return name === undefined || name.trim() === '' ? undefined : { kind: 'system', name: name.trim() }
}

/** The words that say where a held scheme's links go now. */
export const holderWords = (holder: SchemeHolder): string =>
  holder.kind === 'chosen' ? `${holder.name} (from ${holder.site})` : holder.name

/** The schemes among `schemes` whose links an app opens now: a protocol row added for one waits to take them until the person says so. */
export const heldSchemes = (entries: readonly IntegrationEntry[], schemes: readonly string[], systemApp: SystemApp | undefined): readonly string[] =>
  schemes.filter((scheme) => schemeHolder(entries, scheme, systemApp) !== undefined)
