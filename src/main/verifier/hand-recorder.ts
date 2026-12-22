// The recorder an answerer of the verifier host's calls gives the provider it asks (`InternalCallOptions.hostAsked`) for a `mount`: the provider says which host it asked, once it knows, and the space the
// mount hands is recorded for that host and no other, before the call is sent. One recorder serves a protocol row's mount and a source's, so every writer of what was handed keys it by the host asked. No Electron.
import { isKnownTunnel } from '../route/tunnel-keys.js'
import type { InternalCallOptions } from '../standards/standard-router.js'
import type { HandedTo } from './retired-spaces.js'

/** Told of each space a `mount` hands `provider`, with the site it counts for when it names one and the route of the host asked (none: the integration's own host); a throw or a rejection refuses the call. */
export type SpaceHanded = (provider: string, space: string, to: HandedTo) => void | Promise<void>

/**
 * What the provider awaits once it knows the host it asked and before it sends the call: the space, never an empty one, is recorded for that host. A route no host runs on records nothing and the throw refuses
 * the call: a stamp is never left unrecorded for a host that may be told no more of it. Nothing when there is nowhere to record it.
 */
export function handRecorder (handed: SpaceHanded | undefined, provider: string, space: string, site: string | undefined): InternalCallOptions['hostAsked'] {
  if (handed === undefined || space === '') return undefined
  return async (route) => {
    if (route !== undefined && !isKnownTunnel(route)) throw new Error('the host asked is on a route no host runs on')
    await handed(provider, space, { ...(site === undefined ? {} : { site }), ...(route === undefined ? {} : { route }) })
  }
}
