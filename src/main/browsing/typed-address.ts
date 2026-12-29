// What typed text opens: the one function the address bar and `orivon.fetch` share, so a change in how an address is read reaches both.
// Imports no `electron`; `isNameOutsideDns` reads the running browser's record of found domains and router.

import { isDevEthName } from '../dev/eth-resolver.js'
import { isNameOutsideDns } from '../route/outside-dns.js'
import { parseOmniboxInput } from './omnibox.js'
import type { OmniboxResult } from './omnibox.js'

/**
 * `raw` as the address bar reads it: a `url` to open, a `search` to open instead, or a `reject` that opens nothing. `searchUrl` turns a query into
 * the search's address, or none when no engine is open (none handed in: the first Web2 engine). `gatewayTarget` is the address of the name a gateway address opens as (`gatewayTarget` in `../name-gateways/gateway-address.ts`); it
 * is applied to the address a `url` or a `search` opens at, as a tab applies it, so a search engine that is itself a gateway's copy of a name opens as the name.
 */
export function typedAddress (
  raw: string,
  searchUrl: ((query: string) => string | undefined) | undefined,
  gatewayTarget?: (url: string) => string | undefined
): OmniboxResult {
  const result = parseOmniboxInput(raw, isDevEthName, searchUrl, isNameOutsideDns)
  if (result.kind === 'reject') return result
  return { kind: result.kind, url: gatewayTarget?.(result.url) ?? result.url }
}
