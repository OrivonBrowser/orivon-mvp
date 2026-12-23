// test:changed reads test/apps/integrations/eth-crypto-fixture/
// The fixture Ethereum Crypto (`test/apps/integrations/eth-crypto-fixture/`) held to what an installed Crypto of ETH_0_1 is held to at install: the vectors of the interface it answers and every
// behaviour vector of the standard, through the wallet's own checks of an installed Crypto, and its pieces (Keccak-256, the spelling of an address, the signed bytes of a transaction) against the libraries the browser uses.
import { readFileSync } from 'node:fs'
import { secp256k1 } from '@noble/curves/secp256k1'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { parseTransaction } from 'viem'
import { runConformance } from '../../../standards/conformance.js'
import rulesModule from '../../../standards/official/crypto-rules-0-2.json'
import ethModule from '../../../standards/official/eth-0-1.json'
import type { StandardModule } from '../../../standards/module-format.js'
import type { CryptoOperation, PlainValue } from '../../../wallet/crypto.js'
import { CONFORMANCE_PATH, conformanceKey, conformanceNet, ethConformanceInvoke } from '../../../wallet/eth/conformance.js'
import { ETH_REQUIRES, ETH_SPELLING, ethAddressFromKey } from '../../../wallet/eth/eth-code.js'
import { ETH_SCHEME } from '../../../wallet/sign-payloads/eth.js'
import { decodePlain, encodePlain } from '../../../wallet/plain-wire.js'
import { signEthPayload } from '../../../wallet/sign-payloads/eth-sign.js'
import { createIntegrationCrypto } from '../integration-crypto.js'

const module = ethModule as unknown as StandardModule
const rules = rulesModule as unknown as StandardModule
const FOLDER = new URL('../../../../test/apps/integrations/eth-crypto-fixture/files/', import.meta.url)

type Provided = Record<string, (context: unknown, ...args: unknown[]) => unknown>
interface FixtureState { calls: Record<string, number>, prepared: string[], reads: string[], behaviour: Record<string, boolean> }
interface Loaded { readonly provided: Provided, readonly state: () => FixtureState, readonly behave: (change: Record<string, boolean>) => void, readonly library: Record<string, (...args: never[]) => unknown> }

/** The fixture's two scripts, run the way a page runs them: `window` holds what the browser gives its host, and `provide` keeps what the page answers. */
function load (defaults: Record<string, boolean> = {}): Loaded {
  let provided: Provided = {}
  const window: Record<string, unknown> = { cryptoDefaults: defaults, orivonIntegration: { provide: (_code: string, implementation: Provided) => { provided = implementation } } }
  for (const file of ['ethereum.js', 'crypto.js']) new Function('window', readFileSync(new URL(file, FOLDER), 'utf8'))(window)
  return {
    provided,
    state: () => (window['cryptoState'] as () => FixtureState)(),
    behave: (change) => { (window['cryptoBehaviour'] as (given: Record<string, boolean>) => void)(change) },
    library: window['fixtureEthereum'] as Loaded['library']
  }
}

/** The chain of the run as the host reaches it through `context.use`: the answers of `reads`, and the refusals of the vectors' own network for every other read. */
const contextOver = (reads: Record<string, unknown> = {}): unknown => ({
  use: async () => new Proxy({}, { get: (_target, fn: string) => fn === 'then' ? undefined : async (...args: unknown[]) => Object.hasOwn(reads, fn) ? reads[fn] : await conformanceNet(fn, args) })
})

/** The wallet's own checks of an installed Crypto, over what the fixture's host provides; `strikes` collects the reason of each answer the wallet counted against it. */
function installed (loaded: Loaded, reads: Record<string, unknown> = {}, strikes: string[] = []): ReturnType<typeof createIntegrationCrypto> {
  const context = contextOver(reads)
  return createIntegrationCrypto({
    code: 'ETH_0_1',
    by: { id: 'fixture', name: 'Test Ethereum' },
    requires: ETH_REQUIRES,
    builtin: ETH_SPELLING,
    call: async (fn, args) => await (loaded.provided[fn] as (...given: unknown[]) => unknown)(context, ...args),
    strike: (reason) => { strikes.push(reason) }
  })
}

const KEY = conformanceKey()
const PUBLIC = secp256k1.getPublicKey(KEY, true)
const FROM = { accountId: 'a', path: CONFORMANCE_PATH, scheme: ETH_SCHEME, address: ethAddressFromKey(PUBLIC) ?? '' }

describe('the fixture Ethereum Crypto held to the vectors of ETH_0_1', () => {
  it('passes the vectors of the interface it answers and every behaviour vector the browser holds an installed Crypto to', async () => {
    const loaded = load()
    // The install runs the interface's vectors first, through the same four functions of the host.
    const interfaceReport = await runConformance(rules, async (fn, args) => await (loaded.provided[fn] as (...given: unknown[]) => unknown)(contextOver(), ...args))
    expect(interfaceReport.failed).toEqual([])
    expect(interfaceReport.ran).toBeGreaterThan(0)
    expect(interfaceReport.passed).toBe(interfaceReport.ran)
    const report = await runConformance(module, ethConformanceInvoke(() => installed(loaded)))
    expect(report.failed).toEqual([])
    const browsers = module.behaviour.vectors.filter((vector) => ['series', 'plan'].includes(module.functions[vector.fn]?.group ?? ''))
    expect(report.skipped).toBe(browsers.length)
    expect(report.passed).toBe(report.ran)
    expect(report.answered).toBeGreaterThanOrEqual(8)
  })

  it('fails the vectors when it spells an address another way', async () => {
    const loaded = load({ wrongAddress: true })
    const report = await runConformance(module, ethConformanceInvoke(() => installed(loaded)))
    expect(report.failed.length).toBeGreaterThan(0)
  })
})

describe('the fixture Ethereum Crypto answers', () => {
  it('counts what it was asked and refuses a coin and a call that are not its own', async () => {
    const loaded = load()
    const crypto = installed(loaded)
    expect(await crypto.addressFromKey(PUBLIC, { path: CONFORMANCE_PATH })).toBe(FROM.address)
    expect((await crypto.prepare({ name: 'sendSeries', args: [] }, FROM)).ok).toBe(false)
    expect(loaded.state().calls).toEqual({ addressFromKey: 1, prepare: 1, read: 0, finish: 0 })
    expect(loaded.state().prepared).toEqual(['sendSeries'])
    expect(await loaded.provided['addressFromKey']?.(contextOver(), 'BTC_0_1', PUBLIC)).toBeNull()
  })

  it('takes a series step with no gas at the node\'s estimate, and words each condition the browser hands back', async () => {
    const { provided } = load()
    const target = FROM.address
    const steps = [{ to: target, label: 'First' }, { to: target, gas: 90_000, checks: [{ to: target, data: Uint8Array.of(1, 2, 3, 4), result: Uint8Array.of(9) }] }]
    const context = contextOver({ chainId: 1, estimateGas: 52_000, getBlock: {}, gasPrice: '0x1' })
    const asked = await provided['prepare']?.(context, 'ETH_0_1', encodePlain({ name: 'sendSeries', args: [{ chainId: 1, steps }] }, 100_000), FROM, null, { origin: 'https://a.example' }) as { kind: string, many: string[], checks: string[] }
    expect(asked.kind).toBe('many')
    expect(asked.many.map((text) => decodePlain(text, 100_000))).toEqual([
      { name: 'signTransaction', args: [{ to: target, gas: 52_000, chainId: 1 }], label: 'First', estimated: true },
      { name: 'signTransaction', args: [{ to: target, gas: 90_000, chainId: 1 }] }
    ])
    const { request } = await provided['prepare']?.(context, 'ETH_0_1', asked.many[1], FROM, null, { place: 3 }) as { request: unknown }
    const read = async (checks: string | undefined) => await provided['read']?.(context, 'ETH_0_1', request, null, { checks }) as { conditions?: string[] }
    expect((await read(asked.checks[1])).conditions).toEqual([`Sent only if ${target} still answers 0x09`])
    expect((await read(asked.checks[0])).conditions).toBeUndefined()
  })

  it('is struck, and refused as failed, when it answers a request for another key or a field the request does not have', async () => {
    const call: CryptoOperation = { name: 'signMessage', args: [new TextEncoder().encode('hello')] }
    for (const [behaviour, reason] of [['otherPath', 'answered a request that is not the one the standard allows for the key it was sent'], ['extraField', 'answered a field the request does not have']] as const) {
      const strikes: string[] = []
      const crypto = installed(load({ [behaviour]: true }), {}, strikes)
      expect(await crypto.prepare(call, FROM), behaviour).toEqual({ ok: false, reason: 'failed' })
      expect(strikes, behaviour).toEqual([reason])
    }
    const strikes: string[] = []
    expect((await installed(load(), {}, strikes).prepare(call, FROM)).ok).toBe(true)
    expect(strikes).toEqual([])
  })

  it('reads a personal message in words of its own and a danger on each chip when it is made to', async () => {
    const loaded = load({ chips: true })
    const crypto = installed(loaded)
    const prepared = await crypto.prepare({ name: 'signMessage', args: [new TextEncoder().encode('Log in to the exchange')] }, FROM)
    if (!prepared.ok) throw new Error(`prepare refused: ${prepared.reason}`)
    expect(prepared.request).toMatchObject({ payloadType: 'eth-personal-message', path: CONFORMANCE_PATH, scheme: ETH_SCHEME })
    expect(prepared.request.payload[0]).toBe(2)
    const read = await crypto.read?.(prepared.request, undefined, [])
    expect(read).toMatchObject({ ok: true, facts: { headline: 'Sign a message', rows: [{ label: 'Message', value: 'Log in to the exchange' }] } })
    expect(read?.ok === true ? read.facts.chips.map((chip) => chip.kind) : []).toEqual(['danger', 'danger', 'danger', 'danger'])
    loaded.behave({ chips: false, noFacts: true })
    expect(await crypto.read?.(prepared.request, undefined, [])).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('answers a signature of a message as r, s and 27 or 28, whichever recovery id the Account gave', async () => {
    const crypto = installed(load())
    const call: CryptoOperation = { name: 'signMessage', args: [new TextEncoder().encode('hello')] }
    const prepared = await crypto.prepare(call, FROM)
    if (!prepared.ok) throw new Error('prepare refused')
    const signature = signEthPayload(prepared.request.payloadType, prepared.request.payload, KEY) as Uint8Array
    const finished = await crypto.finish(call, prepared.carry, signature, [])
    expect(finished.ok && finished.result instanceof Uint8Array ? bytesToHex(finished.result) : finished).toBe(`${bytesToHex(signature.slice(0, 64))}${(27 + (signature[64] as number)).toString(16)}`)
    expect(await crypto.finish(call, prepared.carry, signature.slice(0, 64), [])).toEqual({ ok: false, reason: 'failed' })
  })
})

describe('the fixture Ethereum Crypto fills a transaction', () => {
  const to = '0x3535353535353535353535353535353535353535'
  const sign = async (reads: Record<string, unknown>, argument: PlainValue): Promise<{ ok: true, raw: string } | { ok: false, reason: string }> => {
    const loaded = load()
    const crypto = installed(loaded, reads)
    const call: CryptoOperation = { name: 'signTransaction', args: [argument] }
    const prepared = await crypto.prepare(call, FROM)
    if (!prepared.ok) return { ok: false, reason: prepared.reason }
    const signature = signEthPayload(prepared.request.payloadType, prepared.request.payload, KEY) as Uint8Array
    const finished = await crypto.finish(call, prepared.carry, signature, [])
    return finished.ok && finished.result instanceof Uint8Array ? { ok: true, raw: `0x${bytesToHex(finished.result)}` } : { ok: false, reason: 'finish' }
  }

  it('from the node when the nonce, the gas and the fees are open, as one rule: the node\'s tip, and a cap of twice the base fee and the tip', async () => {
    const reads = { chainId: 1, getTransactionCount: 7, estimateGas: 21_000, getBlock: { baseFeePerGas: '0x64' }, maxPriorityFeePerGas: '0x5' }
    const signed = await sign(reads, { to, value: '0x10' })
    if (!signed.ok) throw new Error(signed.reason)
    const read = parseTransaction(signed.raw as `0x${string}`)
    expect(read).toMatchObject({ type: 'eip1559', chainId: 1, nonce: 7, gas: 21_000n, value: 16n, maxPriorityFeePerGas: 5n, maxFeePerGas: 205n })
    expect(read.to?.toLowerCase()).toBe(to)
    const legacy = await sign({ ...reads, getBlock: {}, gasPrice: '0x9' }, { to })
    if (!legacy.ok) throw new Error(legacy.reason)
    expect(parseTransaction(legacy.raw as `0x${string}`)).toMatchObject({ type: 'legacy', chainId: 1, gasPrice: 9n })
  })

  it('is unavailable when the node cannot answer, and refuses a field it does not know and another chain', async () => {
    expect(await sign({}, { to })).toEqual({ ok: false, reason: 'unavailable' })
    expect(await sign({ chainId: 1 }, { to, accessList: [] })).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await sign({ chainId: 1 }, { to, chainId: 5, nonce: 0, gas: 21_000, gasPrice: '0x1' })).toEqual({ ok: false, reason: 'bad-arguments' })
  })
})

describe('the pieces the fixture Ethereum Crypto is made of', () => {
  const { library } = load()
  const keccak = library['keccak256'] as (bytes: Uint8Array) => Uint8Array
  const addressOfKey = library['addressOfKey'] as (key: Uint8Array) => Uint8Array | null
  const checksum = library['checksum'] as (address: Uint8Array) => string
  const rlp = library['rlp'] as (item: unknown) => Uint8Array
  const unrlp = library['unrlp'] as (bytes: Uint8Array) => unknown

  it('hashes as Keccak-256 does, at every length a block boundary can fall on', () => {
    expect(bytesToHex(keccak(new Uint8Array()))).toBe('c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470')
    for (const length of [1, 31, 32, 135, 136, 137, 271, 272, 273, 500]) {
      const bytes = Uint8Array.from({ length }, (_, index) => (index * 7 + length) & 0xff)
      expect(bytesToHex(keccak(bytes)), String(length)).toBe(bytesToHex(keccak_256(bytes)))
    }
  })

  it('spells the address of a compressed or an uncompressed key as the browser does, and none for bytes that are no point', () => {
    for (const seed of ['a', 'b', 'c', 'd', 'e', 'f']) {
      const key = keccak_256(new TextEncoder().encode(seed))
      for (const compressed of [true, false]) {
        const found = addressOfKey(secp256k1.getPublicKey(key, compressed))
        expect(found === null ? null : checksum(found), `${seed} ${String(compressed)}`).toBe(ethAddressFromKey(secp256k1.getPublicKey(key, compressed)))
      }
    }
    expect(addressOfKey(new Uint8Array(33))).toBeNull()
    expect(addressOfKey(new Uint8Array(5))).toBeNull()
    expect(addressOfKey(Uint8Array.of(2, ...new Uint8Array(32).fill(0xff)))).toBeNull()
  })

  it('writes RLP and reads it back', () => {
    const item = [Uint8Array.of(1), new Uint8Array(), Uint8Array.from({ length: 60 }, (_, i) => i), [Uint8Array.of(0x7f), Uint8Array.of(0x80)], []]
    expect(unrlp(rlp(item))).toEqual(item)
    expect(bytesToHex(rlp(Uint8Array.of(0x7f)))).toBe('7f')
    expect(bytesToHex(rlp(Uint8Array.of(0x80)))).toBe('8180')
    expect(unrlp(Uint8Array.of(0x82, 1))).toBeNull()
  })
})
