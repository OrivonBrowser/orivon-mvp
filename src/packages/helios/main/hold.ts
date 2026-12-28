// The choice of servers a process is held to, told to the package's page. A private window held to a tunnel asks Orivon's servers for Ethereum and for Gnosis Chain whatever the person has typed, because an
// address with a key in it would tie the window's lookups to their account; the browser's own settings refuse a change there, and the package keeps its servers on its own page, so the page is told
// through the values its host is lent (`../../../main/integration-host/host-offer.ts`) and refuses a save and an own server in that window. Nothing is sealed: the text names chains. No Electron.
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { lendHostValues } from '../../../main/integration-host/host-offer-hook.js'
import { pagesAsked, proxySignInsGiven } from '../../../main/integration-host/pages-asked.js'
import { ASKED_VALUE, SIGNED_IN_VALUE } from '../integration/asked.js'
import { HELD_VALUE, heldText } from '../integration/held.js'
import { HELIOS_DECLARATION_ID } from '../integration/declaration.js'
import type { ServerChain } from '../integration/servers.js'
import { KEYS_OF } from './carry.js'
import type { EarlierSettings } from './carry.js'

/** The chains whose servers this process is held to: those of which any of the three settings is held. */
export function heldChainsOf (settings: Pick<EarlierSettings, 'held'>): readonly ServerChain[] {
  const held = settings.held
  if (held === undefined) return []
  return (Object.keys(KEYS_OF) as ServerChain[]).filter((chain) => KEYS_OF[chain].some((key) => held(key)))
}

/** Lends the page of the package at `origin`, as they stand when it asks, the number of pages the person has asked for, of sign-ins they gave to the system's proxy, and the chains whose choice this process holds (no text for them when it holds none). */
export function lendHeldChoice (settings: Pick<EarlierSettings, 'held'>, origin: string): void {
  const principal = integrationPrincipal(origin, HELIOS_DECLARATION_ID)
  if (principal === null) return
  lendHostValues(principal, () => {
    const held = heldChainsOf(settings)
    return { [ASKED_VALUE]: String(pagesAsked()), [SIGNED_IN_VALUE]: String(proxySignInsGiven()), ...(held.length === 0 ? {} : { [HELD_VALUE]: heldText(held) }) }
  })
}
