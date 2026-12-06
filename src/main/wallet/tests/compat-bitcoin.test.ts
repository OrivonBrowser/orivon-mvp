import { base64, hex } from '@scure/base'
import { SigHash } from '@scure/btc-signer'
import { describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import type { CompatReply } from '../../../broker/transport/compat-validation.js'
import type { CompatTools } from '../../../broker/transport/control-ctx.js'
import { ECDSA_SCHEME } from '../../../wallet/btc/btc-paths.js'
import { readPsbt } from '../../../wallet/btc/psbt-inspect.js'
import { BIP84, BIP86, buildPsbt, MASTER_FINGERPRINT, ownAddress, ownScript, privateKeyAt, publicKeyAt } from '../../../wallet/btc/tests/psbt-fixtures.js'
import type { SpendInput } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { signBtcPayload } from '../../../wallet/sign-payloads/btc.js'
import { createBitcoinCompat } from '../compat-bitcoin.js'
import type { BitcoinCompatDeps } from '../compat-bitcoin.js'
import { createConnectNotes } from '../connect-notes.js'
import type { GivenBitcoin } from '../bitcoin-site-addresses.js'
import type { WalletUnavailable } from '../wallet-notice.js'

const ORIGIN = 'https://dapp.example'
const PAYMENT = ownAddress(BIP84(0), 'p2wpkh')
const ORDINALS = ownAddress(BIP86(0), 'p2tr')
const STRANGER = ownAddress(BIP84(9), 'p2wpkh')
const DESTINATION = ownScript(BIP84(30), 'p2wpkh')
const GROUPS: Record<string, readonly string[]> = { BTC_0_1: ['addresses', 'sign'], BTC_NET_0_1_READONLY: ['read'], BTC_NET_0_1: ['read', 'broadcast'] }
const TXID = 'ab'.repeat(32)

const GIVEN: GivenBitcoin = {
  network: 'mainnet',
  addresses: [
    { purpose: 'payment', address: PAYMENT, publicKey: hex.encode(publicKeyAt(BIP84(0))), addressType: 'p2wpkh' },
    { purpose: 'ordinals', address: ORDINALS, publicKey: hex.encode(publicKeyAt(BIP86(0)).subarray(1)), addressType: 'p2tr' }
  ],
  scripts: [
    { address: PAYMENT, script: ownScript(BIP84(0), 'p2wpkh'), publicKey: publicKeyAt(BIP84(0)), path: BIP84(0), signs: true },
    { address: ORDINALS, script: ownScript(BIP86(0), 'p2tr'), publicKey: publicKeyAt(BIP86(0)), path: BIP86(0), signs: false }
  ]
}

interface World {
  readonly held: Set<string>
  readonly asks: Array<{ codes: readonly string[], groups: readonly string[], noted: readonly string[] }>
  readonly calls: Array<{ code: string, fn: string, args: readonly unknown[] }>
  readonly revoked: string[]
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
  /** Another question of the frame is open, so it has no place to give. */
  readonly questionOpen?: boolean
  readonly ask?: (codes: readonly string[], groups: readonly string[], world: World) => Promise<void> | void
  /** Answers a call it names, throws to refuse one, and returns undefined to leave the rest to the fake wallet. */
  readonly call?: (code: string, fn: string, args: readonly unknown[], world: World) => Promise<unknown> | unknown
  readonly held?: readonly string[]
  readonly stillOn?: () => boolean
  readonly notes?: ReturnType<typeof createConnectNotes>
  /** The visit was already declined (a Not now earlier, on this or another code). */
  readonly declined?: boolean
}

const row = (code: string, group: string): string => `${code}/${group}`
const CONNECTED = [row('BTC_0_1', 'addresses'), row('BTC_NET_0_1_READONLY', 'read')]
const COINS = [
  { txid: '11'.repeat(32), index: 0, sats: 50_000, height: 849_000 },
  { txid: '22'.repeat(32), index: 1, sats: 7_000, height: null },
  { txid: '33'.repeat(32), index: 0, sats: 20_000, height: 849_100 }
]

function allowAll (codes: readonly string[], groups: readonly string[], world: World): void {
  for (const code of codes) for (const group of groups) if (GROUPS[code]?.includes(group) === true) world.held.add(row(code, group))
}

/** The signer is the real one, over the test phrase: a sheet is the person's Confirm, which the fake gives. */
function signed (psbt: Uint8Array): { psbt: Uint8Array, txHex: string | null } {
  const outcome = signBtcPayload({ scheme: ECDSA_SCHEME, path: BIP84(0), payloadType: 'btc-psbt', payload: psbt, context: { chain: 'bitcoin', network: 'mainnet' } },
    { fingerprint: MASTER_FINGERPRINT, privateKeyAt: (path) => { const key = privateKeyAt(path); return key.length === 0 ? null : key } })
  if (!outcome.ok) throw fail('unavailable', outcome.reason)
  let txHex: string | null = null
  try { txHex = hex.encode((readPsbt(outcome.signature) as NonNullable<ReturnType<typeof readPsbt>>).extract()) } catch { /* not every input is signed */ }
  return { psbt: outcome.signature, txHex }
}

function worldOf (options: WorldOptions = {}, noteOf: ReturnType<typeof createConnectNotes> = createConnectNotes()): World {
  const held = new Set<string>(options.held ?? [])
  const abandon = new AbortController()
  const noticeEnds = new AbortController()
  const noticeSignal = AbortSignal.any([abandon.signal, noticeEnds.signal])
  let declined = options.declined === true
  const world: { -readonly [K in keyof World]: World[K] } = { held, asks: [], calls: [], revoked: [], holds: 0, abandon, noticeEnds, declines: [], tools: undefined as unknown as CompatTools }
  world.tools = {
    abandoned: abandon.signal,
    noticeSignal: () => noticeSignal,
    declined: () => declined,
    decline: (codes, groups) => { world.declines.push({ codes, groups }); declined = true },
    caller: { window: () => undefined, stillOn: options.stillOn ?? (() => true), id: options.tab ?? 'tab', ...(options.document === undefined ? {} : { document: options.document }) },
    holds: (code, group) => held.has(row(code, group)),
    ask: async (codes, groups) => {
      world.asks.push({ codes, groups, noted: noteOf.purposes(ORIGIN, 'BTC_0_1') })
      await (options.ask ?? allowAll)(codes, groups, world)
    },
    call: async (code, fn, args) => {
      world.calls.push({ code, fn, args })
      // An override answers what it names; it returns undefined for the rest, which the fake wallet answers.
      const override = options.call === undefined ? undefined : await options.call(code, fn, args, world)
      if (override !== undefined) return override
      if (fn === 'getAddresses') return [PAYMENT]
      if (fn === 'signMessage') return 'c2lnbmVk'
      if (fn === 'signTransaction') return signed(args[0] as Uint8Array)
      if (fn === 'getUTXOs') return COINS
      if (fn === 'estimateFees') return { fastest: 20, fast: 10.2, normal: 4.2, economy: 1 }
      if (fn === 'buildTransaction') return { psbt: buildPsbt([{ script: ownScript(BIP84(0), 'p2wpkh'), amount: 50_000n, proof: true, path: BIP84(0), kind: 'p2wpkh', fingerprint: MASTER_FINGERPRINT }], [{ script: DESTINATION, amount: 40_000n }]).bytes, feeSats: 800, changeSats: 9_200, changeAddress: PAYMENT }
      if (fn === 'broadcastTransaction') return TXID
      return null
    },
    holdQuestion: () => { if (options.questionOpen === true) throw fail('limit', 'a question is already open for this page'); world.holds += 1; return () => { world.holds -= 1 } },
    payGrant: async () => await Promise.reject(new Error('the Bitcoin provider asks for no payment')),
    revoke: (code, group) => { world.revoked.push(row(code, group)); return held.delete(row(code, group)) }
  }
  return world
}

function handlerOf (overrides: Partial<BitcoinCompatDeps> = {}) {
  const noticed: Array<{ reason: WalletUnavailable, origin: string }> = []
  const gone: string[] = []
  const notes = createConnectNotes()
  const deps: BitcoinCompatDeps = {
    provided: () => true,
    whyUnavailable: () => 'no-account',
    notice: async (reason, origin) => { noticed.push({ reason, origin }) },
    site: { given: async () => GIVEN, network: async () => 'mainnet' },
    notes,
    disconnected: (origin) => { gone.push(origin) },
    ...overrides
  }
  return { handle: createBitcoinCompat(deps), noticed, gone, notes }
}

const ok = (result: unknown): CompatReply => ({ ok: true, result })
const refused = (code: number): CompatReply => ({ ok: false, code, message: expect.any(String) as unknown as string })

const spend = (extra: Partial<SpendInput> = {}): SpendInput => ({ script: ownScript(BIP84(0), 'p2wpkh'), amount: 100_000n, proof: true, path: BIP84(0), kind: 'p2wpkh', fingerprint: MASTER_FINGERPRINT, ...extra })
/** The person's other coin, at an index no address was given for, that lists the person's key. */
const hidden = (): SpendInput => ({ script: ownScript(BIP84(7), 'p2wpkh'), amount: 80_000n, proof: true, path: BIP84(7), kind: 'p2wpkh', fingerprint: MASTER_FINGERPRINT })
const psbtOf = (inputs: SpendInput[]): string => base64.encode(buildPsbt(inputs, [{ script: DESTINATION, amount: inputs.reduce((total, input) => total + input.amount, 0n) - 1_000n }]).bytes)
const signedInputsOf = (text: string): number[] => {
  const tx = readPsbt(base64.decode(text)) as NonNullable<ReturnType<typeof readPsbt>>
  return Array.from({ length: tx.inputsLength }, (_, index) => index).filter((index) => tx.getInput(index).finalScriptWitness !== undefined)
}

describe('what answers without a connection', () => {
  it('answers getInfo with the name Orivon and the methods it serves, with no question and no call', async () => {
    const { handle } = handlerOf()
    const world = worldOf()
    const reply = await handle(ORIGIN, { method: 'getInfo' }, world.tools)
    expect(reply).toMatchObject({ ok: true, result: { name: 'Orivon', platform: 'web' } })
    expect(world.asks).toEqual([])
    expect(world.calls).toEqual([])
  })

  it('answers -32601 Method not supported to runes, ordinals, stacks and the rest of wallet_*, and asks nothing', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    for (const method of ['runes_getBalance', 'ord_getInscriptions', 'stx_getAddresses', 'wallet_getAccount', 'wallet_addNetwork']) {
      expect(await handle(ORIGIN, { method, params: {} }, world.tools), method).toEqual({ ok: false, code: -32601, message: 'Method not supported' })
    }
    expect(world.asks).toEqual([])
    expect(world.calls).toEqual([])
  })

  it('answers -32002 to a request that reads or signs from a page that was never connected, and never starts a connect for it', async () => {
    const { handle } = handlerOf()
    const world = worldOf()
    for (const request of [
      { method: 'getBalance' },
      { method: 'signMessage', params: { address: PAYMENT, message: 'hi' } },
      { method: 'signPsbt', params: { psbt: psbtOf([spend()]) } },
      { method: 'sendTransfer', params: { recipients: [{ address: STRANGER, amount: 1000 }] } }
    ]) expect(await handle(ORIGIN, request, world.tools), request.method).toEqual(refused(-32002))
    expect(world.asks).toEqual([])
    expect(world.calls).toEqual([])
  })
})

describe('what the wallet reads for a page that asked', () => {
  it('is read under the signal that ends when the page leaves, so a read an Account never answers does not outlive the page', async () => {
    const given = vi.fn(async (_origin: string, _signal?: AbortSignal) => GIVEN)
    const { handle } = handlerOf({ site: { given, network: async () => 'mainnet' } })
    const world = worldOf()
    await handle(ORIGIN, { method: 'getAddresses', params: { purposes: ['payment'] } }, world.tools)
    expect(given).toHaveBeenCalled()
    for (const call of given.mock.calls) expect(call[1]).toBe(world.tools.abandoned)
  })
})

describe('connecting', () => {
  it('asks once for the addresses and the network reads, names the ordinals address in that question, and answers the objects a library reads', async () => {
    const { handle, notes } = handlerOf()
    const world = worldOf({}, notes)
    const reply = await handle(ORIGIN, { method: 'getAddresses', params: { purposes: ['payment', 'ordinals'], message: 'Welcome' } }, world.tools)
    expect(world.asks).toEqual([{ codes: ['BTC_0_1', 'BTC_NET_0_1_READONLY'], groups: ['addresses', 'read'], noted: ['payment', 'ordinals'] }])
    expect(world.held.has(row('BTC_NET_0_1', 'broadcast'))).toBe(false)
    expect(world.held.has(row('BTC_0_1', 'sign'))).toBe(false)
    expect(reply).toMatchObject({ ok: true, result: { addresses: [
      { address: PAYMENT, purpose: 'payment', addressType: 'p2wpkh', walletType: 'software', publicKey: GIVEN.addresses[0]?.publicKey },
      { address: ORDINALS, purpose: 'ordinals', addressType: 'p2tr', publicKey: GIVEN.addresses[1]?.publicKey }
    ], network: { bitcoin: { name: 'Mainnet' } } } })
    // The note ends with the question: a later question for the same site does not carry it.
    expect(notes.purposes(ORIGIN, 'BTC_0_1')).toEqual([])
  })

  it('answers only the purposes asked for, yet names both addresses in the question whatever the first request asked for', async () => {
    const { handle, notes } = handlerOf()
    const world = worldOf({}, notes)
    const reply = await handle(ORIGIN, { method: 'getAccounts', params: { purposes: ['payment'] } }, world.tools)
    expect(world.asks).toHaveLength(1)
    expect(world.asks[0]?.noted).toEqual(['payment', 'ordinals'])
    expect(reply).toMatchObject({ ok: true, result: [{ address: PAYMENT, purpose: 'payment' }] })
    expect(await handle(ORIGIN, { method: 'getAddresses', params: { purposes: ['ordinals'] } }, world.tools)).toMatchObject({ ok: true, result: { addresses: [{ address: ORDINALS, purpose: 'ordinals' }] } })
    expect(world.asks).toHaveLength(1)
  })

  it('answers wallet_connect with an id, the addresses and the network, and refuses the network of another chain', async () => {
    const { handle } = handlerOf()
    const world = worldOf()
    expect(await handle(ORIGIN, { method: 'wallet_connect' }, world.tools)).toMatchObject({ ok: true, result: { id: PAYMENT, walletType: 'software', network: { bitcoin: { name: 'Mainnet' } }, addresses: [{ purpose: 'payment' }, { purpose: 'ordinals' }] } })
    expect(await handle(ORIGIN, { method: 'wallet_connect', params: { network: 'Testnet' } }, world.tools)).toEqual(refused(-32602))
    expect(world.asks).toHaveLength(1)
  })

  it('refuses a network other than the wallet\'s before it asks, and records no grant', async () => {
    const { handle } = handlerOf()
    const world = worldOf()
    expect(await handle(ORIGIN, { method: 'wallet_connect', params: { network: 'Testnet' } }, world.tools)).toEqual(refused(-32602))
    expect(world.asks).toEqual([])
    expect(world.held.size).toBe(0)
    expect(world.calls).toEqual([])
  })

  it('does not ask again once connected', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    expect(await handle(ORIGIN, { method: 'getAddresses', params: { purposes: ['payment'] } }, world.tools)).toMatchObject({ ok: true })
    expect(world.asks).toEqual([])
  })

  it('answers the standard\'s user rejection when the person declines or allows only part, and gives the address of nothing then', async () => {
    const { handle } = handlerOf()
    const params = { purposes: ['payment'] }
    expect(await handle(ORIGIN, { method: 'getAddresses', params }, worldOf({ ask: () => {} }).tools)).toEqual(refused(-32000))
    const partial = worldOf({ ask: (_codes, _groups, w) => { w.held.add(row('BTC_NET_0_1_READONLY', 'read')) } })
    expect(await handle(ORIGIN, { method: 'getAddresses', params }, partial.tools)).toEqual(refused(-32000))
    const denied = worldOf({ ask: () => { throw fail('denied', 'no') } })
    expect(await handle(ORIGIN, { method: 'getAddresses', params }, denied.tools)).toEqual(refused(-32000))
    expect(denied.calls).toEqual([])
  })

  it('shows the notice and answers the rejection only after it is closed, when no Account can answer', async () => {
    let close: () => void = () => {}
    const { handle, noticed } = handlerOf({
      provided: () => false,
      whyUnavailable: () => 'private',
      notice: async (reason, origin) => { noticed.push({ reason, origin }); await new Promise<void>((resolve) => { close = resolve }) }
    })
    const world = worldOf()
    let answered = false
    const pending = handle(ORIGIN, { method: 'getAddresses', params: { purposes: ['payment'] } }, world.tools).then((reply) => { answered = true; return reply })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(noticed).toEqual([{ reason: 'private', origin: ORIGIN }])
    expect(answered).toBe(false)
    close()
    expect(await pending).toEqual(refused(-32000))
    expect(world.asks).toEqual([])
    expect(world.calls).toEqual([])
  })

  it('waits for the Accounts to be read before it says there is none: one that arrives meanwhile is asked, with no notice', async () => {
    let arrived = false
    const { handle, noticed } = handlerOf({ provided: () => arrived, settled: async () => { arrived = true } })
    const world = worldOf({ ask: () => {} })
    await handle(ORIGIN, { method: 'getAddresses', params: { purposes: ['payment'] } }, world.tools)
    expect(noticed).toEqual([])
    expect(world.asks.length).toBeGreaterThan(0)
  })

  it('holds the frame\'s question place while the notice is open, and gives it back when it closes', async () => {
    let close: () => void = () => {}
    const { handle } = handlerOf({ provided: () => false, notice: async () => { await new Promise<void>((resolve) => { close = resolve }) } })
    const world = worldOf()
    const pending = handle(ORIGIN, { method: 'getAddresses', params: { purposes: ['payment'] } }, world.tools)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(world.holds).toBe(1)
    close()
    await pending
    expect(world.holds).toBe(0)
  })

  it('answers -32603 with no notice while another question of the frame is open, as a window with an Account does', async () => {
    const { handle, noticed } = handlerOf({ provided: () => false })
    const world = worldOf({ questionOpen: true })
    expect(await handle(ORIGIN, { method: 'getAddresses', params: { purposes: ['payment'] } }, world.tools)).toEqual(refused(-32603))
    expect(noticed).toEqual([])
  })

  it('hands the notice the signal that ends it with the page and with the question\'s clock', async () => {
    let seen: AbortSignal | undefined
    const { handle } = handlerOf({ provided: () => false, notice: async (_reason, _origin, _caller, signal) => { seen = signal } })
    const world = worldOf()
    await handle(ORIGIN, { method: 'getAddresses', params: { purposes: ['payment'] } }, world.tools)
    expect(seen).toBe(world.tools.noticeSignal())
  })

  it('leaves the marks of a declined question when the notice is closed: the repeat is rejected at once, with no notice', async () => {
    const { handle, noticed } = handlerOf({ provided: () => false, whyUnavailable: () => 'private' })
    const world = worldOf()
    expect(await handle(ORIGIN, { method: 'getAddresses', params: { purposes: ['payment'] } }, world.tools)).toEqual(refused(-32000))
    expect(noticed).toHaveLength(1)
    expect(world.declines).toEqual([{ codes: ['BTC_0_1', 'BTC_NET_0_1_READONLY'], groups: ['addresses', 'read'] }])
    expect(await handle(ORIGIN, { method: 'wallet_connect' }, world.tools)).toEqual(refused(-32000))
    expect(noticed).toHaveLength(1)
    expect(world.declines).toHaveLength(1)
    expect(world.holds).toBe(0)
  })

  it('rejects at once, with no notice and no place taken, in a visit the person already declined', async () => {
    const { handle, noticed } = handlerOf({ provided: () => false })
    const world = worldOf({ declined: true, questionOpen: true })
    expect(await handle(ORIGIN, { method: 'getAddresses', params: { purposes: ['payment'] } }, world.tools)).toEqual(refused(-32000))
    expect(noticed).toEqual([])
    expect(world.declines).toEqual([])
  })

  it('ends a notice left open with the question\'s clock and answers the rejection, never an internal error', async () => {
    const { handle } = handlerOf({
      provided: () => false,
      notice: async (_reason, _origin, _caller, signal) => { await new Promise<void>((resolve) => { signal.addEventListener('abort', () => { resolve() }, { once: true }) }) }
    })
    const world = worldOf()
    let answered: CompatReply | undefined
    const pending = handle(ORIGIN, { method: 'getAddresses', params: { purposes: ['payment'] } }, world.tools).then((reply) => { answered = reply })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(answered).toBeUndefined()
    expect(world.holds).toBe(1)
    world.noticeEnds.abort()
    await pending
    expect(answered).toEqual(refused(-32000))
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
    const first = handle(ORIGIN, { method: 'getAddresses', params: { purposes: ['payment'] } }, world.tools)
    await new Promise((resolve) => setTimeout(resolve, 20))
    world.noticeEnds.abort()
    expect(await first).toEqual(refused(-32000))
    expect(world.declines).toEqual([])
    // Each call to the real `noticeSignal` is a new clock; the world's own is one signal, already cut.
    const clock = new AbortController()
    const again: CompatTools = { ...world.tools, noticeSignal: () => AbortSignal.any([world.abandon.signal, clock.signal]) }
    let answered: CompatReply | undefined
    const second = handle(ORIGIN, { method: 'getAddresses', params: { purposes: ['payment'] } }, again).then((reply) => { answered = reply })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(shown).toBe(2)
    expect(answered).toBeUndefined()
    clock.abort()
    await second
    expect(answered).toEqual(refused(-32000))
    expect(world.declines).toEqual([])
  })

  it('records one decline for the requests that joined the open notice, and none when the page stopped waiting', async () => {
    let close: () => void = () => {}
    const { handle } = handlerOf({ provided: () => false, notice: async () => { await new Promise<void>((resolve) => { close = resolve }) } })
    const world = worldOf()
    const params = { purposes: ['payment'] }
    const first = handle(ORIGIN, { method: 'getAddresses', params }, world.tools)
    const second = handle(ORIGIN, { method: 'getAddresses', params }, world.tools)
    await new Promise((resolve) => setTimeout(resolve, 20))
    close()
    expect(await Promise.all([first, second])).toEqual([refused(-32000), refused(-32000)])
    expect(world.declines).toHaveLength(1)

    const left = worldOf()
    const pending = handle(ORIGIN, { method: 'getAddresses', params }, left.tools)
    await new Promise((resolve) => setTimeout(resolve, 20))
    left.abandon.abort()
    close()
    await pending
    expect(left.declines).toEqual([])
  })

  it('answers the rejection and gives nothing when the page stopped waiting during the question', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ ask: (codes, groups, w) => { allowAll(codes, groups, w); w.abandon.abort() } })
    expect(await handle(ORIGIN, { method: 'getAddresses', params: { purposes: ['payment'] } }, world.tools)).toEqual(refused(-32000))
    expect(world.calls).toEqual([])
  })

  it('refuses to answer addresses the wallet\'s own getAddresses did not give, so a stale or aliased principal answers nothing', async () => {
    const { handle } = handlerOf({ site: { given: async () => ({ ...GIVEN, addresses: [{ ...(GIVEN.addresses[0] as GivenBitcoin['addresses'][number]), address: STRANGER }] }), network: async () => 'mainnet' } })
    const world = worldOf()
    expect(await handle(ORIGIN, { method: 'getAddresses', params: { purposes: ['payment'] } }, world.tools)).toEqual(refused(-32000))
  })

  it('lets a second request from the same tab join the connect that is open, and asks once', async () => {
    const { handle } = handlerOf()
    let release: () => void = () => {}
    const world = worldOf({ ask: async (codes, groups, w) => { await new Promise<void>((resolve) => { release = resolve }); allowAll(codes, groups, w) } })
    const first = handle(ORIGIN, { method: 'getAddresses', params: { purposes: ['payment'] } }, world.tools)
    const second = handle(ORIGIN, { method: 'wallet_connect' }, world.tools)
    await new Promise((resolve) => setTimeout(resolve, 10))
    release()
    expect(await Promise.all([first, second])).toEqual([expect.objectContaining({ ok: true }), expect.objectContaining({ ok: true })])
    expect(world.asks).toHaveLength(1)
  })

  it('does not let a page that replaced the one before join the connect the first left open', async () => {
    const { handle } = handlerOf()
    // An asker that never settles, as a provider that ignores the end of its call: only a join keyed by the document can keep the next page from waiting on it.
    const before = worldOf({ document: 'one', ask: async () => await new Promise<void>(() => {}) })
    void handle(ORIGIN, { method: 'wallet_connect' }, before.tools)
    await new Promise((resolve) => setTimeout(resolve, 10))
    const after = worldOf({ document: 'two' })
    expect(await handle(ORIGIN, { method: 'wallet_connect' }, after.tools)).toEqual(expect.objectContaining({ ok: true }))
    expect(after.asks).toHaveLength(1)
  })
})

describe('the balance', () => {
  it('sums the payment address\'s coins by confirmation, from the read profile, and reads no other address', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    expect(await handle(ORIGIN, { method: 'getBalance' }, world.tools)).toEqual(ok({ confirmed: '70000', unconfirmed: '7000', total: '77000' }))
    expect(world.calls.filter((call) => call.fn === 'getUTXOs')).toEqual([{ code: 'BTC_NET_0_1_READONLY', fn: 'getUTXOs', args: [PAYMENT] }])
    expect(world.asks).toEqual([])
  })

  it('answers -32002 when the read row was taken back', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: [row('BTC_0_1', 'addresses')] })
    expect(await handle(ORIGIN, { method: 'getBalance' }, world.tools)).toEqual(refused(-32002))
  })

  it('leaves no mark for an origin that held nothing, so a page with no grant cannot make the wallet write state', async () => {
    const { handle, gone } = handlerOf()
    const world = worldOf()
    expect(await handle(ORIGIN, { method: 'wallet_disconnect' }, world.tools)).toEqual(ok(null))
    expect(gone).toEqual([])
  })
})

describe('signMessage', () => {
  it('asks to sign once, signs for the payment address and answers the signature, hash, address and protocol', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    const reply = await handle(ORIGIN, { method: 'signMessage', params: { address: PAYMENT.toUpperCase(), message: 'Sign in' } }, world.tools)
    expect(reply).toMatchObject({ ok: true, result: { signature: 'c2lnbmVk', address: PAYMENT, protocol: 'BIP322' } })
    expect((reply as { result: { messageHash: string } }).result.messageHash).toMatch(/^[0-9a-f]{64}$/)
    expect(world.asks).toEqual([{ codes: ['BTC_0_1'], groups: ['sign'], noted: [] }])
    expect(world.calls.at(-1)).toEqual({ code: 'BTC_0_1', fn: 'signMessage', args: ['Sign in'] })
  })

  it('refuses an address the site was not given before any question, and the ordinals address, which this wallet does not sign messages for', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    expect(await handle(ORIGIN, { method: 'signMessage', params: { address: STRANGER, message: 'x' } }, world.tools)).toEqual(refused(-32002))
    expect(await handle(ORIGIN, { method: 'signMessage', params: { address: ORDINALS, message: 'x' } }, world.tools)).toEqual(refused(-32001))
    expect(await handle(ORIGIN, { method: 'signMessage', params: { address: PAYMENT, message: 'x', protocol: 'ECDSA' } }, world.tools)).toEqual(refused(-32602))
    expect(world.asks).toEqual([])
  })

  it('answers the rejection when the person declines the sign row', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED, ask: () => {} })
    expect(await handle(ORIGIN, { method: 'signMessage', params: { address: PAYMENT, message: 'x' } }, world.tools)).toEqual(refused(-32000))
    expect(world.calls.some((call) => call.fn === 'signMessage')).toBe(false)
  })
})

describe('signPsbt', () => {
  it('signs the input the page named and no other input of the person\'s that lists the person\'s key', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    const psbt = psbtOf([spend(), hidden()])
    const reply = await handle(ORIGIN, { method: 'signPsbt', params: { psbt, signInputs: { [PAYMENT]: [0] } } }, world.tools)
    expect(reply).toMatchObject({ ok: true })
    const answered = (reply as { result: { psbt: string, txid?: string } }).result
    expect(signedInputsOf(answered.psbt)).toEqual([0])
    expect(answered.txid).toBeUndefined()
    // The page's own key origin of the input it did not sign comes back to it.
    const back = readPsbt(base64.decode(answered.psbt))?.getInput(1).bip32Derivation
    expect(back).toEqual(readPsbt(base64.decode(psbt))?.getInput(1).bip32Derivation)
    expect(world.asks).toEqual([{ codes: ['BTC_0_1'], groups: ['sign'], noted: [] }])
    expect(world.calls.filter((call) => call.fn === 'broadcastTransaction')).toEqual([])
  })

  it('signs the inputs that pay to a given address when the page named none, and writes the key origin a page did not list', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    const psbt = psbtOf([{ script: ownScript(BIP84(0), 'p2wpkh'), amount: 100_000n, proof: true }])
    const reply = await handle(ORIGIN, { method: 'signPsbt', params: { psbt } }, world.tools)
    expect(signedInputsOf((reply as { result: { psbt: string } }).result.psbt)).toEqual([0])
  })

  it('refuses an input named under an address the site was not given, one whose coin is another address\'s and the ordinals address, before any question', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    const psbt = psbtOf([spend(), hidden()])
    expect(await handle(ORIGIN, { method: 'signPsbt', params: { psbt, signInputs: { [STRANGER]: [1] } } }, world.tools)).toEqual(refused(-32002))
    expect(await handle(ORIGIN, { method: 'signPsbt', params: { psbt, signInputs: { [PAYMENT]: [1] } } }, world.tools)).toEqual(refused(-32002))
    const ordinals = psbtOf([{ script: ownScript(BIP86(0), 'p2tr'), amount: 10_000n, proof: true, path: BIP86(0), kind: 'p2tr', fingerprint: MASTER_FINGERPRINT }])
    expect(await handle(ORIGIN, { method: 'signPsbt', params: { psbt: ordinals, signInputs: { [ORDINALS]: [0] } } }, world.tools)).toEqual(refused(-32001))
    expect(world.asks).toEqual([])
    // Only the wallet's own read of the addresses it gave: no signature was asked for.
    expect(new Set(world.calls.map((call) => call.fn))).toEqual(new Set(['getAddresses']))
  })

  it('refuses an input to sign that names a hash type the wallet never signs, in words of its own, before any question or sheet', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    for (const type of [SigHash.NONE, SigHash.SINGLE_ANYONECANPAY]) {
      const psbt = psbtOf([spend({ sighashType: type })])
      for (const params of [{ psbt, signInputs: { [PAYMENT]: [0] } }, { psbt }, { psbt, broadcast: true }]) {
        const reply = await handle(ORIGIN, { method: 'signPsbt', params }, world.tools)
        expect(reply, JSON.stringify(params)).toMatchObject({ ok: false, code: -32001, message: expect.stringContaining('hash type') as unknown as string })
      }
    }
    expect(world.asks).toEqual([])
    expect(world.calls.some((call) => call.fn === 'signTransaction')).toBe(false)
  })

  it('signs the input the page named when only an input it did not name asks for another hash type', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    const psbt = psbtOf([spend(), { ...hidden(), sighashType: SigHash.SINGLE_ANYONECANPAY }])
    const reply = await handle(ORIGIN, { method: 'signPsbt', params: { psbt, signInputs: { [PAYMENT]: [0] } } }, world.tools)
    expect(reply).toMatchObject({ ok: true })
    expect(signedInputsOf((reply as { result: { psbt: string } }).result.psbt)).toEqual([0])
  })

  it('refuses bytes that are not a PSBT and text that is not base64 before any question', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    expect(await handle(ORIGIN, { method: 'signPsbt', params: { psbt: base64.encode(new Uint8Array([1, 2, 3, 4])) } }, world.tools)).toEqual(refused(-32602))
    expect(await handle(ORIGIN, { method: 'signPsbt', params: { psbt: 'not base64!' } }, world.tools)).toEqual(refused(-32602))
    expect(world.asks).toEqual([])
  })

  it('asks for the sign and the broadcast rows in one question, signs, then broadcasts the finished transaction once and answers its id', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    const reply = await handle(ORIGIN, { method: 'signPsbt', params: { psbt: psbtOf([spend()]), signInputs: { [PAYMENT]: [0] }, broadcast: true } }, world.tools)
    expect(reply).toMatchObject({ ok: true, result: { txid: TXID } })
    expect(world.asks).toEqual([{ codes: ['BTC_0_1', 'BTC_NET_0_1'], groups: ['sign', 'broadcast'], noted: [] }])
    const sent = world.calls.filter((call) => call.fn === 'broadcastTransaction')
    expect(sent).toHaveLength(1)
    expect(sent[0]?.code).toBe('BTC_NET_0_1')
    expect(sent[0]?.args[0]).toBeInstanceOf(Uint8Array)
  })

  it('refuses a broadcast of a PSBT with an input the wallet does not sign that is not finished, before any question', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    const psbt = psbtOf([spend(), hidden()])
    expect(await handle(ORIGIN, { method: 'signPsbt', params: { psbt, signInputs: { [PAYMENT]: [0] }, broadcast: true } }, world.tools)).toEqual(refused(-32602))
    expect(world.asks).toEqual([])
  })

  it('sends nothing once the page has left or stopped waiting while the sheet was open', async () => {
    const { handle } = handlerOf()
    let left = false
    const world = worldOf({ held: CONNECTED, stillOn: () => !left, call: (code, fn, args) => { if (fn === 'signTransaction') { left = true; return signed(args[0] as Uint8Array) } return undefined } })
    const reply = await handle(ORIGIN, { method: 'signPsbt', params: { psbt: psbtOf([spend()]), broadcast: true } }, world.tools)
    expect(reply).toEqual(refused(-32000))
    expect(world.calls.some((call) => call.fn === 'broadcastTransaction')).toBe(false)

    const gone = worldOf({ held: CONNECTED, call: (code, fn, args, w) => { if (fn === 'signTransaction') { w.abandon.abort(); return signed(args[0] as Uint8Array) } return undefined } })
    expect(await handle(ORIGIN, { method: 'signPsbt', params: { psbt: psbtOf([spend()]), broadcast: true } }, gone.tools)).toEqual(refused(-32000))
    expect(gone.calls.some((call) => call.fn === 'broadcastTransaction')).toBe(false)
  })

  it('answers the rejection when the person rejects the sheet', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED, call: (code, fn) => { if (fn === 'signTransaction') throw fail('denied', 'rejected'); return undefined } })
    expect(await handle(ORIGIN, { method: 'signPsbt', params: { psbt: psbtOf([spend()]) } }, world.tools)).toEqual(refused(-32000))
  })
})

describe('sendTransfer', () => {
  it('builds from the confirmed coins of the payment address at the normal rate, signs and broadcasts, and answers the id', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    const reply = await handle(ORIGIN, { method: 'sendTransfer', params: { recipients: [{ address: STRANGER, amount: 40_000 }] } }, world.tools)
    expect(reply).toEqual(ok({ txid: TXID }))
    expect(world.asks).toEqual([{ codes: ['BTC_0_1', 'BTC_NET_0_1'], groups: ['sign', 'broadcast'], noted: [] }])
    const built = world.calls.find((call) => call.fn === 'buildTransaction')
    expect(built).toEqual({ code: 'BTC_0_1', fn: 'buildTransaction', args: [
      [{ address: STRANGER, amountSats: 40_000 }], 5,
      [{ txid: COINS[0]?.txid, index: 0, sats: 50_000, address: PAYMENT }, { txid: COINS[2]?.txid, index: 0, sats: 20_000, address: PAYMENT }]
    ] })
    expect(world.calls.map((call) => call.fn)).toEqual(['getAddresses', 'getUTXOs', 'estimateFees', 'buildTransaction', 'signTransaction', 'broadcastTransaction'])
  })

  it('answers -32602 when the wallet holds no confirmed coin or the payment cannot be built, and sends nothing', async () => {
    const { handle } = handlerOf()
    const empty = worldOf({ held: CONNECTED, call: (code, fn) => (fn === 'getUTXOs' ? [] : undefined) })
    expect(await handle(ORIGIN, { method: 'sendTransfer', params: { recipients: [{ address: STRANGER, amount: 1000 }] } }, empty.tools)).toEqual(refused(-32602))
    const poor = worldOf({ held: CONNECTED, call: (code, fn) => { if (fn === 'buildTransaction') throw fail('invalid', 'insufficient'); return undefined } })
    expect(await handle(ORIGIN, { method: 'sendTransfer', params: { recipients: [{ address: STRANGER, amount: 900_000 }] } }, poor.tools)).toEqual(refused(-32602))
    expect(poor.calls.some((call) => call.fn === 'signTransaction' || call.fn === 'broadcastTransaction')).toBe(false)
  })
})

describe('taking the connection back', () => {
  it('revokes every row the shim asked for, and marks the groups so a Level 4 site does not connect itself again', async () => {
    const { handle, gone } = handlerOf()
    const world = worldOf({ held: [...CONNECTED, row('BTC_0_1', 'sign'), row('BTC_NET_0_1', 'broadcast')] })
    expect(await handle(ORIGIN, { method: 'wallet_disconnect' }, world.tools)).toEqual(ok(null))
    expect(world.revoked).toEqual(['BTC_0_1/addresses', 'BTC_NET_0_1_READONLY/read', 'BTC_0_1/sign', 'BTC_NET_0_1/broadcast'])
    expect(world.held.size).toBe(0)
    expect(gone).toEqual([ORIGIN])
    expect(await handle(ORIGIN, { method: 'getBalance' }, world.tools)).toEqual(refused(-32002))
  })
})
