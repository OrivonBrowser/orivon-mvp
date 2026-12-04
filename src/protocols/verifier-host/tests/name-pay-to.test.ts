import { describe, expect, it } from 'vitest'
import { encodeErrorResult, getAddress, parseAbi, toHex } from 'viem'
import type { Hex } from 'viem'
import { packetToBytes } from 'viem/ens'
import type { Eip1193Provider, EthNetEntry } from '../../resolution/eth-net-selection.js'
import { heliosEntry, heliosOnly } from '../../ens/eth-net-selection.js'
import { OFFCHAIN_NOT_FOLLOWED } from '../../resolution/offchain-words.js'
import { RECORD_NOT_AN_ACCOUNT } from '../../ens/pay-to.js'
import { BLOCK, chainNode, ethEntries, LEGACY, ME } from '../../ens/tests/ens-chain-model.test-helpers.js'
import type { World } from '../../ens/tests/ens-chain-model.test-helpers.js'
import { BUILTIN_ADDRESSES } from '../../builtin.js'
import { ResolutionError } from '../../resolution/records.js'
import { createFixtureResolver, fixtureRecipientOf } from '../fixture-resolver.js'
import { namePayTo } from '../name-pay-to.js'
import type { NamePayToSources } from '../name-pay-to.js'
import { MAX_ANSWERED_BY, MAX_SOURCE_MESSAGE } from '../protocol.js'

const ACCOUNT = `0x${'a1'.repeat(20)}` as Hex
const BITCOIN_SCRIPT = '0x0014751e76e8199196d454941c45d1b3a323f1433bd6' as Hex
const BITCOIN_ADDRESS = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'

const urAbi = parseAbi([
  'error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData)',
  'error ResolverNotFound(bytes name)'
])
const request = (name: string, coinType: unknown, more: Record<string, unknown> = {}): Parameters<typeof namePayTo>[0] => ({ kind: 'name-pay-to', name, coinType, ...more }) as never

const world = (coins: Record<number, Hex>): World => ({ registries: ethEntries({ pay: { owner: ME, resolver: LEGACY } }), resolvers: { [LEGACY]: { kind: 'legacy', addrs: { 'pay.eth': coins } } } })

/** The sources of a host whose only node is `provider`; `asked` counts the times the person's nodes were looked up. */
function sources (ethNet: NamePayToSources['ethNet'], extra: Partial<NamePayToSources> = {}): NamePayToSources & { readonly asked: () => number } {
  let asked = 0
  return { ethNet: (load) => { asked += 1; return ethNet(load) }, registry: { addresses: BUILTIN_ADDRESSES }, asked: () => asked, ...extra }
}

const revert = (data: Hex): Error => Object.assign(new Error('execution reverted'), { code: 3, data })

describe('the account a name is paid to, for the shell', () => {
  it('answers the account in EIP-55 case with the light client as its source, proven at the block it read', async () => {
    const reply = await namePayTo(request('pay.eth', 60), sources(heliosOnly(chainNode(world({ 60: ACCOUNT })))))
    expect(reply).toEqual({ ok: true, recipient: getAddress(ACCOUNT), provenance: { by: 'Helios', proven: true, block: BLOCK } })
  })

  it('answers a Bitcoin address and the account of an EVM chain', async () => {
    const held = sources(heliosOnly(chainNode(world({ 0: BITCOIN_SCRIPT, [0x80000064]: ACCOUNT }))))
    expect(await namePayTo(request('pay.eth', 0), held)).toMatchObject({ ok: true, recipient: BITCOIN_ADDRESS })
    expect(await namePayTo(request('pay.eth', 0x80000064), held)).toMatchObject({ ok: true, recipient: getAddress(ACCOUNT) })
  })

  it('answers null for a name that holds no account of the coin: that is an answer, with its source', async () => {
    const reply = await namePayTo(request('pay.eth', 60), sources(heliosOnly(chainNode(world({})))))
    expect(reply).toEqual({ ok: true, recipient: null, provenance: { by: 'Helios', proven: true, block: BLOCK } })
  })

  it('answers null for a name with no resolver', async () => {
    const notFound = encodeErrorResult({ abi: urAbi, errorName: 'ResolverNotFound', args: [toHex(packetToBytes('pay.eth'))] })
    const node: Eip1193Provider = { request: async ({ method }) => { if (method === 'eth_getBlockByNumber') return { number: toHex(BLOCK) }; throw revert(notFound) } }
    expect(await namePayTo(request('pay.eth', 60), sources(heliosOnly(node)))).toMatchObject({ ok: true, recipient: null })
  })

  it('names a node that does not prove its answers, as the person knows it, within the length a name of a node has', async () => {
    const entry: EthNetEntry = { id: 'n1', name: 'd'.repeat(200), proven: false, provider: chainNode(world({ 60: ACCOUNT })) }
    const reply = await namePayTo(request('pay.eth', 60), sources(() => [entry]))
    expect(reply).toMatchObject({ ok: true, provenance: { by: 'd'.repeat(MAX_ANSWERED_BY), proven: false, block: BLOCK } })
  })

  it('refuses a name that is not a .eth name, one far too long, and a request for a coin this build cannot check, before any node is asked', async () => {
    const held = sources(heliosOnly(chainNode(world({ 60: ACCOUNT }))))
    for (const name of ['example.com', 'pay.eth.example', `${'a'.repeat(300)}.eth`, 'pay']) {
      expect(await namePayTo(request(name, 60), held), name).toMatchObject({ ok: false, failure: 'refused' })
    }
    for (const coin of [0x80000000, 0x80000001, 1, 501, -1, 1.5, 2 ** 32, '60', null, undefined, Number.NaN]) {
      expect(await namePayTo(request('pay.eth', coin), held), String(coin)).toMatchObject({ ok: false, failure: 'refused' })
    }
    expect(held.asked()).toBe(0)
  })

  it('refuses a request told anything but to follow no offchain lookup', async () => {
    const held = sources(heliosOnly(chainNode(world({ 60: ACCOUNT }))))
    for (const ccipRead of [true, 'false', 0, null]) {
      expect(await namePayTo(request('pay.eth', 60, { ccipRead }), held), String(ccipRead)).toMatchObject({ ok: false, failure: 'refused' })
    }
    expect(held.asked()).toBe(0)
    expect(await namePayTo(request('pay.eth', 60, { ccipRead: false }), held)).toMatchObject({ ok: true })
  })

  it('follows no offchain lookup when told so, and ends in the words that say it, which are the only words it passes on', async () => {
    const lookup = encodeErrorResult({ abi: urAbi, errorName: 'OffchainLookup', args: ['0x00000000000000000000000000000000000000aa', ['https://gateway.example/'], '0x1234', '0x12345678', '0x99'] })
    const calls: (boolean | undefined)[] = []
    const node: Eip1193Provider = { request: async ({ method, ccipRead }) => { if (method === 'eth_getBlockByNumber') return { number: toHex(BLOCK) }; calls.push(ccipRead); throw revert(lookup) } }
    const entry: EthNetEntry = { ...heliosEntry(node), followsOffchain: 'whole-call' }
    expect(await namePayTo(request('pay.eth', 60, { ccipRead: false }), sources(() => [entry]))).toEqual({ ok: false, failure: 'unavailable', reason: OFFCHAIN_NOT_FOLLOWED })
    expect(calls).toEqual([false])
  })

  it('says a record that is no account of the coin in fixed words, as unavailable', async () => {
    const reply = await namePayTo(request('pay.eth', 60), sources(heliosOnly(chainNode(world({ 60: `0x${'a1'.repeat(19)}` })))))
    expect(reply).toEqual({ ok: false, failure: 'unavailable', reason: RECORD_NOT_AN_ACCOUNT })
  })

  it('reports a node that cannot answer as unavailable, a failed proof as unverifiable and an internationalised name as refused', async () => {
    const down: Eip1193Provider = { request: async () => { throw new ResolutionError('unavailable', 'the light client is off') } }
    expect(await namePayTo(request('pay.eth', 60), sources(heliosOnly(down)))).toEqual({ ok: false, failure: 'unavailable', reason: 'the light client is off' })
    const lied: Eip1193Provider = { request: async () => { throw new ResolutionError('unverifiable', 'the proof failed') } }
    expect(await namePayTo(request('pay.eth', 60), sources(heliosOnly(lied)))).toMatchObject({ ok: false, failure: 'unverifiable' })
    expect(await namePayTo(request('xn--mnchen-3ya.eth', 60), sources(heliosOnly(down)))).toMatchObject({ ok: false, failure: 'refused' })
  })

  it('clips a reason to the length main accepts', async () => {
    const long: Eip1193Provider = { request: async () => { throw new ResolutionError('unavailable', 'x'.repeat(5000)) } }
    const reply = await namePayTo(request('pay.eth', 60), sources(heliosOnly(long)))
    expect(reply).toMatchObject({ ok: false, failure: 'unavailable' })
    expect((reply as { reason: string }).reason.length).toBeLessThanOrEqual(MAX_SOURCE_MESSAGE)
  })

  it('stops when it is cancelled', async () => {
    const held = sources(heliosOnly(chainNode(world({ 60: ACCOUNT }))))
    const reply = await namePayTo(request('pay.eth', 60), held, AbortSignal.abort(new Error('cancelled')))
    expect(reply).toMatchObject({ ok: false, failure: 'unavailable' })
  })
})

describe('a test build\'s fixture names, for the account a name is paid to', () => {
  const fixture = (name: string, coinType: number): string | null | undefined => name === 'pay.eth' ? fixtureRecipientOf({ 'addr.60': ACCOUNT.toLowerCase(), 'addr.0': BITCOIN_ADDRESS }, coinType) : undefined

  it('answers a fixture name\'s account for the coin, unproven and credited to the fixture, without asking a node', async () => {
    const held = sources(() => [], { fixture })
    expect(await namePayTo(request('pay.eth', 60), held)).toEqual({ ok: true, recipient: getAddress(ACCOUNT), provenance: { by: 'fixture', proven: false } })
    expect(await namePayTo(request('pay.eth', 0), held)).toEqual({ ok: true, recipient: BITCOIN_ADDRESS, provenance: { by: 'fixture', proven: false } })
    expect(held.asked()).toBe(0)
  })

  it('answers null for a coin the fixture name holds no account of, and reads a name that is no fixture from the chain', async () => {
    const held = sources(heliosOnly(chainNode(world({ 60: `0x${'b2'.repeat(20)}` }))), { fixture: (name, coin) => name === 'pay.eth' ? fixture('pay.eth', coin) : undefined })
    expect(await namePayTo(request('pay.eth', 0x80000064), held)).toEqual({ ok: true, recipient: null, provenance: { by: 'fixture', proven: false } })
    expect(held.asked()).toBe(0)
    const other = sources(heliosOnly(chainNode(world({ 60: `0x${'b2'.repeat(20)}` }))), { fixture: () => undefined })
    expect(await namePayTo(request('pay.eth', 60), other)).toMatchObject({ ok: true, provenance: { by: 'Helios', proven: true } })
  })

  it('refuses a coin nobody can be paid on even for a fixture name, rather than answering that it holds none', async () => {
    expect(await namePayTo(request('pay.eth', 501), sources(() => [], { fixture }))).toMatchObject({ ok: false, failure: 'refused' })
  })

  it('takes the account of a fixture name from the key `addr.<coinType>` and nothing else of the name', () => {
    expect(fixtureRecipientOf({ 'addr.60': ACCOUNT }, 60)).toBe(getAddress(ACCOUNT))
    expect(fixtureRecipientOf({ 'addr.60': ACCOUNT, contenthash: 'ipfs://bafy' }, 0)).toBeNull()
    expect(fixtureRecipientOf('ipfs://bafy', 60)).toBeNull()
    expect(fixtureRecipientOf({ 'addr.60': `0x${'00'.repeat(20)}` }, 60)).toBeNull()
  })

  it('accepts the keys in a fixture map and fails loudly on one that is no account of its coin or names a coin nobody can be paid on', () => {
    expect(() => createFixtureResolver({ 'pay.eth': { 'addr.60': ACCOUNT, 'addr.0': BITCOIN_ADDRESS, 'addr.2147483748': ACCOUNT } })).not.toThrow()
    expect(() => createFixtureResolver({ 'pay.eth': { 'addr.60': 'not an account' } })).toThrow(/addr\.60/)
    expect(() => createFixtureResolver({ 'pay.eth': { 'addr.0': ACCOUNT } })).toThrow(/addr\.0/)
    expect(() => createFixtureResolver({ 'pay.eth': { 'addr.501': ACCOUNT } })).toThrow(/addr\.501/)
    expect(() => createFixtureResolver({ 'pay.eth': { 'addr.060': ACCOUNT } })).toThrow()
    expect(() => createFixtureResolver({ 'pay.eth': { 'addr.60': `0x${'A1'.repeat(10)}${'a1'.repeat(10)}` } })).toThrow(/addr\.60/)
  })
})
