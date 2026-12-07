// Where a page is shown, in the terms a Web3 Score provider lists names in: the input
// `nameBinding` (../../trust/name-binding.ts) decides a judged level's reach from. Pure.
// Anything this cannot name is `unnamed`, which no evaluation lists, so a form it does not
// understand never borrows a level.

import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { ADDRESS_SUFFIX } from '../../protocols/protocol.js'
import { canonicalCid, canonicalKey } from '../../protocols/ipfs/names.js'
import { parseReference, referenceCid } from '../../protocols/swarm/reference.js'
import type { ShownAt } from '../../trust/name-binding.js'
import { recordTypeDefinition } from '../../standards/record-types/index.js'
import { scoreIdOf, scoreIdOfReported } from '../../trust/score-provider.js'

const UNNAMED: ShownAt = { kind: 'unnamed' }

function ipnsName (name: string): ShownAt {
  // A name with a dot is a DNSLink host; any other is a key, in whichever encoding the address carried.
  if (name.includes('.')) return { kind: 'name', name: `ipns://${name}` }
  const key = canonicalKey(name)
  return key === undefined ? UNNAMED : { kind: 'name', name: `ipns://${key}` }
}

function isJudgedContent (judgedId: string | undefined, cid: string | undefined): boolean {
  return judgedId !== undefined && cid !== undefined && judgedId === `cid:${cid}`
}

/** The identifier a provider files content under that an address of `recordType` names outright, when the record type fixes one (a content id: the `cid:<id>` form its record type marks `fixedByRecord`), which no source may report (`scoreIdOfReported`). */
function ownIdentifierOf (recordType: string, name: string): string | undefined {
  const form = recordTypeDefinition(recordType)?.identifierForms.find((candidate) => candidate.fixedByRecord)
  return form?.prefix === 'cid' ? scoreIdOf({ kind: 'cid', value: name }) : undefined
}

/**
 * A page an integration serves for the scheme it claims is its own address when the identifier judged is the one that address is filed under: `address:<scheme>://<name>`,
 * or, when the integration declares an identity, that record type's identifier for the name without its `0x` (`<identity>:<name>`), which is what its mounts report.
 */
function claimedAddress (hostname: string, judgedId: string | undefined): ShownAt {
  const claimed = BUILTIN_ADDRESSES.integrationHost(hostname)
  if (claimed?.claim === undefined || claimed.name === undefined) return UNNAMED
  const { identity } = claimed.claim
  const id = identity === undefined ? scoreIdOf({ kind: 'address', value: `${claimed.scheme}://${claimed.name}` }) : scoreIdOfReported(`${identity}:${claimed.name.replace(/^0x/, '')}`) ?? ownIdentifierOf(identity, claimed.name)
  return id !== undefined && id === judgedId ? { kind: 'own-address' } : UNNAMED
}

/**
 * `judgedId` is the identifier the page was looked up under (`providerIdFor`): an address
 * counts as the content's own only when the CID it spells is that identifier. `localDev` is
 * whether the origin serves a hash tree in developer mode.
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
  switch (served.namespace) {
    case 'ipns:': return ipnsName(served.name)
    case 'ipfs:': return isJudgedContent(judgedId, canonicalCid(served.name)) ? { kind: 'own-address' } : UNNAMED
    case 'bzz:': {
      const reference = parseReference(served.name)
      return isJudgedContent(judgedId, reference === undefined ? undefined : referenceCid(reference)) ? { kind: 'own-address' } : UNNAMED
    }
    default: return served.namespace.startsWith('.') ? { kind: 'name', name: served.name } : claimedAddress(url.hostname, judgedId)
  }
}
