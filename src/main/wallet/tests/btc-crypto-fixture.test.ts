// test:changed reads test/apps/integrations/btc-crypto-fixture/
// The fixture Bitcoin Crypto (`test/apps/integrations/btc-crypto-fixture/`) held to what an installed Crypto of BTC_0_1 is held to at install: the vectors of the interface it answers and every
// behaviour vector of the standard, through the wallet's own checks of an installed Crypto, and its pieces (SHA-256, RIPEMD-160, the spelling of an address, the reading of a PSBT) against the
// libraries the browser uses.
import { readFileSync } from 'node:fs'
import { ripemd160 } from '@noble/hashes/legacy.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { Transaction } from '@scure/btc-signer'
import { describe, expect, it } from 'vitest'
import { runConformance } from '../../../standards/conformance.js'
import rulesModule from '../../../standards/official/crypto-rules-0-2.json'
import btcModule from '../../../standards/official/btc-0-1.json'
import type { StandardModule } from '../../../standards/module-format.js'
import type { CryptoOperation } from '../../../wallet/crypto.js'
import { encodeAddress } from '../../../wallet/btc/btc-address.js'
import { BTC_REQUIRES, BTC_SPELLING, btcAddressFromKey } from '../../../wallet/btc/btc-code.js'
import { CONFORMANCE_PATH, btcConformanceFor } from '../../../wallet/btc/conformance.js'
import { ECDSA_SCHEME } from '../../../wallet/btc/btc-paths.js'
import { BIP84, BIP86, MASTER_FINGERPRINT, buildPsbt, ownAddress, ownScript, privateKeyAt, publicKeyAt } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { signBtcPayload } from '../../../wallet/sign-payloads/btc.js'
import { createIntegrationCrypto } from '../integration-crypto.js'

const module = btcModule as unknown as StandardModule
const rules = rulesModule as unknown as StandardModule
const FOLDER = new URL('../../../../test/apps/integrations/btc-crypto-fixture/files/', import.meta.url)

type Provided = Record<string, (context: unknown, ...args: unknown[]) => unknown>
interface FixtureState { calls: Record<string, number>, prepared: string[], behaviour: Record<string, boolean> }
interface Loaded { readonly provided: Provided, readonly state: () => FixtureState, readonly behave: (change: Record<string, boolean>) => void, readonly library: Record<string, (...args: never[]) => unknown> }

/** The fixture's two scripts, run the way a page runs them: `window` holds what the browser gives its host, and `provide` keeps what the page answers. */
function load (defaults: Record<string, boolean> = {}): Loaded {
  let provided: Provided = {}
  const window: Record<string, unknown> = { cryptoDefaults: defaults, orivonIntegration: { provide: (_code: string, implementation: Provided) => { provided = implementation } } }
  for (const file of ['bitcoin.js', 'crypto.js']) new Function('window', readFileSync(new URL(file, FOLDER), 'utf8'))(window)
  return {
    provided,
    state: () => (window['cryptoState'] as () => FixtureState)(),
    behave: (change) => { (window['cryptoBehaviour'] as (given: Record<string, boolean>) => void)(change) },
    library: window['fixtureBitcoin'] as Loaded['library']
  }
}

/** The wallet's own checks of an installed Crypto, over what the fixture's host provides; `strikes` collects the reason of each answer the wallet counted against it. */
function installed (loaded: Loaded, strikes: string[] = []): ReturnType<typeof createIntegrationCrypto> {
  return createIntegrationCrypto({
    code: 'BTC_0_1',
    by: { id: 'fixture', name: 'Test Bitcoin' },
    requires: BTC_REQUIRES,
    builtin: BTC_SPELLING,
    call: async (fn, args) => await (loaded.provided[fn] as (...given: unknown[]) => unknown)({}, ...args),
    strike: (reason) => { strikes.push(reason) }
  })
}

const PUBLIC = publicKeyAt(CONFORMANCE_PATH)
const FROM = { accountId: 'a', path: CONFORMANCE_PATH, scheme: ECDSA_SCHEME, address: ownAddress(CONFORMANCE_PATH, 'p2wpkh') }
const OUTSIDE = Uint8Array.of(0, 20, ...new Uint8Array(20).fill(0x11))
const RECEIVE = BIP84(0)
const CHANGE = BIP84(0, 1)
const keysOf = (...paths: string[]): { scheme: string, path: string, publicKey: Uint8Array }[] => paths.map((path) => ({ scheme: ECDSA_SCHEME, path, publicKey: publicKeyAt(path) }))

/** A payment of 90,000 sats out of a coin of 100,000 whose previous transaction is attached, with 1,000 left to the fee. */
const payment = (): Uint8Array => buildPsbt([{ script: ownScript(RECEIVE, 'p2wpkh'), amount: 100_000n, path: RECEIVE, fingerprint: MASTER_FINGERPRINT, proof: true }], [{ script: OUTSIDE, amount: 89_000n }, { script: ownScript(CHANGE, 'p2wpkh'), amount: 10_000n, path: CHANGE }]).bytes
/** What the Account's device signs for a request the Crypto made: the transaction with the signature of every input of its own, as the browser's own signer makes it. */
const deviceSigns = (request: { path: string, payloadType: string, payload: Uint8Array, context: Record<string, string> }): Uint8Array => {
  const outcome = signBtcPayload({ scheme: ECDSA_SCHEME, ...request }, { fingerprint: MASTER_FINGERPRINT, privateKeyAt })
  if (!outcome.ok) throw new Error(`the device could not sign: ${outcome.reason}`)
  return outcome.signature
}

describe('the fixture Bitcoin Crypto held to the vectors of BTC_0_1', () => {
  it('passes the vectors of the interface it answers and every behaviour vector the browser holds an installed Crypto to', async () => {
    const loaded = load()
    const interfaceReport = await runConformance(rules, async (fn, args) => await (loaded.provided[fn] as (...given: unknown[]) => unknown)({}, ...args))
    expect(interfaceReport.failed).toEqual([])
    expect(interfaceReport.ran).toBeGreaterThan(0)
    expect(interfaceReport.passed).toBe(interfaceReport.ran)
    const report = await runConformance(module, btcConformanceFor(installed(loaded)))
    expect(report.failed).toEqual([])
    expect(report.passed).toBe(report.ran)
    expect(report.ran).toBeGreaterThanOrEqual(5)
    expect(loaded.state().calls['finish']).toBeGreaterThan(0)
  })

  it('fails the vectors when it spells an address another way', async () => {
    const report = await runConformance(module, btcConformanceFor(installed(load({ wrongAddress: true }))))
    expect(report.failed.length).toBeGreaterThan(0)
  })
})

describe('the fixture Bitcoin Crypto answers', () => {
  it('the address the browser spells, for each kind and network, and none where the browser spells none', async () => {
    const loaded = load()
    const ask = (key: Uint8Array, path: string, format: string | null): unknown => loaded.provided['addressFromKey']?.({}, 'BTC_0_1', key, path, format)
    const asks: Array<[string, string | null]> = [[BIP84(0), null], [BIP84(3, 1), null], [BIP84(0, 0, 1), null], [BIP84(0, 0, 1), 'p2wpkh-testnet'], [BIP84(0, 0, 1), 'p2wpkh-regtest'], [BIP86(0), null], [BIP86(2, 1), 'p2tr'], [BIP86(0, 0, 1), 'p2tr-regtest'], [BIP86(0, 0, 1), 'p2tr-testnet']]
    for (const [path, format] of asks) {
      const key = publicKeyAt(path)
      expect(ask(key, path, format), `${path} ${String(format)}`).toBe(btcAddressFromKey(key, { path, ...(format === null ? {} : { format }) }))
      expect(ask(key, path, format)).toEqual(expect.stringMatching(/^(bc|tb|bcrt)1[qp]/))
    }
    for (const [path, format] of [[BIP84(0), 'p2tr'], [BIP84(0), 'p2wpkh-testnet'], [BIP86(0), 'p2wpkh'], [BIP84(0), 'taproot'], ["m/44'/0'/0'/0/0", null], ["m/84'/0'/0'/0", null]] as const) {
      expect(ask(publicKeyAt(BIP84(0)), path, format), `${path} ${format ?? ''}`).toBeNull()
    }
    expect(ask(new Uint8Array(32), BIP84(0), null)).toBeNull()
    expect(ask(PUBLIC, BIP84(0), null)).toBe(FROM.address)
    expect(await loaded.provided['addressFromKey']?.({}, 'ETH_0_1', PUBLIC, BIP84(0), null)).toBeNull()
    expect(loaded.state().calls['addressFromKey']).toBeGreaterThan(10)
  })

  it('counts what it was asked and refuses a coin, a call and a path that are not its own', async () => {
    const loaded = load()
    const crypto = installed(loaded)
    expect((await crypto.prepare({ name: 'sendSeries', args: [] }, FROM)).ok).toBe(false)
    expect((await crypto.prepare({ name: 'signMessage', args: ['hi'] }, { ...FROM, path: BIP84(0, 0, 1) })).ok).toBe(false)
    expect((await crypto.prepare({ name: 'signMessage', args: ['hi'] }, FROM)).ok).toBe(true)
    expect(loaded.state().calls).toEqual({ addressFromKey: 0, prepare: 3, read: 0, finish: 0 })
    expect(loaded.state().prepared).toEqual(['sendSeries', 'signMessage', 'signMessage'])
    expect(await loaded.provided['prepare']?.({}, 'ETH_0_1', JSON.stringify({ name: 'signMessage', args: ['hi'] }), FROM)).toEqual({ ok: false, reason: 'bad-arguments' })
  })

  it('refuses bytes that are no PSBT, whatever they carry, and a message that is not text', async () => {
    const crypto = installed(load())
    const good = payment()
    const cases: Array<[string, Uint8Array | string | number]> = [['no magic', Uint8Array.of(0, 1, 2)], ['magic only', Uint8Array.of(0x70, 0x73, 0x62, 0x74, 0xff)], ['cut short', good.slice(0, good.length - 3)], ['trailing byte', Uint8Array.from([...good, 0])], ['empty', new Uint8Array()]]
    for (const [name, psbt] of cases) expect(await crypto.prepare({ name: 'signTransaction', args: [psbt] }, FROM), name).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await crypto.prepare({ name: 'signTransaction', args: ['00'] }, FROM)).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await crypto.prepare({ name: 'signMessage', args: [5] }, FROM)).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await crypto.prepare({ name: 'signTransaction', args: [good] }, FROM)).toMatchObject({ ok: true })
  })

  it('is struck, and refused as failed, when it answers a request for another key or a field the request does not have', async () => {
    const call: CryptoOperation = { name: 'signMessage', args: ['hello'] }
    for (const [behaviour, reason] of [['otherPath', 'answered a request that is not the one the standard allows for the key it was sent'], ['extraField', 'answered a field the request does not have']] as const) {
      const strikes: string[] = []
      expect(await installed(load({ [behaviour]: true }), strikes).prepare(call, FROM), behaviour).toEqual({ ok: false, reason: 'failed' })
      expect(strikes, behaviour).toEqual([reason])
    }
    const strikes: string[] = []
    expect((await installed(load(), strikes).prepare(call, FROM)).ok).toBe(true)
    expect(strikes).toEqual([])
  })
})

describe('the fixture Bitcoin Crypto reads a request', () => {
  it('a payment as who is paid what, what comes back to the person and the fee, in words of its own, and shows every output as a payment with no key given', async () => {
    const loaded = load({ chips: true })
    const crypto = installed(loaded)
    const prepared = await crypto.prepare({ name: 'signTransaction', args: [payment()] }, FROM)
    if (!prepared.ok) throw new Error(`prepare refused: ${prepared.reason}`)
    expect(prepared.request).toMatchObject({ payloadType: 'btc-psbt', path: CONFORMANCE_PATH, scheme: ECDSA_SCHEME, context: { chain: 'bitcoin', network: 'mainnet' } })
    const outside = encodeAddress(OUTSIDE, 'mainnet')
    const own = encodeAddress(ownScript(CHANGE, 'p2wpkh'), 'mainnet')
    const read = await crypto.read?.(prepared.request, undefined, keysOf(RECEIVE, CHANGE))
    expect(read).toMatchObject({ ok: true, facts: { headline: 'Send 89000 sats', rows: [{ label: 'Pays', value: `89000 sats to ${outside}` }, { label: 'Back to you', value: `10000 sats to ${own}` }, { label: 'Fee', value: '1000 sats' }] } })
    expect(read?.ok === true ? read.facts.chips.map((chip) => chip.kind) : []).toEqual(['danger', 'danger', 'danger', 'danger'])
    const unowned = await crypto.read?.(prepared.request, undefined, [])
    expect(unowned).toMatchObject({ ok: true, facts: { headline: 'Send 99000 sats' } })
    loaded.behave({ chips: false, noFacts: true })
    expect(await crypto.read?.(prepared.request, undefined, [])).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('a message as the address that signs and the words, and says no more of bytes that are no request', async () => {
    const crypto = installed(load())
    const prepared = await crypto.prepare({ name: 'signMessage', args: ['Log in to the exchange'] }, FROM)
    if (!prepared.ok) throw new Error(`prepare refused: ${prepared.reason}`)
    expect(prepared.request).toMatchObject({ payloadType: 'btc-bip322' })
    expect(await crypto.read?.(prepared.request, undefined, [])).toMatchObject({ ok: true, facts: { headline: 'Sign a message', rows: [{ label: 'Address', value: FROM.address }, { label: 'Message', value: 'Log in to the exchange' }] } })
    expect(await crypto.read?.({ ...prepared.request, payload: Uint8Array.of(1, 2, 3) }, undefined, [])).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await crypto.read?.({ ...prepared.request, payloadType: 'btc-psbt', payload: Uint8Array.of(1, 2, 3) }, undefined, [])).toEqual({ ok: false, reason: 'bad-arguments' })
  })
})

describe('the fixture Bitcoin Crypto finishes', () => {
  const call = (psbt: Uint8Array): CryptoOperation => ({ name: 'signTransaction', args: [psbt] })

  it('a payment the device signed as the signed PSBT and the transaction its witness makes, which holds the outputs that were asked and a signature of the key', async () => {
    const crypto = installed(load())
    const psbt = payment()
    const prepared = await crypto.prepare(call(psbt), FROM)
    if (!prepared.ok) throw new Error('prepare refused')
    const signature = deviceSigns(prepared.request)
    const finished = await crypto.finish(call(psbt), prepared.carry, signature, keysOf(RECEIVE))
    if (!finished.ok) throw new Error(`finish refused: ${finished.reason}`)
    const result = finished.result as { psbt: Uint8Array, txHex: string | null }
    expect(bytesToHex(result.psbt)).toBe(bytesToHex(signature))
    const tx = Transaction.fromRaw(Buffer.from(result.txHex ?? '', 'hex'), { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true })
    expect([tx.getOutput(0).amount, tx.getOutput(1).amount]).toEqual([89_000n, 10_000n])
    expect(tx.getInput(0).finalScriptWitness?.length).toBe(2)
    expect(bytesToHex(tx.getInput(0).finalScriptWitness?.[1] ?? new Uint8Array())).toBe(bytesToHex(publicKeyAt(RECEIVE)))
  })

  it('refuses an answer that is another payment, one that carries no signature of a key the Account gave, and a signature that is no PSBT', async () => {
    const crypto = installed(load())
    const psbt = payment()
    const prepared = await crypto.prepare(call(psbt), FROM)
    if (!prepared.ok) throw new Error('prepare refused')
    const other = buildPsbt([{ script: ownScript(RECEIVE, 'p2wpkh'), amount: 100_000n, path: RECEIVE, fingerprint: MASTER_FINGERPRINT, proof: true }], [{ script: OUTSIDE, amount: 99_000n }]).bytes
    const otherRequest = { ...prepared.request, payload: other }
    expect(await crypto.finish(call(psbt), prepared.carry, deviceSigns(otherRequest), keysOf(RECEIVE))).toEqual({ ok: false, reason: 'bad-signature' })
    expect(await crypto.finish(call(psbt), prepared.carry, psbt, keysOf(RECEIVE))).toEqual({ ok: false, reason: 'bad-signature' })
    expect(await crypto.finish(call(psbt), prepared.carry, deviceSigns(prepared.request), keysOf(CHANGE))).toEqual({ ok: false, reason: 'bad-signature' })
    expect(await crypto.finish(call(psbt), prepared.carry, Uint8Array.of(1, 2, 3), keysOf(RECEIVE))).toEqual({ ok: false, reason: 'bad-signature' })
    expect(await crypto.finish(call(psbt), undefined, deviceSigns(prepared.request), keysOf(RECEIVE))).toEqual({ ok: false, reason: 'failed' })
  })

  it('a message as the base64 of the signature the Account gave, and nothing for a call or a signature it cannot finish', async () => {
    const crypto = installed(load())
    const message: CryptoOperation = { name: 'signMessage', args: ['hello'] }
    const prepared = await crypto.prepare(message, FROM)
    if (!prepared.ok) throw new Error('prepare refused')
    const signature = deviceSigns(prepared.request)
    expect(await crypto.finish(message, prepared.carry, signature, keysOf(CONFORMANCE_PATH))).toEqual({ ok: true, result: Buffer.from(signature).toString('base64') })
    expect(await crypto.finish(message, prepared.carry, new Uint8Array(), [])).toEqual({ ok: false, reason: 'failed' })
    expect(await crypto.finish({ name: 'sendSeries', args: [] }, undefined, signature, [])).toEqual({ ok: false, reason: 'unsupported-operation' })
  })
})

describe('the pieces the fixture Bitcoin Crypto is made of', () => {
  const { library } = load()
  const hash = (name: string) => library[name] as unknown as (bytes: Uint8Array) => Uint8Array
  const sample = (length: number): Uint8Array => Uint8Array.from({ length }, (_, index) => (index * 7 + length) & 0xff)
  const LENGTHS = [0, 1, 31, 32, 55, 56, 63, 64, 65, 119, 120, 127, 128, 500]

  it('hashes as SHA-256 and RIPEMD-160 do, at every length a block boundary can fall on', () => {
    for (const length of LENGTHS) {
      expect(bytesToHex(hash('sha256')(sample(length))), `sha256 ${String(length)}`).toBe(bytesToHex(sha256(sample(length))))
      expect(bytesToHex(hash('ripemd160')(sample(length))), `ripemd160 ${String(length)}`).toBe(bytesToHex(ripemd160(sample(length))))
    }
  })

  it('tweaks a key as BIP-341 does with no script tree, and none for a value that is no point of the curve', () => {
    const tweaked = hash('tweakedKey')
    for (const path of [BIP86(0), BIP86(1), BIP86(0, 1), BIP86(5, 0, 1)]) {
      const script = ownScript(path, 'p2tr')
      expect(bytesToHex(tweaked(publicKeyAt(path).slice(1))), path).toBe(bytesToHex(script.slice(2)))
    }
    expect(tweaked(new Uint8Array(32).fill(0xff))).toBeNull()
  })

  it('spells a witness program as bech32 and bech32m do', () => {
    const spell = library['segwitAddress'] as unknown as (hrp: string, version: number, program: Uint8Array) => string
    expect(spell('bc', 0, ownScript(RECEIVE, 'p2wpkh').slice(2))).toBe(ownAddress(RECEIVE, 'p2wpkh'))
    expect(spell('bcrt', 1, ownScript(BIP86(0), 'p2tr').slice(2))).toBe(ownAddress(BIP86(0), 'p2tr', 'regtest'))
    expect(spell('tb', 0, new Uint8Array(32).fill(7))).toBe(encodeAddress(Uint8Array.of(0, 32, ...new Uint8Array(32).fill(7)), 'testnet'))
  })
})
