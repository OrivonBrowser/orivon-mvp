// The content an address of a scheme an integration claims names outright, for the two readers that act on an address a page names: the score and marks of a page
// (`page-score-lookup.ts`) and a page's request to install (`../page-install/install-address.ts`). It reads the claim, the record type its `identity` names and the integration's own spelling,
// and no scheme: an address counts only when the claim says what its addresses serve (`identity`), is not held to one site's pages (`onlyFrom`), and the name is, less a leading `0x`,
// an identifier of that record type in a form the record fixes (`identifierOfName`, which a page's shown name reads the same way).
// The name is read as the integration spells it: a spelling in the one form a content id has is its own and asks nobody; any other is asked of the integration, which answers within its
// deadline or the address names nothing, and what it answers is held to the same form.

import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import type { SchemeClaim } from '../../protocols/scheme-claims.js'
import { PROTOCOL_WRITTEN_NAME } from '../../protocols/verifier-host/protocol.js'
import { identifierOfName } from './shown-name.js'

/** How the integration serving `scheme` spells `name`, asked for the page at `partition` (`verifierCanonical`): undefined when it refuses, fails or does not answer in time. */
export type SpellAddress = (scheme: string, name: string, partition: string) => Promise<string | undefined>

/** An address of a claimed scheme, in the integration's own spelling, and the content it names. */
export interface SchemeContent {
  readonly scheme: string
  /** The name as the integration spells it, which is the label of the origin. */
  readonly name: string
  /** The prefix of the identifier: the kind of identity the content is named by (`cid` for a content id). */
  readonly kind: string
  /** The identifier a Web3 Score provider files the content under: `<kind>:<value>`. */
  readonly identity: string
  /** The origin a page of the content is served at. */
  readonly origin: string
}

/** The claims whose addresses can name content outright: an identity, and not held to one site's pages. */
function readable (): readonly (SchemeClaim & { readonly identity: string })[] {
  return BUILTIN_ADDRESSES.claimedSchemes().filter((claim): claim is SchemeClaim & { readonly identity: string } => claim.identity !== undefined && claim.onlyFrom === undefined)
}

/**
 * Whether `claim` reads `name` as its own content id: the form its record type fixes for a content id, which is spelled one way. Every other kind of identity is the integration's to spell
 * (a pointer's `0x` is its own, and an integration may refuse a pointer without it).
 */
const isOwnContentId = (claim: SchemeClaim & { readonly identity: string }, name: string): boolean => identifierOfName(claim.identity, name)?.startsWith('cid:') === true

/**
 * The first claim, in the person's order of the schemes that share an identity (`../../integrations/claim-order.ts`), that reads `name` as its own content id. Schemes that share an identity share its forms (a key an integration names in base32 looks like a
 * content id), so only the first is taken at its word; the others are asked.
 */
const owner = (name: string): SchemeClaim | undefined => readable().find((claim) => isOwnContentId(claim, name))

function contentOf (claim: SchemeClaim & { readonly identity: string }, name: string): SchemeContent | undefined {
  const identity = identifierOfName(claim.identity, name)
  const origin = BUILTIN_ADDRESSES.originFor(claim.scheme, name)
  return identity === undefined || origin === undefined ? undefined : { scheme: claim.scheme, name, kind: identity.slice(0, identity.indexOf(':')), identity, origin }
}

/**
 * What the address `<scheme>://<name>` (no path) names, for the page at `partition`, or undefined when it names no content: a scheme no integration serves or one held to a site, a claim with no
 * identity, a name the integration does not accept or does not answer in time, a name under a top-level domain the browser serves (it opens that name's own site), or a spelling that is not,
 * less a leading `0x`, an identifier in a form the record type fixes. Never throws unless `spell` does.
 */
export async function contentOfAddress (scheme: string, name: string, partition: string, spell: SpellAddress): Promise<SchemeContent | undefined> {
  const claim = readable().find((candidate) => candidate.scheme === scheme)
  if (claim === undefined || !PROTOCOL_WRITTEN_NAME.test(name)) return undefined
  if (claim.followsNames && BUILTIN_ADDRESSES.nameOrigin(name.toLowerCase()) !== undefined) return undefined
  const spelled = owner(name)?.scheme === scheme ? name : await spell(scheme, name, partition)
  return spelled === undefined ? undefined : contentOf(claim, spelled)
}

/** The origin the content id `cid` (in its one spelling) is served at: that of the first claimed scheme that reads it as its own, or undefined when none does. */
export function originOfContentId (cid: string): string | undefined {
  const claim = owner(cid)
  return claim === undefined ? undefined : BUILTIN_ADDRESSES.originFor(claim.scheme, cid)
}
