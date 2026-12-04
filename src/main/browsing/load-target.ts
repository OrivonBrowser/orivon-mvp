// The address a link or a redirect loads at: shared by a tab's handlers and `orivon.fetch`, so a change in what an address loads at reaches both.
// Imports no `electron`.

import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'

/** What `loadTarget` decided: `served` is the https address a protocol serves a scheme address at, `gateway` the address that replaces a gateway's, `as-written` the address unchanged. */
export interface LoadTarget {
  readonly url: string
  readonly by: 'served' | 'gateway' | 'as-written'
}

/**
 * Where `url` loads. A scheme address (`ipfs://<name>/`) loads at the URL its protocol serves it at, and only an address that is not one is offered
 * to `gateway`, the address of the name a gateway's copy opens as (`gatewayTarget` in `../name-gateways/gateway-address.ts`). With no `gateway` an address that is not a scheme address loads as written.
 */
export function loadTarget (url: string, gateway?: (url: string) => string | undefined): LoadTarget {
  const served = BUILTIN_ADDRESSES.servedUrl(url)
  if (served !== undefined) return { url: served, by: 'served' }
  const replacement = gateway?.(url)
  if (replacement !== undefined) return { url: replacement, by: 'gateway' }
  return { url, by: 'as-written' }
}
