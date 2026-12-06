import { describe, expect, it } from 'vitest'
import { fail } from '../../../broker/errors.js'
import type { CompatReply } from '../../../broker/transport/compat-validation.js'
import type { CompatTools } from '../../../broker/transport/control-ctx.js'
import { computeEventId } from '../../../wallet/nostr/nip01.js'
import { createNostrCompat } from '../compat-nostr.js'
import type { NostrCompatDeps } from '../compat-nostr.js'
import type { WalletUnavailable } from '../wallet-notice.js'

const ORIGIN = 'https://client.example'
const KEY = '7e7e9c42a91bfef19fa929e5fda1b72e0ebc1a4c1141673e2794234d86addf4e'
/** The key the person's main address gives, which a site with a key of its own is not given. */
const SHARED = 'd41b22899549e1f3d335a31002cfd382174006e166d3e658e3a5eecdb6463573'
const PEER = 'e8a4b0f2c9d1a37e5b6c8d0f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d'.slice(0, 64)
const SIGNATURE = 'ab'.repeat(64)
const GROUPS: Record<string, readonly string[]> = { NOSTR_0_1: ['public-key', 'sign', 'encrypt'] }
const EVENT = { created_at: 1_700_000_000, kind: 1, tags: [['t', 'orivon']], content: 'hello nostr' }

interface World {
  readonly held: Set<string>
  readonly asks: Array<{ codes: readonly string[], groups: readonly string[] }>
  readonly calls: Array<{ code: string, fn: string, args: readonly unknown[] }>
  /** The question places held now (a notice open). */
  readonly holds: number
  readonly abandon: AbortController
  /** Ends the notice as the question's own clock does (`noticeSignal`). */
  readonly noticeEnds: AbortController
  /** What the shim recorded as declined, as `tools.decline` was told. */
  readonly declines: Array<{ codes: readonly string[], groups: readonly string[] }>
  readonly tools: CompatTools
}

interface WorldOptions {
  readonly tab?: unknown
  /** The document in the tab that asked: the page after a reload is another document of the same tab. */
  readonly document?: unknown
  readonly ask?: (codes: readonly string[], groups: readonly string[], world: World) => Promise<void> | void
  readonly call?: (code: string, fn: string, args: readonly unknown[], world: World) => Promise<unknown> | unknown
  readonly held?: readonly string[]
  readonly key?: string
  /** Another question of the frame is open, so the notice cannot take its place. */
  readonly questionOpen?: boolean
  /** The visit was already declined (a Not now earlier, on this or another code). */
  readonly declined?: boolean
}

const row = (group: string): string => `NOSTR_0_1/${group}`

function allowAll (codes: readonly string[], groups: readonly string[], world: World): void {
  for (const code of codes) for (const group of groups) if (GROUPS[code]?.includes(group) === true) world.held.add(`${code}/${group}`)
}

/** What the module answers for an event: the event with the id, the key and a signature, in its own spelling. */
async function signedAnswer (event: { createdAt: number, kind: number, tags: string[][], content: string }, key: string): Promise<unknown> {
  const id = await computeEventId({ created_at: event.createdAt, kind: event.kind, tags: event.tags, content: event.content, pubkey: key })
  return { id, pubkey: key, createdAt: event.createdAt, kind: event.kind, tags: event.tags, content: event.content, sig: SIGNATURE }
}

function worldOf (options: WorldOptions = {}): World {
  const held = new Set<string>(options.held ?? [])
  const key = options.key ?? KEY
  const abandon = new AbortController()
  const noticeEnds = new AbortController()
  const noticeSignal = AbortSignal.any([abandon.signal, noticeEnds.signal])
  let declined = options.declined === true
  const world: { -readonly [K in keyof World]: World[K] } = { held, asks: [], calls: [], holds: 0, abandon, noticeEnds, declines: [], tools: undefined as unknown as CompatTools }
  world.tools = {
    abandoned: abandon.signal,
    noticeSignal: () => noticeSignal,
    declined: () => declined,
    decline: (codes, groups) => { world.declines.push({ codes, groups }); declined = true },
    caller: { window: () => undefined, stillOn: () => true, id: options.tab ?? 'tab', ...(options.document === undefined ? {} : { document: options.document }) },
    holds: (code, group) => held.has(`${code}/${group}`),
    ask: async (codes, groups) => {
      world.asks.push({ codes, groups })
      await (options.ask ?? allowAll)(codes, groups, world)
    },
    call: async (code, fn, args) => {
      world.calls.push({ code, fn, args })
      if (options.call !== undefined) return await options.call(code, fn, args, world)
      if (fn === 'getPublicKey') return { hex: key, npub: 'npub1x' }
      if (fn === 'signEvent') return await signedAnswer(args[0] as never, key)
      if (fn === 'nip44Encrypt') return 'sealed-payload'
      if (fn === 'nip44Decrypt') return 'the plain text'
      return null
    },
    holdQuestion: () => { if (options.questionOpen === true) throw fail('limit', 'a question is already open for this page'); world.holds += 1; return () => { world.holds -= 1 } },
    payGrant: async () => await Promise.reject(new Error('window.nostr asks for no payment')),
    revoke: () => false
  }
  return world
}

function handlerOf (overrides: Partial<NostrCompatDeps> = {}) {
  const noticed: Array<{ reason: WalletUnavailable, origin: string }> = []
  const deps: NostrCompatDeps = {
    provided: () => true,
    whyUnavailable: () => 'no-account',
    notice: async (reason, origin) => { noticed.push({ reason, origin }) },
    ...overrides
  }
  return { handle: createNostrCompat(deps), noticed }
}

const ok = (result: unknown): CompatReply => ({ ok: true, result })
const refused = (code: string): CompatReply => ({ ok: false, code, message: expect.any(String) as unknown as string })
const signed = async (key: string = KEY): Promise<CompatReply> => ok({ ...EVENT, id: await computeEventId({ ...EVENT, pubkey: key }), pubkey: key, sig: SIGNATURE })
const settle = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 10)) }

describe('what answers without a grant', () => {
  it('gives an empty relay map with no question, no call and no notice', async () => {
    const { handle, noticed } = handlerOf({ provided: () => false })
    const world = worldOf()
    expect(await handle(ORIGIN, { method: 'getRelays' }, world.tools)).toEqual(ok({}))
    expect(world.asks).toEqual([])
    expect(world.calls).toEqual([])
    expect(noticed).toEqual([])
  })

  it('refuses a malformed request before any question, call or notice, so a page cannot draw a question with it', async () => {
    const { handle, noticed } = handlerOf({ provided: () => false })
    const world = worldOf()
    expect(await handle(ORIGIN, { method: 'signEvent', params: [{ kind: 1 }] }, world.tools)).toEqual(refused('invalid'))
    expect(await handle(ORIGIN, { method: 'signEvent', params: [{ ...EVENT, extra: 1 }] }, world.tools)).toEqual(refused('invalid'))
    expect(await handle(ORIGIN, { method: 'nip44.encrypt', params: ['npub1abc', 'x'] }, world.tools)).toEqual(refused('invalid'))
    expect(await handle(ORIGIN, { method: 'constructor' }, world.tools)).toEqual(refused('invalid'))
    expect(world.asks).toEqual([])
    expect(world.calls).toEqual([])
    expect(noticed).toEqual([])
  })

  it('names NIP-04 and refuses it with no question and no call, and never answers it as NIP-44', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: [row('encrypt'), row('public-key'), row('sign')] })
    for (const method of ['nip04.encrypt', 'nip04.decrypt']) {
      expect(await handle(ORIGIN, { method, params: [PEER, 'text'] }, world.tools), method).toEqual(refused('unavailable'))
    }
    expect(world.asks).toEqual([])
    expect(world.calls).toEqual([])
  })
})

describe('getPublicKey', () => {
  it('asks for the public-key group alone, and answers the key as the code gives it', async () => {
    const { handle } = handlerOf()
    const world = worldOf()
    expect(await handle(ORIGIN, { method: 'getPublicKey' }, world.tools)).toEqual(ok(KEY))
    expect(world.asks).toEqual([{ codes: ['NOSTR_0_1'], groups: ['public-key'] }])
    expect(world.calls).toEqual([{ code: 'NOSTR_0_1', fn: 'getPublicKey', args: [] }])
  })

  it('does not ask again once the group is held', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: [row('public-key')] })
    expect(await handle(ORIGIN, { method: 'getPublicKey' }, world.tools)).toEqual(ok(KEY))
    expect(world.asks).toEqual([])
  })

  it('rejects like a decline when the person declines, answers a withdrawn grant the same way, and calls nothing', async () => {
    const { handle } = handlerOf()
    const declined = worldOf({ ask: () => {} })
    expect(await handle(ORIGIN, { method: 'getPublicKey' }, declined.tools)).toEqual(refused('denied'))
    const notNow = worldOf({ ask: () => { throw fail('denied', 'no') } })
    expect(await handle(ORIGIN, { method: 'getPublicKey' }, notNow.tools)).toEqual(refused('denied'))
    const revoked = worldOf({ held: [row('public-key')], call: () => { throw fail('revoked', 'gone') } })
    expect(await handle(ORIGIN, { method: 'getPublicKey' }, revoked.tools)).toEqual(refused('denied'))
    expect(declined.calls).toEqual([])
    expect(notNow.calls).toEqual([])
  })

  it('rejects like a decline when the page stopped waiting during the question, so no key is given to a call nobody reads', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ ask: (codes, groups, w) => { allowAll(codes, groups, w); w.abandon.abort() } })
    expect(await handle(ORIGIN, { method: 'getPublicKey' }, world.tools)).toEqual(refused('denied'))
    expect(world.calls).toEqual([])
  })

  it('answers an unexpected failure of the code with no detail of it', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: [row('public-key')], call: () => { throw new Error('/home/person/.config/secret') } })
    const reply = await handle(ORIGIN, { method: 'getPublicKey' }, world.tools)
    expect(reply).toEqual({ ok: false, code: 'internal', message: 'Internal error' })
  })

  it('refuses an answer of the code that is not a key', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: [row('public-key')], call: () => ({ hex: 'npub1x' }) })
    expect(await handle(ORIGIN, { method: 'getPublicKey' }, world.tools)).toEqual(refused('internal'))
  })
})

describe('signEvent', () => {
  it('asks for the key and the right to sign in one question, signs the event as the code takes it, and answers it as NIP-07 writes it', async () => {
    const { handle } = handlerOf()
    const world = worldOf()
    expect(await handle(ORIGIN, { method: 'signEvent', params: [EVENT] }, world.tools)).toEqual(await signed())
    expect(world.asks).toEqual([{ codes: ['NOSTR_0_1'], groups: ['public-key', 'sign'] }])
    expect(world.calls.map((call) => call.fn)).toEqual(['getPublicKey', 'signEvent'])
    expect(world.calls[1]?.args).toEqual([{ createdAt: 1_700_000_000, kind: 1, tags: [['t', 'orivon']], content: 'hello nostr' }])
  })

  it('asks only for the group it lacks', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: [row('public-key')] })
    await handle(ORIGIN, { method: 'signEvent', params: [EVENT] }, world.tools)
    expect(world.asks).toEqual([{ codes: ['NOSTR_0_1'], groups: ['sign'] }])
    const both = worldOf({ held: [row('public-key'), row('sign')] })
    await handle(ORIGIN, { method: 'signEvent', params: [EVENT] }, both.tools)
    expect(both.asks).toEqual([])
  })

  it('draws the confirmation for every kind, because every signature is a call of the code and none is signed without one', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: [row('public-key'), row('sign')] })
    for (const kind of [0, 1, 3, 5, 6, 7, 22242, 30023]) await handle(ORIGIN, { method: 'signEvent', params: [{ ...EVENT, kind }] }, world.tools)
    expect(world.calls.filter((call) => call.fn === 'signEvent')).toHaveLength(8)
    expect(world.calls.filter((call) => call.fn === 'signEvent').map((call) => (call.args[0] as { kind: number }).kind)).toEqual([0, 1, 3, 5, 6, 7, 22242, 30023])
  })

  it('takes the key of the event as a claim: the same key, in any case, is signed and not forwarded, and another key is refused before the code is asked to sign', async () => {
    const { handle } = handlerOf()
    const same = worldOf({ held: [row('public-key'), row('sign')] })
    expect(await handle(ORIGIN, { method: 'signEvent', params: [{ ...EVENT, pubkey: KEY.toUpperCase(), id: 'x', sig: 'y' }] }, same.tools)).toEqual(await signed())
    expect(same.calls[1]?.args).toEqual([{ createdAt: 1_700_000_000, kind: 1, tags: [['t', 'orivon']], content: 'hello nostr' }])

    const other = worldOf({ held: [row('public-key'), row('sign')] })
    expect(await handle(ORIGIN, { method: 'signEvent', params: [{ ...EVENT, pubkey: SHARED }] }, other.tools)).toEqual(refused('invalid'))
    expect(other.calls.map((call) => call.fn)).toEqual(['getPublicKey'])
  })

  it('refuses the shared key on a site with a key of its own, and the site\'s own key where the shared one was given, before any signature', async () => {
    const { handle } = handlerOf()
    const separate = worldOf({ key: KEY, held: [row('public-key'), row('sign')] })
    expect(await handle(ORIGIN, { method: 'signEvent', params: [{ ...EVENT, pubkey: SHARED }] }, separate.tools)).toEqual(refused('invalid'))
    expect(separate.calls.some((call) => call.fn === 'signEvent')).toBe(false)
    const shared = worldOf({ key: SHARED, held: [row('public-key'), row('sign')] })
    expect(await handle(ORIGIN, { method: 'signEvent', params: [{ ...EVENT, pubkey: KEY }] }, shared.tools)).toEqual(refused('invalid'))
    expect(shared.calls.some((call) => call.fn === 'signEvent')).toBe(false)
  })

  it('refuses an answer signed under another key than the one it was given, even when the id is right for that key', async () => {
    const { handle } = handlerOf()
    const world = worldOf({
      held: [row('public-key'), row('sign')],
      call: async (_code, fn, args) => fn === 'getPublicKey' ? { hex: KEY, npub: 'npub1x' } : await signedAnswer(args[0] as never, SHARED)
    })
    expect(await handle(ORIGIN, { method: 'signEvent', params: [EVENT] }, world.tools)).toEqual(refused('internal'))
  })

  it('refuses an answer that is not the event asked about', async () => {
    const { handle } = handlerOf()
    const world = worldOf({
      held: [row('public-key'), row('sign')],
      call: async (_code, fn, args) => fn === 'getPublicKey' ? { hex: KEY, npub: 'npub1x' } : { ...(await signedAnswer(args[0] as never, KEY) as object), content: 'another' }
    })
    expect(await handle(ORIGIN, { method: 'signEvent', params: [EVENT] }, world.tools)).toEqual(refused('internal'))
  })

  it('rejects like a decline when the sign right is declined, or the confirmation is rejected, and signs nothing', async () => {
    const { handle } = handlerOf()
    const declined = worldOf({ held: [row('public-key')], ask: () => {} })
    expect(await handle(ORIGIN, { method: 'signEvent', params: [EVENT] }, declined.tools)).toEqual(refused('denied'))
    expect(declined.calls.some((call) => call.fn === 'signEvent')).toBe(false)
    const rejected = worldOf({ held: [row('public-key'), row('sign')], call: (_code, fn) => { if (fn === 'getPublicKey') return { hex: KEY, npub: 'npub1x' }; throw fail('denied', 'rejected') } })
    expect(await handle(ORIGIN, { method: 'signEvent', params: [EVENT] }, rejected.tools)).toEqual(refused('denied'))
  })

  it('draws no confirmation for a call the page no longer waits for, whether it left during the question or before the signature was asked', async () => {
    const { handle } = handlerOf()
    const left = worldOf({ ask: (codes, groups, w) => { allowAll(codes, groups, w); w.abandon.abort() } })
    expect(await handle(ORIGIN, { method: 'signEvent', params: [EVENT] }, left.tools)).toEqual(refused('denied'))
    expect(left.calls.some((call) => call.fn === 'signEvent')).toBe(false)
    const late = worldOf({ held: [row('public-key'), row('sign')], call: (_code, fn, _args, w) => { w.abandon.abort(); return { hex: KEY, npub: 'npub1x' } } })
    expect(await handle(ORIGIN, { method: 'signEvent', params: [EVENT] }, late.tools)).toEqual(refused('denied'))
    expect(late.calls.map((call) => call.fn)).toEqual(['getPublicKey'])
  })
})

describe('nip44', () => {
  it('asks for the encrypt group alone, not for the key or the right to sign, and calls the code with the other person\'s key and the text', async () => {
    const { handle } = handlerOf()
    const world = worldOf()
    expect(await handle(ORIGIN, { method: 'nip44.encrypt', params: [PEER.toUpperCase(), 'a private message'] }, world.tools)).toEqual(ok('sealed-payload'))
    expect(world.asks).toEqual([{ codes: ['NOSTR_0_1'], groups: ['encrypt'] }])
    expect(world.calls).toEqual([{ code: 'NOSTR_0_1', fn: 'nip44Encrypt', args: [PEER, 'a private message'] }])
    expect(await handle(ORIGIN, { method: 'nip44.decrypt', params: [PEER, 'payload'] }, world.tools)).toEqual(ok('the plain text'))
    expect(world.calls[1]).toEqual({ code: 'NOSTR_0_1', fn: 'nip44Decrypt', args: [PEER, 'payload'] })
    expect(world.asks).toHaveLength(1)
  })

  it('is not allowed by the key or the right to sign', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: [row('public-key'), row('sign')] })
    await handle(ORIGIN, { method: 'nip44.encrypt', params: [PEER, 'x'] }, world.tools)
    expect(world.asks).toEqual([{ codes: ['NOSTR_0_1'], groups: ['encrypt'] }])
  })

  it('rejects like a decline when the encrypt group is declined or the confirmation is rejected, and refuses an answer that is not text', async () => {
    const { handle } = handlerOf()
    const declined = worldOf({ ask: () => {} })
    expect(await handle(ORIGIN, { method: 'nip44.decrypt', params: [PEER, 'payload'] }, declined.tools)).toEqual(refused('denied'))
    expect(declined.calls).toEqual([])
    const rejected = worldOf({ held: [row('encrypt')], call: () => { throw fail('denied', 'rejected') } })
    expect(await handle(ORIGIN, { method: 'nip44.encrypt', params: [PEER, 'x'] }, rejected.tools)).toEqual(refused('denied'))
    const odd = worldOf({ held: [row('encrypt')], call: () => 42 })
    expect(await handle(ORIGIN, { method: 'nip44.encrypt', params: [PEER, 'x'] }, odd.tools)).toEqual(refused('internal'))
  })

  it('answers invalid for a payload the code cannot read, without the detail of why', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: [row('encrypt')], call: () => { throw fail('invalid', 'bad MAC') } })
    expect(await handle(ORIGIN, { method: 'nip44.decrypt', params: [PEER, 'payload'] }, world.tools)).toEqual({ ok: false, code: 'invalid', message: 'The request was refused: check its parameters.' })
  })
})

describe('a window with no Account', () => {
  const asking: Array<[string, object]> = [
    ['getPublicKey', {}],
    ['signEvent', { params: [EVENT] }],
    ['nip44.encrypt', { params: [PEER, 'x'] }],
    ['nip44.decrypt', { params: [PEER, 'x'] }]
  ]

  it('waits for the Accounts to be read before it says there is none: one that arrives meanwhile is asked, with no notice', async () => {
    let arrived = false
    const { handle, noticed } = handlerOf({ provided: () => arrived, settled: async () => { arrived = true } })
    const world = worldOf({ ask: () => {} })
    await handle(ORIGIN, { method: 'getPublicKey' }, world.tools)
    expect(noticed).toEqual([])
    expect(world.asks.length).toBeGreaterThan(0)
  })

  it.each(['private', 'no-account'] as const)('shows the %s notice for a request that would ask, asks nothing, and rejects only once the notice is closed', async (reason) => {
    for (const [method, rest] of asking) {
      let close: () => void = () => {}
      const { handle, noticed } = handlerOf({
        provided: () => false,
        whyUnavailable: () => reason,
        notice: async (why, origin) => { noticed.push({ reason: why, origin }); await new Promise<void>((resolve) => { close = resolve }) }
      })
      const world = worldOf()
      let answered = false
      const pending = handle(ORIGIN, { method, ...rest }, world.tools).then((reply) => { answered = true; return reply })
      await settle()
      expect(noticed, method).toEqual([{ reason, origin: ORIGIN }])
      expect(answered, method).toBe(false)
      close()
      expect(await pending, method).toEqual(refused('denied'))
      expect(world.asks).toEqual([])
      expect(world.calls).toEqual([])
    }
  })

  it("holds the frame's question place while the notice is open, and gives it back when it closes", async () => {
    let close: () => void = () => {}
    const { handle } = handlerOf({ provided: () => false, notice: async () => { await new Promise<void>((resolve) => { close = resolve }) } })
    const world = worldOf()
    const pending = handle(ORIGIN, { method: 'signEvent', params: [EVENT] }, world.tools)
    await settle()
    expect(world.holds).toBe(1)
    close()
    await pending
    expect(world.holds).toBe(0)
  })

  it('shows one notice to requests of the same tab and site that arrive while it is open, and answers each when it closes', async () => {
    let close: () => void = () => {}
    const { handle, noticed } = handlerOf({
      provided: () => false,
      notice: async (why, origin) => { noticed.push({ reason: why, origin }); await new Promise<void>((resolve) => { close = resolve }) }
    })
    const world = worldOf()
    const first = handle(ORIGIN, { method: 'getPublicKey' }, world.tools)
    const second = handle(ORIGIN, { method: 'signEvent', params: [EVENT] }, world.tools)
    await settle()
    expect(noticed).toHaveLength(1)
    expect(world.holds).toBe(1)
    close()
    expect(await Promise.all([first, second])).toEqual([refused('denied'), refused('denied')])
    expect(world.holds).toBe(0)
    expect(world.asks).toEqual([])
  })

  it('does not let a page that replaced the one before join the notice the first left open', async () => {
    let calls = 0
    const { handle, noticed } = handlerOf({
      provided: () => false,
      notice: async (why, origin) => {
        calls += 1
        noticed.push({ reason: why, origin })
        // The first notice never closes, as one whose provider ignores the end of its call.
        if (calls === 1) await new Promise<void>(() => {})
      }
    })
    const before = worldOf({ document: 'one' })
    void handle(ORIGIN, { method: 'getPublicKey' }, before.tools)
    await settle()
    const after = worldOf({ document: 'two' })
    expect(await handle(ORIGIN, { method: 'getPublicKey' }, after.tools)).toEqual(refused('denied'))
    expect(noticed).toHaveLength(2)
  })

  it('shows no notice while another question of the frame is open, as a window with an Account would not', async () => {
    const { handle, noticed } = handlerOf({ provided: () => false })
    const world = worldOf({ questionOpen: true })
    expect(await handle(ORIGIN, { method: 'getPublicKey' }, world.tools)).toMatchObject({ ok: false })
    expect(noticed).toEqual([])
  })

  it('hands the notice the signal that ends it with the page and with the question\'s clock', async () => {
    let seen: AbortSignal | undefined
    const { handle } = handlerOf({ provided: () => false, notice: async (_reason, _origin, _caller, signal) => { seen = signal } })
    const world = worldOf()
    await handle(ORIGIN, { method: 'getPublicKey' }, world.tools)
    expect(seen).toBe(world.tools.noticeSignal())
  })

  it('leaves the marks of a declined question when the notice is closed: every repeat is denied at once, with no notice', async () => {
    const { handle, noticed } = handlerOf({ provided: () => false, whyUnavailable: () => 'private' })
    const world = worldOf()
    expect(await handle(ORIGIN, { method: 'getPublicKey' }, world.tools)).toEqual(refused('denied'))
    expect(noticed).toHaveLength(1)
    expect(world.declines).toEqual([{ codes: ['NOSTR_0_1'], groups: ['public-key'] }])
    for (const [method, rest] of asking) expect(await handle(ORIGIN, { method, ...rest }, world.tools), method).toEqual(refused('denied'))
    expect(noticed).toHaveLength(1)
    expect(world.declines).toHaveLength(1)
    expect(world.holds).toBe(0)
  })

  it('denies at once, with no notice and no place taken, in a visit the person already declined', async () => {
    const { handle, noticed } = handlerOf({ provided: () => false })
    const world = worldOf({ declined: true, questionOpen: true })
    expect(await handle(ORIGIN, { method: 'signEvent', params: [EVENT] }, world.tools)).toEqual(refused('denied'))
    expect(noticed).toEqual([])
    expect(world.declines).toEqual([])
  })

  it('ends a notice left open with the question\'s clock and answers denied, never an internal error', async () => {
    const { handle } = handlerOf({
      provided: () => false,
      notice: async (_reason, _origin, _caller, signal) => { await new Promise<void>((resolve) => { signal.addEventListener('abort', () => { resolve() }, { once: true }) }) }
    })
    const world = worldOf()
    let answered: CompatReply | undefined
    const pending = handle(ORIGIN, { method: 'signEvent', params: [EVENT] }, world.tools).then((reply) => { answered = reply })
    await settle()
    expect(answered).toBeUndefined()
    expect(world.holds).toBe(1)
    world.noticeEnds.abort()
    await pending
    expect(answered).toEqual(refused('denied'))
    expect(world.declines).toEqual([])
    expect(world.holds).toBe(0)
  })

  it('draws a fresh notice for a repeat after a notice was cut by the question\'s clock, as a cut question leaves no mark', async () => {
    let shown = 0
    const { handle } = handlerOf({
      provided: () => false,
      notice: async (_reason, _origin, _caller, signal) => { shown += 1; await new Promise<void>((resolve) => { signal.addEventListener('abort', () => { resolve() }, { once: true }) }) }
    })
    const world = worldOf()
    const first = handle(ORIGIN, { method: 'getPublicKey' }, world.tools)
    await new Promise((resolve) => setTimeout(resolve, 20))
    world.noticeEnds.abort()
    expect(await first).toEqual(refused('denied'))
    expect(world.declines).toEqual([])
    // Each call to the real `noticeSignal` is a new clock; the world's own is one signal, already cut.
    const clock = new AbortController()
    const again: CompatTools = { ...world.tools, noticeSignal: () => AbortSignal.any([world.abandon.signal, clock.signal]) }
    let answered: CompatReply | undefined
    const second = handle(ORIGIN, { method: 'getPublicKey' }, again).then((reply) => { answered = reply })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(shown).toBe(2)
    expect(answered).toBeUndefined()
    clock.abort()
    await second
    expect(answered).toEqual(refused('denied'))
    expect(world.declines).toEqual([])
  })

  it('records one decline for the requests that joined the open notice, and none when the page stopped waiting', async () => {
    let close: () => void = () => {}
    const { handle } = handlerOf({ provided: () => false, notice: async () => { await new Promise<void>((resolve) => { close = resolve }) } })
    const world = worldOf()
    const first = handle(ORIGIN, { method: 'getPublicKey' }, world.tools)
    const second = handle(ORIGIN, { method: 'signEvent', params: [EVENT] }, world.tools)
    await settle()
    close()
    expect(await Promise.all([first, second])).toEqual([refused('denied'), refused('denied')])
    expect(world.declines).toHaveLength(1)

    const left = worldOf()
    const pending = handle(ORIGIN, { method: 'getPublicKey' }, left.tools)
    await settle()
    left.abandon.abort()
    close()
    await pending
    expect(left.declines).toEqual([])
  })

  it('chooses the words from the window and the wallet and asks them only when no Account answers', async () => {
    let asked = 0
    const { handle } = handlerOf({ provided: () => true, whyUnavailable: () => { asked += 1; return 'private' } })
    await handle(ORIGIN, { method: 'getPublicKey' }, worldOf({ held: [row('public-key')] }).tools)
    expect(asked).toBe(0)
  })
})

describe('requests that arrive together', () => {
  it('lets a request that needs a group wait for the question that is open for it, and asks once for what it is given', async () => {
    const { handle } = handlerOf()
    let release: () => void = () => {}
    const world = worldOf({ ask: async (codes, groups, w) => { await new Promise<void>((resolve) => { release = resolve }); allowAll(codes, groups, w) } })
    const first = handle(ORIGIN, { method: 'getPublicKey' }, world.tools)
    const second = handle(ORIGIN, { method: 'getPublicKey' }, world.tools)
    const third = handle(ORIGIN, { method: 'signEvent', params: [EVENT] }, world.tools)
    await settle()
    expect(world.asks).toHaveLength(1)
    release()
    await settle()
    release()
    expect(await Promise.all([first, second, third])).toEqual([ok(KEY), ok(KEY), await signed()])
    expect(world.asks).toEqual([{ codes: ['NOSTR_0_1'], groups: ['public-key'] }, { codes: ['NOSTR_0_1'], groups: ['sign'] }])
  })

  it('answers the request that waited as a decline when the question it waited for was declined, and not with the error of the other', async () => {
    const { handle } = handlerOf()
    let release: () => void = () => {}
    let questions = 0
    const world = worldOf({ ask: async () => { questions += 1; if (questions === 1) { await new Promise<void>((resolve) => { release = resolve }); throw fail('denied', 'Not now') } } })
    const first = handle(ORIGIN, { method: 'getPublicKey' }, world.tools)
    const second = handle(ORIGIN, { method: 'getPublicKey' }, world.tools)
    await settle()
    release()
    expect(await Promise.all([first, second])).toEqual([refused('denied'), refused('denied')])
    expect(world.calls).toEqual([])
  })

  it('does not wait for the question of another origin or another tab', async () => {
    const { handle } = handlerOf()
    const releases: Array<() => void> = []
    const hold = async (codes: readonly string[], groups: readonly string[], w: World): Promise<void> => {
      await new Promise<void>((resolve) => releases.push(resolve))
      allowAll(codes, groups, w)
    }
    const tab = worldOf({ tab: 'one', ask: hold })
    const other = worldOf({ tab: 'two', ask: hold })
    const first = handle(ORIGIN, { method: 'getPublicKey' }, tab.tools)
    const second = handle(ORIGIN, { method: 'getPublicKey' }, other.tools)
    const third = handle('https://other.example', { method: 'getPublicKey' }, tab.tools)
    await settle()
    expect(releases).toHaveLength(3)
    releases.forEach((release) => { release() })
    await Promise.all([first, second, third])
  })

  it('stops waiting when the page stops waiting, and answers a decline while the question it waited for is still open', async () => {
    const { handle } = handlerOf()
    const first = worldOf({ ask: async () => await new Promise<void>(() => {}) })
    void handle(ORIGIN, { method: 'getPublicKey' }, first.tools)
    const left = new AbortController()
    const second = handle(ORIGIN, { method: 'getPublicKey' }, { ...first.tools, abandoned: left.signal })
    await settle()
    left.abort()
    expect(await second).toEqual(refused('denied'))
    expect(first.asks).toHaveLength(1)
  })
})
