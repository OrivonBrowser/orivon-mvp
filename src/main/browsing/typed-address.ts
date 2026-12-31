// What typed text opens: the one function the address bar and `orivon.fetch` share, so a change in how an address is read reaches both.
// Imports no `electron`; `isNameOutsideDns` reads the running browser's record of found domains and router.

import { NAME_FORMS } from '../../protocols/name-forms.js'
import { isDevEthName } from '../dev/eth-resolver.js'
import { isNameOutsideDns } from '../route/outside-dns.js'
import { parseOmniboxInput } from './omnibox.js'
import type { OmniboxResult } from './omnibox.js'

/**
 * The one case where Enter opens a name written with a sign instead of searching: the tab already shows a page of that name, written as the bar shows it. The path is the typed one, and it
 * opens over http as every such name does, even from its https page: a name that had no answer a moment ago may be at a server now. Undefined for any other text or page.
 */
export function shownNameUrl (raw: string, page: string | undefined): string | undefined {
  if (page === undefined || !URL.canParse(page)) return undefined
  const { protocol, port, hostname } = new URL(page)
  if ((protocol !== 'http:' && protocol !== 'https:') || port !== '') return undefined
  const shown = NAME_FORMS.writtenOf(hostname)
  if (shown === undefined) return undefined
  const found = NAME_FORMS.read(raw).find((reading) => reading.host === hostname && reading.before + reading.name === shown.before + shown.name)
  return found === undefined ? undefined : new URL(`http://${found.host}${found.rest === '' ? '/' : found.rest}`).href
}

/**
 * `raw` as the address bar reads it: a `url` to open, a `search` to open instead, or a `reject` that opens nothing. `searchUrl` turns a query into
 * the search's address, or none when no engine is open (none handed in: the first Web2 engine). `gatewayTarget` is the address of the name a gateway address opens as (`gatewayTarget` in `../name-gateways/gateway-address.ts`); it
 * is applied to the address a `url` or a `search` opens at, as a tab applies it, so a search engine that is itself a gateway's copy of a name opens as the name.
 * `page` is the address of the page in the tab the text is typed in, for `shownNameUrl`; a caller with no page leaves it out.
 */
export function typedAddress (
  raw: string,
  searchUrl: ((query: string) => string | undefined) | undefined,
  gatewayTarget?: (url: string) => string | undefined,
  page?: string
): OmniboxResult {
  const shown = shownNameUrl(raw, page)
  if (shown !== undefined) return { kind: 'url', url: shown }
  const result = parseOmniboxInput(raw, isDevEthName, searchUrl, isNameOutsideDns)
  if (result.kind === 'reject') return result
  return { kind: result.kind, url: gatewayTarget?.(result.url) ?? result.url }
}
