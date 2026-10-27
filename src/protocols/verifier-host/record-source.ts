// The https and http rows of the load order: a record that names a web server, loaded by the verifier
// host fetching each file itself. With a DDOC record anchoring a tree every file is checked against its
// leaf; without one the server's word is all there is, and the mount says so. Static sites only.

import { canonicalAssetPath } from '../../broker/policy/canonical-path.js'
import { MAX_ASSET_BYTES, bundleTreeFromLeaves } from '../../broker/policy/bundle-hash.js'
import { DDOC_PATH, MAX_DDOC_BYTES, parseDdocDeclaration } from '../../loader/ddoc-declaration.js'
import type { DdocDeclaration } from '../../loader/ddoc-declaration.js'
import { redirectRefusal } from '../../loader/electron/fetch.js'
import { leafOf } from '../../loader/leaf-hash.js'
import { EgressRefused } from '../gateways/allowlisted-fetch.js'
import { readCapped } from '../gateways/gateways.js'
import { defineProtocol } from '../protocol.js'
import type { Protocol } from '../protocol.js'
import { ResolutionError } from '../resolution/records.js'
import type { NameRecord, PointerStep } from '../resolution/records.js'
import type { DataGatherer, DdocReport, GatherRange, GatheredFile, MountedSite, Refusal } from '../resolution/providers.js'
import type { CcipDeps } from './egress.js'
import { clipMessage } from './protocol.js'
import type { HostConfig } from './protocol.js'
import type { HostDeps } from './service.js'
import { BufferBudget, MAX_BUFFERED_BYTES } from './serve/send-body.js'
import { checkUrl, namesItsAddress } from './url-fence.js'

/** How the host reaches a web server: the routes of a CCIP-Read request, which the same fence guards. */
export type RecordTransport = CcipDeps

export interface RecordSourceLimits {
  /** The largest file read, whole when a DDOC leaf has to be checked. */
  readonly maxFileBytes: number
  /** From the first request of one read to its last byte, redirects included. A file that is only streamed stops counting at its headers. */
  readonly timeoutMs: number
  readonly maxRedirects: number
}

export const DEFAULT_RECORD_LIMITS: RecordSourceLimits = { maxFileBytes: MAX_ASSET_BYTES, timeoutMs: 30_000, maxRedirects: 5 }

export interface RecordSourceOptions {
  readonly row: 'https' | 'http'
  readonly transport: RecordTransport
  readonly limits?: RecordSourceLimits
  /** Test builds only, from `loopbackAllowed`. */
  readonly allowLoopback?: boolean
  /** What every file read whole is held against, by the partition that mounted the site; one for all the sources of a host, so no number of mounts adds up to more than it. */
  readonly budget?: ByteBudget
}

/** The part of `BufferBudget` a source needs: room taken in bytes under a partition, waited for, and given back. */
export type ByteBudget = Pick<BufferBudget, 'reserveWithin' | 'release'>

/** A record naming a server on this computer is honoured only in a test build: both the setting and the build's permission are needed. */
export function loopbackAllowed (config: Pick<HostConfig, 'recordUrlsOnLoopback'>, deps: Pick<HostDeps, 'fixturesAllowed'>): boolean {
  return config.recordUrlsOnLoopback === true && deps.fixturesAllowed
}

/** What a page of a site gets for a type, when its path says none: upstream's word, only for these. */
const SERVED_TYPES = /^(?:text\/(?:html|plain|css|javascript)|application\/(?:json|javascript)|image\/[a-z0-9.+-]+)$/
const UNKNOWN_TYPE = 'application/octet-stream'
const INDEX = 'index.html'
/** How long, and up to what size, the last file checked is kept for the next open of it. */
const RECENT_MS = 10_000
const RECENT_MAX_BYTES = 8 * 1024 * 1024
/** How long a file of any size waits for the one open that follows the open that read it. */
const HANDOFF_MS = 1000
/** How long a read waits for room in the budget before the file is answered `unavailable`, which the server reads again. */
const BUDGET_WAIT_MS = 10_000

const unavailable = (message: string): ResolutionError => new ResolutionError('unavailable', clipMessage(message))
const unverifiable = (message: string): ResolutionError => new ResolutionError('unverifiable', clipMessage(message), true)

/** The type to serve a path with no extension as: the server's own, when it is one of the types a static site needs. */
export function servedContentType (header: string | null): string {
  const [essence = '', ...parameters] = (header ?? '').split(';')
  const type = essence.trim().toLowerCase()
  if (!SERVED_TYPES.test(type)) return UNKNOWN_TYPE
  const charset = parameters.map((p) => /^\s*charset\s*=\s*"?([a-z0-9._-]{1,40})"?\s*$/i.exec(p)?.[1]).find((c) => c !== undefined)
  return charset === undefined ? type : `${type}; charset=${charset.toLowerCase()}`
}

/** A type that runs script when it is opened as a document. */
const ACTIVE_TYPE = /^(?:text\/(?:html|javascript)|application\/javascript|image\/svg\+xml)(?:;|$)/

/**
 * The type to serve a checked path with no extension as. The tree commits to the bytes and not to the server's header, so a type that runs script is never taken from
 * it: whoever can change the header could make a leaf's bytes a page of the name's origin.
 */
export function inertContentType (header: string | null): string {
  const type = servedContentType(header)
  return ACTIVE_TYPE.test(type) ? UNKNOWN_TYPE : type
}

const hasExtension = (path: string): boolean => (path.split('/').pop() ?? '').includes('.')

interface Answer {
  readonly response: Response
  /** The URL that answered, after the same-origin redirects. */
  readonly url: string
}

async function * readSlice (body: ReadableStream<Uint8Array> | null, start: number, end: number, total: number, what: string): AsyncGenerator<Uint8Array> {
  if (body === null) {
    if (total !== 0) throw unavailable(`${what} came back empty`)
    return
  }
  const reader = body.getReader()
  let seen = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      const from = Math.max(start - seen, 0)
      const to = Math.min(end + 1 - seen, value.length)
      seen += value.length
      if (seen > total) throw unavailable(`${what} is longer than the ${String(total)} bytes it declared`)
      if (to > from) yield value.subarray(from, to)
    }
  } catch (error) {
    if (error instanceof ResolutionError) throw error
    throw unavailable(`${what}: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  if (seen !== total) throw unavailable(`${what} ended after ${String(seen)} of ${String(total)} bytes`)
}

/**
 * The bytes between `start` and `end` inclusive of a body that must hold exactly `total` bytes. Ending the iteration before it started
 * (`return()`) lets go of the response, which a generator that has not started cannot do: a file opened only to learn its size holds no connection.
 */
function sliceOf (body: ReadableStream<Uint8Array> | null, start: number, end: number, total: number, what: string): AsyncIterable<Uint8Array> {
  const reading = readSlice(body, start, end, total, what)
  return {
    [Symbol.asyncIterator]: () => ({
      next: async () => await reading.next(),
      return: async () => {
        await body?.cancel().catch(() => undefined)
        return await reading.return(undefined)
      }
    })
  }
}

/** The decoded range of a `Content-Range: bytes 10-19/100`. */
function contentRange (header: string | null): { start: number, end: number, total: number } | undefined {
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(header ?? '')
  return match === null ? undefined : { start: Number(match[1]), end: Number(match[2]), total: Number(match[3]) }
}

export function createRecordSource (options: RecordSourceOptions): DataGatherer {
  const { row, transport } = options
  const limits = options.limits ?? DEFAULT_RECORD_LIMITS
  const budget = options.budget ?? new BufferBudget()
  /** A file read whole is held in memory, so it is held to what the server buffers for one response and not to what one file may weigh. */
  const wholeMax = Math.min(limits.maxFileBytes, MAX_BUFFERED_BYTES)
  const policy = { scheme: row, ports: [row === 'https' ? '443' : '80'], ...(options.allowLoopback === true && { allowLoopback: true }) } as const
  const { fetch, directFetch } = transport
  // An https request goes by name only under a proxy, which must keep doing the resolving; a plain-HTTP request is never sent by name.
  const pinned = transport.direct

  const fenced = async (url: string): Promise<readonly string[]> => {
    const check = await checkUrl(url, transport, policy)
    if (!check.ok) throw new EgressRefused(check.refusal)
    return check.addresses
  }

  /** One GET, with the fence applied to every hop and a redirect followed only within the origin. No cookie, no credentials, none of the page's headers. */
  const get = async (first: string, headers: Record<string, string>, signal: AbortSignal): Promise<Answer> => {
    let url = first
    for (let hops = 0; ; hops++) {
      let response: Response
      try {
        const addresses = await fenced(url)
        const init: RequestInit = { method: 'GET', headers, signal }
        response = pinned ? await directFetch(url, init, addresses) : await fetch(url, { ...init, redirect: 'manual', credentials: 'omit' })
      } catch (error) {
        if (error instanceof ResolutionError) throw error
        if (signal.aborted) throw signal.reason instanceof Error && signal.reason.name === 'TimeoutError' ? unavailable(`${new URL(first).host} did not answer in time`) : error
        // Electron's net.fetch yields no 3xx for a manual redirect: the request dies with this message (gateways/allowlisted-fetch.ts).
        if (error instanceof Error && error.message === 'Redirect was cancelled') throw unavailable(`${new URL(first).host} answered with a redirect, which this route does not follow`)
        throw unavailable(error instanceof EgressRefused ? `refused: ${error.message}` : `${new URL(first).host}: ${error instanceof Error ? error.message : String(error)}`)
      }
      if (response.status < 300 || response.status >= 400) return { response, url }
      await response.body?.cancel()
      const location = response.headers.get('location')
      const next = location === null ? null : new URL(location, url).toString()
      const refusal = next === null ? 'a redirect with no location' : hops >= limits.maxRedirects ? `more than ${String(limits.maxRedirects)} redirects` : redirectRefusal(first, next, hops)
      if (refusal !== null || next === null) throw unavailable(`refused: ${refusal ?? 'a redirect with no location'}`)
      url = next
    }
  }

  const failureOf = (answer: Answer, what: string): ResolutionError | undefined => {
    const { status } = answer.response
    if (status >= 200 && status < 300) return undefined
    if (status === 404 || status === 410) return new ResolutionError('not-found', clipMessage(`${what} is not on the server`))
    return unavailable(`${new URL(answer.url).host} answered ${String(status)} for ${what}`)
  }

  /** The caller's signal, ended also by the limit's time; `release` stops the clock once nothing more is waited for. */
  const deadline = (signal: AbortSignal | undefined): { signal: AbortSignal, release: () => void } => {
    const own = new AbortController()
    const timer = setTimeout(() => { own.abort(new DOMException('timed out', 'TimeoutError')) }, limits.timeoutMs)
    return { signal: signal === undefined ? own.signal : AbortSignal.any([signal, own.signal]), release: () => { clearTimeout(timer) } }
  }

  const tooLarge = (max: number, what: string): ResolutionError => unavailable(`${what} is larger than the ${String(max)} bytes read of one file`)

  const readFailure = (error: unknown, max: number, what: string): ResolutionError => {
    if (error instanceof ResolutionError) return error
    if (error instanceof Error && error.name === 'TooLarge') return tooLarge(max, what)
    if (error instanceof Error && error.name === 'TimeoutError') return unavailable(`${what}: did not arrive in time`)
    return unavailable(`${what}: ${error instanceof Error ? error.message : String(error)}`)
  }

  const readWhole = async (answer: Answer, max: number, what: string): Promise<Uint8Array> => {
    try {
      return await readCapped(answer.response, max)
    } catch (error) {
      throw readFailure(error, max, what)
    }
  }

  /**
   * A body read whole, against `partition`'s room in the budget: twice what has arrived while it is read (the chunks, and the copy they are joined into), and what the
   * copy weighs after. `release` gives that back, once.
   */
  const readHeld = async (answer: Answer, what: string, partition: string | undefined): Promise<{ readonly bytes: Uint8Array, readonly release: () => void }> => {
    const { response } = answer
    const declared = Number(response.headers.get('content-length'))
    if (Number.isFinite(declared) && declared > wholeMax) {
      await response.body?.cancel()
      throw tooLarge(wholeMax, what)
    }
    // A length the server declared, with nothing to decode, is reserved once and whole, so reads that arrive together do not each hold part of the room and wait on one another.
    const identity = (response.headers.get('content-encoding') ?? 'identity').toLowerCase() === 'identity'
    const upFront = identity && Number.isFinite(declared) && response.headers.has('content-length') ? declared : undefined
    const chunks: Uint8Array[] = []
    let total = 0
    let reserved = 0
    if (upFront !== undefined) {
      if (!await budget.reserveWithin(partition, 2 * upFront, BUDGET_WAIT_MS)) {
        await response.body?.cancel()
        throw unavailable(`${what}: the verifier is holding too many files right now`)
      }
      reserved = 2 * upFront
    }
    const reader = response.body?.getReader()
    try {
      while (reader !== undefined) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.length
        if (total > wholeMax || (upFront !== undefined && total > upFront)) throw tooLarge(wholeMax, what)
        if (upFront === undefined) {
          if (!await budget.reserveWithin(partition, 2 * value.length, BUDGET_WAIT_MS)) throw unavailable(`${what}: the verifier is holding too many files right now`)
          reserved += 2 * value.length
        }
        chunks.push(value)
      }
    } catch (error) {
      await reader?.cancel().catch(() => undefined)
      budget.release(partition, reserved)
      throw readFailure(error, wholeMax, what)
    }
    const bytes = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.length
    }
    budget.release(partition, reserved - total)
    let held = true
    return { bytes, release: () => { if (held) budget.release(partition, total); held = false } }
  }

  const fetchDeclaration = async (base: string, signal: AbortSignal | undefined): Promise<{ declaration: DdocDeclaration, bytes: Uint8Array }> => {
    const { signal: limited, release } = deadline(signal)
    try {
      const answer = await get(`${base}${DDOC_PATH}`, {}, limited)
      const failure = failureOf(answer, DDOC_PATH)
      if (failure !== undefined) {
        await answer.response.body?.cancel()
        throw failure.failure === 'not-found' ? unverifiable(`${new URL(base).host} does not publish the hash tree its record names`) : failure
      }
      const bytes = await readWhole(answer, MAX_DDOC_BYTES, DDOC_PATH)
      let raw: unknown
      try {
        raw = JSON.parse(new TextDecoder().decode(bytes))
      } catch {
        raw = undefined
      }
      const declaration = parseDdocDeclaration(raw)
      if (declaration === undefined) throw unverifiable(`${DDOC_PATH} is not a readable hash tree`)
      return { declaration, bytes }
    } finally {
      release()
    }
  }

  return {
    id: row,
    supports: (records) => records.some((r) => r.pointer.kind === 'url' && r.pointer.scheme === row),
    async mount (name, records, signal, partition): Promise<MountedSite> {
      const record: NameRecord | undefined = records.find((r) => r.pointer.kind === 'url' && r.pointer.scheme === row)
      if (record === undefined || record.pointer.kind !== 'url') throw new ResolutionError('unsupported', `no record of ${name} names an ${row} server`)
      let parsed: URL
      try {
        parsed = new URL(record.pointer.url)
      } catch {
        throw new ResolutionError('unsupported', clipMessage(`${record.pointer.url} is not a URL`))
      }
      if (parsed.search !== '' || parsed.hash !== '') throw new ResolutionError('unsupported', clipMessage(`${record.pointer.url} carries a query or a fragment, which a site's address cannot`))
      const base = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`
      try {
        await fenced(`${base}/`)
      } catch (error) {
        throw unavailable(error instanceof EgressRefused ? `refused: ${error.message}` : error instanceof Error ? error.message : String(error))
      }
      // A plain-HTTP reply proves nothing about who sent it, and a name dialled by whatever carries the request (a proxy, the tunnel's far end) can be answered with a LAN address after the fence looked: only the address the fence checked, or one the URL itself names, is dialled.
      if (row === 'http' && !pinned && !namesItsAddress(base, policy)) throw unavailable('a plain-HTTP server is reached only at the address Orivon checked, and a proxy or the tunnel is in the way')

      const anchor = records.find((r) => r.pointer.kind === 'ddoc-root')
      let declared: Map<string, string> | undefined
      let declarationBytes: Uint8Array | undefined
      let root: MountedSite['root']
      if (anchor !== undefined && anchor.pointer.kind === 'ddoc-root') {
        const bundleHash = anchor.pointer.bundleHash
        const fetched = await fetchDeclaration(base, signal)
        const { declaration } = fetched
        declarationBytes = fetched.bytes
        let tree: string | undefined
        try {
          // The declaration carries no sizes; a leaf commits to its file's length, and each read is capped on its own.
          tree = (await bundleTreeFromLeaves(declaration.leaves.map((l) => ({ ...l, byteLength: 0 })))).root
        } catch {
          tree = undefined
        }
        if (declaration.bundleHash !== bundleHash || tree !== bundleHash) throw unverifiable(`${new URL(base).host} publishes a hash tree that is not the one its record names (${bundleHash})`)
        declared = new Map(declaration.leaves.map((l) => [l.path, l.leaf]))
        root = { kind: 'ddoc', bundleHash }
      }

      const pointers: PointerStep[] = [{ step: 'contenthash', name, pointer: record.pointer, provenance: record.provenance, record: record.type }]
      const refusals: Refusal[] = []
      let failedResource: string | undefined

      /** The file whose leaf `declared` holds: the path it is served under, its canonical path, and the path the server is asked for (a folder is asked for by its own address, which is where a server answers it without a redirect). */
      const leafPath = (path: string): { served: string, canonical: string, asked: string } | undefined => {
        const wanted = path.endsWith('/')
          ? [{ served: `${path}${INDEX}`, asked: path }]
          : hasExtension(path) ? [{ served: path, asked: path }] : [{ served: path, asked: path }, { served: `${path}/${INDEX}`, asked: `${path}/` }]
        for (const { served, asked } of wanted) {
          const canonical = canonicalAssetPath(`https://site.invalid${served}`)
          if (canonical !== null && declared?.has(canonical) === true) return { served, canonical, asked }
        }
        return undefined
      }

      /**
       * The last file checked, in two holds. The hand-off keeps it whatever its size for the open that follows straight away (a ranged request is one open for the
       * size and another for the range), is used up by that open and expires after a second. The retention keeps one of at most 8 MiB for ten seconds, for a player's next range.
       * A file is held against the budget for as long as a hold keeps it, and a hand-off longer: the open that was given its bytes may still be taking them.
       */
      type Checked = { readonly canonical: string, readonly bytes: Uint8Array, readonly contentType: string | null, readonly release: () => void }
      let recent: Checked | undefined
      let handoff: Checked | undefined
      let forgetRecent: ReturnType<typeof setTimeout> | undefined
      let forgetHandoff: ReturnType<typeof setTimeout> | undefined
      const leave = (entry: Checked | undefined): void => {
        if (entry === undefined) return
        setTimeout(() => { if (entry !== recent && entry !== handoff) entry.release() }, HANDOFF_MS).unref()
      }
      const remember = (entry: Checked): void => {
        clearTimeout(forgetRecent)
        clearTimeout(forgetHandoff)
        const replaced = [recent, handoff]
        recent = entry.bytes.length <= RECENT_MAX_BYTES ? entry : undefined
        handoff = entry
        forgetRecent = setTimeout(() => { leave(recent); recent = undefined }, RECENT_MS)
        forgetHandoff = setTimeout(() => { leave(handoff); handoff = undefined }, HANDOFF_MS)
        forgetRecent.unref()
        forgetHandoff.unref()
        replaced.forEach(leave)
      }
      const takeKept = (canonical: string): Checked | undefined => {
        if (handoff?.canonical === canonical) {
          const kept = handoff
          handoff = undefined
          clearTimeout(forgetHandoff)
          leave(kept)
          return kept
        }
        return recent?.canonical === canonical ? recent : undefined
      }

      /** The file at `asked`, read whole from the server and checked against its leaf; a file that is not the one the tree names is refused and DDOC reports `failed`. */
      const download = async (found: { served: string, canonical: string, asked: string }, openSignal: AbortSignal | undefined): Promise<Checked> => {
        const { served, canonical, asked } = found
        const { signal: limited, release } = deadline(openSignal)
        let held: Awaited<ReturnType<typeof readHeld>>
        let contentType: string | null
        try {
          const answer = await get(`${base}${asked}`, {}, limited)
          const failure = failureOf(answer, served)
          if (failure !== undefined) {
            await answer.response.body?.cancel()
            throw failure
          }
          contentType = answer.response.headers.get('content-type')
          held = await readHeld(answer, served, partition)
        } finally {
          release()
        }
        if (await leafOf(canonical, held.bytes.length, [held.bytes]) !== declared?.get(canonical)) {
          held.release()
          failedResource ??= served
          refusals.push({ source: row, resource: served })
          throw unverifiable(`${served} is not the file the site's hash tree names`)
        }
        const checked = { canonical, bytes: held.bytes, contentType, release: held.release }
        remember(checked)
        return checked
      }

      const openChecked = async (path: string, range: GatherRange | undefined, openSignal: AbortSignal | undefined): Promise<GatheredFile> => {
        if (path === DDOC_PATH && declarationBytes !== undefined) {
          const whole = declarationBytes
          const part = range === undefined ? whole : whole.subarray(Math.min(range.start, whole.length), Math.min(range.end + 1, whole.length))
          return { servedPath: DDOC_PATH, size: whole.length, contentType: 'application/json', body: (async function * () { if (part.length > 0) yield part })() }
        }
        const found = leafPath(path)
        if (found === undefined) throw new ResolutionError('not-found', clipMessage(`${path} is not in the site's hash tree`))
        const { bytes, contentType } = takeKept(found.canonical) ?? await download(found, openSignal)
        const end = range === undefined ? bytes.length : Math.min(range.end + 1, bytes.length)
        const part = range === undefined ? bytes : bytes.subarray(Math.min(range.start, bytes.length), end)
        const typed = hasExtension(found.served) ? {} : { contentType: inertContentType(contentType) }
        return { servedPath: found.served, size: bytes.length, ...typed, body: (async function * () { if (part.length > 0) yield part })() }
      }

      const openUnchecked = async (path: string, range: GatherRange | undefined, openSignal: AbortSignal | undefined): Promise<GatheredFile> => {
        // A folder is asked for by its own address, not by its index file: a server that redirects /index.html to / would otherwise never answer.
        const requested = path.endsWith('/') ? `${path}${INDEX}` : path
        if (canonicalAssetPath(`https://site.invalid${requested}`) === null) throw new ResolutionError('not-found', clipMessage(`${path} is not a path this site can hold`))
        const { signal: limited, release } = deadline(openSignal)
        try {
          const answer = await get(`${base}${path}`, range === undefined ? {} : { range: `bytes=${String(range.start)}-${String(range.end)}` }, limited)
          const failure = failureOf(answer, requested)
          if (failure !== undefined) {
            await answer.response.body?.cancel()
            throw failure
          }
          const { response } = answer
          const encoded = (response.headers.get('content-encoding') ?? 'identity').toLowerCase() !== 'identity'
          // A redirect to the slash form means the path was a folder: its index, under the slash form's name.
          const finalPath = new URL(answer.url).pathname.slice(new URL(`${base}/`).pathname.length - 1)
          const served = requested === path && finalPath !== path && finalPath.endsWith('/') ? `${finalPath}${INDEX}` : requested
          const contentType = hasExtension(served) ? undefined : servedContentType(response.headers.get('content-type'))
          const typed = contentType === undefined ? {} : { contentType }
          const partial = contentRange(response.headers.get('content-range'))
          if (response.status === 206) {
            if (range === undefined || encoded || partial === undefined || partial.start !== range.start || partial.end !== range.end || partial.total <= partial.end) {
              await response.body?.cancel()
              throw unavailable(`${served}: the server answered a range other than the one asked for`)
            }
            if (partial.total > limits.maxFileBytes) {
              await response.body?.cancel()
              throw unavailable(`${served} is larger than the ${String(limits.maxFileBytes)} bytes read of one file`)
            }
            release()
            return { servedPath: served, size: partial.total, ...typed, body: sliceOf(response.body, 0, partial.end - partial.start, partial.end - partial.start + 1, served) }
          }
          const declaredLength = Number(response.headers.get('content-length'))
          if (!encoded && response.headers.get('content-length') !== null && Number.isSafeInteger(declaredLength) && declaredLength >= 0) {
            if (declaredLength > limits.maxFileBytes) {
              await response.body?.cancel()
              throw unavailable(`${served} is larger than the ${String(limits.maxFileBytes)} bytes read of one file`)
            }
            release()
            return { servedPath: served, size: declaredLength, ...typed, body: sliceOf(response.body, range?.start ?? 0, range?.end ?? declaredLength - 1, declaredLength, served) }
          }
          const { bytes, release: giveBack } = await readHeld(answer, served, partition)
          // Nothing keeps these bytes but the open they are given to, which takes them straight away.
          setTimeout(giveBack, HANDOFF_MS).unref()
          const part = range === undefined ? bytes : bytes.subarray(Math.min(range.start, bytes.length), Math.min(range.end + 1, bytes.length))
          return { servedPath: served, size: bytes.length, ...typed, body: (async function * () { if (part.length > 0) yield part })() }
        } finally {
          release()
        }
      }

      return {
        gatherer: row,
        root,
        pointers,
        async open (path, range, openSignal) {
          return declared === undefined ? await openUnchecked(path, range, openSignal ?? signal) : await openChecked(path, range, openSignal ?? signal)
        },
        ddoc (): DdocReport {
          if (declared === undefined) return { status: 'unchecked', refusals: [] }
          return failedResource === undefined ? { status: 'met', refusals: [...refusals] } : { status: 'failed', resource: failedResource, refusals: [...refusals] }
        }
      }
    }
  }
}

/** `protocol` with the `https` and the `http` rows added. A record comes from a name, so its sources join the protocol that resolves names and are no protocol of their own. */
export function withRecordSources (protocol: Protocol, transport: RecordTransport, allowLoopback: boolean, budget: ByteBudget = new BufferBudget()): Protocol {
  const sources = (['https', 'http'] as const).map((row) => ({ row, gatherer: createRecordSource({ row, transport, allowLoopback, budget }) }))
  return defineProtocol(protocol.descriptor, { resolvers: protocol.resolvers, sources: [...protocol.sources, ...sources] })
}
