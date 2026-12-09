// test:changed reads test/apps/integrations/crypto-fixture/
// The fixture Nostr Crypto (`test/apps/integrations/crypto-fixture/`) held to what an installed Crypto of NOSTR_0_1 is held to at install: the vectors of the interface it answers and every behaviour
// vector of the standard, through the wallet's own checks of an installed Crypto, and its pieces (the npub of a key, the id of an event) against the browser's own.
import { readFileSync } from 'node:fs'
import { schnorr } from '@noble/curves/secp256k1'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { runConformance } from '../../../standards/conformance.js'
import nostrModule from '../../../standards/official/nostr-0-1.json'
import rulesModule from '../../../standards/official/crypto-rules-0-2.json'
import table from '../../../standards/coins/nostr-0-1.vectors.json'
import type { StandardModule } from '../../../standards/module-format.js'
import type { CryptoOperation } from '../../../wallet/crypto.js'
import { computeEventId } from '../../../wallet/nostr/nip01.js'
import { CONFORMANCE_ACCOUNT_ID, createConformanceAccount, NOSTR_CONFORMANCE, nostrConformanceInvoke } from '../../../wallet/nostr/conformance.js'
import { NOSTR_REQUIRES, NOSTR_SCHEME, NOSTR_SPELLING } from '../../../wallet/nostr/nostr-code.js'
import { createIntegrationCrypto } from '../integration-crypto.js'

const module = nostrModule as unknown as StandardModule
const rules = rulesModule as unknown as StandardModule
const SCRIPT = new URL('../../../../test/apps/integrations/crypto-fixture/files/crypto.js', import.meta.url)

type Provided = Record<string, (context: unknown, ...args: unknown[]) => unknown>
interface FixtureState { calls: Record<string, number>, behaviour: Record<string, boolean>, lastKeys?: number }
interface Loaded { readonly provided: Provided, readonly state: () => FixtureState, readonly behave: (change: Record<string, boolean>) => void }

/** The fixture's script, run the way a page runs it: `window` holds what the browser gives its host, and `provide` keeps what the page answers. */
function load (defaults: Record<string, boolean> = {}): Loaded {
  let provided: Provided = {}
  const window: Record<string, unknown> = { cryptoDefaults: defaults, orivonIntegration: { provide: (_code: string, implementation: Provided) => { provided = implementation } } }
  new Function('window', readFileSync(SCRIPT, 'utf8'))(window)
  return {
    provided,
    state: () => (window['cryptoState'] as () => FixtureState)(),
    behave: (change) => { (window['cryptoBehaviour'] as (given: Record<string, boolean>) => void)(change) }
  }
}

/** The wallet's own checks of an installed Crypto, over what the fixture's host provides; `strikes` collects the reason of each answer the wallet counted against it. */
function installed (loaded: Loaded, strikes: string[] = []): ReturnType<typeof createIntegrationCrypto> {
  return createIntegrationCrypto({
    code: 'NOSTR_0_1',
    by: { id: 'fixture', name: 'Test Nostr' },
    requires: NOSTR_REQUIRES,
    builtin: NOSTR_SPELLING,
    call: async (fn, args) => await (loaded.provided[fn] as (...given: unknown[]) => unknown)({}, ...args),
    strike: (reason) => { strikes.push(reason) }
  })
}

const [first] = table.nip06
const PUBLIC = hexToBytes(first?.xOnlyPublicKey ?? '')
const NPUB = first?.npub ?? ''
const FROM = { accountId: 'a', path: NOSTR_CONFORMANCE.path, scheme: NOSTR_SCHEME, address: NPUB }
const sign = (content = 'hello nostr'): CryptoOperation => ({ name: 'signEvent', args: [{ createdAt: 1_700_000_000, kind: 1, tags: [['t', 'orivon']], content }] as CryptoOperation['args'] })

describe('the fixture Nostr Crypto held to the vectors of NOSTR_0_1', () => {
  it('passes the vectors of the interface it answers and every behaviour vector the browser holds an installed Crypto to', async () => {
    const loaded = load()
    // The install runs the interface's vectors first, through the same four functions of the host.
    const interfaceReport = await runConformance(rules, async (fn, args) => await (loaded.provided[fn] as (...given: unknown[]) => unknown)({}, ...args))
    expect(interfaceReport.failed).toEqual([])
    expect(interfaceReport.ran).toBeGreaterThan(0)
    expect(interfaceReport.passed).toBe(interfaceReport.ran)
    const report = await runConformance(module, nostrConformanceInvoke(installed(loaded), createConformanceAccount()))
    expect(report.failed).toEqual([])
    expect(report.passed).toBe(report.ran)
    expect(report.ran).toBe(module.behaviour.vectors.length)
    expect(report.answered).toBeGreaterThanOrEqual(3)
  })

  it('fails the vectors when it spells an address another way', async () => {
    const report = await runConformance(module, nostrConformanceInvoke(installed(load({ wrongAddress: true })), createConformanceAccount()))
    expect(report.failed.map((failure) => failure.fn)).toContain('getPublicKey')
  })
})

describe('the fixture Nostr Crypto answers', () => {
  it('counts what it was asked and refuses a coin and a call that are not its own', async () => {
    const loaded = load()
    const crypto = installed(loaded)
    expect(await crypto.addressFromKey(PUBLIC, { path: NOSTR_CONFORMANCE.path })).toBe(NPUB)
    expect(await crypto.addressFromKey(Uint8Array.of(2, ...PUBLIC), { path: NOSTR_CONFORMANCE.path }), 'the compressed key of an Account').toBe(NPUB)
    expect((await crypto.prepare({ name: 'nip44Encrypt', args: [first?.xOnlyPublicKey ?? '', 'text'] }, FROM)).ok).toBe(false)
    expect(loaded.state().calls).toEqual({ addressFromKey: 2, prepare: 1, read: 0, finish: 0 })
    expect(await loaded.provided['addressFromKey']?.({}, 'BTC_0_1', PUBLIC)).toBeNull()
  })

  it('is struck, and refused as failed, when it answers a request for another key or a field the request does not have', async () => {
    for (const [behaviour, reason] of [['otherPath', 'answered a request that is not the one the standard allows for the key it was sent'], ['extraField', 'answered a field the request does not have']] as const) {
      const strikes: string[] = []
      const crypto = installed(load({ [behaviour]: true }), strikes)
      expect(await crypto.prepare(sign(), FROM), behaviour).toEqual({ ok: false, reason: 'failed' })
      expect(strikes, behaviour).toEqual([reason])
    }
    const strikes: string[] = []
    expect((await installed(load(), strikes).prepare(sign(), FROM)).ok).toBe(true)
    expect(strikes).toEqual([])
  })

  it('refuses an event the standard refuses, and a key that is not the one the request is for', async () => {
    const crypto = installed(load())
    for (const args of [[{ createdAt: -1, kind: 1, tags: [], content: 'x' }], [{ createdAt: 1, kind: 1, tags: [], content: 'x', pubkey: first?.xOnlyPublicKey }], [], [{ createdAt: 1, kind: 70_000, tags: [], content: 'x' }]]) {
      expect(await crypto.prepare({ name: 'signEvent', args } as CryptoOperation, FROM), JSON.stringify(args)).toEqual({ ok: false, reason: 'bad-arguments' })
    }
    expect(await crypto.prepare(sign(), { ...FROM, address: 'npub1abc' })).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await crypto.prepare(sign(), { ...FROM, scheme: 'secp256k1-ecdsa' })).toEqual({ ok: false, reason: 'bad-arguments' })
  })

  it('reads a note in words of its own and a danger on each chip when it is made to', async () => {
    const loaded = load({ chips: true })
    const crypto = installed(loaded)
    const prepared = await crypto.prepare(sign('signed by an Account'), FROM)
    if (!prepared.ok) throw new Error(`prepare refused: ${prepared.reason}`)
    expect(prepared.request).toMatchObject({ payloadType: 'nostr-event', path: NOSTR_CONFORMANCE.path, scheme: NOSTR_SCHEME })
    const read = await crypto.read?.(prepared.request, undefined, [])
    expect(read).toMatchObject({ ok: true, facts: { headline: 'Test Nostr reads a note of kind 1', rows: [{ label: 'Note', value: 'signed by an Account' }] } })
    expect(read?.ok === true ? read.facts.chips.map((chip) => chip.kind) : []).toEqual(['danger', 'danger', 'danger', 'danger'])
    loaded.behave({ chips: false, noFacts: true })
    expect(await crypto.read?.(prepared.request, undefined, [])).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('answers the event with the id NIP-01 gives it and the Account\'s signature, and nothing for a signature that is not 64 bytes', async () => {
    const loaded = load()
    const crypto = installed(loaded)
    const call = sign()
    const prepared = await crypto.prepare(call, FROM)
    if (!prepared.ok) throw new Error('prepare refused')
    const signed = await createConformanceAccount().accountOperate(CONFORMANCE_ACCOUNT_ID, prepared.request)
    if (!signed.ok) throw new Error(`the Account did not sign: ${signed.reason}`)
    const finished = await crypto.finish(call, prepared.carry, signed.signature, [])
    if (!finished.ok) throw new Error(`finish refused: ${finished.reason}`)
    const event = finished.result as { id: string, pubkey: string, createdAt: number, kind: number, tags: string[][], content: string, sig: string }
    expect(event).toMatchObject({ pubkey: first?.xOnlyPublicKey, createdAt: 1_700_000_000, kind: 1, tags: [['t', 'orivon']], content: 'hello nostr', sig: bytesToHex(signed.signature) })
    expect(event.id).toBe(await computeEventId({ created_at: event.createdAt, kind: event.kind, tags: event.tags, content: event.content, pubkey: event.pubkey }))
    expect(schnorr.verify(hexToBytes(event.sig), hexToBytes(event.id), PUBLIC)).toBe(true)
    expect(loaded.state().calls).toMatchObject({ prepare: 1, finish: 1 })
    expect(loaded.state().lastKeys, 'the browser handed no keys, since none were asked for').toBe(0)
    expect(await crypto.finish(call, prepared.carry, signed.signature.slice(0, 63), [])).toEqual({ ok: false, reason: 'failed' })
    expect(await crypto.finish(call, undefined, signed.signature, [])).toEqual({ ok: false, reason: 'failed' })
  })
})

describe('the npub the fixture Nostr Crypto spells', () => {
  it('is the browser\'s own for every key of the vectors, from the x-only key or the compressed one, and none for bytes that are no key', async () => {
    const { provided } = load()
    const spell = async (key: Uint8Array): Promise<unknown> => await provided['addressFromKey']?.({}, 'NOSTR_0_1', key)
    for (const row of table.nip06) {
      const x = hexToBytes(row.xOnlyPublicKey)
      expect(await spell(x), row.source).toBe(row.npub)
      expect(await spell(Uint8Array.of(3, ...x)), row.source).toBe(row.npub)
    }
    expect(await spell(new Uint8Array(5))).toBeNull()
    expect(await spell(new Uint8Array(34))).toBeNull()
  })
})
