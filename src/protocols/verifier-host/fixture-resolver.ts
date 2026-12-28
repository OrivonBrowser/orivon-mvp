// Test builds only: names mapped to content with no light client or resolver, so the end-to-end suite loads fixture names
// without reaching mainnet. A name maps to one contenthash, or to an object of its records. The seam answers in
// place of one row of the name's group (`name-chains.ts`), at that row's turn in the person's order, for the names its map holds
// and no others, whatever namespace they are in; a row above it that answers a name answers it first. The host installs it only
// when the dev-grant build flag is compiled in.

import { readDefault, readText, readsDnsNames } from '../../standards/record-reading.js'
import { RECORD_TYPES as RECORD_TYPE_DEFINITIONS } from '../../standards/record-types/index.js'
import { ResolutionError } from '../resolution/records.js'
import type { ContentPointer, NameRecord } from '../resolution/records.js'
import type { NameResolver, Namespace } from '../resolution/providers.js'
import { isPayableCoinType, recipientText } from '../../standards/pay-accounts.js'
import { RECORD_KEYS, TEXT_RECORD_TYPES } from '../resolution/record-keys.js'
import { spellHost } from './host-spelling.js'
import { NAMES_CODE } from './name-resolver-protocol.js'
import type { FromHost } from './protocol.js'

/** The fixture key that holds a name for this many milliseconds before it answers, with the wait on the names code reported meanwhile as a slow resolver's would be. */
export const DELAY_KEY = 'delayMs'
const MAX_DELAY_MS = 30_000

let nextWaitId = 1

/** Runs `work` with a wait on the names code reported around it, whether it answers or fails, so the shell shows it among the calls waiting now as it shows a slow resolver's. */
async function whileAskingResolver<T> (post: (message: FromHost) => void, name: string, work: () => Promise<T>): Promise<T> {
  const id = nextWaitId++
  const onBehalfOf = `load of ${name}`
  post({ type: 'code-wait', id, code: NAMES_CODE, onBehalfOf, state: 'start' })
  try {
    return await work()
  } finally {
    post({ type: 'code-wait', id, code: NAMES_CODE, onBehalfOf, state: 'end' })
  }
}

/** The fixture key that names the account that controls the name (the owner answer of the names standard), as a lower-case 0x address. A name without one is controlled by `FIXTURE_OWNER`. A name that names one stands for a chain that proved its records too, so a read of who publishes a site is as proven as a chain's; any other fixture name's records are never proven. */
export const OWNER_KEY = 'owner'
export const FIXTURE_OWNER = `0x${'f1'.repeat(20)}`

/** The fixture keys that name the account the name is paid to on a coin (the pay-to answer of the names standard): `addr.<coinType>`, the coin type in decimal, as the account's text. */
const ACCOUNT_KEY = /^addr\.(0|[1-9][0-9]*)$/

/** What a fixture name maps to: its contenthash as a string, or an object of `contenthash`, the text keys of `RECORD_KEYS`, `addr.<coinType>`, `delayMs` and `owner`. */
export type FixtureRecords = string | Readonly<Record<string, string>>

/** The record type whose records may name a DNS name: what a fixture's `dnslink://` names. */
const DNS_TYPE = RECORD_TYPE_DEFINITIONS.map((definition) => definition.recordType).find(readsDnsNames)

/** The forms a resolver may write a name's default in, by the word of their first prefix (`<word>://`) and the protocol word that reads them: what a fixture's contenthash may start with. */
const DEFAULT_FORMS: ReadonlyMap<string, string> = new Map(RECORD_TYPE_DEFINITIONS.flatMap((definition) => (definition.text ?? []).flatMap((form) => {
  const word = /^([a-z0-9]+):\/\/$/.exec(form.prefixes[0] ?? '')?.[1]
  return form.asDefault === true && word !== undefined ? [[word, form.protocol] as const] : []
})))

/** The fixture words a contenthash may start with, written `<word>://`: the default forms of the record types, and `dnslink`. */
export const FIXTURE_WORDS: readonly string[] = [...DEFAULT_FORMS.keys(), 'dnslink']

/** A default form's value (`<word>://<value>`), read as a name's default is, and `dnslink://<domain>`, which only a fixture says. */
export function fixturePointer (value: string): ContentPointer | undefined {
  const match = /^([a-z0-9]+):\/\/([^/?#]+)$/.exec(value)
  if (match === null) return undefined
  const [, word, name] = match as unknown as [string, string, string]
  if (word === 'dnslink') return DNS_TYPE === undefined ? undefined : { kind: 'dnslink', type: DNS_TYPE, domain: name }
  const protocol = DEFAULT_FORMS.get(word)
  return protocol === undefined ? undefined : readDefault(protocol, value)
}

/** The wait an entry asks for, in milliseconds; 0 for none. Throws on a value that is not a whole number of at most 30 seconds. */
function delayOf (name: string, entry: FixtureRecords): number {
  const raw = typeof entry === 'string' ? undefined : entry[DELAY_KEY]
  if (raw === undefined) return 0
  const delay = /^\d{1,5}$/.test(raw) ? Number(raw) : NaN
  if (!(delay <= MAX_DELAY_MS)) throw new Error(`fixture name ${name} has a ${DELAY_KEY} of ${raw}, which is not a whole number of milliseconds up to ${String(MAX_DELAY_MS)}`)
  return delay
}

/** Waits `ms`, or throws the signal's reason as soon as it fires. */
async function pause (ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve() }, ms)
    const stop = (): void => { clearTimeout(timer); reject(signal.reason) }
    signal.addEventListener('abort', stop, { once: true })
  })
}

/** Who controls a fixture name: what a test build answers `name-owner` with, proving nothing a chain would. */
export function fixtureOwnerOf (entry: FixtureRecords): { readonly owner: string } {
  const values = typeof entry === 'string' ? { contenthash: entry } : entry
  const owner = values[OWNER_KEY]?.toLowerCase() ?? FIXTURE_OWNER
  if (!/^0x[0-9a-f]{40}$/.test(owner)) throw new Error(`fixture owner ${owner} is not a 0x address`)
  return { owner }
}

/** The account a fixture name is paid to on `coinType` in its canonical text, null when it names none: what a test build answers a pay-to question with, proving nothing a chain would. */
export function fixtureRecipientOf (entry: FixtureRecords, coinType: number): string | null {
  const text = typeof entry === 'string' ? undefined : entry[`addr.${String(coinType)}`]
  if (text === undefined) return null
  const recipient = recipientText(coinType, text)
  if (recipient === undefined) throw new Error(`fixture account addr.${String(coinType)} is not an account of that coin: ${text}`)
  return recipient
}

function recordsOf (name: string, entry: FixtureRecords): NameRecord[] {
  const values = typeof entry === 'string' ? { contenthash: entry } : entry
  const provenance = values[OWNER_KEY] === undefined ? { via: 'fixture' } as const : { via: 'fixture', proven: true } as const
  const known = new Set(['contenthash', DELAY_KEY, OWNER_KEY, ...Object.values(RECORD_KEYS)])
  const unknown = Object.keys(values).find((key) => !known.has(key) && !ACCOUNT_KEY.test(key))
  if (unknown !== undefined) throw new Error(`fixture name ${name} has a record key ${unknown} that is not contenthash, addr.<coinType> or one of ${Object.values(RECORD_KEYS).join(', ')}`)
  for (const key of Object.keys(values).filter((one) => ACCOUNT_KEY.test(one))) {
    const coinType = Number(key.slice('addr.'.length))
    if (!isPayableCoinType(coinType)) throw new Error(`fixture name ${name} has an account ${key}, and nobody is paid on that coin`)
    fixtureRecipientOf(entry, coinType)
  }
  const records: NameRecord[] = []
  const contenthash = values['contenthash']
  if (contenthash !== undefined) {
    const pointer = fixturePointer(contenthash)
    if (pointer === undefined) throw new Error(`fixture name ${name} -> ${contenthash} is not a name mapped to ${FIXTURE_WORDS.map((word) => `${word}://`).join(', ')}`)
    records.push({ type: 'contenthash', pointer, provenance })
  }
  for (const type of TEXT_RECORD_TYPES) {
    const key = RECORD_KEYS[type]
    const value = values[key]
    if (value === undefined) continue
    const pointer = readText(type, value)
    if (pointer === undefined) throw new Error(`fixture name ${name} has a malformed ${key} record: ${value}`)
    records.push({ type, key, pointer, provenance })
  }
  return records
}

/** What answers the names a test build maps: it holds the whole map, whatever the namespaces of its names. */
export interface FixtureSeam {
  /** Whether the map holds `name`: a name it does not hold is no business of the seam, and a row of the group answers it. */
  readonly holds: (name: string) => boolean
  /** The records of a name the map holds, after the wait its entry asks for. Throws `unavailable` for a name it does not hold. */
  readonly resolve: (name: string, signal?: AbortSignal) => Promise<NameRecord[]>
}

/**
 * The seam over `names`. Throws on a malformed map, whatever the namespace of the entry: a test that names content it cannot load should fail loudly, not fall
 * through to real resolution. An entry with `delayMs` answers after that long, and `post` hears of the wait on the names code around it.
 */
export function createFixtureSeam (names: Readonly<Record<string, FixtureRecords>>, post: (message: FromHost) => void = () => {}, notSyncedForMs = 0): FixtureSeam {
  const records = new Map<string, { readonly records: NameRecord[], readonly delayMs: number }>()
  for (const [name, entry] of Object.entries(names)) {
    const spelled = spellHost(name)
    if (spelled.kind !== 'name' || spelled.name !== name) throw new Error(`fixture name ${name} is not a name with a top-level domain`)
    records.set(spelled.name, { records: recordsOf(name, entry), delayMs: delayOf(name, entry) })
  }
  let syncedAt: number | undefined
  return {
    holds: (name) => records.has(name),
    async resolve (name, signal = new AbortController().signal) {
      const held = records.get(name)
      if (held === undefined) throw new ResolutionError('unavailable', `${name} is not a fixture name`)
      syncedAt ??= Date.now() + notSyncedForMs
      if (Date.now() < syncedAt) throw new ResolutionError('not-synced', 'the fixture is not synced yet', false, undefined, 1_000)
      if (held.delayMs > 0) await whileAskingResolver(post, name, async () => { await pause(held.delayMs, signal) })
      return held.records
    }
  }
}

/** The seam as the resolver of one namespace, for a registry stood up without the host's chains: it answers the names it holds under `namespace`, and for any other says it is not holding it, which proves nothing about it. */
export function createFixtureResolver (names: Readonly<Record<string, FixtureRecords>>, namespace: Namespace = '.eth', post: (message: FromHost) => void = () => {}): NameResolver {
  const seam = createFixtureSeam(names, post)
  return {
    id: 'fixture',
    namespaces: [namespace],
    async resolve (name, signal) {
      if (!name.endsWith(namespace)) throw new ResolutionError('unavailable', `${name} is not a fixture name`)
      return await seam.resolve(name, signal)
    }
  }
}
