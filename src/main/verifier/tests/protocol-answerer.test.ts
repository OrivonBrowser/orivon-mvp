// What main answers the verifier host about the row of an address scheme: only while the row is the active, unrevoked one of that scheme in this registry,
// as the verifier on behalf of the load, and a mount id only to the provider, host generation, scheme and profile space it was minted for.
import { describe, expect, it } from 'vitest'
import type { CallRow } from '../../../contracts/index.js'
import type { CallProgressMessage, FromHost } from '../../../protocols/verifier-host/protocol.js'
import { SPACE_CALLS_AT_ONCE } from '../../../protocols/verifier-host/call-turns.js'
import { createProtocolAnswerer, MAX_BOUND_PROTOCOL_MOUNTS, MAX_PARTITION_PROTOCOL_CALLS } from '../protocol-answerer.js'

type Message = Extract<FromHost, { type: 'protocol-call' }>

const HANDLE = 'p0123456789ab'
const PRINCIPAL = 'integration:https://fix.example#fix'

interface Seen { readonly principal: string, readonly code: string, readonly fn: string, readonly args: readonly unknown[], readonly provider: string | undefined, readonly onBehalfOf: string | undefined, readonly tunnel: string | undefined, readonly row: unknown, readonly signal: AbortSignal | undefined, readonly progress: ((detail: string, fraction?: number) => void) | undefined }

function harness (answers: (seen: Seen) => unknown = () => ({ mountId: 'm1', identity: 'fixproto:hello', problem: null, detail: null }), rowOf?: (handle: string, scheme: string) => CallRow | undefined) {
  const seen: Seen[] = []
  const rows = new Map<string, string>([[`${HANDLE}\nfixproto`, PRINCIPAL]])
  /** The integrations of the live scopes, by handle, scheme and token. */
  const scopes = new Map<string, string>()
  const answerer = createProtocolAnswerer({
    call: async (principal, code, fn, args, options) => {
      const entry: Seen = { principal, code, fn, args, provider: options.provider, onBehalfOf: options.onBehalfOf, tunnel: options.tunnel, row: options.row, signal: options.signal, progress: options.progress }
      seen.push(entry)
      const answer = answers(entry)
      if (answer instanceof Error) throw answer
      return answer
    },
    providerOf: (handle, scheme, scope) => scope === undefined ? rows.get(`${handle}\n${scheme}`) : scopes.get(`${handle}\n${scheme}\n${scope}`),
    ...(rowOf === undefined ? {} : { rowOf })
  })
  return { answerer, seen, rows, scopes }
}

const mount = (over: Partial<Message> = {}): Message => ({
  type: 'protocol-call', id: 1, row: HANDLE, scheme: 'fixproto', onBehalfOf: 'load of fixproto://hello', partition: 'space-a', deadlineMs: 1000,
  call: { fn: 'mount', name: 'hello', partition: 'space-a' },
  ...over
})
const read = (over: Partial<Message> = {}, mountId = 'm1'): Message => ({
  type: 'protocol-call', id: 2, row: HANDLE, scheme: 'fixproto', onBehalfOf: 'load of fixproto://hello', partition: 'space-a', deadlineMs: 1000,
  call: { fn: 'read', name: 'hello', mountId, path: '/a', query: 'x=1', offset: 5, length: 1024 },
  ...over
})
const canonical = (over: Partial<Message> = {}): Message => ({ ...mount(over), id: 3, call: { fn: 'canonical', name: 'Hello' } })

const failure = (code: string): Error => Object.assign(new Error(code), { code })

/** An answerer whose row runs as a host: each call says which start of it answers, and `read` is what a read answers. */
function hosted (read: () => unknown) {
  const running: { host: object } = { host: {} }
  const answerer = createProtocolAnswerer({
    call: async (_principal, _code, fn, _args, options) => {
      await options.hostAsked?.(undefined, running.host)
      const answer = fn === 'mount' ? { mountId: 'm1' } : read()
      if (answer instanceof Error) throw answer
      return answer
    },
    providerOf: () => PRINCIPAL
  })
  return { answerer, running }
}

describe('answering the verifier host about the row of an address scheme', () => {
  it('asks the row\'s own provider, as the verifier, under PROTOCOL_0_1, on behalf of the load, with the arguments of each function', async () => {
    const { answerer, seen } = harness()
    expect(await answerer.answer(canonical(), 1)).toMatchObject({ ok: true })
    expect(await answerer.answer(mount(), 1)).toEqual({ ok: true, value: { mountId: 'm1', identity: 'fixproto:hello', problem: null, detail: null } })
    expect(await answerer.answer(read(), 1)).toMatchObject({ ok: true })
    expect(seen.map((call) => [call.principal, call.code, call.fn, call.args, call.provider, call.onBehalfOf])).toEqual([
      ['internal:verifier', 'PROTOCOL_0_1', 'canonical', ['fixproto', 'Hello'], PRINCIPAL, 'load of fixproto://hello'],
      ['internal:verifier', 'PROTOCOL_0_1', 'mount', ['fixproto', 'hello', 'space-a'], PRINCIPAL, 'load of fixproto://hello'],
      ['internal:verifier', 'PROTOCOL_0_1', 'read', ['m1', '/a', 'x=1', 5, 1024], PRINCIPAL, 'load of fixproto://hello']
    ])
  })

  it('hands the row the form of a read as its last argument, and no argument at all where the read asks for bytes', async () => {
    const { answerer, seen } = harness()
    await answerer.answer(mount(), 1)
    for (const form of ['list', 'stat'] as const) expect(await answerer.answer(read({ call: { fn: 'read', name: 'hello', mountId: 'm1', path: '/docs', query: '', offset: 0, length: 0, form } }), 1)).toMatchObject({ ok: true })
    expect(seen.filter((call) => call.fn === 'read').map((call) => call.args)).toEqual([['m1', '/docs', '', 0, 0, 'list'], ['m1', '/docs', '', 0, 0, 'stat']])
  })

  it('asks on the tunnel the host names for every call of the load, the read of a mount included, on each of the three tunnels, and on no tunnel for a load that names none', async () => {
    for (const route of ['nym', 'socks5', 'integration'] as const) {
      const { answerer, seen } = harness()
      for (const message of [canonical({ route }), mount({ route }), read({ route })]) await answerer.answer(message, 1)
      expect(seen.map((call) => [call.fn, call.tunnel]), route).toEqual([['canonical', route], ['mount', route], ['read', route]])
    }
    // A mount is read only on the route it was stamped for, so a load that names none is a mount of its own, here under another answerer.
    const direct = harness()
    for (const message of [canonical(), mount({ id: 4 }), read({ id: 5 })]) await direct.answerer.answer(message, 1)
    expect(direct.seen.map((call) => call.tunnel)).toEqual([undefined, undefined, undefined])
  })
  it('tells the integration the row a canonical and a mount serve, and a read none, and a scheme\'s own claim no row at all', async () => {
    const row = { id: 'https://reader.example#reader@fixrecord', own: 'fixrecord' }
    const { answerer, seen } = harness(undefined, (handle, scheme) => handle === HANDLE && scheme === 'fixproto' ? row : undefined)
    await answerer.answer(canonical(), 1)
    await answerer.answer(mount(), 1)
    await answerer.answer(read(), 1)
    expect(seen.map((call) => [call.fn, call.row])).toEqual([['canonical', row], ['mount', row], ['read', undefined]])
    const claim = harness()
    await claim.answerer.answer(mount(), 1)
    expect(claim.seen[0]?.row).toBeUndefined()
  })

  it('carries the row of a mount to the reads of it when the row has a server, each read with the server\'s fetch of its own, and answers a read that names another row of the provider nothing', async () => {
    const SERVER = 'p0123456789ac'
    const OTHER = 'p0123456789ad'
    const fetchOf = (name: string): NonNullable<CallRow['endpoint']>['fetch'] => async () => new Response(name)
    let reads = 0
    const withServer = (handle: string): CallRow | undefined => handle === SERVER ? { id: 'https://server.example#mirror', endpoint: { name: 'Mirror', origin: 'https://mirror.example', fetch: fetchOf(`call ${String(++reads)}`) } } : handle === OTHER ? { id: 'https://other.example#own', own: 'other' } : undefined
    const { answerer, seen, rows } = harness(undefined, withServer)
    rows.set(`${SERVER}\nfixproto`, PRINCIPAL)
    rows.set(`${OTHER}\nfixproto`, PRINCIPAL)
    await answerer.answer(mount({ row: SERVER }), 1)
    await answerer.answer(read({ row: SERVER }), 1)
    await answerer.answer(read({ row: SERVER, id: 3 }), 1)
    const carried = seen.map((call) => call.row as CallRow | undefined)
    expect(carried.map((row) => row?.id)).toEqual(['https://server.example#mirror', 'https://server.example#mirror', 'https://server.example#mirror'])
    const answers = await Promise.all(carried.map(async (row) => await (await row?.endpoint?.fetch('/x'))?.text()))
    expect(answers, 'each call has the fetch made for it').toEqual(['call 1', 'call 2', 'call 3'])
    // A read that names another row of the same provider is not a read of this mount, and reaches nobody.
    expect(await answerer.answer(read({ row: OTHER, id: 4 }), 1)).toEqual({ ok: false, code: 'denied' })
    expect(seen).toHaveLength(3)
  })

  it('tells a read of a mount no row when its row has no server, or has none by the time of the read', async () => {
    let served: CallRow | undefined = { id: 'https://server.example#mirror', endpoint: { name: 'Mirror', origin: 'https://mirror.example', fetch: async () => new Response('x') } }
    const { answerer, seen } = harness(undefined, () => served)
    await answerer.answer(mount(), 1)
    served = { id: 'https://server.example#mirror', own: 'fixrecord' }
    await answerer.answer(read(), 1)
    expect(seen.map((call) => [call.fn, call.row === undefined ? undefined : (call.row as CallRow).id])).toEqual([['mount', 'https://server.example#mirror'], ['read', undefined]])
  })

  it('answers nothing for a row that is not the active, unrevoked row of that scheme in this registry, and makes no call', async () => {
    const { answerer, seen, rows } = harness()
    expect(await answerer.answer(mount({ row: 'p000000000000' }), 1)).toEqual({ ok: false, code: 'denied' })
    expect(await answerer.answer(mount({ scheme: 'otherproto' }), 1)).toEqual({ ok: false, code: 'denied' })
    expect(seen).toHaveLength(0)
    await answerer.answer(mount(), 1)
    rows.clear()
    expect(await answerer.answer(read(), 1)).toEqual({ ok: false, code: 'denied' })
    expect(await answerer.answer(canonical(), 1)).toEqual({ ok: false, code: 'denied' })
    expect(seen).toHaveLength(1)
  })

  it('refuses a mount made for another space than the one the call names', async () => {
    const { answerer, seen } = harness()
    expect(await answerer.answer(mount({ call: { fn: 'mount', name: 'hello', partition: 'space-b' } }), 1)).toEqual({ ok: false, code: 'denied' })
    expect(seen).toHaveLength(0)
  })

  it('reads a mount only for the generation, space and scheme it was minted for', async () => {
    const { answerer, seen, rows } = harness()
    rows.set(`${HANDLE}\nother`, PRINCIPAL)
    await answerer.answer(mount(), 1)
    expect(await answerer.answer(read(), 1)).toMatchObject({ ok: true })
    expect(await answerer.answer(read({ partition: 'space-b' }), 1)).toEqual({ ok: false, code: 'denied' })
    expect(await answerer.answer(read(), 2)).toEqual({ ok: false, code: 'denied' })
    expect(await answerer.answer(read({ scheme: 'other' }), 1)).toEqual({ ok: false, code: 'denied' })
    expect(await answerer.answer(read({}, 'never-minted'), 1)).toEqual({ ok: false, code: 'denied' })
    expect(seen.filter((call) => call.fn === 'read')).toHaveLength(1)
  })

  it('holds no mount made in a space the browser retired, so a read of one is denied, and a mount made in another space is read still', async () => {
    const { answerer } = harness((seen) => seen.fn === 'mount' ? { mountId: `m-${String(seen.args[2])}`, identity: 'fixproto:hello', problem: null, detail: null } : { status: 200 })
    const other = (space: string): Partial<Message> => ({ partition: space, call: { fn: 'mount', name: 'hello', partition: space } })
    await answerer.answer(mount(), 1)
    await answerer.answer(mount(other('space-b')), 1)
    answerer.retired(['space-a', 'space-unknown'])
    expect(await answerer.answer(read({}, 'm-space-a'), 1)).toEqual({ ok: false, code: 'denied' })
    expect(await answerer.answer(read({ partition: 'space-b' }, 'm-space-b'), 1)).toMatchObject({ ok: true })
    // The space is made again for the next mount, which is read as one made new.
    await answerer.answer(mount(), 1)
    expect(await answerer.answer(read({}, 'm-space-a'), 1)).toMatchObject({ ok: true })
  })

  it('lets go of the mounts of a page by the stamp of its space, which is not the key the host holds them to', async () => {
    const seen: string[] = []
    const answerer = createProtocolAnswerer({
      call: async (_principal, _code, fn, args) => { seen.push(fn === 'mount' ? `mount ${String(args[2])}` : fn); return fn === 'mount' ? { mountId: 'page-mount', identity: 'fixproto:hello', problem: null, detail: null } : { status: 200 } },
      providerOf: () => PRINCIPAL,
      spaceOf: () => ({ space: 'stamp-1' }),
      keyOf: () => 'space-a',
      inFlight: () => true
    })
    expect(await answerer.answer(mount({ origin: 'https://page.example' }), 1)).toMatchObject({ ok: true })
    answerer.retired(['space-a'])
    expect(await answerer.answer(read({}, 'page-mount'), 1)).toMatchObject({ ok: true })
    answerer.retired(['stamp-1'])
    expect(await answerer.answer(read({}, 'page-mount'), 1)).toEqual({ ok: false, code: 'denied' })
    expect(seen).toEqual(['mount stamp-1', 'read'])
  })

  it('reads a mount only on the route it was stamped for: one made on a tunnel is never read directly or on another, and a direct one is never read on a tunnel', async () => {
    const { answerer, seen } = harness()
    await answerer.answer(mount({ route: 'socks5' }), 1)
    expect(await answerer.answer(read({ route: 'integration' }), 1)).toEqual({ ok: false, code: 'denied' })
    expect(await answerer.answer(read(), 1)).toEqual({ ok: false, code: 'denied' })
    expect(await answerer.answer(read({ route: 'socks5' }), 1)).toMatchObject({ ok: true })
    expect(seen.filter((call) => call.fn === 'read')).toHaveLength(1)
    const direct = harness()
    await direct.answerer.answer(mount(), 1)
    expect(await direct.answerer.answer(read({ route: 'nym' }), 1)).toEqual({ ok: false, code: 'denied' })
    expect(await direct.answerer.answer(read(), 1)).toMatchObject({ ok: true })
  })

  it('holds an id apart on each route, since the instance on each route has ids of its own', async () => {
    const { answerer } = harness()
    await answerer.answer(mount({ route: 'nym' }), 1)
    expect(await answerer.answer(mount({ id: 3, route: 'socks5' }), 1)).toMatchObject({ ok: true })
    expect(await answerer.answer(read({ route: 'nym' }), 1)).toMatchObject({ ok: true })
    expect(await answerer.answer(read({ route: 'socks5' }), 1)).toMatchObject({ ok: true })
  })

  it('asks for a scope the integration of that scope alone, with no row at all, and refuses a call carrying a token that is not live or that no row is for', async () => {
    const { answerer, seen, scopes } = harness()
    scopes.set('s0123456789ab\nfixproto\nTOKENtokenTOKENtokenAA', PRINCIPAL)
    const scoped = { row: 's0123456789ab', scope: 'TOKENtokenTOKENtokenAA' }
    expect(await answerer.answer(mount(scoped), 1)).toMatchObject({ ok: true })
    expect(seen.map((call) => call.provider)).toEqual([PRINCIPAL])
    expect(await answerer.answer(mount({ ...scoped, scope: 'STALEstaleSTALEstaleAA' }), 1)).toEqual({ ok: false, code: 'denied' })
    expect(await answerer.answer(mount({ row: 's0123456789ab' }), 1)).toEqual({ ok: false, code: 'denied' })
    expect(await answerer.answer(canonical({ ...scoped, scope: 'STALEstaleSTALEstaleAA' }), 1)).toEqual({ ok: false, code: 'denied' })
    expect(seen).toHaveLength(1)
  })

  it('reads a mount a scope made only for that scope: a read with another token, or none, is refused, as one after the token ended', async () => {
    const { answerer, seen, scopes } = harness()
    scopes.set('s0123456789ab\nfixproto\nTOKENtokenTOKENtokenAA', PRINCIPAL)
    scopes.set('s0123456789ab\nfixproto\nOTHERtokenOTHERtokenAA', PRINCIPAL)
    const scoped = { row: 's0123456789ab', scope: 'TOKENtokenTOKENtokenAA' }
    await answerer.answer(mount(scoped), 1)
    expect(await answerer.answer(read(scoped), 1)).toMatchObject({ ok: true })
    expect(await answerer.answer(read({ ...scoped, scope: 'OTHERtokenOTHERtokenAA' }), 1)).toEqual({ ok: false, code: 'denied' })
    scopes.clear()
    expect(await answerer.answer(read(scoped), 1)).toEqual({ ok: false, code: 'denied' })
    expect(seen.filter((call) => call.fn === 'read')).toHaveLength(1)
  })

  it('binds a mount id again for the next scope of the same row, since the token the first one was made for is no longer live, and a second space takes it over', async () => {
    const { answerer, scopes } = harness()
    scopes.set('s0123456789ab\nfixproto\nTOKENtokenTOKENtokenAA', PRINCIPAL)
    const first = { row: 's0123456789ab', scope: 'TOKENtokenTOKENtokenAA' }
    await answerer.answer(mount(first), 1)
    scopes.clear()
    // The site was closed and opened again: its row answers the same name with the same id under a new token.
    scopes.set('s0123456789ab\nfixproto\nNEXTtokenNEXTtokenNEXTA', PRINCIPAL)
    const next = { row: 's0123456789ab', scope: 'NEXTtokenNEXTtokenNEXTA' }
    expect(await answerer.answer(mount({ ...next, id: 4 }), 1)).toMatchObject({ ok: true })
    expect(await answerer.answer(read(next), 1)).toMatchObject({ ok: true })
    expect(await answerer.answer(read(first), 1)).toEqual({ ok: false, code: 'denied' })
    expect(await answerer.answer(mount({ ...next, id: 5, partition: 'space-b', call: { fn: 'mount', name: 'hello', partition: 'space-b' } }), 1)).toMatchObject({ ok: true })
    expect(await answerer.answer(read(next), 1)).toEqual({ ok: false, code: 'denied' })
  })

  it('binds a mount id again for the next scope under a new handle and for the row of the integration once it is added, and refuses it for a second row of one scope', async () => {
    const { answerer, scopes } = harness()
    scopes.set('s0123456789ab\nfixproto\nTOKENtokenTOKENtokenAA', PRINCIPAL)
    const first = { row: 's0123456789ab', scope: 'TOKENtokenTOKENtokenAA' }
    await answerer.answer(mount(first), 1)
    scopes.clear()
    // The site was closed and opened again: each scope has a handle of its own, and the integration hands the id it handed before.
    scopes.set('s0123456789ac\nfixproto\nNEXTtokenNEXTtokenNEXTA', PRINCIPAL)
    const next = { row: 's0123456789ac', scope: 'NEXTtokenNEXTtokenNEXTA' }
    expect(await answerer.answer(mount({ ...next, id: 4 }), 1)).toMatchObject({ ok: true })
    expect(await answerer.answer(read(next), 1)).toMatchObject({ ok: true })
    expect(await answerer.answer(read(first), 1)).toEqual({ ok: false, code: 'denied' })
    // The person adds the integration: it runs again under its row, and its first mount has the id the site's copy handed.
    scopes.clear()
    expect(await answerer.answer(mount({ id: 5 }), 1)).toMatchObject({ ok: true })
    expect(await answerer.answer(read(), 1)).toMatchObject({ ok: true })
    expect(await answerer.answer(read(next), 1)).toEqual({ ok: false, code: 'denied' })
    // Two rows of one scope that hand one id are a collision of mounts that are both live.
    scopes.set('s0123456789ad\nfixproto\nBOTHtokenBOTHtokenBOTHA', PRINCIPAL)
    scopes.set('s0123456789ae\nfixproto\nBOTHtokenBOTHtokenBOTHA', PRINCIPAL)
    expect(await answerer.answer(mount({ row: 's0123456789ad', scope: 'BOTHtokenBOTHtokenBOTHA', id: 6 }), 1)).toMatchObject({ ok: true })
    expect(await answerer.answer(mount({ row: 's0123456789ae', scope: 'BOTHtokenBOTHtokenBOTHA', id: 7 }), 1)).toEqual({ ok: false, code: 'invalid' })
  })

  it('gives a mount id the provider hands to a second space to the newer mount, and the earlier space reads nothing through it', async () => {
    const { answerer } = harness()
    await answerer.answer(mount(), 1)
    expect(await answerer.answer(mount({ id: 4, partition: 'space-b', call: { fn: 'mount', name: 'hello', partition: 'space-b' } }), 1)).toMatchObject({ ok: true })
    expect(await answerer.answer(read(), 1)).toEqual({ ok: false, code: 'denied' })
    expect(await answerer.answer(read({ partition: 'space-b' }), 1)).toMatchObject({ ok: true })
  })

  it('binds nothing for a mount that answers with a problem', async () => {
    const { answerer } = harness(() => ({ mountId: null, identity: null, problem: 'not-found', detail: 'no such name' }))
    expect(await answerer.answer(mount(), 1)).toMatchObject({ ok: true })
    expect(await answerer.answer(read({}, 'm1'), 1)).toEqual({ ok: false, code: 'denied' })
  })

  it('answers invalid when a mount names an id that is not text', async () => {
    const { answerer } = harness(() => ({ mountId: 7, problem: null }))
    expect(await answerer.answer(mount(), 1)).toEqual({ ok: false, code: 'invalid' })
  })

  it('remembers at most MAX_BOUND_PROTOCOL_MOUNTS mounts, the oldest first', async () => {
    let next = 0
    const { answerer } = harness(() => ({ mountId: `m${String(next++)}`, identity: null, problem: null, detail: null }))
    for (let i = 0; i < MAX_BOUND_PROTOCOL_MOUNTS + 1; i++) await answerer.answer(mount({ id: 100 + i }), 1)
    expect(await answerer.answer(read({}, 'm0'), 1)).toEqual({ ok: false, code: 'denied' })
    expect(await answerer.answer(read({}, `m${String(MAX_BOUND_PROTOCOL_MOUNTS)}`), 1)).toMatchObject({ ok: true })
  })

  it('hands back the failure code of a refused call, and unavailable for any other failure', async () => {
    for (const [thrown, code] of [['limit', 'limit'], ['timeout', 'timeout'], ['invalid', 'invalid'], ['mystery', 'unavailable']] as const) {
      const { answerer } = harness(() => failure(thrown))
      expect(await answerer.answer(canonical(), 1)).toEqual({ ok: false, code })
    }
    const { answerer } = harness(() => new Error('no code at all'))
    expect(await answerer.answer(canonical(), 1)).toEqual({ ok: false, code: 'unavailable' })
  })

  it('stops a call the host stops waiting for, and every call and mount when the host is gone', async () => {
    let signal: AbortSignal | undefined
    const { answerer } = harness((seen) => { signal = seen.signal; return new Promise(() => {}) })
    void answerer.answer(canonical(), 1).catch(() => {})
    await Promise.resolve()
    expect(signal?.aborted).toBe(false)
    answerer.cancel(3)
    expect(signal?.aborted).toBe(true)

    const mounted = harness()
    await mounted.answerer.answer(mount(), 1)
    mounted.answerer.forget()
    expect(await mounted.answerer.answer(read(), 1)).toEqual({ ok: false, code: 'denied' })
  })

  it('relays the row\'s lines of what it is doing while the call is open and the host asked for them, and not after', async () => {
    const lines: CallProgressMessage[] = []
    let say: ((detail: string, fraction?: number) => void) | undefined
    const { answerer } = harness((seen) => { say = seen.progress; return { name: 'hello', refusal: null } })
    expect(await answerer.answer(canonical({ progress: true }), 1, (line) => lines.push(line))).toMatchObject({ ok: true })
    expect(say).toBeDefined()
    say?.('too late')
    expect(lines).toEqual([])

    let during: ((detail: string, fraction?: number) => void) | undefined
    let release: (() => void) | undefined
    const open = harness((seen) => { during = seen.progress; return new Promise((resolve) => { release = () => { resolve({ name: 'hello', refusal: null }) } }) })
    const waiting = open.answerer.answer(canonical({ progress: true }), 1, (line) => lines.push(line))
    await Promise.resolve()
    during?.('reading block 7', 0.4)
    release?.()
    await waiting
    expect(lines).toEqual([{ type: 'call-progress', kind: 'protocol', id: 3, detail: 'reading block 7', fraction: 0.4 }])

    let none: Seen | undefined
    const quiet = harness((seen) => { none = seen; return { name: 'hello', refusal: null } })
    await quiet.answerer.answer(canonical(), 1, (line) => lines.push(line))
    expect(none?.progress).toBeUndefined()
  })
})

describe('the mounts and the calls of one row among the others\'', () => {
  const VICTIM = { handle: 'pvictim', scheme: 'web3', principal: 'integration:https://web3.orivon.eth#web3' }
  const HOSTILE = { handle: 'phostile', scheme: 'fixproto', principal: 'integration:https://evil.example#fix' }
  const PROVIDERS = [VICTIM, HOSTILE]

  function twoRows () {
    let next = 0
    const answerer = createProtocolAnswerer({
      call: async (_principal, _code, fn, _args, options) => {
        if (fn !== 'mount') return { status: 200, headers: [], size: 1, bytes: new Uint8Array(1), end: true }
        return { mountId: options.provider === VICTIM.principal ? 'video' : `h${String(next++)}`, identity: null, problem: null, detail: null }
      },
      providerOf: (handle, scheme) => PROVIDERS.find((row) => row.handle === handle && row.scheme === scheme)?.principal
    })
    const call = (row: typeof VICTIM, over: Partial<Message>): Message => ({ type: 'protocol-call', id: 1, row: row.handle, scheme: row.scheme, onBehalfOf: `load of ${row.scheme}://x`, partition: 'space-a', deadlineMs: 1000, call: { fn: 'mount', name: 'x', partition: 'space-a' }, ...over })
    return { answerer, call }
  }

  it('keeps the mount a page is reading while another row mints more mounts than the table holds', async () => {
    const { answerer, call } = twoRows()
    const readVideo = call(VICTIM, { call: { fn: 'read', name: 'x', mountId: 'video', path: '/v.mp4', query: '', offset: 0, length: 1024 } })
    expect(await answerer.answer(call(VICTIM, {}), 1)).toMatchObject({ ok: true })
    for (let index = 0; index < MAX_BOUND_PROTOCOL_MOUNTS; index++) {
      await answerer.answer(call(HOSTILE, { id: 10 + index, partition: 'space-evil', call: { fn: 'mount', name: `n${String(index)}`, partition: 'space-evil' } }), 1)
    }
    expect(await answerer.answer(readVideo, 1)).toMatchObject({ ok: true })
  })

  it('lets go of the mount of a row that was read least recently, and keeps one that was read since', async () => {
    let next = 0
    const { answerer } = harness(() => ({ mountId: `m${String(next++)}`, identity: null, problem: null, detail: null }))
    for (let index = 0; index < MAX_BOUND_PROTOCOL_MOUNTS; index++) await answerer.answer(mount({ id: 100 + index }), 1)
    expect(await answerer.answer(read({}, 'm0'), 1)).toMatchObject({ ok: true })
    await answerer.answer(mount({ id: 99999 }), 1)
    expect(await answerer.answer(read({}, 'm0'), 1)).toMatchObject({ ok: true })
    expect(await answerer.answer(read({}, 'm1'), 1)).toEqual({ ok: false, code: 'denied' })
  })

  const mintPerSpace = (call: { fn: string, args: readonly unknown[] }): unknown => call.fn === 'mount'
    ? { mountId: `m-${String(call.args[2])}`, identity: null, problem: null, detail: null }
    : new Promise(() => {})
  const mountIn = (space: string): Message => mount({ id: 1, partition: space, call: { fn: 'mount', name: 'hello', partition: space } })
  const readIn = (space: string, id: number): Message => read({ id, partition: space }, `m-${space}`)

  it('allows a profile space as many open calls as the verifier host asks for at once for one, so the host is never refused for what it queues itself', () => {
    expect(MAX_PARTITION_PROTOCOL_CALLS).toBeGreaterThanOrEqual(SPACE_CALLS_AT_ONCE)
  })

  it('answers limit to a profile space that has as many calls open to one row as it may, and asks for another space as before', async () => {
    const { answerer, seen } = harness(mintPerSpace)
    await answerer.answer(mountIn('space-a'), 1)
    await answerer.answer(mountIn('space-b'), 1)
    for (let index = 0; index < MAX_PARTITION_PROTOCOL_CALLS; index++) void answerer.answer(readIn('space-a', 10 + index), 1)
    expect(await answerer.answer(readIn('space-a', 99), 1)).toEqual({ ok: false, code: 'limit' })
    void answerer.answer(readIn('space-b', 100), 1)
    expect(seen.filter((call) => call.fn === 'read')).toHaveLength(MAX_PARTITION_PROTOCOL_CALLS + 1)
  })

  /**
   * A row whose work on a read outlives the wait for it: the router gives up at its deadline (`timeout`), or when the host cancels (`closed`), and the work
   * ends when the test says.
   */
  function working (endsBy: 'timeout' | 'cancel') {
    const ends: Array<() => void> = []
    const answerer = createProtocolAnswerer({
      call: async (_principal, _code, fn, _args, options) => {
        if (fn === 'mount') return { mountId: 'm1', identity: null, problem: null, detail: null }
        options.onWork?.(new Promise<void>((resolve) => { ends.push(resolve) }))
        if (endsBy === 'timeout') throw failure('timeout')
        return await new Promise((_resolve, reject) => { options.signal?.addEventListener('abort', () => { reject(failure('closed')) }, { once: true }) })
      },
      providerOf: () => PRINCIPAL
    })
    return { answerer, ends }
  }

  it('counts a call the router stopped waiting for against its space until the router lets go of the row\'s work for it', async () => {
    const { answerer, ends } = working('timeout')
    await answerer.answer(mount(), 1)
    for (let index = 0; index < MAX_PARTITION_PROTOCOL_CALLS; index++) expect(await answerer.answer(read({ id: 10 + index }), 1)).toEqual({ ok: false, code: 'timeout' })
    expect(await answerer.answer(read({ id: 50 }), 1)).toEqual({ ok: false, code: 'limit' })
    ends[0]?.()
    await Promise.resolve()
    await Promise.resolve()
    expect(await answerer.answer(read({ id: 51 }), 1)).toEqual({ ok: false, code: 'timeout' })
    expect(await answerer.answer(read({ id: 52 }), 1)).toEqual({ ok: false, code: 'limit' })
  })

  it('counts a call the host cancelled in the same way, so cancelled calls put no more work on the row than one space may have, and one that ended frees a place', async () => {
    const { answerer, ends } = working('cancel')
    await answerer.answer(mount(), 1)
    const ids = Array.from({ length: MAX_PARTITION_PROTOCOL_CALLS }, (_, index) => 100 + index)
    const calls = ids.map(async (id) => await answerer.answer(read({ id }), 1))
    for (const id of ids) answerer.cancel(id)
    expect(await Promise.all(calls)).toEqual(ids.map(() => ({ ok: false, code: 'closed' })))
    for (let round = 0; round < 3; round++) expect(await answerer.answer(read({ id: 200 + round }), 1)).toEqual({ ok: false, code: 'limit' })
    expect(ends).toHaveLength(MAX_PARTITION_PROTOCOL_CALLS)
    ends[0]?.()
    await Promise.resolve()
    await Promise.resolve()
    const next = answerer.answer(read({ id: 300 }), 1)
    answerer.cancel(300)
    expect(await next).toEqual({ ok: false, code: 'closed' })
    expect(ends).toHaveLength(MAX_PARTITION_PROTOCOL_CALLS + 1)
  })

  it('gives a call back at once when no work was started for it, and when the work ended before the call did', async () => {
    let reading = 'unavailable'
    const { answerer, seen } = harness((call) => call.fn === 'mount' ? { mountId: 'm1', identity: null, problem: null, detail: null } : failure(reading))
    await answerer.answer(mount(), 1)
    for (let index = 0; index < MAX_PARTITION_PROTOCOL_CALLS + 2; index++) expect(await answerer.answer(read({ id: 60 + index }), 1)).toEqual({ ok: false, code: 'unavailable' })
    reading = 'invalid'
    expect(await answerer.answer(read({ id: 70 }), 1)).toEqual({ ok: false, code: 'invalid' })
    expect(seen.filter((call) => call.fn === 'read')).toHaveLength(MAX_PARTITION_PROTOCOL_CALLS + 3)
  })
})

describe('the spaces a mount hands a provider', () => {
  it('are told to the sender with the provider that was handed them, and an empty space is not one', async () => {
    const handed: string[] = []
    const answerer = createProtocolAnswerer({
      call: async (_principal, _code, _fn, _args, options) => { options.hostAsked?.(undefined); return { mountId: 'm1', identity: 'fixproto:hello', problem: null, detail: null } },
      providerOf: (handle, scheme) => handle === HANDLE && scheme === 'fixproto' ? PRINCIPAL : undefined,
      handed: (provider, space) => { handed.push(`${provider} ${space}`) }
    })
    await answerer.answer(mount(), 1)
    await answerer.answer(mount({ id: 5, partition: '', call: { fn: 'mount', name: 'hello', partition: '' } }), 1)
    await answerer.answer(read(), 1)
    expect(handed).toEqual([`${PRINCIPAL} space-a`])
  })

  it('are told with the route of the host the provider says it asked, which is the load\'s tunnel only when the provider asked the instance on it', async () => {
    const handed: Array<[string, string | undefined]> = []
    let asks: 'nym' | undefined
    const answerer = createProtocolAnswerer({
      call: async (_principal, _code, _fn, _args, options) => { options.hostAsked?.(asks); return { mountId: 'm1', identity: 'fixproto:hello', problem: null, detail: null } },
      providerOf: (handle, scheme) => handle === HANDLE && scheme === 'fixproto' ? PRINCIPAL : undefined,
      handed: (_provider, space, to) => { handed.push([space, to.route]) }
    })
    asks = 'nym'
    await answerer.answer(mount({ route: 'nym' }), 1)
    asks = undefined
    await answerer.answer(mount({ id: 6, partition: 'space-b', call: { fn: 'mount', name: 'hello', partition: 'space-b' }, route: 'nym' }), 1)
    await answerer.answer(mount({ id: 7, partition: 'space-c', call: { fn: 'mount', name: 'hello', partition: 'space-c' } }), 1)
    expect(handed).toEqual([['space-a', 'nym'], ['space-b', undefined], ['space-c', undefined]])
  })

  it('are told to no host when the provider names a route no host runs on, and the call it was waiting to send is refused', async () => {
    const handed: Array<[string, string | undefined]> = []
    let reached = false
    const answerer = createProtocolAnswerer({
      call: async (_principal, _code, _fn, _args, options) => { await options.hostAsked?.('not-a-tunnel'); reached = true; return { mountId: 'm1', identity: 'fixproto:hello', problem: null, detail: null } },
      providerOf: (handle, scheme) => handle === HANDLE && scheme === 'fixproto' ? PRINCIPAL : undefined,
      handed: (_provider, space, to) => { handed.push([space, to.route]) }
    })
    expect((await answerer.answer(mount({ route: 'nym' }), 1)).ok).toBe(false)
    expect(handed).toEqual([])
    expect(reached).toBe(false)
  })

  it('records nothing for a call that hands no space, whichever host it says it asked', async () => {
    const handed: string[] = []
    const answerer = createProtocolAnswerer({
      call: async (_principal, _code, fn, _args, options) => { if (fn === 'read') await options.hostAsked?.('nym', {}); return { mountId: 'm1', identity: 'fixproto:hello', problem: null, detail: null } },
      providerOf: (handle, scheme) => handle === HANDLE && scheme === 'fixproto' ? PRINCIPAL : undefined,
      handed: (_provider, space) => { handed.push(space) }
    })
    await answerer.answer(mount({ route: 'nym' }), 1)
    await answerer.answer(read({ route: 'nym' }), 1)
    expect(handed).toEqual([])
  })
})

describe('a read of a mount whose host was started afresh', () => {
  it('is refused as a mount nobody holds, so the verifier host mounts it again', async () => {
    let held = true
    const { answerer, running } = hosted(() => held ? { bytes: 1 } : failure('unavailable'))
    await answerer.answer(mount(), 1)
    expect(await answerer.answer(read(), 1)).toMatchObject({ ok: true })
    running.host = {}
    held = false
    expect(await answerer.answer(read(), 1)).toEqual({ ok: false, code: 'denied' })
    await answerer.answer(mount(), 1)
    expect(await answerer.answer(read(), 1)).toEqual({ ok: false, code: 'unavailable' })
  })

  it('is told as it failed while the host that answered the mount still runs', async () => {
    let held = true
    const { answerer } = hosted(() => held ? { bytes: 1 } : failure('timeout'))
    await answerer.answer(mount(), 1)
    held = false
    expect(await answerer.answer(read(), 1)).toEqual({ ok: false, code: 'timeout' })
  })

  it('is read all the same when the new start holds the mount', async () => {
    const { answerer, running } = hosted(() => ({ bytes: 1 }))
    await answerer.answer(mount(), 1)
    running.host = {}
    expect(await answerer.answer(read(), 1)).toMatchObject({ ok: true })
  })
})

describe('a mount id a row hands out again after its host started again', () => {
  it('reads only for the address it was last mounted for, so a read of another is mounted anew', async () => {
    let host: object = {}
    const answerer = createProtocolAnswerer({
      call: async (_principal, _code, fn, _args, options) => { await options.hostAsked?.(undefined, host); return fn === 'mount' ? { mountId: 'm1' } : { found: false } },
      providerOf: () => 'integration:https://fix.example#proto'
    })
    await answerer.answer(mount(), 1)
    host = {}
    await answerer.answer(mount({ id: 3, onBehalfOf: 'load of fixproto://other', call: { fn: 'mount', name: 'other', partition: 'space-a' } }), 1)
    expect(await answerer.answer(read(), 1)).toEqual({ ok: false, code: 'denied' })
    expect(await answerer.answer(read({ id: 4, call: { fn: 'read', name: 'other', mountId: 'm1', path: '/a', query: '', offset: 0, length: 8 } }), 1)).toMatchObject({ ok: true })
  })
})
