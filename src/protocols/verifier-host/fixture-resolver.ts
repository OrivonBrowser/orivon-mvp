// Test builds only: `.eth` names mapped to content with no light client, so
// the end-to-end suite loads `fixture.eth` without reaching mainnet. A name maps
// to one contenthash, or to an object of its records. The host installs it only
// when the dev-grant build flag is compiled in.

import { ResolutionError } from '../resolution/records.js'
import type { ContentPointer, NameRecord } from '../resolution/records.js'
import type { NameResolver } from '../resolution/providers.js'
import { parseReference, referenceCid } from '../swarm/reference.js'
import { RECORD_KEYS, TEXT_RECORD_TYPES } from '../ens/record-keys.js'
import { parseTextRecord } from '../ens/text-records.js'

/** What a fixture name maps to: its contenthash as a string, or an object of `contenthash` and the text keys of `RECORD_KEYS`. */
export type FixtureRecords = string | Readonly<Record<string, string>>

/** `ipfs://<cid>`, `ipns://<key>`, `dnslink://<domain>` or `bzz://<reference>`. */
export function fixturePointer (value: string): ContentPointer | undefined {
  const match = /^(ipfs|ipns|dnslink|bzz):\/\/([^/?#]+)$/.exec(value)
  if (match === null) return undefined
  const [, kind, name] = match as unknown as [string, 'ipfs' | 'ipns' | 'dnslink' | 'bzz', string]
  if (kind === 'ipfs') return { kind: 'ipfs', cid: name }
  if (kind === 'bzz') {
    const reference = parseReference(name)
    return reference === undefined ? undefined : { kind: 'swarm', cid: referenceCid(reference) }
  }
  if (kind === 'ipns') return { kind: 'ipns-key', key: name }
  return { kind: 'dnslink', domain: name }
}

function recordsOf (name: string, entry: FixtureRecords): NameRecord[] {
  const provenance = { via: 'fixture' } as const
  const values = typeof entry === 'string' ? { contenthash: entry } : entry
  const known = new Set(['contenthash', ...Object.values(RECORD_KEYS)])
  const unknown = Object.keys(values).find((key) => !known.has(key))
  if (unknown !== undefined) throw new Error(`fixture name ${name} has a record key ${unknown} that is not contenthash or one of ${Object.values(RECORD_KEYS).join(', ')}`)
  const records: NameRecord[] = []
  const contenthash = values['contenthash']
  if (contenthash !== undefined) {
    const pointer = fixturePointer(contenthash)
    if (pointer === undefined) throw new Error(`fixture name ${name} -> ${contenthash} is not a .eth name mapped to ipfs://, ipns://, dnslink:// or bzz://`)
    records.push({ type: 'contenthash', pointer, provenance })
  }
  for (const type of TEXT_RECORD_TYPES) {
    const key = RECORD_KEYS[type]
    const value = values[key]
    if (value === undefined) continue
    const pointer = parseTextRecord(type, value)
    if (pointer === undefined) throw new Error(`fixture name ${name} has a malformed ${key} record: ${value}`)
    records.push({ type, key, pointer, provenance })
  }
  return records
}

/** Throws on a malformed map: a test that names content it cannot load should fail loudly, not fall through to real resolution. */
export function createFixtureResolver (names: Readonly<Record<string, FixtureRecords>>): NameResolver {
  const records = new Map<string, NameRecord[]>()
  for (const [name, entry] of Object.entries(names)) {
    if (!name.endsWith('.eth')) throw new Error(`fixture name ${name} is not a .eth name`)
    records.set(name.toLowerCase(), recordsOf(name, entry))
  }
  return {
    id: 'fixture',
    namespaces: ['.eth'],
    async resolve (name) {
      const held = records.get(name)
      // Not holding a name proves nothing about it, so this must not outrank another resolver's answer.
      if (held === undefined) throw new ResolutionError('unavailable', `${name} is not a fixture name`)
      return held
    }
  }
}
