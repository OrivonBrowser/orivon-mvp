// What the wallet page may ask for the send form: the assets and the lines it pays from, a lookup whose answer main keeps by an id, and nothing at all in a private window.
// The page names a lookup and never an account, so a request carries a text and an asset id, and an answer is what main read.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import type { InternalCaller, InternalDomain } from '../../pages/internal-ipc.js'
import type { StandardRouter } from '../../standards/standard-router.js'
import { sendAssets } from '../send-assets.js'
import { createSendLookups } from '../send-lookups.js'
import type { AnswererKind, SendLookups } from '../send-lookups.js'
import { createSendStats } from '../send-stats.js'
import { walletDomain } from '../wallet-domain.js'
import type { WalletHost } from '../wallet-domain.js'
import { SEND_REQUESTS } from '../wallet-send-domain.js'
import type { FromLine } from '../wallet-send-domain.js'
import { make } from './keystore-support.js'

const ACCOUNT = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const FROM_ETH: FromLine = { label: 'Main account', address: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F' }
const FROM_BTC: FromLine = { label: 'Main account', address: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq' }
const tab = (): InternalCaller => ({ page: 'wallet', contents: {} as never })

interface Rigged {
  readonly domain: InternalDomain
  readonly asked: Array<{ code: string, fn: string, args: readonly unknown[] }>
  readonly reads: { from: number, testNetworks: number, lookup: number }
  readonly gone: Array<{ contents: object, then: () => void }>
  readonly lookups: SendLookups
  readonly state: { reply: () => Promise<unknown>, testNetworks: boolean, chain: number | null, from: Record<string, FromLine | undefined> }
  send: (command: unknown, from?: InternalCaller) => Promise<any>
}

function rig (options: { privateSession?: boolean, noSend?: boolean, answerer?: AnswererKind } = {}): Rigged {
  const made = make({ privateSession: options.privateSession === true })
  const asked: Rigged['asked'] = []
  const reads = { from: 0, testNetworks: 0, lookup: 0 }
  const gone: Rigged['gone'] = []
  const state = { reply: async (): Promise<unknown> => await Promise.resolve({ recipient: ACCOUNT, provenance: { by: 'Fixture names', proven: false } }), testNetworks: false, chain: 1 as number | null, from: { ETH_0_1: FROM_ETH, BTC_0_1: FROM_BTC } as Record<string, FromLine | undefined> }
  const callInternal = (async (_principal: string, code: string, fn: string, args: readonly unknown[]) => {
    asked.push({ code, fn, args })
    return await state.reply()
  }) as unknown as StandardRouter['callInternal']
  const real = createSendLookups({ callInternal, answererOf: () => options.answerer ?? 'installed', now: () => 1_000, counts: createSendStats(), noteProblem: () => undefined, log: () => {} })
  const lookups: SendLookups = { ...real, lookup: async (...call) => { reads.lookup += 1; return await real.lookup(...call) } }
  const host: WalletHost = {
    keystore: made.keystore,
    privateSession: options.privateSession === true,
    allowedInPrivate: () => true,
    vault: () => undefined,
    clipboard: { copy: async () => await Promise.resolve(true) },
    ask: async () => await Promise.resolve({ response: 0, checkboxChecked: false }),
    serving: async () => [],
    forget: () => {},
    lockSigner: () => {},
    ...(options.noSend === true
      ? {}
      : {
          send: {
            testNetworks: () => { reads.testNetworks += 1; return state.testNetworks },
            ethereumChain: async () => await Promise.resolve(state.chain),
            from: async (code: string) => { reads.from += 1; return await Promise.resolve(state.from[code]) },
            lookups,
            book: () => undefined,
            door: () => undefined,
            now: () => 1_000,
            pageGone: (contents: object, then: () => void) => { gone.push({ contents, then }) }
          }
        })
  }
  const domain = walletDomain(host)
  const first = tab()
  return { domain, asked, reads, gone, lookups, state, send: async (command, from = first) => await domain.handle(command, from) }
}

afterEach(() => { vi.restoreAllMocks() })

describe('send.context', () => {
  it('answers the assets the direct transfer moves, as plain facts a form draws, with whether a name can be paid in each', async () => {
    const answer = await rig().send({ type: 'send.context' })
    expect(answer.assets).toEqual(sendAssets(false).map((asset) => ({ id: asset.id, unit: asset.unit, decimals: asset.decimals, label: asset.label, chain: asset.chain, names: true })))
    expect(Object.keys(answer.assets[0])).toEqual(['id', 'unit', 'decimals', 'label', 'chain', 'names'])
  })

  it('adds the test network\'s assets while the person has test networks on and the browser\'s Ethereum is on that network, read at each request', async () => {
    const rigged = rig()
    rigged.state.chain = 11_155_111
    expect((await rigged.send({ type: 'send.context' })).assets.map((asset: { id: string }) => asset.id)).not.toContain('ETH@sepolia')
    rigged.state.testNetworks = true
    expect((await rigged.send({ type: 'send.context' })).assets.map((asset: { id: string }) => asset.id)).toContain('ETH@sepolia')
  })

  it('offers the Ethereum assets of the chain the browser\'s Ethereum is on now, and Bitcoin: on mainnet none of Sepolia\'s, on Sepolia none of mainnet\'s, and Bitcoin alone when no chain is read', async () => {
    const rigged = rig()
    rigged.state.testNetworks = true
    const ids = async (): Promise<string[]> => (await rigged.send({ type: 'send.context' })).assets.map((asset: { id: string }) => asset.id)
    expect(await ids()).toEqual(['ETH', 'USDC', 'USDT', 'DAI', 'WETH', 'BTC'])
    rigged.state.chain = 11_155_111
    expect(await ids()).toEqual(['ETH@sepolia', 'USDC@sepolia', 'BTC'])
    rigged.state.chain = null
    expect(await ids()).toEqual(['BTC'])
    rigged.state.chain = 5
    expect(await ids()).toEqual(['BTC'])
  })

  it('answers the line each coin is paid from: the Account\'s label and the address, for Ethereum and for Bitcoin', async () => {
    const answer = await rig().send({ type: 'send.context' })
    expect(answer.from).toEqual({ ETH_0_1: FROM_ETH, BTC_0_1: FROM_BTC })
    expect(answer.isPrivate).toBe(false)
  })

  it('leaves out the line of a coin no Account can pay from', async () => {
    const rigged = rig()
    rigged.state.from = { ETH_0_1: FROM_ETH, BTC_0_1: undefined }
    expect((await rigged.send({ type: 'send.context' })).from).toEqual({ ETH_0_1: FROM_ETH })
  })
})

describe('send.lookup', () => {
  it('answers what main read: an id, the text, the account, who answered, whether it is proven, and the kind of answerer', async () => {
    const rigged = rig()
    const answer = await rigged.send({ type: 'send.lookup', text: 'shop.fixturens', asset: 'ETH' })
    expect(answer).toEqual({ id: expect.any(String), text: 'shop.fixturens', account: ACCOUNT, by: 'Fixture names', proven: false, kind: 'installed' })
    expect(rigged.asked).toEqual([{ code: 'NAMES_PAY_0_1', fn: 'payTo', args: ['shop.fixturens', 60] }])
  })

  it('includes the block when the answer names one, and nothing of a block otherwise', async () => {
    const rigged = rig({ answerer: 'orivon' })
    rigged.state.reply = async () => await Promise.resolve({ recipient: ACCOUNT, provenance: { by: 'a node', proven: true, block: 21_345_678 } })
    expect(await rigged.send({ type: 'send.lookup', text: 'shop.fixturens', asset: 'ETH' })).toMatchObject({ proven: true, block: 21_345_678 })
  })

  it('reads a typed address in main as well and answers it as typed, with no call made', async () => {
    const rigged = rig()
    const answer = await rigged.send({ type: 'send.lookup', text: ACCOUNT.toLowerCase(), asset: 'ETH' })
    expect(answer).toEqual({ id: expect.any(String), text: ACCOUNT, account: ACCOUNT, proven: false, kind: 'typed' })
    expect(rigged.asked).toEqual([])
  })

  it('answers the refusal code for a name nobody pays, an unavailable resolver and an address that cannot be sent to', async () => {
    const rigged = rig()
    rigged.state.reply = async () => await Promise.resolve({ recipient: null, provenance: { by: 'Fixture names', proven: false } })
    expect(await rigged.send({ type: 'send.lookup', text: 'nobody.fixturens', asset: 'ETH' })).toEqual({ refused: 'no-account' })
    rigged.state.reply = async () => { throw fail('unavailable', 'off') }
    expect(await rigged.send({ type: 'send.lookup', text: 'shop.fixturens', asset: 'ETH' })).toEqual({ refused: 'unavailable' })
    expect(await rigged.send({ type: 'send.lookup', text: '0x0000000000000000000000000000000000000000', asset: 'ETH' })).toEqual({ refused: 'zero' })
  })

  it.each([
    ['no text', { asset: 'ETH' }],
    ['a text that is no string', { text: 5, asset: 'ETH' }],
    ['a text of a thousand characters', { text: 'a'.repeat(1000), asset: 'ETH' }],
    ['no asset', { text: 'shop.fixturens' }],
    ['an asset that is no string', { text: 'shop.fixturens', asset: 7 }],
    ['an asset the form does not offer', { text: 'shop.fixturens', asset: 'DOGE' }],
    ['a test network\'s asset while test networks are off', { text: 'shop.fixturens', asset: 'ETH@sepolia' }]
  ])('refuses %s as an invalid request and asks nothing', async (_what, request) => {
    const rigged = rig()
    expect(await rigged.send({ type: 'send.lookup', ...request })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(rigged.asked).toEqual([])
  })

  it('refuses an asset the browser\'s Ethereum is not on as one the form does not offer, though test networks are on, and asks nothing', async () => {
    const rigged = rig()
    rigged.state.testNetworks = true
    expect(await rigged.send({ type: 'send.lookup', text: 'shop.fixturens', asset: 'ETH@sepolia' })).toEqual({ ok: false, reason: 'invalid-request' })
    rigged.state.chain = 11_155_111
    expect(await rigged.send({ type: 'send.lookup', text: 'shop.fixturens', asset: 'USDT' })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(rigged.asked).toEqual([])
    expect(await rigged.send({ type: 'send.lookup', text: 'shop.fixturens', asset: 'USDC@sepolia' })).toMatchObject({ kind: 'installed' })
  })

  it('never reads an account from the request: a page that names one is answered what main read', async () => {
    const rigged = rig()
    const answer = await rigged.send({ type: 'send.lookup', text: 'shop.fixturens', asset: 'ETH', account: '0xAb5801a7D398351b8bE11C439e05C5B3259aeC9B', coinType: 0, by: 'me', proven: true })
    expect(answer).toEqual({ id: expect.any(String), text: 'shop.fixturens', account: ACCOUNT, by: 'Fixture names', proven: false, kind: 'installed' })
    expect(rigged.asked).toEqual([{ code: 'NAMES_PAY_0_1', fn: 'payTo', args: ['shop.fixturens', 60] }])
  })

  it('keeps the answer for the page that asked: its contents are the key', async () => {
    const rigged = rig()
    const mine = tab()
    const answer = await rigged.send({ type: 'send.lookup', text: 'shop.fixturens', asset: 'ETH' }, mine)
    expect(rigged.lookups.held(mine.contents, answer.id)).toMatchObject({ account: ACCOUNT })
    expect(rigged.lookups.held(tab().contents, answer.id)).toBeUndefined()
  })

  it('forgets what a page held when the page goes, hooked once for each page however many requests it makes', async () => {
    const rigged = rig()
    const mine = tab()
    const answer = await rigged.send({ type: 'send.lookup', text: 'shop.fixturens', asset: 'ETH' }, mine)
    await rigged.send({ type: 'send.context' }, mine)
    await rigged.send({ type: 'send.lookup', text: 'other.fixturens', asset: 'ETH' }, mine)
    expect(rigged.gone).toHaveLength(1)
    expect(rigged.gone[0]?.contents).toBe(mine.contents)
    rigged.gone[0]?.then()
    expect(rigged.lookups.held(mine.contents, answer.id)).toBeUndefined()
    await rigged.send({ type: 'send.context' }, tab())
    expect(rigged.gone).toHaveLength(2)
  })
})

describe('a private window', () => {
  it.each([...SEND_REQUESTS])('refuses %s as private before anything is read', async (type) => {
    const rigged = rig({ privateSession: true })
    expect(await rigged.send({ type, text: 'shop.fixturens', asset: 'ETH' })).toEqual({ ok: false, reason: 'private' })
    expect(rigged.reads).toEqual({ from: 0, testNetworks: 0, lookup: 0 })
    expect(rigged.asked).toEqual([])
    expect(rigged.gone).toEqual([])
  })
})

describe('the requests the domain does not know', () => {
  it.each(['send.nothing', 'send.', 'send', 'send.lookup.more'])('answers nothing to %s, in a normal window and in a private one', async (type) => {
    expect(await rig().send({ type })).toBeUndefined()
    expect(await rig({ privateSession: true }).send({ type })).toBeUndefined()
  })

  it('answers nothing to a send request when the wallet was given no send form to serve', async () => {
    expect(await rig({ noSend: true }).send({ type: 'send.context' })).toBeUndefined()
  })

  it('names the requests it knows, and no other', () => {
    expect([...SEND_REQUESTS].sort()).toEqual(['send.begin', 'send.context', 'send.lookup', 'send.status'])
  })
})

describe('a request that throws', () => {
  it('ends failed and logs the type of the request alone, never the text, the asset or what threw', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const failing = { ...rig().lookups, lookup: async (): Promise<never> => { throw new Error('secret shop.fixturens 0xd8dA') } }
    const broken = walletDomain({
      keystore: make({}).keystore, privateSession: false, allowedInPrivate: () => true, vault: () => undefined, clipboard: { copy: async () => await Promise.resolve(true) },
      ask: async () => await Promise.resolve({ response: 0, checkboxChecked: false }), serving: async () => [], forget: () => {}, lockSigner: () => {},
      send: { testNetworks: () => false, ethereumChain: async () => await Promise.resolve(1), from: async () => await Promise.resolve(undefined), lookups: failing, book: () => undefined, door: () => undefined, now: () => 1_000, pageGone: () => {} }
    })
    expect(await broken.handle({ type: 'send.lookup', text: 'shop.fixturens', asset: 'ETH' }, tab())).toEqual({ ok: false, reason: 'failed' })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith('[wallet] a request from the wallet page failed: send.lookup')
  })
})
