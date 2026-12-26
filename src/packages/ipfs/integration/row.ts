// The three functions of `PROTOCOL_0_1` for `ipfs://`, `ipns://` and `ipfskept://`, over the IPFS reader: `canonical` spells an address one way, `mount` fixes the content one page load
// reads and `read` answers a slice of a path. The reader is the verifying gatherer (`../library/gatherer.ts`): every block is hashed against its address and every
// IPNS record's signature is checked here, so the bytes a read answers are the ones the address names whichever source sent them. A call served for the row `node` reads
// from the node on this computer; one for the row `gateways` reads from the public gateways. Whichever row a mount reads through, its root block is read before the mount is taken, so a row that cannot serve it in the time the walk gives it hands the walk on to the next row.
// A call served for a row another integration brought with a server of its own (`context.row.endpoint`) reads that server alone, through the fetch the browser gives for it, the only way the reader reaches it; the fetch lasts as long as the call, so a read of a mount made for such a row carries the row again and is the one that reads;
// a call that names no row, or a row that is neither of these, is answered `unavailable` and nothing is read: a typed address names no row, and the browser asks for it once per row the person has On, each as that row. A DNS name is never looked up here: the browser reads a name's DNSLink and hands over the record it resolves to.
// A `read` given a form answers the entries of a folder or what a path is from the same verified blocks; a block that fails its hash is answered `unverifiable`, at the mount and at a read, and never as a refusal.
import type { IntegrationCallContext } from '../../../contracts/index.js'
import { PARTITION_HEADER } from '../node/protocol.js'
import type { Fetch } from '../../../protocols/gateways/gateways.js'
import type { ResolveTxt } from '../../../protocols/resolution/dnslink.js'
import { createIpfsGatherer, LOCAL_NODE_BLOCK_RETRY } from '../library/gatherer.js'
import type { IpfsGatherer, PatientSite } from '../library/gatherer.js'
import type { EntryStat, FolderEntries } from '../../../protocols/resolution/folder.js'
import type { IpfsLimits } from '../library/limits.js'
import { memorySequenceStore } from '../library/ipns.js'
import type { KeptRecords } from '../library/kept-record.js'
import type { SequenceStore } from '../library/ipns.js'
import type { DataGatherer, GatheredFile } from '../../../protocols/resolution/providers.js'
import { ResolutionError, SiteFileError } from '../../../protocols/resolution/records.js'
import type { NameRecord } from '../../../protocols/resolution/records.js'
import { contentTypeFor } from '../../../loader/serve/content-type.js'
import { addressPointer, addressSpelling, addressTarget } from '../reader/address-resolver.js'
import type { AddressScheme } from '../reader/address-resolver.js'
import { GATEWAYS, GATEWAYS_ROW, NAME_SERVICES, NODE_ENDPOINT, NODE_ROW } from './declaration.js'
import { KEPT_SCHEME, isKeptName, keptSpaceOf } from './kept-address.js'
import { KEPT_GONE_WORDS, createKeptPins, keptAnswer, keptRefusal } from './kept-mount.js'
import { createReadAhead } from './read-ahead.js'
import type { ReadAhead, ReadAnswer } from './read-ahead.js'
import { callPatienceMs } from './patience.js'

/** The mounts remembered at once: the bound the browser keeps on the ids it has been given. */
export const MAX_MOUNTS = 2048
/** The most words of a refusal or a detail: the contract's bound. */
const MAX_WORDS = 140
const NODE_NAME = "Orivon's IPFS node"
/** The files remembered for the paths of one mount (`Remembered`), so a read past the end of a file answers without asking the content. */
const MAX_SIZES = 256
const MAX_WHOLE_BYTES = 16 * 1024 * 1024
/** The multicodec of an IPNS name, which is a CID of a public key. */
const LIBP2P_KEY_CODEC = 0x72

const clip = (words: string): string => words.length <= MAX_WORDS ? words : `${words.slice(0, MAX_WORDS - 1)}…`
const refuse = (message: string): Error => Object.assign(new Error(message), { code: 'invalid' })
const isScheme = (scheme: unknown): scheme is AddressScheme => scheme === 'ipfs' || scheme === 'ipns'

/** A TXT lookup the reader is never given: a DNS name's records are the browser's to read. */
const noDns: ResolveTxt = Object.assign(async (): Promise<string[][]> => { throw new ResolutionError('unsupported', 'DNS is read by the browser, not by the IPFS reader') }, { refuses: () => true })

export interface RowOptions {
  /** How the reader reaches a server: the page's own `fetch`, which the browser holds to the patterns the declaration lists. */
  readonly fetch?: Fetch
  /** The newest IPNS record sequence seen of each key. */
  readonly sequences?: SequenceStore
  /** The signed records a name is opened by when nobody answers with one, and whether the computer says it has no network. Absent: a name nobody answers for opens nothing. */
  readonly keptRecords?: KeptRecords
  /** The time IPNS records are judged by; this computer's when absent. */
  readonly now?: () => number
  /** The waits and bounds of the gatherers, where the defaults do not fit the surroundings. */
  readonly limits?: Partial<IpfsLimits>
  /** Test builds only: the wait before the node's reads ask again for a block it could not give, in place of `LOCAL_NODE_BLOCK_RETRY`'s; the gateways' reads keep theirs. */
  readonly nodeRetryWaitMs?: number
  readonly node?: string
  readonly gateways?: readonly string[]
  readonly nameServices?: readonly string[]
  /**
   * Whether the person lets the node's row ask a name service for an IPNS record, read at each lookup: the lookup-service switch of the package's page. Left out, it is no, so a reader that
   * was told nothing of the switch never sends a key to a name service. The gateways' row does not read it: the person's yes to the public servers for a load is what lets it ask them.
   */
  readonly lookupService?: () => boolean
  readonly newMountId?: () => string
  readonly maxMounts?: number
}

export type IpfsRow = {
  readonly canonical: (context: IntegrationCallContext, scheme: unknown, name: unknown) => Promise<unknown>
  readonly mount: (context: IntegrationCallContext, scheme: unknown, name: unknown, partition: unknown) => Promise<unknown>
  readonly read: (context: IntegrationCallContext, mountId: unknown, path: unknown, query: unknown, offset: unknown, length: unknown, form?: unknown) => Promise<unknown>
  /**
   * The listener the page gives `onForget`: the mounts made under each of `partitions`, and the blocks kept for them, are dropped; with `cleared` every mount that had a space and every block kept is,
   * whatever the stamp. A mount that named no space is the browser's own and stays. This reader keeps nothing else per space (the store a space's keep asks for is the node page's). A mount still being
   * made when its space is retired is answered `unavailable` and never registered, whichever row it reads through, and a read or a fetch in flight keeps no block under the stamp: the cache keeps only what
   * a mount that began after the forget fetched. The blocks a mount of a row another integration brought fetched are in a gatherer made for that call, which goes with the mount.
   * It rejects, after dropping all of that, when a Clear could not drop the names kept in storage, so the browser does not count the Clear as done and tells it again.
   */
  readonly forget: (partitions: readonly string[], cleared?: boolean) => Promise<void>
}

function randomId (): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** What a call that serves a row of a walk may be written in: `ipfs` addresses a CID, and an IPNS name a record names is written under the same scheme, since a row reads its records under one. */
function targetOf (context: IntegrationCallContext, scheme: AddressScheme, name: string): ReturnType<typeof addressTarget> {
  const target = ((): ReturnType<typeof addressTarget> | Error => {
    try { return addressTarget(scheme, name) } catch (error) { return error as Error }
  })()
  const asKey = context.row !== undefined && scheme === 'ipfs'
  // A key is a CID of the libp2p-key codec, so it parses as content under `ipfs`: a row reads it as the IPNS name it is.
  if (target instanceof Error) {
    if (asKey) return addressTarget('ipns', name)
    throw target
  }
  return asKey && target.kind === 'ipfs' && target.cid.code === LIBP2P_KEY_CODEC ? addressTarget('ipns', name) : target
}

const PROBLEMS: Readonly<Record<string, 'not-found' | 'unavailable' | 'unsupported' | 'refused' | 'unverifiable'>> = { 'not-found': 'not-found', unavailable: 'unavailable', unsupported: 'unsupported', unverifiable: 'unverifiable', 'invalid-name': 'refused' }

/** What a mount answers for a failure it names, or the failure thrown again when it is none of those. */
function problemOf (error: unknown): unknown {
  const problem = error instanceof ResolutionError ? PROBLEMS[error.failure] : undefined
  if (problem === undefined) throw error
  return { mountId: null, identity: null, problem, detail: clip(wordsFor(error as ResolutionError)) }
}

/** A failure as the person is told it; what each source answered goes to the log. */
function wordsFor (error: ResolutionError): string {
  if (error.plain === undefined) return error.message
  console.warn(`[ipfs] a load failed: ${error.plain.log}`)
  return error.plain.page
}

/** A read that asks for no bytes: nothing is held but the answer's entry, when there is one. */
const bare = (status: number): { status: number, headers: never[], size: null, bytes: Uint8Array, end: true } => ({ status, headers: [], size: null, bytes: new Uint8Array(), end: true })

/** What a read answers when the bytes it read fail their check: no byte, a 502, and the words of what failed. */
const lied = (error: ResolutionError): unknown => ({ ...bare(502), problem: 'unverifiable', detail: clip(wordsFor(error)) })

/** The entries of a folder, or what a path is, as the contract words them. */
const entryOfFolder = (found: FolderEntries): unknown => ({ kind: found.kind, entries: found.entries.map(({ name, kind, size }) => ({ name, kind, size })), more: found.more })
const entryOfStat = (found: EntryStat): unknown => ({ kind: found.kind === 'directory' ? 'folder' : 'file', size: found.size })

/** A file as a mount's first read of it answered. */
interface Remembered {
  readonly size: number
  readonly type: string
}

interface Mounted {
  readonly site: PatientSite
  /** The node's own mount: it keeps the waits its gatherer was sized with, whatever time the call was given. */
  readonly node: boolean
  readonly sizes: Map<string, Remembered>
  /** The space the browser keeps for the site this load serves, when it named one. */
  readonly partition: string | undefined
  /** How the mount reaches the server of its row, when the row is one another integration brought. */
  readonly server?: ServerReads
  /** The copy a mount of `ipfskept://` shows: its space on the node, and the one root pinned there. */
  readonly kept?: { readonly space: string, readonly root: string }
  /** Reads what a document of this mount names before the page asks. Only a mount of the node's row or the gateways' row has one, and only with a space to keep the blocks in. */
  readonly ahead?: ReadAhead
}

/** The path and query a url names on `origin`, or a refusal when it names any other server: a row's server is the one it declared, whatever the url a gatherer builds. */
function pathOn (origin: string, url: string): string {
  const parsed = URL.canParse(url) ? new URL(url) : undefined
  if (parsed === undefined || parsed.origin !== origin) throw refuse(`${url.slice(0, 80)} is not on the server of this row`)
  return `${parsed.pathname}${parsed.search}`
}

/**
 * The reads a mount of a row another integration brought makes of that row's server. The browser gives a call the fetch of the server for as long as that call is in flight, and a mount is read by
 * calls after its own has ended: the mount is carried by the fetch of each call that serves it. A block asked while calls that carry the server are in flight goes through the newest of them, and a call
 * that carries none, or the server of another origin than the mount's, is `unavailable` before it asks for anything, so a mount reads the server it was made through and no other.
 */
interface ServerReads {
  readonly fetch: Fetch
  /** Runs `work` with the call `context` among those that carry the server. */
  readonly serving: <T>(context: IntegrationCallContext, work: () => Promise<T>) => Promise<T>
}

function serverReads (origin: string): ServerReads {
  const carrying: IntegrationCallContext[] = []
  const reach = (): NonNullable<NonNullable<IntegrationCallContext['row']>['endpoint']> | undefined => {
    for (let at = carrying.length - 1; at >= 0; at--) {
      const endpoint = carrying[at]?.row?.endpoint
      if (endpoint?.origin === origin) return endpoint
    }
    return undefined
  }
  return {
    fetch: async (url, init) => {
      const endpoint = reach()
      if (endpoint === undefined) throw new ResolutionError('unavailable', 'no call that reads the server of this row is open')
      // The gatherer asks for blocks by their address on the server, only for paths of that one server; an IPNS record is asked of the same server and no name service.
      return await endpoint.fetch(pathOn(origin, url), { method: 'GET', headers: init.headers })
    },
    serving: async (context, work) => {
      // A read the browser did not hand this mount's server is refused at once, not after the gatherer has tried every pass for blocks it cannot ask for.
      if (context.row?.endpoint?.origin !== origin) throw new ResolutionError('unavailable', 'this call does not carry the server of the row this mount reads')
      carrying.push(context)
      try {
        return await work()
      } finally {
        carrying.splice(carrying.lastIndexOf(context), 1)
      }
    }
  }
}

export function createIpfsRow (options: RowOptions = {}): IpfsRow {
  const fetch: Fetch = options.fetch ?? (async (url, init) => await globalThis.fetch(url, { headers: init.headers, signal: init.signal }))
  const ipnsSequences = options.sequences ?? memorySequenceStore()
  const nameServices = options.nameServices ?? NAME_SERVICES
  const lookupAllowed = options.lookupService ?? (() => false)
  const newMountId = options.newMountId ?? randomId
  const maxMounts = options.maxMounts ?? MAX_MOUNTS
  const ipnsNow = options.now ?? Date.now
  const common = { fetch, resolveTxt: noDns, ipnsSequences, ipnsNow, ...(options.keptRecords !== undefined && { keptRecords: options.keptRecords }), ...(options.limits !== undefined && { limits: options.limits }) }
  const nodeLimits = options.nodeRetryWaitMs === undefined ? options.limits : { ...options.limits, blockRetry: { ...LOCAL_NODE_BLOCK_RETRY, waitMs: options.nodeRetryWaitMs } }
  // With the switch off nothing but the node is asked for a record: the key of an `ipns://` address reaches no third party.
  const node = createIpfsGatherer({ ...common, ipnsNameServices: () => lookupAllowed() ? nameServices : [], ...(nodeLimits !== undefined && { limits: nodeLimits }), gateways: [options.node ?? NODE_ENDPOINT], localNode: true, sourceName: NODE_NAME, storeKey: { header: PARTITION_HEADER, key: (partition) => partition } })
  const gateways = createIpfsGatherer({ ...common, ipnsNameServices: nameServices, gateways: options.gateways ?? GATEWAYS })
  const mounts = new Map<string, Mounted>()
  const drop = (id: string): void => {
    mounts.get(id)?.ahead?.stop()
    mounts.delete(id)
  }

  /**
   * The gatherer a call reads with, by the row it serves: the node's for the node's row, the gateways' for the gateways' row, and for a row another integration brought a gatherer over
   * the fetch its context gives, made for this call alone since that fetch is bound to the call's route. A call with no row is refused, as is any other row: whether the node or
   * the gateways may be read is the person's choice, of which the row is the only word this reader is given, so it never reads for a call that names none.
   */
  const gathererFor = (context: IntegrationCallContext): { readonly gatherer: IpfsGatherer, readonly server?: ServerReads } => {
    const row = context.row
    if (row === undefined) throw new ResolutionError('unavailable', 'this reader reads for a row of your load order, and this call names none')
    if (row.endpoint !== undefined) {
      const { origin } = row.endpoint
      const server = serverReads(origin)
      return { server, gatherer: createIpfsGatherer({ ...common, fetch: server.fetch, ipnsNameServices: [], gateways: [origin] }) }
    }
    if (row.own === GATEWAYS_ROW) return { gatherer: gateways }
    if (row.own === NODE_ROW) return { gatherer: node }
    // A row that is neither this reader's own nor one with a server it was told of: it reads nothing for it, and the walk goes on to the next row.
    throw new ResolutionError('unavailable', 'this reader has no way to the server of this row')
  }

  /** The words of a node that cannot serve, as the error page shows them: only that failure is cured by another row. */
  const nodeFailure = (error: unknown, signal: AbortSignal): unknown => {
    if (signal.aborted) return new ResolutionError('unavailable', `${NODE_NAME} did not find this site in time`)
    if (!(error instanceof ResolutionError) || error.failure !== 'unavailable') return error
    const failed = new ResolutionError('unavailable', `${NODE_NAME} could not load this site: ${error.message}`)
    if (error.plain !== undefined) failed.plain = { page: `${NODE_NAME} could not load this site. ${error.plain.page}`, log: error.plain.log }
    return failed
  }

  const pins = createKeptPins({ fetch, endpoint: options.node ?? NODE_ENDPOINT })

  /**
   * A copy a site kept, mounted under the copy's own key: only for the node's row (any other is refused before the node is asked anything), and only while the copy's space pins exactly one root. The mount
   * never reads under the partition the browser hands it, and reports no identity, so no score lookup names the folder.
   */
  const mountKept = async (context: IntegrationCallContext, written: string): Promise<unknown> => {
    const refusal = keptRefusal(written)
    if (refusal !== undefined) return { mountId: null, identity: null, problem: 'refused', detail: clip(refusal) }
    // Any other row, and a call that names none, hands the walk on to the next row, as every mount of this reader does: a row that refused would end the walk before the node's row was asked. Nothing is read for it.
    if (context.row?.own !== NODE_ROW) return { mountId: null, identity: null, problem: 'unavailable', detail: clip('a kept copy is read from the node on this computer, by its own row, and by no other') }
    try {
      const space = await keptSpaceOf(written)
      const roots = await pins.rootsOf(space, context.signal)
      const root = roots.length === 1 ? roots[0] : undefined
      if (root === undefined) return { mountId: null, identity: null, problem: 'not-found', detail: KEPT_GONE_WORDS }
      const began = node.epoch(space)
      const record: NameRecord = { type: 'contenthash', pointer: addressPointer(addressTarget('ipfs', root)), provenance: { via: 'address' } }
      const site = await node.mount(root, [record], context.signal, space, { fallback: true, report: (line) => { context.progress(line) } }).catch((error: unknown) => { throw nodeFailure(error, context.signal) })
      if (node.epoch(space) !== began) throw new ResolutionError('unavailable', 'the space this copy was kept in was cleared while it loaded: load it again')
      const mountId = newMountId()
      mounts.set(mountId, { site, node: true, sizes: new Map(), partition: space, kept: { space, root } })
      while (mounts.size > maxMounts) drop(mounts.keys().next().value as string)
      return { mountId, identity: null, problem: null, detail: null }
    } catch (error) {
      return problemOf(error)
    }
  }

  const readHeld = async (context: IntegrationCallContext, held: Mounted, path: unknown, query: unknown, offset: unknown, length: unknown, form: unknown): Promise<unknown> => {
    const from = Number(offset)
    const count = Number(length)
    const where = String(path)
    const key = `${where}?${String(query)}`
    const known = held.sizes.get(key)
    if (form === undefined && known !== undefined && from >= known.size) return { status: 200, headers: [{ name: 'content-type', value: known.type }], size: known.size, bytes: new Uint8Array(), end: true }
    // A read waits for each block as long as the call has time left (`callPatienceMs`), except through the node, whose waits are its own.
    const site = held.node ? held.site : held.site.within(callPatienceMs(context))
    const answer = async (): Promise<unknown> => {
      try {
        if (form !== undefined) {
          // A mount that cannot say (no folder or stat) answers no entry, which the browser reads as a source that cannot list.
          const found = form === 'list' ? await site.folder?.(where, context.signal) : await site.stat?.(where, context.signal)
          return found === undefined ? bare(200) : { ...bare(200), entry: form === 'list' ? entryOfFolder(found as FolderEntries) : entryOfStat(found as EntryStat) }
        }
        const file = await site.open(where, { start: from, end: from + count - 1 }, context.signal, undefined, String(query))
        const answered = await answerOf(file, where, String(query), from, count, held.sizes, key)
        if (from === 0) held.ahead?.read(where, answered as ReadAnswer)
        return answered
      } catch (error) {
        if (!(error instanceof ResolutionError)) throw error
        if (error instanceof SiteFileError) return siteFilePage(error, from, count)
        if (error.failure === 'unverifiable') return lied(error)
        if (error.failure !== 'not-found') throw error
        // A path the content does not hold is a bare 404: the words a page reads of a missing file are the browser's, never bytes that look like content.
        return bare(404)
      }
    }
    return held.server === undefined ? await answer() : await held.server.serving(context, answer)
  }

  return {
    canonical: async (context, scheme, name) => {
      // The walk of the person's rows spells an address once for each row, under the one scheme its records are read under; a call that names no row spells an address as the browser typed it, so `ipfs://<name of a copy>` is no address.
      if (scheme === KEPT_SCHEME || (context.row !== undefined && isScheme(scheme) && isKeptName(String(name)))) {
        const refusal = keptRefusal(String(name))
        return refusal === undefined ? { name: String(name), refusal: null } : { name: null, refusal }
      }
      if (!isScheme(scheme)) throw refuse(`not a scheme of this protocol: ${String(scheme).slice(0, 40)}`)
      try {
        const target = targetOf(context, scheme, String(name))
        if (target.kind === 'dnslink') return { name: null, refusal: 'a DNS name is read by the browser, which hands this integration the content the name publishes and never the name' }
        return { name: addressSpelling(target), refusal: null }
      } catch (error) {
        if (error instanceof ResolutionError && error.failure === 'invalid-name') return { name: null, refusal: clip(error.message) }
        throw error
      }
    },

    mount: async (context, scheme, name, partition) => {
      const written = String(name)
      // The walk of the person's rows asks each row under the one scheme its records are read under, so a kept copy's name is known by its shape: no content id, key or DNS name is spelled so.
      if (scheme === KEPT_SCHEME || (isScheme(scheme) && isKeptName(written))) return await mountKept(context, written)
      if (!isScheme(scheme)) throw refuse(`not a scheme of this protocol: ${String(scheme).slice(0, 40)}`)
      try {
        const { gatherer, server } = gathererFor(context)
        const target = targetOf(context, scheme, written)
        if (target.kind === 'dnslink' || addressSpelling(target) !== written) return { mountId: null, identity: null, problem: 'refused', detail: clip(`${scheme}://${written.slice(0, 80)} is not in canonical form`) }
        const record: NameRecord = { type: 'contenthash', pointer: addressPointer(target), provenance: { via: 'address' } }
        const keyed = typeof partition === 'string' && partition !== '' ? partition : undefined
        // The node's gatherer counts every forget of a space, whichever row the mount reads through: a row another integration brought has a gatherer made for this call, which a forget never reaches.
        const began = keyed === undefined ? 0 : node.epoch(keyed)
        const begin = async (): Promise<PatientSite> => await gatherer.mount(written, [record], context.signal, keyed, { fallback: true, ...(gatherer === node ? {} : { patienceMs: callPatienceMs(context) }), report: (line) => { context.progress(line) } })
        const site = await (server === undefined ? begin() : server.serving(context, begin)).catch((error: unknown) => { throw gatherer === node ? nodeFailure(error, context.signal) : error })
        // The space was retired while the mount awaited: nothing is registered under it, and what the mount fetched was not kept.
        if (keyed !== undefined && node.epoch(keyed) !== began) throw new ResolutionError('unavailable', 'the space this load was kept for was cleared while it loaded: load it again')
        const mountId = newMountId()
        mounts.set(mountId, { site, node: gatherer === node, sizes: new Map(), partition: keyed, ...(server === undefined ? {} : { server }), ...(server === undefined && keyed !== undefined && { ahead: createReadAhead(site) }) })
        while (mounts.size > maxMounts) drop(mounts.keys().next().value as string)
        return { mountId, identity: `cid:${site.root.cid}`, problem: null, detail: null }
      } catch (error) {
        return problemOf(error)
      }
    },

    read: async (context, mountId, path, query, offset, length, form) => {
      const held = typeof mountId === 'string' ? mounts.get(mountId) : undefined
      if (held === undefined) throw refuse('not a mount of this protocol')
      if (form !== undefined && form !== 'list' && form !== 'stat') throw refuse('not a form of this protocol')
      if (held.kept === undefined) return await readHeld(context, held, path, query, offset, length, form)
      // A copy the node page let go of is found before a block is asked: the node would fetch what it lacks from peers.
      if (!await pins.holds(held.kept.space, held.kept.root)) {
        node.forget(held.kept.space)
        return keptAnswer(bare(404))
      }
      return keptAnswer(await readHeld(context, held, path, query, offset, length, form))
    },

    forget: async (partitions, cleared) => {
      const gone = new Set(partitions)
      let unwritten: unknown
      if (cleared === true) {
        // The newest sequence seen of each IPNS name, and its record, are a list of the names read, shared by every site: a Clear drops them, and a retired space does not (they are not any one site's).
        try { ipnsSequences.clear?.() } catch (error) { unwritten = error }
        try { options.keptRecords?.keeper.clear() } catch (error) { unwritten = error }
        node.forgetAll()
        gateways.forgetAll()
      } else {
        for (const partition of gone) {
          node.forget(partition)
          gateways.forget(partition)
        }
      }
      for (const [id, held] of mounts) if (held.partition !== undefined && (cleared === true || gone.has(held.partition))) drop(id)
      // What this page held in memory is dropped whatever happened. A Clear whose list of names could not be written is not counted as done: the browser tells it again at the next start, when the list is read back.
      if (unwritten !== undefined) throw unwritten
    }
  }
}

/** The bytes of `body` up to `limit`, ending the stream when it is reached. */
async function collect (body: AsyncIterable<Uint8Array>, limit: number): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  let total = 0
  for await (const part of body) {
    parts.push(part)
    total += part.length
    if (total >= limit) break
  }
  const joined = new Uint8Array(total)
  let at = 0
  for (const part of parts) { joined.set(part, at); at += part.length }
  return joined.length > limit ? joined.subarray(0, limit) : joined
}

/** Where a site's own redirect sends a read: the request's query goes with it, the person's values over the rule's (the specification's precedence). */
function redirectTarget (location: string, query: string): string {
  const relative = location.startsWith('/')
  const to = new URL(location, 'https://site.invalid')
  const asked = new URLSearchParams(query)
  for (const key of new Set(asked.keys())) {
    to.searchParams.delete(key)
    for (const value of asked.getAll(key)) to.searchParams.append(key, value)
  }
  return relative ? `${to.pathname}${to.search}${to.hash}` : to.href
}

/** The page a read answers when a file the site gives to say how it is served does not read: the site's fault, never taken for content. */
function siteFilePage (error: SiteFileError, offset: number, count: number): unknown {
  const text = (value: string): string => value.replace(/[&<>"']/g, (c) => `&#${String(c.charCodeAt(0))};`)
  const whole = new TextEncoder().encode(`<!doctype html><meta charset="utf-8"><title>This site has a mistake in it</title><h1>This site has a mistake in it</h1><p>A file this site uses to say how it should be served cannot be read, so this address cannot be answered.</p><p>${text(error.message)}</p>`)
  const bytes = whole.subarray(offset, offset + count)
  return { status: 500, headers: [{ name: 'content-type', value: 'text/html; charset=utf-8' }, { name: 'content-security-policy', value: "default-src 'none'" }], size: whole.length, bytes, end: offset + bytes.length >= whole.length }
}

/** One read's answer from a gathered file: a slice of a sized file; a listing, a redirect or any other status whole. */
async function answerOf (file: GatheredFile, path: string, query: string, offset: number, count: number, sizes: Map<string, Remembered>, key: string): Promise<unknown> {
  const status = file.status ?? 200
  if (file.location !== undefined) return { status, headers: [{ name: 'location', value: redirectTarget(file.location, query) }], size: 0, bytes: new Uint8Array(), end: true }
  const type = file.headers?.['content-type'] ?? file.contentType ?? (file.listing === true ? 'text/html; charset=utf-8' : contentTypeFor(file.servedPath))
  const headers = [{ name: 'content-type', value: type }, ...Object.entries(file.headers ?? {}).filter(([name]) => name !== 'content-type').map(([name, value]) => ({ name, value }))]
  // A folder is read at its slash form, or the relative addresses of its index page resolve against the folder above. A page a rule of the site chose stays where it was asked.
  const folder = file.listing === true ? file.servedPath.endsWith('/') : status === 200 && file.servedPath.endsWith('/index.html') && !path.endsWith('/index.html')
  if (folder && file.rewritten !== true && !path.endsWith('/')) return { status: 301, headers: [{ name: 'location', value: `${path}/${query === '' ? '' : `?${query}`}` }], size: 0, bytes: new Uint8Array(), end: true, ...(file.listing === true && { listing: true }) }
  if (file.listing === true) {
    // The listing carries no script and loads nothing.
    headers.push({ name: 'content-security-policy', value: "default-src 'none'" })
  }
  if (file.listing === true || status !== 200) {
    const whole = await collect(file.body, MAX_WHOLE_BYTES)
    const bytes = whole.subarray(offset, offset + count)
    return { status, headers, size: whole.length, bytes, end: offset + bytes.length >= whole.length, ...(file.listing === true ? { listing: true } : {}) }
  }
  const bytes = await collect(file.body, count)
  if (sizes.size >= MAX_SIZES) sizes.delete(sizes.keys().next().value as string)
  sizes.set(key, { size: file.size, type })
  return { status, headers, size: file.size, bytes, end: offset + bytes.length >= file.size }
}
