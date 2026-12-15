// Where a page is shown, in the terms a Web3 Score provider lists names in: the input
// `nameBinding` (../../trust/name-binding.ts) decides a judged level's reach from. Pure.
// Anything this cannot name is `unnamed`, which no evaluation lists, so a form it does not
// understand never borrows a level.

import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { ADDRESS_SUFFIX } from '../../protocols/protocol.js'
import { canonicalScoreName, type ShownAt } from '../../trust/name-binding.js'
import { matchIdentifier } from '../../standards/record-type.js'
import { recordTypeDefinition } from '../../standards/record-types/index.js'
import { scoreIdOf, scoreIdOfReported } from '../../trust/score-provider.js'

const UNNAMED: ShownAt = { kind: 'unnamed' }

/**
 * The identifier a provider files content under that an address of `recordType` names outright, when the record type fixes one (a content id: the `cid:<id>` form its record type marks `fixedByRecord`),
 * which no source may report (`scoreIdOfReported`). `name` must be that form's own spelling: the origin of a page carries the integration's canonical name, so any other is no address of the content.
 */
function ownIdentifierOf (recordType: string, name: string): string | undefined {
  const definition = recordTypeDefinition(recordType)
  const form = definition?.identifierForms.find((candidate) => candidate.fixedByRecord)
  if (definition === undefined || form?.prefix !== 'cid' || matchIdentifier(definition, `${form.prefix}:${name}`) === null) return undefined
  return scoreIdOf({ kind: 'cid', value: name })
}

/**
 * The identifier a provider files the content an address names under, for an integration that declares `identity`: that record type's identifier for the name without its `0x` (`<identity>:<name>`), which is
 * what its mounts report, or the content id the name is in a form the record type fixes. Undefined for a name that is neither, so no name is taken for content it does not spell.
 */
export function identifierOfName (identity: string, name: string): string | undefined {
  return scoreIdOfReported(`${identity}:${name.replace(/^0x/, '')}`) ?? ownIdentifierOf(identity, name)
}

/**
 * A page an integration serves for the scheme it claims is its own address when the identifier judged is the one that address is filed under: `address:<scheme>://<name>`,
 * or, when the integration declares an identity, the identifier its record type gives the name (`identifierOfName`).
 */
function isOwnAddress (scheme: string, name: string, identity: string | undefined, judgedId: string | undefined): boolean {
  const id = identity === undefined ? scoreIdOf({ kind: 'address', value: `${scheme}://${name}` }) : identifierOfName(identity, name)
  return id !== undefined && id === judgedId
}

/** A page an integration serves for the scheme it claims: its own address, else the name the score format lists for `<scheme>://<name>` (a name a provider can list), else unnamed. */
function claimedAddress (hostname: string, judgedId: string | undefined): ShownAt {
  const claimed = BUILTIN_ADDRESSES.integrationHost(hostname)
  if (claimed?.claim === undefined || claimed.name === undefined) return UNNAMED
  if (isOwnAddress(claimed.scheme, claimed.name, claimed.claim.identity, judgedId)) return { kind: 'own-address' }
  const listed = canonicalScoreName(`${claimed.scheme}://${claimed.name}`)
  return listed === undefined ? UNNAMED : { kind: 'name', name: listed }
}

/**
 * `judgedId` is the identifier the page was looked up under (`providerIdFor`): an address
 * counts as the content's own only when the identifier its integration files that address
 * under is that identifier. `localDev` is whether the origin serves a hash tree in developer mode.
 */
export function shownAt (origin: string, judgedId: string | undefined, localDev: boolean): ShownAt {
  if (localDev) return { kind: 'developer-mode' }
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    return UNNAMED
  }
  if (url.protocol !== 'https:' || url.port !== '') return UNNAMED
  const served = BUILTIN_ADDRESSES.servedName(url.hostname)
  if (served === undefined) return url.hostname.endsWith(`.${ADDRESS_SUFFIX}`) ? UNNAMED : { kind: 'name', name: url.hostname }
  return served.namespace.startsWith('.') ? { kind: 'name', name: served.name } : claimedAddress(url.hostname, judgedId)
}
