// Transcribed from docs/architecture/capability-api.md's "v0 surface" section.
//
// trust.ts - Asking the person's Web3 Score providers about other sites (ADR-0058)
//
// Held in its own file so capability-api.ts stays under the source-size
// limit; `Orivon.trust` there is the only member that points here.

import type { MarkResult } from './mark.js'

/**
 * `orivon.trust`: what the Web3 Score providers the person has on in
 * Integrations say about a site. Their answers are mixed, and the answer
 * names the provider that gave it. Needs the `trust.score` grant; ungranted,
 * the call rejects `'denied'`.
 */
export interface OrivonTrust {
  /**
   * The Website level the person's Web3 Score providers judged for the content
   * `address` names: the first provider in the person's order that judged it
   * gives it, or only the first provider when the person turned mixing off.
   *
   * `address` is what a page would open: `https://<name>[/...]`, a bare
   * `<name>`, or `<scheme>://<name>[/...]` for a scheme an installed
   * protocol integration serves. Of the first two, `<name>` is a name under a
   * top-level domain a name resolver the person has on serves now (`.eth` is
   * one; a resolver placed for every other name serves each domain no other
   * resolver is listed for). A name is resolved to its
   * content first, through the person's name resolvers as a tab's load
   * resolves a name, which a cold light client can take seconds to tens of
   * seconds to do; the record an installed site pinned does not steer that
   * read, so for a site installed from a text record the level can be for
   * the content another record names. A name no resolver serves names
   * nothing.
   *
   * An address of a scheme is read when the protocol integration in use for
   * it names, as its `identity`, the record type of what its addresses serve,
   * and the address names that content outright: the name, less a leading
   * `0x`, is an identifier of that record type in a form the record fixes
   * (`ipfs://<cid>[/...]` and `bzz://<reference>[/...]` are examples). The
   * name in such an address is read as its integration spells it: another
   * spelling of the same content is answered only when that integration
   * answers it within its deadline, and a scheme it holds to one site's pages
   * is read only for that site. When it does not answer, the address names
   * nothing, as it does for a name the integration does not accept and for a
   * scheme whose integration names no such record type.
   *
   * The browser's own catalogue rates the entries it lists the same way, as
   * the site an entry names: those lookups draw on that site's allowance and
   * share its answers.
   *
   * Never rejects because the providers could not help: no provider on,
   * an address that names no content, no evaluation, providers that are
   * down or slow, and a name that did not resolve all resolve with
   * `level: null`. Rejects `'denied'` with no live `trust.score` grant,
   * `'invalid'` for a value that is not a string, and `'limit'` past the
   * rate the broker allows one origin.
   */
  websiteScore(address: string): Promise<WebsiteScore>

  /**
   * What an `<orivon-mark of="...">` element would draw for `of` (mark.ts),
   * in the one shape every provider answers in: the grade the lead provider's
   * judged level gives, or `'unscored'` when none judged the subject. `of` is
   * read as the element reads it: an address as `websiteScore` reads it, or an
   * identifier `<type>:<value>`. The lookup is `websiteScore`'s own, so it
   * shares its allowance and its answers.
   *
   * Never rejects because the providers could not help: no provider on, a
   * value that names nothing, no evaluation, slow providers and a name that
   * did not resolve all resolve `graded: 'unscored'`. Rejects `'denied'` with no
   * live `trust.score` grant, `'invalid'` for a value that is not a string,
   * and `'limit'` past the rate the broker allows one origin.
   */
  mark(of: string): Promise<MarkResult>
}

export interface WebsiteScore {
  /**
   * The provider that answered: its own name from its `provider.json`, or its
   * address when that file could not be read. When none judged the content,
   * one of the providers the person has on; `null` when the person has no
   * Web3 Score provider on. Naming the provider is a fingerprint of the
   * person's settings, which is why the call needs a grant.
   */
  readonly provider: string | null
  /**
   * The provider's raw judged level for that content, 1 to 4. The shield's
   * display rule (what Orivon shows for a given level) is the page's to
   * apply; it is not applied here. A level judged 3 or 4 counts only where
   * the shield counts it. When the provider's evaluation lists names, that
   * is at those names and at the content's own address (`ipfs://` or
   * `bzz://`, for instance); at any other address that serves the same content the level
   * is `null`. An evaluation that lists no names counts, provisionally, at the
   * host the content's own manifest names, or at any address for content
   * with no manifest. `null` also: no evaluation, no answer, or an address that
   * does not name content.
   */
  readonly level: 1 | 2 | 3 | 4 | null
}
