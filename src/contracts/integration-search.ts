// Transcribed from docs/architecture/integrations.md, section "What a manifest may declare".
//
// integration-search.ts - An integration that adds an engine to the address bar
//
// Held in its own file so integrations.ts stays under the source-size limit;
// `Integration` there is the union that lists `SearchIntegration`. The grammar
// of the keyword is here too, so a declaration and the person's own engines
// read one rule.

import type { IntegrationBase } from './integrations.js'

/**
 * The grammar of `SearchIntegration.keyword`: letters, digits, `.`, `_` and `-`, so a keyword has no space and no `:` and can
 * never read as a scheme or as part of an address. Its length is bounded by `INTEGRATION_LIMITS.keywordLength`.
 */
export const SEARCH_KEYWORD_PATTERN = /^[A-Za-z0-9._-]+$/

/** An engine for the address bar. */
export interface SearchIntegration extends IntegrationBase {
  readonly type: 'search'
  /**
   * The address a search goes to, with the query where `%s` stands. `%s` appears exactly once and never in the authority
   * (the part between `://` and the first `/`, `?` or `#`), because a query typed into the address bar must never choose
   * which server is contacted. The address carries no user name or password and is at most 2048 characters. Its scheme is
   * `https`, or the scheme of an address Orivon opens like any other (lower-case letters and digits) that is not one the
   * browser, Chromium or IANA's permanent list keeps for itself: `http://`, `chrome://` and `file://` do not qualify.
   * An entry that breaks the rule is refused with the manifest.
   */
  readonly url: string
  /** The address that returns suggestions for a query typed so far. */
  readonly suggest?: string
  /**
   * What the person types before a query to search with this engine: 1 to `INTEGRATION_LIMITS.keywordLength` characters
   * of `SEARCH_KEYWORD_PATTERN`. Omitted, the engine has none and is searched by being the default. A keyword the person
   * gave an engine of their own is theirs: a declaration's yields to it. A keyword outside the grammar skips the entry and
   * is listed, as an unknown member is.
   */
  readonly keyword?: string
  /**
   * Which address-bar mode the engine serves: the one the person searches the web with (`web2`)
   * or the one they search the Web3 with (`web3`). Omitted, `web2`. Any other value skips the entry and is listed.
   */
  readonly mode?: 'web2' | 'web3'
}
