// Name lookups for one tunnel, in its Worker: A (then AAAA) queries sent as datagrams through the tunnel's own UDP, so the tunnel's
// exit asks the resolver and nothing is looked up on this computer. The client's own lookup holds one lock for the whole
// of a query, which makes every new name wait behind the one before it and a lost datagram stall them all for 30 s;
// DESIGN.md says why the Worker asks for itself.

import type { MixUdp } from './streams.js'

export type UdpDatagram = Awaited<ReturnType<MixUdp['recv']>>
export type UdpChannel = MixUdp

export class DnsError extends Error {
  constructor (readonly kind: 'no-such-name' | 'failed' | 'timeout' | 'invalid' | 'closed', message: string) {
    super(message)
  }
}

/**
 * What a failed opening says, as a tunnel opener rejects. A name that does not exist is `notFound`. A name the resolvers could not answer for, one
 * that cannot be asked, and a destination the client's own connect gave up on are `reset`: the name or the destination said no, which one can
 * cause by itself. A lookup no resolver answered, or a socket that cannot be bound, has no code: the tunnel carried nothing.
 */
export function connectError (error: unknown, at: 'lookup' | 'connect'): Error & { code?: 'notFound' | 'reset' } {
  const made: Error & { code?: 'notFound' | 'reset' } = error instanceof Error ? error : new Error(String(error))
  if (at === 'connect') made.code = 'reset'
  else if (error instanceof DnsError && error.kind !== 'timeout') made.code = error.kind === 'no-such-name' ? 'notFound' : 'reset'
  return made
}

export interface Resolver {
  /** The address of `host`; a literal address comes back as it is. Rejects with a `DnsError`: `timeout` only when no resolver answered at all. */
  resolve: (host: string) => Promise<string>
  close: () => void
}

export interface ResolverOptions {
  /** Binds the tunnel's datagram socket; called when the first name is asked for, and again if the socket has failed. */
  readonly bind: () => Promise<UdpChannel>
  /** The resolver asked first, and the one asked when it has been quiet for `attemptMs`. */
  readonly primary?: string
  readonly fallback?: string
  /** How long a query goes unanswered before it is sent again, to the other resolver. */
  readonly attemptMs?: number
  /** How long a name is tried before the lookup fails. */
  readonly totalMs?: number
  readonly now?: () => number
}

const DNS_PORT = 53
/** The answer a query says it takes (EDNS0): without it a resolver cuts one at 512 bytes, and much past this a datagram is split on its way. */
const ANSWER_BYTES = 1232
const TYPE_OPT = 41
const TYPE_A = 1
const TYPE_AAAA = 28
const RCODE_NXDOMAIN = 3
export const DEFAULT_PRIMARY = '8.8.8.8'
export const DEFAULT_FALLBACK = '1.1.1.1'
export const DEFAULT_ATTEMPT_MS = 3_000
export const DEFAULT_TOTAL_MS = 12_000
/** An answer is kept for its own lifetime, within these bounds: a name that moves is found again, and a busy one is not asked for twice in a page load. */
const MIN_TTL_S = 30
const MAX_TTL_S = 300
const MAX_CACHED = 512
/** How long a receive waits before the socket is looked at again: a closed socket cannot wake one. */
const RECEIVE_SLICE_MS = 5_000
const MAX_RECEIVE_ERRORS = 5

interface Query {
  readonly id: number
  readonly name: string
  readonly type: number
  readonly accept: (answer: Answer, from: string) => void
  /** Ends the query with an error, and stops its timers. */
  readonly fail: (error: DnsError) => void
}

interface Answer {
  readonly rcode: number
  readonly addresses: readonly string[]
  readonly ttl: number
  /** The resolver cut the answer short: the addresses are the whole ones it still holds. */
  readonly truncated: boolean
}

function encodeQuery (id: number, name: string, type: number): Uint8Array {
  const labels = name.replace(/\.$/, '').split('.')
  const bytes: number[] = [id >> 8, id & 0xff, 0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 1]
  let length = 0
  for (const label of labels) {
    const encoded = new TextEncoder().encode(label)
    if (encoded.length === 0 || encoded.length > 63) throw new DnsError('invalid', `${name} is not a name that can be looked up`)
    length += encoded.length + 1
    bytes.push(encoded.length, ...encoded)
  }
  if (length > 253) throw new DnsError('invalid', `${name} is not a name that can be looked up`)
  bytes.push(0, type >> 8, type & 0xff, 0, 1)
  // The additional record: the root name, OPT, the size taken, no flags and no data.
  bytes.push(0, 0, TYPE_OPT, ANSWER_BYTES >> 8, ANSWER_BYTES & 0xff, 0, 0, 0, 0, 0, 0)
  return Uint8Array.from(bytes)
}

/** The offset after the name at `offset`, or -1 when it runs past the message; a compression pointer ends a name. */
function skipName (message: Uint8Array, offset: number): number {
  let at = offset
  for (let hops = 0; hops < 128; hops += 1) {
    const length = message[at]
    if (length === undefined) return -1
    if (length === 0) return at + 1
    if ((length & 0xc0) === 0xc0) return at + 2 <= message.length ? at + 2 : -1
    at += length + 1
  }
  return -1
}

const viewOf = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

function formatAddress (bytes: Uint8Array): string {
  if (bytes.length === 4) return [...bytes].join('.')
  const groups: string[] = []
  const view = viewOf(bytes)
  for (let i = 0; i < 16; i += 2) groups.push(view.getUint16(i).toString(16))
  return groups.join(':')
}

/** What a response says of the question it answers: its id, the name it asks, its code, and every address of `type` it holds; undefined for bytes that are not a response. */
export function parseResponse (message: Uint8Array, type: number): { id: number, name: string, answer: Answer } | undefined {
  // A response (QR set). A truncated one (TC) is not asked for again over TCP, which a tunnel's datagrams do not carry: what it holds whole is what there is.
  if (message.length < 12 || ((message[2] ?? 0) & 0x80) === 0) return undefined
  const truncated = ((message[2] ?? 0) & 0x02) !== 0
  const view = viewOf(message)
  const id = view.getUint16(0)
  const rcode = (message[3] ?? 0) & 0x0f
  const questions = view.getUint16(4)
  const answers = view.getUint16(6)
  let at = 12
  let name = ''
  for (let i = 0; i < questions; i += 1) {
    if (i === 0) {
      const labels: string[] = []
      let cursor = at
      while (message[cursor] !== undefined && message[cursor] !== 0 && ((message[cursor] ?? 0) & 0xc0) === 0) {
        const length = message[cursor] ?? 0
        labels.push(new TextDecoder().decode(message.subarray(cursor + 1, cursor + 1 + length)))
        cursor += length + 1
      }
      name = labels.join('.').toLowerCase()
    }
    const end = skipName(message, at)
    if (end < 0 || end + 4 > message.length) return undefined
    if (i === 0 && view.getUint16(end) !== type) return undefined
    at = end + 4
  }
  const addresses: string[] = []
  let ttl = MAX_TTL_S
  for (let i = 0; i < answers; i += 1) {
    const end = skipName(message, at)
    if (end < 0 || end + 10 > message.length) { if (truncated) break; return undefined }
    const kind = view.getUint16(end)
    const lifetime = view.getUint32(end + 4)
    const size = view.getUint16(end + 8)
    const data = message.subarray(end + 10, end + 10 + size)
    if (data.length !== size) { if (truncated) break; return undefined }
    if (kind === type && size === (type === TYPE_A ? 4 : 16)) {
      addresses.push(formatAddress(data))
      ttl = Math.min(ttl, lifetime)
    }
    at = end + 10 + size
  }
  return { id, name, answer: { rcode, addresses, ttl, truncated } }
}

/** Whether `host` is an IPv4 or IPv6 address as written, which is reached as it is. */
function isAddress (host: string): boolean {
  if (/^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/.test(host)) return true
  return host.includes(':') && URL.canParse(`http://[${host}]/`)
}

export function createResolver (options: ResolverOptions): Resolver {
  const primary = options.primary ?? DEFAULT_PRIMARY
  const fallback = options.fallback ?? DEFAULT_FALLBACK
  const attemptMs = options.attemptMs ?? DEFAULT_ATTEMPT_MS
  const totalMs = options.totalMs ?? DEFAULT_TOTAL_MS
  const now = options.now ?? Date.now
  const cache = new Map<string, { readonly address: string, readonly expires: number }>()
  const asking = new Map<string, Promise<string>>()
  const pending = new Map<number, Query>()
  let channel: Promise<UdpChannel> | undefined
  let active: UdpChannel | undefined
  let closed = false

  const receive = async (udp: UdpChannel): Promise<void> => {
    let failures = 0
    while (!closed) {
      try {
        const datagram = await udp.recv(RECEIVE_SLICE_MS)
        failures = 0
        if (datagram.port !== DNS_PORT || (datagram.host !== primary && datagram.host !== fallback)) continue
        const bytes = datagram.data
        const query = bytes.length < 2 ? undefined : pending.get(viewOf(bytes).getUint16(0))
        if (query === undefined) continue
        const response = parseResponse(bytes, query.type)
        if (response !== undefined && response.name === query.name) query.accept(response.answer, datagram.host)
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error)
        if (closed || text.includes('closed')) break
        if (text.includes('timed out')) continue
        failures += 1
        if (failures >= MAX_RECEIVE_ERRORS) break
        await new Promise<void>((resolve) => { setTimeout(resolve, 200) })
      }
    }
    // A socket that stopped is closed and replaced by the next lookup, not kept.
    udp.close()
    if (active === udp) { active = undefined; channel = undefined }
  }

  const socket = async (): Promise<UdpChannel> => {
    if (channel === undefined) {
      const bound = options.bind()
      channel = bound
      bound.then((udp) => {
        active = udp
        receive(udp).catch((error: unknown) => { console.error('[nym] the name lookups stopped receiving:', error) })
      }, () => { if (channel === bound) channel = undefined })
    }
    return await channel
  }

  const unusedId = (): number => {
    for (;;) {
      // An answer is taken only from the resolvers asked, through this tunnel's own socket; the id is made unguessable all the same.
      const id = crypto.getRandomValues(new Uint16Array(1))[0] ?? 0
      if (!pending.has(id)) return id
    }
  }

  /**
   * One question, sent to the primary, again to the fallback after `attemptMs` of quiet, and again to the primary; the first
   * answer that says something wins. A resolver that answers with a failure (SERVFAIL, REFUSED) has answered: the other is still
   * waited for, and when both have failed or the time is up after one has, the name is the one at fault, never the tunnel.
   */
  const ask = async (name: string, type: number): Promise<Answer> => {
    const udp = await socket()
    const id = unusedId()
    return await new Promise<Answer>((resolve, reject) => {
      const timers: Array<ReturnType<typeof setTimeout>> = []
      const failedBy = new Set<string>()
      let finished = false
      const end = (): void => { finished = true; for (const timer of timers) clearTimeout(timer); pending.delete(id) }
      const fail = (error: DnsError): void => { if (finished) return; end(); reject(error) }
      const send = (server: string): void => {
        if (finished) return
        try {
          udp.sendTo(server, DNS_PORT, encodeQuery(id, name, type)).catch(() => {})
        } catch (error) {
          fail(error instanceof DnsError ? error : new DnsError('closed', 'the tunnel cannot send a datagram'))
        }
      }
      pending.set(id, {
        id,
        name: name.toLowerCase(),
        type,
        fail,
        accept: (answer, from) => {
          if (finished) return
          // An answer cut down to no address says nothing of the name's addresses: that resolver could not answer.
          const usable = !answer.truncated || answer.addresses.length > 0
          if (answer.rcode === RCODE_NXDOMAIN || (answer.rcode === 0 && usable)) { end(); resolve(answer); return }
          failedBy.add(from)
          if (failedBy.has(primary) && failedBy.has(fallback)) fail(new DnsError('failed', `the resolvers could not answer for ${name}`))
        }
      })
      send(primary)
      timers.push(setTimeout(() => { send(fallback) }, attemptMs))
      timers.push(setTimeout(() => { send(primary) }, attemptMs * 2))
      timers.push(setTimeout(() => {
        fail(failedBy.size > 0
          ? new DnsError('failed', `the resolvers could not answer for ${name}`)
          : new DnsError('timeout', `no resolver answered for ${name} within ${String(Math.round(totalMs / 1000))} s`))
      }, totalMs))
    })
  }

  const lookup = async (host: string): Promise<string> => {
    const first = await ask(host, TYPE_A)
    if (first.rcode === RCODE_NXDOMAIN) throw new DnsError('no-such-name', `${host} does not exist`)
    let answer = first
    if (first.addresses.length === 0) {
      answer = await ask(host, TYPE_AAAA)
      if (answer.rcode === RCODE_NXDOMAIN) throw new DnsError('no-such-name', `${host} does not exist`)
    }
    const address = answer.addresses[0]
    if (address === undefined) throw new DnsError('no-such-name', `${host} has no address`)
    if (cache.size >= MAX_CACHED) { const oldest = cache.keys().next().value; if (oldest !== undefined) cache.delete(oldest) }
    cache.set(host, { address, expires: now() + Math.min(Math.max(answer.ttl, MIN_TTL_S), MAX_TTL_S) * 1000 })
    return address
  }

  return {
    resolve: async (host) => {
      if (closed) throw new DnsError('closed', 'the tunnel is closed')
      if (isAddress(host)) return host
      const key = host.toLowerCase().replace(/\.$/, '')
      const kept = cache.get(key)
      if (kept !== undefined && kept.expires > now()) return kept.address
      let running = asking.get(key)
      if (running === undefined) {
        running = lookup(key).finally(() => { asking.delete(key) })
        asking.set(key, running)
      }
      return await running
    },
    close: () => {
      closed = true
      for (const query of [...pending.values()]) query.fail(new DnsError('closed', 'the tunnel is closed'))
      void channel?.then((udp) => { udp.close() }, () => {})
    }
  }
}
