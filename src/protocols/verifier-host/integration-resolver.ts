// The resolver of a namespace an installed name resolver answers (`NAMES_0_1.resolve`): it asks each resolver of the namespace in the
// person's order, through main, and reads what comes back as the records of a name. A resolver is third-party code, so nothing it
// says is believed: its records pass the parsers and the URL fence an ENS record passes, its count and sizes are bounded before any
// of them is read, and the source its records name is the name of its registry row, never a word of its reply.

import { MAX_TEXT_RECORD_LENGTH, parseTextRecord } from '../ens/text-records.js'
import { RECORD_KEYS } from '../ens/record-keys.js'
import type { TextRecordType } from '../ens/record-keys.js'
import { RECORD_TYPES, ResolutionError, installedResolverTitle, integrationSourceName } from '../resolution/records.js'
import type { ContentPointer, NameRecord, Provenance } from '../resolution/records.js'
import type { NameResolver, Namespace } from '../resolution/providers.js'
import { lineOf } from '../resolution/progress.js'
import type { StepReport } from '../resolution/progress.js'
import { MAX_NAME_RECORDS, MAX_NAMES_CALL_MS, NAMES_CODE, NAMES_RESOLVE_FN } from './protocol.js'
import type { NameResolverEntry } from './protocol.js'
import { NodeCallFailed } from './node-asker.js'
import type { NodeAsker } from './node-asker.js'
import { checkUrl } from './url-fence.js'

/** The pointer kinds an ENS contenthash can name, and a contract that serves a site through web3://: all a resolver's default may name. */
const OWNER_POINTER_KINDS: ReadonlySet<ContentPointer['kind']> = new Set(['ipfs', 'swarm', 'ipns-key', 'dnslink', 'arweave', 'web3'])

/** What a resolver writes a default as (`NAMES_0_1`'s `ownerDefault.type`), and the text record parser and prefix that read it. */
const OWNER_DEFAULTS: Readonly<Record<string, { readonly text: TextRecordType, readonly prefix: string }>> = {
  ipfs: { text: 'ipfs', prefix: 'ipfs://' },
  ipns: { text: 'ipfs', prefix: 'ipns://' },
  bzz: { text: 'bzz', prefix: 'bzz://' },
  arw: { text: 'arw', prefix: 'ar://' },
  web3: { text: 'web3', prefix: 'web3://' }
}

const HOST_NAME = /^[a-z0-9.-]{1,253}$/

export interface IntegrationResolverOptions {
  readonly namespace: Namespace
  /** The installed resolvers in the person's order, read at each resolution so a change applies to the next name. */
  readonly entries: () => readonly NameResolverEntry[]
  readonly asker: Pick<NodeAsker, 'ask'>
  /** The host serves a website in a tunnel's profile: a resolver that uses other codes reaches the network by routes that are not the tunnel's. */
  readonly tunnelled: boolean
  /** A record naming a server on this computer is honoured: a test build only. */
  readonly allowLoopback: boolean
  /** What a name is allowed in all. */
  readonly budgetMs: () => number
}

const unusable = (entry: NameResolverEntry): ResolutionError => new ResolutionError('unavailable', `your name resolver, ${entry.name}, answered something Orivon cannot use`)

/** A value a resolver gave as a record's type and text. */
function textOf (value: unknown): { readonly type: string, readonly value: string } | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { type, value: text } = value as Record<string, unknown>
  return typeof type === 'string' && typeof text === 'string' && text.length <= MAX_TEXT_RECORD_LENGTH ? { type, value: text } : undefined
}

function ownerDefaultOf (value: unknown, provenance: Provenance): NameRecord | undefined {
  const given = textOf(value)
  if (given === undefined || !Object.hasOwn(OWNER_DEFAULTS, given.type)) return undefined
  const { text, prefix } = OWNER_DEFAULTS[given.type] as NonNullable<(typeof OWNER_DEFAULTS)[string]>
  if (!given.value.startsWith(prefix)) return undefined
  const pointer = parseTextRecord(text, given.value)
  return pointer !== undefined && OWNER_POINTER_KINDS.has(pointer.kind) ? { type: 'contenthash', pointer, provenance } : undefined
}

/** The fence a record's URL passes before it is believed, without a name lookup: the host dials it again under the full fence when a row loads from it. */
async function fenced (pointer: ContentPointer, allowLoopback: boolean): Promise<boolean> {
  if (pointer.kind !== 'url') return true
  const policy = { scheme: pointer.scheme, ports: [pointer.scheme === 'https' ? '443' : '80'], ...(allowLoopback && { allowLoopback: true }) } as const
  return (await checkUrl(pointer.url, { resolveHost: async () => [], farEnd: true }, policy)).ok
}

/**
 * The records of a reply: the default, then up to `MAX_NAME_RECORDS` others. Anything that is not a record of a type ENS has a key for, that
 * its parser refuses, or whose server the fence refuses, is dropped on its own.
 */
export async function recordsOfReply (reply: unknown, entry: NameResolverEntry, allowLoopback: boolean): Promise<NameRecord[]> {
  if (typeof reply !== 'object' || reply === null || Array.isArray(reply)) throw unusable(entry)
  const { ownerDefault, records } = reply as Record<string, unknown>
  if (!Array.isArray(records)) throw unusable(entry)
  const provenance: Provenance = { via: 'integration', provider: integrationSourceName(entry.name), proven: false }
  const found: NameRecord[] = []
  const owner = ownerDefault === null || ownerDefault === undefined ? undefined : ownerDefaultOf(ownerDefault, provenance)
  if (owner !== undefined) found.push(owner)
  // Counted before any is read: a reply of thousands costs the same as one of sixteen.
  for (const item of (records as readonly unknown[]).slice(0, MAX_NAME_RECORDS)) {
    const given = textOf(item)
    if (given === undefined || !(RECORD_TYPES as readonly string[]).includes(given.type) || !Object.hasOwn(RECORD_KEYS, given.type) || given.type === 'link') continue
    const type = given.type as TextRecordType
    const pointer = parseTextRecord(type, given.value)
    if (pointer === undefined || !(await fenced(pointer, allowLoopback))) continue
    found.push({ type, key: RECORD_KEYS[type], pointer, provenance })
  }
  return found
}

function failureWords (entry: NameResolverEntry, error: unknown): ResolutionError {
  if (error instanceof ResolutionError) return error
  if (error instanceof NodeCallFailed) return new ResolutionError('unavailable', error.code === 'timeout' ? `your name resolver, ${entry.name}, did not answer in time` : `your name resolver, ${entry.name}, could not answer`)
  return new ResolutionError('unavailable', error instanceof Error ? error.message : String(error))
}

/**
 * What one of several resolvers is handed to say what it does: each line headed by its name, written here and cut with the line to one line of the screen,
 * so a resolver cannot word a line as another's, and a line it says after the next was asked still reads as its own.
 */
function headedBy (name: string, report: StepReport): StepReport {
  return (detail, fraction) => {
    const line = lineOf(`${name}: ${typeof detail === 'string' ? detail : ''}`)
    if (line !== undefined) report(line, fraction)
  }
}

export function createIntegrationResolver (options: IntegrationResolverOptions): NameResolver {
  const { namespace } = options
  const mine = (): NameResolverEntry[] => options.entries().filter((entry) => entry.namespace === namespace)
  return {
    id: 'name-resolver',
    // Read at each resolution: the one resolver on for the namespace goes by its own name, and several go by the kind.
    get title () { const only = mine(); return only.length === 1 ? installedResolverTitle(only[0]?.name ?? '') : 'Name resolver' },
    namespaces: [namespace],
    available: () => mine().length > 0,
    async resolve (host, signal = new AbortController().signal, report, asked) {
      if (!HOST_NAME.test(host)) throw new ResolutionError('invalid-name', 'that is not a name an installed resolver is asked about')
      const failures: ResolutionError[] = []
      let answered = false
      const entries = mine()
      for (const entry of entries) {
        signal.throwIfAborted()
        if (options.tunnelled && entry.reaches) {
          failures.push(new ResolutionError('unavailable', `${namespace} names do not open through a tunnel yet`))
          continue
        }
        try {
          const deadlineMs = Math.min(MAX_NAMES_CALL_MS, options.budgetMs())
          // With several resolvers the step says which one is asked, which replaces the last one's line, and heads what each says with its name.
          let said = report
          if (report !== undefined && entries.length > 1) {
            report(lineOf(`Asking ${entry.name}`) ?? 'Asking')
            said = headedBy(entry.name, report)
          }
          const reply = await options.asker.ask({ code: NAMES_CODE, fn: NAMES_RESOLVE_FN, args: [host], provider: entry.handle, onBehalfOf: `load of ${host}`, deadlineMs, ...(asked?.lane === undefined ? {} : { lane: asked.lane }), ...(said === undefined ? {} : { report: said }) }, signal)
          const records = await recordsOfReply(reply, entry, options.allowLoopback)
          if (records.length > 0) return records
          answered = true
        } catch (error) {
          if (signal.aborted) throw error
          failures.push(failureWords(entry, error))
        }
      }
      // Every resolver that answered said the name has nothing; one that did not answer leaves the name unknown, not absent.
      if (!answered && failures[0] !== undefined) throw failures[0]
      return []
    }
  }
}
