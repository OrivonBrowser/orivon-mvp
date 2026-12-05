// What the node's page does when the browser gave it no network: it says why where the person and the report read it, and stays off. A page that threw instead left its
// reason only in the host's console lines, so the row and the install's refusal named a code that was never provided and nothing of the missing sockets.
import type { OrivonIntegrationHost, OrivonNet } from '../../../contracts/index.js'

/** The host surface of a page that holds the network: the sockets it listens and binds with are members of `net`. */
export interface Host extends OrivonIntegrationHost {
  readonly net?: OrivonIntegrationHost['net'] & Pick<OrivonNet, 'listen' | 'udpBind'>
}

/** The condition id the page reports under: the node's own state. */
export const NODE_CONDITION_ID = 'node'

/** What the page says when its host has no network, in the 80 characters a condition holds: the declaration asks for sockets, so a run with none is one that tests it (an install's check) or one the declaration no longer matches. */
export const NO_NET_WORDS = 'This run gave the page no network, so the node stays off.'

export type HeldNet = { readonly ok: true, readonly host: Host, readonly net: NonNullable<Host['net']> } | { readonly ok: false, readonly words: string }

/** The surface and its network when the host holds both; otherwise the words are reported as the node's condition, and the page is left to do nothing. */
export function heldNetOf (surface: Host | undefined): HeldNet {
  if (surface === undefined) return { ok: false, words: 'This page is run by the browser as an integration; here it is not.' }
  if (surface.net === undefined) {
    surface.condition(NODE_CONDITION_ID, NO_NET_WORDS)
    return { ok: false, words: NO_NET_WORDS }
  }
  return { ok: true, host: surface, net: surface.net }
}
