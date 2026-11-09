import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { providerCrashed, unreadableAnswer } from '../../standards/standard-router.js'
import type { CompatReply } from '../../../broker/transport/compat-validation.js'
import type { CompatTools } from '../../../broker/transport/control-ctx.js'
import { createEthereumCompat, createEthereumEvents } from '../compat-ethereum.js'
import { createCompatEvents } from '../compat-events.js'
import type { EthereumCompatDeps } from '../compat-ethereum.js'
import type { WalletUnavailable } from '../wallet-notice.js'
import { LOG_RANGE_LARGE_WORDS, LOG_RANGE_SLOW_WORDS } from '../../standards/page-words.js'

const ORIGIN = 'https://dapp.example'
const MINE = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const OTHER = '0x1111111111111111111111111111111111111111'
const GROUPS: Record<string, readonly string[]> = { ETH_0_1: ['addresses', 'sign'], ETH_NET_0_1_READONLY: ['read'], ETH_NET_0_1: ['read', 'broadcast'] }
const SIGNATURE = new Uint8Array(65).fill(0xab)
const RAW = new Uint8Array([2, 1, 2, 3])
const HASH = `0x${'cd'.repeat(32)}`

interface World {
  readonly held: Set<string>
  readonly asks: Array<{ codes: readonly string[], groups: readonly string[] }>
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
  /** What the person answers; the default allows every row asked. */
  readonly ask?: (codes: readonly string[], groups: readonly string[], world: World) => Promise<void> | void
  readonly call?: (code: string, fn: string, args: readonly unknown[], world: World) => Promise<unknown> | unknown
  readonly held?: readonly string[]
  /** Another question of the frame is open, so the notice cannot take its place. */
  readonly questionOpen?: boolean
  /** Whether the tab is still on the origin; the page left when this answers false. */
  readonly stillOn?: () => boolean
  /** The visit was already declined (a Not now earlier, on this or another code). */
  readonly declined?: boolean
}

const row = (code: string, group: string): string => `${code}/${group}`
const CONNECTED = [row('ETH_0_1', 'addresses'), row('ETH_NET_0_1_READONLY', 'read')]

function allowAll (codes: readonly string[], groups: readonly string[], world: World): void {
  for (const code of codes) for (const group of groups) if (GROUPS[code]?.includes(group) === true) world.held.add(row(code, group))
}

function worldOf (options: WorldOptions = {}): World {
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
    caller: { window: () => undefined, stillOn: options.stillOn ?? (() => true), id: options.tab ?? 'tab' },
    holds: (code, group) => held.has(row(code, group)),
    payGrant: async () => await Promise.reject(new Error('window.ethereum asks for no payment')),
    ask: async (codes, groups) => {
      world.asks.push({ codes, groups })
      await (options.ask ?? allowAll)(codes, groups, world)
    },
    call: async (code, fn, args) => {
      world.calls.push({ code, fn, args })
      if (options.call !== undefined) return await options.call(code, fn, args, world)
      if (fn === 'getAddresses') return [MINE]
      if (fn === 'signMessage' || fn === 'signTypedData') return SIGNATURE
      if (fn === 'signTransaction') return RAW
      if (fn === 'sendRawTransaction') return HASH
      return null
    },
    holdQuestion: () => { if (options.questionOpen === true) throw fail('limit', 'a question is already open for this page'); world.holds += 1; return () => { world.holds -= 1 } },
    revoke: (code, group) => { world.revoked.push(row(code, group)); return held.delete(row(code, group)) }
  }
  return world
}

function handlerOf (overrides: Partial<EthereumCompatDeps> = {}) {
  const noticed: Array<{ reason: WalletUnavailable, origin: string }> = []
  const gone: string[] = []
  const deps: EthereumCompatDeps = {
    provided: () => true,
    whyUnavailable: () => 'no-account',
    notice: async (reason, origin) => { noticed.push({ reason, origin }) },
    disconnected: (origin) => { gone.push(origin) },
    ...overrides
  }
  return { handle: createEthereumCompat(deps), noticed, gone }
}

const ok = (result: unknown): CompatReply => ({ ok: true, result })
const refused = (code: number): CompatReply => ({ ok: false, code, message: expect.any(String) as unknown as string })

describe('what answers without a connection', () => {
  it('gives the chain and the network version to a page that was never connected, with no question and no call', async () => {
    const { handle } = handlerOf()
    const world = worldOf()
    expect(await handle(ORIGIN, { method: 'eth_chainId' }, world.tools)).toEqual(ok('0x1'))
    expect(await handle(ORIGIN, { method: 'net_version' }, world.tools)).toEqual(ok('1'))
    expect(world.asks).toEqual([])
    expect(world.calls).toEqual([])
  })

  it('answers eth_accounts and wallet_getPermissions with nothing, and never starts a connect', async () => {
    const { handle, noticed } = handlerOf()
    const world = worldOf()
    expect(await handle(ORIGIN, { method: 'eth_accounts' }, world.tools)).toEqual(ok([]))
    expect(await handle(ORIGIN, { method: 'wallet_getPermissions' }, world.tools)).toEqual(ok([]))
    expect(world.asks).toEqual([])
    expect(world.calls).toEqual([])
    expect(noticed).toEqual([])
  })

  it('answers eth_accounts with the address the origin was given once it is connected', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    expect(await handle(ORIGIN, { method: 'eth_accounts' }, world.tools)).toEqual(ok([MINE]))
    expect(world.calls).toEqual([{ code: 'ETH_0_1', fn: 'getAddresses', args: [] }])
    const permissions = await handle(ORIGIN, { method: 'wallet_getPermissions' }, world.tools)
    expect(permissions).toEqual(ok([{ invoker: ORIGIN, parentCapability: 'eth_accounts', caveats: [{ type: 'restrictReturnedAccounts', value: [MINE] }] }]))
  })

  it('answers eth_accounts with nothing when the grant was taken away under the call', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED, call: () => { throw fail('revoked', 'gone') } })
    expect(await handle(ORIGIN, { method: 'eth_accounts' }, world.tools)).toEqual(ok([]))
  })
})

describe('refusals of the mapping', () => {
  it('names the methods it will not serve with 4200, an unknown method with -32601, and a chain it has not with 4902', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    for (const method of ['eth_sign', 'eth_signTransaction', 'wallet_addEthereumChain', 'wallet_watchAsset', 'eth_subscribe']) {
      expect(await handle(ORIGIN, { method, params: [] }, world.tools), method).toMatchObject({ ok: false, code: 4200 })
    }
    expect(await handle(ORIGIN, { method: 'eth_getBlockByHash', params: [HASH, false] }, world.tools)).toMatchObject({ ok: false, code: -32601 })
    expect(await handle(ORIGIN, { method: 'wallet_switchEthereumChain', params: [{ chainId: '0xaa36a7' }] }, world.tools)).toMatchObject({ ok: false, code: 4902 })
    expect(await handle(ORIGIN, { method: 'wallet_switchEthereumChain', params: [{ chainId: '0x1' }] }, world.tools)).toEqual(ok(null))
    expect(world.asks).toEqual([])
    expect(world.calls).toEqual([])
  })
})

describe('connecting', () => {
  it('asks once, for the addresses and the network reads, and answers the address', async () => {
    const { handle } = handlerOf()
    const world = worldOf()
    expect(await handle(ORIGIN, { method: 'eth_requestAccounts' }, world.tools)).toEqual(ok([MINE]))
    expect(world.asks).toEqual([{ codes: ['ETH_0_1', 'ETH_NET_0_1_READONLY'], groups: ['addresses', 'read'] }])
    expect(world.held.has(row('ETH_NET_0_1', 'broadcast'))).toBe(false)
  })

  it('answers wallet_requestPermissions in its own form', async () => {
    const { handle } = handlerOf()
    const world = worldOf()
    const answer = await handle(ORIGIN, { method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] }, world.tools)
    expect(answer).toEqual(ok([{ invoker: ORIGIN, parentCapability: 'eth_accounts', caveats: [{ type: 'restrictReturnedAccounts', value: [MINE] }] }]))
  })

  it('does not ask again once connected', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    expect(await handle(ORIGIN, { method: 'eth_requestAccounts' }, world.tools)).toEqual(ok([MINE]))
    expect(world.asks).toEqual([])
  })

  it('answers 4001 when the person declines, and when only part was allowed', async () => {
    const { handle } = handlerOf()
    const declined = worldOf({ ask: () => {} })
    expect(await handle(ORIGIN, { method: 'eth_requestAccounts' }, declined.tools)).toEqual(refused(4001))
    const partial = worldOf({ ask: (_codes, _groups, world) => { world.held.add(row('ETH_NET_0_1_READONLY', 'read')) } })
    expect(await handle(ORIGIN, { method: 'eth_requestAccounts' }, partial.tools)).toEqual(refused(4001))
    const denied = worldOf({ ask: () => { throw fail('denied', 'no') } })
    expect(await handle(ORIGIN, { method: 'eth_requestAccounts' }, denied.tools)).toEqual(refused(4001))
  })

  it('answers 4001 when the page stopped waiting, so no address is given to a call nobody reads', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ ask: (codes, groups, w) => { allowAll(codes, groups, w); w.abandon.abort() } })
    expect(await handle(ORIGIN, { method: 'eth_requestAccounts' }, world.tools)).toEqual(refused(4001))
    expect(world.calls).toEqual([])
  })

  it('lets a second request from the same tab join the connect that is open, and asks once', async () => {
    const { handle } = handlerOf()
    let release: () => void = () => {}
    const world = worldOf({ ask: async (codes, groups, w) => { await new Promise<void>((resolve) => { release = resolve }); allowAll(codes, groups, w) } })
    const first = handle(ORIGIN, { method: 'eth_requestAccounts' }, world.tools)
    const second = handle(ORIGIN, { method: 'eth_requestAccounts' }, world.tools)
    await new Promise((resolve) => setTimeout(resolve, 10))
    release()
    expect(await Promise.all([first, second])).toEqual([ok([MINE]), ok([MINE])])
    expect(world.asks).toHaveLength(1)
  })

  it('does not join the connect of another origin or another tab', async () => {
    const { handle } = handlerOf()
    const releases: Array<() => void> = []
    const hold = async (codes: readonly string[], groups: readonly string[], w: World): Promise<void> => {
      await new Promise<void>((resolve) => releases.push(resolve))
      allowAll(codes, groups, w)
    }
    const tab = worldOf({ tab: 'one', ask: hold })
    const other = worldOf({ tab: 'two', ask: hold })
    const first = handle(ORIGIN, { method: 'eth_requestAccounts' }, tab.tools)
    const second = handle(ORIGIN, { method: 'eth_requestAccounts' }, other.tools)
    const third = handle('https://other.example', { method: 'eth_requestAccounts' }, tab.tools)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(releases).toHaveLength(3)
    releases.forEach((release) => { release() })
    await Promise.all([first, second, third])
  })

  it('starts a new connect after the first ended', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ ask: () => {} })
    await handle(ORIGIN, { method: 'eth_requestAccounts' }, world.tools)
    await handle(ORIGIN, { method: 'eth_requestAccounts' }, world.tools)
    expect(world.asks).toHaveLength(2)
  })
})

describe('a window with no Account', () => {
  it.each(['private', 'needs-keyring', 'no-account'] as const)('shows the %s notice, asks nothing, and declines only once the notice is closed', async (reason) => {
    let close: () => void = () => {}
    const { handle, noticed } = handlerOf({
      provided: () => false,
      whyUnavailable: () => reason,
      notice: async (why, origin) => { noticed.push({ reason: why, origin }); await new Promise<void>((resolve) => { close = resolve }) }
    })
    const world = worldOf()
    let answered = false
    const pending = handle(ORIGIN, { method: 'eth_requestAccounts' }, world.tools).then((reply) => { answered = true; return reply })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(noticed).toEqual([{ reason, origin: ORIGIN }])
    expect(answered).toBe(false)
    close()
    expect(await pending).toEqual(refused(4001))
    expect(world.asks).toEqual([])
    expect(world.calls).toEqual([])
  })

  it('holds the frame\'s question place while the notice is open, and gives it back when it closes', async () => {
    let close: () => void = () => {}
    const { handle } = handlerOf({ provided: () => false, notice: async () => { await new Promise<void>((resolve) => { close = resolve }) } })
    const world = worldOf()
    const pending = handle(ORIGIN, { method: 'eth_requestAccounts' }, world.tools)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(world.holds).toBe(1)
    close()
    await pending
    expect(world.holds).toBe(0)
  })

  it('answers -32005 with no notice while another question of the frame is open, as a window with an Account does', async () => {
    const { handle, noticed } = handlerOf({ provided: () => false })
    const world = worldOf({ questionOpen: true })
    expect(await handle(ORIGIN, { method: 'eth_requestAccounts' }, world.tools)).toEqual(refused(-32005))
    expect(noticed).toEqual([])
  })

  it('hands the notice the signal that ends it with the page and with the question\'s clock', async () => {
    let seen: AbortSignal | undefined
    const { handle } = handlerOf({ provided: () => false, notice: async (_reason, _origin, _caller, signal) => { seen = signal } })
    const world = worldOf()
    await handle(ORIGIN, { method: 'eth_requestAccounts' }, world.tools)
    expect(seen).toBe(world.tools.noticeSignal())
  })

  it('leaves the marks of a declined question when the notice is closed: the repeat is answered 4001 at once, with no notice', async () => {
    const { handle, noticed } = handlerOf({ provided: () => false, whyUnavailable: () => 'private' })
    const world = worldOf()
    expect(await handle(ORIGIN, { method: 'eth_requestAccounts' }, world.tools)).toEqual(refused(4001))
    expect(noticed).toHaveLength(1)
    expect(world.declines).toEqual([{ codes: ['ETH_0_1', 'ETH_NET_0_1_READONLY'], groups: ['addresses', 'read'] }])
    expect(await handle(ORIGIN, { method: 'eth_requestAccounts' }, world.tools)).toEqual(refused(4001))
    expect(await handle(ORIGIN, { method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] }, world.tools)).toEqual(refused(4001))
    expect(noticed).toHaveLength(1)
    expect(world.declines).toHaveLength(1)
    expect(world.holds).toBe(0)
  })

  it('answers 4001 at once, with no notice and no place taken, in a visit the person already declined', async () => {
    const { handle, noticed } = handlerOf({ provided: () => false })
    const world = worldOf({ declined: true, questionOpen: true })
    expect(await handle(ORIGIN, { method: 'eth_requestAccounts' }, world.tools)).toEqual(refused(4001))
    expect(noticed).toEqual([])
    expect(world.declines).toEqual([])
  })

  it('ends a notice left open with the question\'s clock and answers 4001, never an internal error', async () => {
    const { handle } = handlerOf({
      provided: () => false,
      notice: async (_reason, _origin, _caller, signal) => { await new Promise<void>((resolve) => { signal.addEventListener('abort', () => { resolve() }, { once: true }) }) }
    })
    const world = worldOf()
    let answered: CompatReply | undefined
    const pending = handle(ORIGIN, { method: 'eth_requestAccounts' }, world.tools).then((reply) => { answered = reply })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(answered).toBeUndefined()
    expect(world.holds).toBe(1)
    world.noticeEnds.abort()
    await pending
    expect(answered).toEqual(refused(4001))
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
    const first = handle(ORIGIN, { method: 'eth_requestAccounts' }, world.tools)
    await new Promise((resolve) => setTimeout(resolve, 20))
    world.noticeEnds.abort()
    expect(await first).toEqual(refused(4001))
    expect(world.declines).toEqual([])
    // Each call to the real `noticeSignal` is a new clock; the world's own is one signal, already cut.
    const clock = new AbortController()
    const again: CompatTools = { ...world.tools, noticeSignal: () => AbortSignal.any([world.abandon.signal, clock.signal]) }
    let answered: CompatReply | undefined
    const second = handle(ORIGIN, { method: 'eth_requestAccounts' }, again).then((reply) => { answered = reply })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(shown).toBe(2)
    expect(answered).toBeUndefined()
    clock.abort()
    await second
    expect(answered).toEqual(refused(4001))
    expect(world.declines).toEqual([])
  })

  it('records one decline for the requests that joined the open notice, and none when the page stopped waiting', async () => {
    let close: () => void = () => {}
    const { handle } = handlerOf({ provided: () => false, notice: async () => { await new Promise<void>((resolve) => { close = resolve }) } })
    const world = worldOf()
    const first = handle(ORIGIN, { method: 'eth_requestAccounts' }, world.tools)
    const second = handle(ORIGIN, { method: 'eth_requestAccounts' }, world.tools)
    await new Promise((resolve) => setTimeout(resolve, 20))
    close()
    expect(await Promise.all([first, second])).toEqual([refused(4001), refused(4001)])
    expect(world.declines).toHaveLength(1)

    const left = worldOf()
    const pending = handle(ORIGIN, { method: 'eth_requestAccounts' }, left.tools)
    await new Promise((resolve) => setTimeout(resolve, 20))
    left.abandon.abort()
    close()
    await pending
    expect(left.declines).toEqual([])
  })

  it('answers eth_accounts and signatures the same way as a window with an Account that is not connected: 4100 for a signature, never a notice', async () => {
    const { handle, noticed } = handlerOf({ provided: () => false })
    const world = worldOf()
    expect(await handle(ORIGIN, { method: 'eth_accounts' }, world.tools)).toEqual(ok([]))
    expect(await handle(ORIGIN, { method: 'personal_sign', params: ['0x01', MINE] }, world.tools)).toEqual(refused(4100))
    expect(noticed).toEqual([])
  })
})

describe('signing', () => {
  it('refuses a signature to a page that is not connected, with 4100 and no question', async () => {
    const { handle } = handlerOf()
    const world = worldOf()
    expect(await handle(ORIGIN, { method: 'personal_sign', params: ['0x01', MINE] }, world.tools)).toEqual(refused(4100))
    expect(world.asks).toEqual([])
    expect(world.calls).toEqual([])
  })

  it('refuses an address the origin was not given, such as the main address of a site with a separate one, before any question or call', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED, call: (_code, fn) => fn === 'getAddresses' ? [MINE] : SIGNATURE })
    const sign = await handle(ORIGIN, { method: 'personal_sign', params: ['0x01', OTHER] }, world.tools)
    const typed = await handle(ORIGIN, { method: 'eth_signTypedData_v4', params: [OTHER, '{}'] }, world.tools)
    const send = await handle(ORIGIN, { method: 'eth_sendTransaction', params: [{ from: OTHER, to: OTHER, value: '0x1' }] }, world.tools)
    expect([sign, typed, send]).toEqual([refused(4100), refused(4100), refused(4100)])
    expect(world.asks).toEqual([])
    expect(world.calls.map((call) => call.fn)).toEqual(['getAddresses', 'getAddresses', 'getAddresses'])
  })

  it('signs a message after asking for the sign row, comparing the address without case, and answers the signature as hex', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    const answer = await handle(ORIGIN, { method: 'personal_sign', params: ['0x68656c6c6f', MINE.toLowerCase()] }, world.tools)
    expect(answer).toEqual(ok(`0x${'ab'.repeat(65)}`))
    expect(world.asks).toEqual([{ codes: ['ETH_0_1'], groups: ['sign'] }])
    const signing = world.calls.find((call) => call.fn === 'signMessage')
    expect(signing?.code).toBe('ETH_0_1')
    expect(signing?.args).toEqual([new Uint8Array([0x68, 0x65, 0x6c, 0x6c, 0x6f])])
  })

  it('does not ask again for a sign row already held', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: [...CONNECTED, row('ETH_0_1', 'sign')] })
    await handle(ORIGIN, { method: 'personal_sign', params: ['0x01', MINE] }, world.tools)
    expect(world.asks).toEqual([])
  })

  it('signs typed data, passing the text as the code takes it', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    const typed = JSON.stringify({ types: {}, primaryType: 'Mail', domain: {}, message: {} })
    expect(await handle(ORIGIN, { method: 'eth_signTypedData_v4', params: [MINE, typed] }, world.tools)).toEqual(ok(`0x${'ab'.repeat(65)}`))
    expect(world.calls.find((call) => call.fn === 'signTypedData')?.args).toEqual([typed])
  })

  it('answers 4001 with no call when the sign row is declined, or when the page stopped waiting during the question', async () => {
    const { handle } = handlerOf()
    const declined = worldOf({ held: CONNECTED, ask: () => {} })
    expect(await handle(ORIGIN, { method: 'personal_sign', params: ['0x01', MINE] }, declined.tools)).toEqual(refused(4001))
    expect(declined.calls.some((call) => call.fn === 'signMessage')).toBe(false)
    const left = worldOf({ held: CONNECTED, ask: (codes, groups, w) => { allowAll(codes, groups, w); w.abandon.abort() } })
    expect(await handle(ORIGIN, { method: 'personal_sign', params: ['0x01', MINE] }, left.tools)).toEqual(refused(4001))
    expect(left.calls.some((call) => call.fn === 'signMessage')).toBe(false)
  })

  it('answers 4001 when the person rejects the confirm sheet', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: [...CONNECTED, row('ETH_0_1', 'sign')], call: (_code, fn) => { if (fn === 'getAddresses') return [MINE]; throw fail('denied', 'rejected') } })
    expect(await handle(ORIGIN, { method: 'personal_sign', params: ['0x01', MINE] }, world.tools)).toEqual(refused(4001))
  })
})

describe('sending a transaction', () => {
  const transaction = { to: OTHER, value: '0xde0b6b3a7640000', gas: '0x5208' }

  it('asks for the sign and broadcast rows in one question, signs as the address the origin holds, and sends the signed bytes once', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    expect(await handle(ORIGIN, { method: 'eth_sendTransaction', params: [transaction] }, world.tools)).toEqual(ok(HASH))
    expect(world.asks).toEqual([{ codes: ['ETH_0_1', 'ETH_NET_0_1'], groups: ['sign', 'broadcast'] }])
    const signing = world.calls.find((call) => call.fn === 'signTransaction')
    expect(signing?.args).toEqual([{ to: OTHER, value: '0xde0b6b3a7640000', gas: 0x5208, from: MINE }])
    const sends = world.calls.filter((call) => call.fn === 'sendRawTransaction')
    expect(sends).toEqual([{ code: 'ETH_NET_0_1', fn: 'sendRawTransaction', args: [RAW] }])
  })

  it('asks only for the row it lacks', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: [...CONNECTED, row('ETH_0_1', 'sign')] })
    await handle(ORIGIN, { method: 'eth_sendTransaction', params: [transaction] }, world.tools)
    expect(world.asks).toEqual([{ codes: ['ETH_NET_0_1'], groups: ['broadcast'] }])
  })

  it('refuses a from that names another address, and never sends it', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED })
    expect(await handle(ORIGIN, { method: 'eth_sendTransaction', params: [{ ...transaction, from: OTHER }] }, world.tools)).toEqual(refused(4100))
    expect(world.calls.some((call) => call.fn === 'sendRawTransaction')).toBe(false)
  })

  it('does not send when the page stopped waiting while the sheet was open', async () => {
    const { handle } = handlerOf()
    const world = worldOf({
      held: CONNECTED,
      call: (_code, fn, _args, w) => {
        if (fn === 'getAddresses') return [MINE]
        if (fn === 'signTransaction') { w.abandon.abort(); return RAW }
        return HASH
      }
    })
    expect(await handle(ORIGIN, { method: 'eth_sendTransaction', params: [transaction] }, world.tools)).toEqual(refused(4001))
    expect(world.calls.some((call) => call.fn === 'sendRawTransaction')).toBe(false)
  })

  it('does not send when the tab left the origin while the sheet was open', async () => {
    const { handle } = handlerOf()
    let present = true
    const world = worldOf({
      held: CONNECTED,
      stillOn: () => present,
      call: (_code, fn) => {
        if (fn === 'getAddresses') return [MINE]
        if (fn === 'signTransaction') { present = false; return RAW }
        return HASH
      }
    })
    expect(await handle(ORIGIN, { method: 'eth_sendTransaction', params: [transaction] }, world.tools)).toEqual(refused(4001))
    expect(world.calls.some((call) => call.fn === 'sendRawTransaction')).toBe(false)
  })

  it('does not send when the sheet is rejected, and answers 4001', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED, call: (_code, fn) => { if (fn === 'getAddresses') return [MINE]; throw fail('closed', 'closed') } })
    expect(await handle(ORIGIN, { method: 'eth_sendTransaction', params: [transaction] }, world.tools)).toEqual(refused(4001))
    expect(world.calls.some((call) => call.fn === 'sendRawTransaction')).toBe(false)
  })

  describe('telling the nonces how the send ended', () => {
    const told = () => {
      const sent: Array<{ address: string, raw: Uint8Array, outcome: string }> = []
      return { sent, nonces: { sent: (address: string, raw: Uint8Array, outcome: string) => { sent.push({ address, raw, outcome }) } } }
    }
    const at = (fn: string, answer: () => unknown) => (_code: string, called: string): unknown => {
      if (called === 'getAddresses') return [MINE]
      if (called === 'signTransaction') return RAW
      if (called === fn) return answer()
      return HASH
    }

    it('tells that the bytes were sent, for the address the transaction was signed from', async () => {
      const { sent, nonces } = told()
      const { handle } = handlerOf({ nonces })
      expect(await handle(ORIGIN, { method: 'eth_sendTransaction', params: [transaction] }, worldOf({ held: CONNECTED }).tools)).toEqual(ok(HASH))
      expect(sent).toEqual([{ address: MINE, raw: RAW, outcome: 'sent' }])
    })

    it.each([['invalid', 'not-sent'], ['unavailable', 'not-sent'], ['limit', 'not-sent'], ['denied', 'unknown'], ['revoked', 'unknown'], ['timeout', 'unknown'], ['closed', 'unknown']] as const)('tells %s of the network as %s', async (code, outcome) => {
      const { sent, nonces } = told()
      const { handle } = handlerOf({ nonces })
      const world = worldOf({ held: CONNECTED, call: at('sendRawTransaction', () => { throw fail(code, 'no') }) })
      expect((await handle(ORIGIN, { method: 'eth_sendTransaction', params: [transaction] }, world.tools)).ok).toBe(false)
      expect(sent.map((entry) => entry.outcome)).toEqual([outcome])
    })

    it('tells an answer the router could not read, and a provider that crashed, as outcomes not known, because the bytes may be in a pool', async () => {
      for (const make of [() => unreadableAnswer(fail('invalid', 'x')), () => providerCrashed(fail('unavailable', 'x'))]) {
        const { sent, nonces } = told()
        const { handle } = handlerOf({ nonces })
        const world = worldOf({ held: CONNECTED, call: at('sendRawTransaction', () => { throw make() }) })
        expect((await handle(ORIGIN, { method: 'eth_sendTransaction', params: [transaction] }, world.tools)).ok).toBe(false)
        expect(sent.map((entry) => entry.outcome)).toEqual(['unknown'])
      }
    })

    it('tells that the bytes may have been sent when the answer is not a transaction hash', async () => {
      const { sent, nonces } = told()
      const { handle } = handlerOf({ nonces })
      const world = worldOf({ held: CONNECTED, call: at('sendRawTransaction', () => 7) })
      expect((await handle(ORIGIN, { method: 'eth_sendTransaction', params: [transaction] }, world.tools)).ok).toBe(false)
      expect(sent.map((entry) => entry.outcome)).toEqual(['unknown'])
    })

    it('tells that nothing was sent when the page stopped waiting while the sheet was open', async () => {
      const { sent, nonces } = told()
      const { handle } = handlerOf({ nonces })
      const world = worldOf({ held: CONNECTED, call: (_code, fn, _args, w) => { if (fn === 'getAddresses') return [MINE]; w.abandon.abort(); return RAW } })
      expect(await handle(ORIGIN, { method: 'eth_sendTransaction', params: [transaction] }, world.tools)).toEqual(refused(4001))
      expect(sent).toEqual([{ address: MINE, raw: RAW, outcome: 'not-sent' }])
    })

    it('tells nothing for a transaction that was never signed', async () => {
      const { sent, nonces } = told()
      const { handle } = handlerOf({ nonces })
      const world = worldOf({ held: CONNECTED, call: (_code, fn) => { if (fn === 'getAddresses') return [MINE]; throw fail('denied', 'rejected') } })
      expect(await handle(ORIGIN, { method: 'eth_sendTransaction', params: [transaction] }, world.tools)).toEqual(refused(4001))
      expect(sent).toEqual([])
    })
  })

  it('answers 4001 and sends nothing when the broadcast row is declined', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED, ask: (_codes, _groups, w) => { w.held.add(row('ETH_0_1', 'sign')) } })
    expect(await handle(ORIGIN, { method: 'eth_sendTransaction', params: [transaction] }, world.tools)).toEqual(refused(4001))
    expect(world.calls.map((call) => call.fn)).toEqual(['getAddresses'])
  })
})

describe('taking the connection back', () => {
  it('revokes every row it asked for, tells the wallet, and answers null', async () => {
    const { handle, gone } = handlerOf()
    const world = worldOf({ held: [...CONNECTED, row('ETH_0_1', 'sign'), row('ETH_NET_0_1', 'broadcast')] })
    expect(await handle(ORIGIN, { method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] }, world.tools)).toEqual(ok(null))
    expect(world.revoked.sort()).toEqual([row('ETH_0_1', 'addresses'), row('ETH_0_1', 'sign'), row('ETH_NET_0_1', 'broadcast'), row('ETH_NET_0_1_READONLY', 'read')].sort())
    expect(world.held.size).toBe(0)
    expect(gone).toEqual([ORIGIN])
    expect(await handle(ORIGIN, { method: 'eth_accounts' }, world.tools)).toEqual(ok([]))
  })
})

describe('taking back what was never given', () => {
  it('leaves the wallet no mark when the origin held nothing', async () => {
    const { handle, gone } = handlerOf()
    const world = worldOf()
    expect(await handle(ORIGIN, { method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] }, world.tools)).toEqual(ok(null))
    expect(gone).toEqual([])
  })
})

describe('errors of the code calls', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
  afterEach(() => { vi.restoreAllMocks() })

  it('maps a limit to -32005, an unavailable provider to 4900, and anything else to -32603 without its words', async () => {
    const { handle } = handlerOf()
    const limited = worldOf({ held: CONNECTED, call: () => { throw fail('limit', 'busy') } })
    expect(await handle(ORIGIN, { method: 'eth_accounts' }, limited.tools)).toEqual(refused(-32005))
    const unavailable = worldOf({ held: CONNECTED, call: () => { throw fail('unavailable', 'none') } })
    expect(await handle(ORIGIN, { method: 'eth_accounts' }, unavailable.tools)).toEqual(refused(4900))
    const broken = worldOf({ held: CONNECTED, call: () => { throw new Error('/home/person/secret path') } })
    const reply = await handle(ORIGIN, { method: 'eth_accounts' }, broken.tools)
    expect(reply).toEqual({ ok: false, code: -32603, message: 'Internal error' })
  })

  it('treats a provider that answers nothing as no account at connect', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ call: () => null })
    expect(await handle(ORIGIN, { method: 'eth_requestAccounts' }, world.tools)).toEqual(refused(4001))
  })
})

const READ = 'ETH_NET_0_1_READONLY'
const BLOCK_HASH = `0x${'ab'.repeat(32)}`

describe('reading the chain', () => {
  it('answers a read before the connection with 4100, with no question and no call', async () => {
    const { handle } = handlerOf()
    const world = worldOf()
    for (const [method, params] of [['eth_blockNumber', []], ['eth_getBalance', [MINE, 'latest']], ['eth_call', [{ to: OTHER }, 'latest']], ['eth_getLogs', [{}]], ['eth_gasPrice', []]] as const) {
      expect(await handle(ORIGIN, { method, params }, world.tools), method).toEqual(refused(4100))
    }
    expect(world.asks).toEqual([])
    expect(world.calls).toEqual([])
  })

  it('reads as the code the connect granted, ETH_NET_0_1_READONLY, with the module\'s own function names, and writes the answer as JSON-RPC', async () => {
    const { handle } = handlerOf()
    const answers: Record<string, unknown> = {
      blockNumber: 256, getBalance: '0xde0b6b3a7640000', getTransactionCount: 5, getCode: new Uint8Array([0x60, 0x01]),
      call: { data: new Uint8Array([7]), revert: null, offchainLookup: null }, estimateGas: 21_000, gasPrice: '0x3b9aca00', maxPriorityFeePerGas: '0x59682f00',
      getTransactionReceipt: null, getTransaction: null, getLogs: [],
      getBlock: { number: 256, hash: BLOCK_HASH, parentHash: BLOCK_HASH, timestamp: 1, gasLimit: 2, gasUsed: 3, baseFeePerGas: null, miner: OTHER, transactions: [] },
      feeHistory: { oldestBlock: 1, baseFeePerGas: ['0x1'], gasUsedRatio: [0.5], reward: null }
    }
    const world = worldOf({ held: CONNECTED, call: (_code, fn) => answers[fn] })
    const asked: Array<[string, unknown[], unknown]> = [
      ['eth_blockNumber', [], '0x100'], ['eth_getBalance', [MINE, 'latest'], '0xde0b6b3a7640000'], ['eth_getTransactionCount', [MINE, 'pending'], '0x5'], ['eth_getCode', [OTHER], '0x6001'],
      ['eth_call', [{ to: OTHER, data: '0x11111111' }, 'latest'], '0x07'], ['eth_estimateGas', [{ to: OTHER }], '0x5208'], ['eth_gasPrice', [], '0x3b9aca00'], ['eth_maxPriorityFeePerGas', [], '0x59682f00'],
      ['eth_getTransactionReceipt', [BLOCK_HASH], null], ['eth_getTransactionByHash', [BLOCK_HASH], null], ['eth_getLogs', [{ fromBlock: '0x1', toBlock: '0x2' }], []],
      ['eth_getBlockByNumber', ['latest', false], { number: '0x100', hash: BLOCK_HASH, parentHash: BLOCK_HASH, timestamp: '0x1', gasLimit: '0x2', gasUsed: '0x3', miner: OTHER, transactions: [] }],
      ['eth_feeHistory', ['0x1', 'latest'], { oldestBlock: '0x1', baseFeePerGas: ['0x1'], gasUsedRatio: [0.5] }]
    ]
    for (const [method, params, result] of asked) expect(await handle(ORIGIN, { method, params }, world.tools), method).toEqual(ok(result))
    expect(world.calls.map((call) => `${call.code}.${call.fn}`)).toEqual(['blockNumber', 'getBalance', 'getTransactionCount', 'getCode', 'call', 'estimateGas', 'gasPrice', 'maxPriorityFeePerGas', 'getTransactionReceipt', 'getTransaction', 'getLogs', 'getBlock', 'feeHistory'].map((fn) => `${READ}.${fn}`))
    expect(world.calls[2]).toEqual({ code: READ, fn: 'getTransactionCount', args: [MINE, 'latest'] })
    expect(world.asks).toEqual([])
  })

  it('never asks the full ETH_NET_0_1 code to read, which the ledger would deny even after a connect', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED, call: () => 256 })
    await handle(ORIGIN, { method: 'eth_blockNumber' }, world.tools)
    expect(world.calls.every((call) => call.code === READ)).toBe(true)
  })

  it('answers 4100 and reads nothing once either row of the connection is taken back, read from the ledger on each call', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED, call: () => 256 })
    expect(await handle(ORIGIN, { method: 'eth_blockNumber' }, world.tools)).toEqual(ok('0x100'))
    world.held.delete(row('ETH_NET_0_1_READONLY', 'read'))
    expect(await handle(ORIGIN, { method: 'eth_blockNumber' }, world.tools)).toEqual(refused(4100))
    world.held.add(row('ETH_NET_0_1_READONLY', 'read'))
    world.held.delete(row('ETH_0_1', 'addresses'))
    expect(await handle(ORIGIN, { method: 'eth_blockNumber' }, world.tools)).toEqual(refused(4100))
    expect(world.calls).toHaveLength(1)
  })

  it('stops the reads when wallet_revokePermissions takes the connection back, since it removes the READONLY row with the address row', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED, call: () => 256 })
    expect(await handle(ORIGIN, { method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] }, world.tools)).toEqual(ok(null))
    expect(await handle(ORIGIN, { method: 'eth_blockNumber' }, world.tools)).toEqual(refused(4100))
    expect(world.calls).toEqual([])
  })

  it('answers 4100 when the connection was taken away under a read, and -32005 with the range for a log query over the limit', async () => {
    const { handle } = handlerOf()
    const denied = worldOf({ held: CONNECTED, call: () => { throw fail('denied', 'gone') } })
    expect(await handle(ORIGIN, { method: 'eth_getBalance', params: [MINE] }, denied.tools)).toEqual(refused(4100))
    const limited = worldOf({ held: CONNECTED, call: () => { throw fail('limit', 'range') } })
    expect(await handle(ORIGIN, { method: 'eth_getLogs', params: [{ fromBlock: '0x0', toBlock: '0x1000' }] }, limited.tools)).toMatchObject({ ok: false, code: -32005, message: expect.stringContaining('1024') as unknown as string })
    expect(await handle(ORIGIN, { method: 'eth_blockNumber' }, limited.tools)).toEqual(refused(-32005))
  })

  it('tells a log query that cannot be checked in time, or whose logs are too many for one answer, to ask for a smaller range', async () => {
    const { handle } = handlerOf()
    for (const words of [LOG_RANGE_SLOW_WORDS, LOG_RANGE_LARGE_WORDS]) {
      const limited = worldOf({ held: CONNECTED, call: () => { throw fail('limit', words) } })
      expect(await handle(ORIGIN, { method: 'eth_getLogs', params: [{ fromBlock: '0x10', toBlock: '0x400' }] }, limited.tools)).toEqual({ ok: false, code: -32005, message: `Limit exceeded: ${words}` })
    }
  })

  it('tells a log query that is only rate-limited the limit, not a range', async () => {
    const { handle } = handlerOf()
    const limited = worldOf({ held: CONNECTED, call: () => { throw fail('limit', 'busy') } })
    const answer = await handle(ORIGIN, { method: 'eth_getLogs', params: [{ fromBlock: '0x10', toBlock: '0x20' }] }, limited.tools)
    expect(answer).toMatchObject({ ok: false, code: -32005 })
    expect((answer as { message: string }).message).not.toContain('1024')
  })

  it('answers a revert as the error a node gives, with the return data', async () => {
    const { handle } = handlerOf()
    const world = worldOf({ held: CONNECTED, call: () => ({ data: null, revert: new Uint8Array([0x08, 0xc3, 0x79, 0xa0]), offchainLookup: null }) })
    expect(await handle(ORIGIN, { method: 'eth_call', params: [{ to: OTHER }] }, world.tools)).toEqual({ ok: false, code: 3, message: 'execution reverted', data: '0x08c379a0' })
  })

  it('refuses a malformed read with -32602 before it checks the connection or reads anything', async () => {
    const { handle } = handlerOf()
    const world = worldOf()
    expect(await handle(ORIGIN, { method: 'eth_getBalance', params: ['nope'] }, world.tools)).toEqual(refused(-32602))
    expect(world.calls).toEqual([])
  })
})

describe('what a page was told is what a later change is measured against', () => {
  it('tells the events the accounts every answer of accounts gave the tab, and the connect that was just made', async () => {
    const told: Array<[unknown, string, readonly string[]]> = []
    const { handle } = handlerOf({ events: { told: (tab, origin, accounts) => { told.push([tab, origin, accounts]) } } })
    const closed = worldOf({ tab: 'tab-1' })
    await handle(ORIGIN, { method: 'eth_accounts' }, closed.tools)
    await handle(ORIGIN, { method: 'wallet_getPermissions' }, closed.tools)
    const open = worldOf({ tab: 'tab-1' })
    await handle(ORIGIN, { method: 'eth_requestAccounts' }, open.tools)
    await handle(ORIGIN, { method: 'eth_accounts' }, open.tools)
    expect(told).toEqual([['tab-1', ORIGIN, []], ['tab-1', ORIGIN, []], ['tab-1', ORIGIN, [MINE]], ['tab-1', ORIGIN, [MINE]]])
  })

  it('tells nothing for a request that gives no accounts, such as a read or a revoke', async () => {
    const told: unknown[] = []
    const { handle } = handlerOf({ events: { told: (...args) => { told.push(args) } } })
    const world = worldOf({ held: CONNECTED, call: () => 256 })
    await handle(ORIGIN, { method: 'eth_blockNumber' }, world.tools)
    await handle(ORIGIN, { method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] }, world.tools)
    expect(told).toEqual([])
  })
})

describe('waiting for events', () => {
  const wait = { frame: null }

  it('owes a connected page accountsChanged([]) once its connection is turned off, read live as its own accounts', async () => {
    const events = createCompatEvents({ waitMs: 2_000 })
    const waiter = createEthereumEvents({ events, provided: () => true })
    const world = worldOf({ held: CONNECTED, tab: 'tab-1' })
    const waiting = waiter(ORIGIN, wait, world.tools)
    await new Promise((resolve) => setTimeout(resolve, 5))
    world.held.delete(row('ETH_0_1', 'addresses'))
    events.touched(ORIGIN)
    expect(await waiting).toEqual([{ name: 'accountsChanged', value: [] }])
    expect(world.calls.filter((call) => call.fn === 'getAddresses')).toHaveLength(1)
  })

  it('reads no account for a page that holds no connection, so it owes it none and learns nothing of the wallet', async () => {
    const events = createCompatEvents({ waitMs: 30 })
    const waiter = createEthereumEvents({ events, provided: () => true })
    const world = worldOf({ tab: 'tab-1' })
    expect(await waiter(ORIGIN, wait, world.tools)).toBeNull()
    expect(world.calls).toEqual([])
  })

  it('says a disconnect only when no Account answers any more', async () => {
    const events = createCompatEvents({ waitMs: 2_000 })
    let provided = true
    const waiter = createEthereumEvents({ events, provided: () => provided })
    const world = worldOf({ held: CONNECTED, tab: 'tab-1' })
    const waiting = waiter(ORIGIN, wait, world.tools)
    await new Promise((resolve) => setTimeout(resolve, 5))
    world.held.clear()
    provided = false
    events.touched(ORIGIN)
    expect((await waiting)?.map((event) => event.name)).toEqual(['accountsChanged', 'disconnect'])
  })

  it('owes accountsChanged([]) and disconnect when the Account goes while the rows stay, without asking the gone Account for addresses', async () => {
    const events = createCompatEvents({ waitMs: 2_000 })
    let provided = true
    const waiter = createEthereumEvents({ events, provided: () => provided })
    const world = worldOf({ held: CONNECTED, tab: 'tab-1' })
    const waiting = waiter(ORIGIN, wait, world.tools)
    await new Promise((resolve) => setTimeout(resolve, 5))
    const reads = world.calls.filter((call) => call.fn === 'getAddresses').length
    provided = false
    events.touched(ORIGIN)
    expect((await waiting)?.map((event) => event.name)).toEqual(['accountsChanged', 'disconnect'])
    expect(world.calls.filter((call) => call.fn === 'getAddresses')).toHaveLength(reads)
  })

  it('answers none for a call that cannot name its tab', async () => {
    const events = createCompatEvents({ waitMs: 30 })
    const waiter = createEthereumEvents({ events, provided: () => true })
    const world = worldOf({ held: CONNECTED })
    const tools = { ...world.tools, caller: { window: () => undefined, stillOn: () => true } }
    expect(await waiter(ORIGIN, wait, tools)).toBeNull()
  })
})
