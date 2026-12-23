// What a refused Bitcoin answer becomes in the signing flow of the real wallet: the Bitcoin Crypto judges it. A request it cannot finish gets the generic words and a note; an answer it says
// is not the Account's is named as its word; neither counts against an Account. The keys its finish reads are the ones asked of the Account before the person confirmed.
import { FIXTURE_ACCOUNT_ID } from './test-account.js'
import { hex } from '@scure/base'
import { SigHash } from '@scure/btc-signer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { SignRequest } from '../../../wallet/account.js'
import { signSimple } from '../../../packages/coin-lib/btc/bip322.js'
import { readPsbt } from '../../../packages/coin-lib/btc/psbt-inspect.js'
import { digestV0, ecdsaOver, edited, honest, keyAt, pubAt, withPartial } from '../../../packages/coin-lib/btc/tests/answer-fixtures.js'
import { BIP84, buildPsbt, MASTER_FINGERPRINT, ownScript } from '../../../packages/coin-lib/btc/tests/psbt-fixtures.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'

import { FIXTURE_CRYPTO_NAME } from './one-path-support.js'
import type { Replaced } from './one-path-support.js'
import { codeOf, walletFixture } from './wallet-fixture.js'
import type { FixtureOptions, WalletFixture } from './wallet-fixture.js'

const SAID = `${FIXTURE_CRYPTO_NAME} says the signature does not match the key of your account.`
const NOT_TAKEN = `${FIXTURE_CRYPTO_NAME} did not take the answer of your account, so nothing was signed.`
const PRINCIPAL = 'integration:https://acct.example#keys'
const outside = hex.decode('0014' + '11'.repeat(20))
const own = (index: number): Uint8Array => ownScript(BIP84(index), 'p2wpkh')
const spend = (over: Record<string, unknown> = {}) => ({ script: own(0), amount: 100_000n, path: BIP84(0), fingerprint: MASTER_FINGERPRINT, proof: true, ...over })
const change = { script: ownScript(BIP84(0, 1), 'p2wpkh'), amount: 9_000n, path: BIP84(0, 1) }
const notes: NewProblem[] = []

afterEach(() => {
  setProblemNoter(() => undefined)
  notes.length = 0
})

/** A payment of 90,000 sats out of one coin of the main address, with its 9,000 sat change coming back. */
const payment = (over: Record<string, unknown> = {}): Uint8Array => buildPsbt([spend(over)], [{ script: outside, amount: 90_000n }, change]).bytes

async function ready (options: FixtureOptions = {}): Promise<{ fixture: WalletFixture, tab: ReturnType<WalletFixture['newTab']> }> {
  setProblemNoter((problem) => { notes.push(problem); return 'id' })
  const fixture = await walletFixture(options)
  fixture.auto.answer = 'confirm'
  return { fixture, tab: fixture.newTab(1) }
}

/** Gives the person's Account the row of an installed one, which the wallet may count a lie against. */
function installed (fixture: WalletFixture): void {
  const row = fixture.flow.entryOf(FIXTURE_ACCOUNT_ID) as IntegrationEntry
  vi.spyOn(fixture.flow, 'entryOf').mockReturnValue({ ...row, builtIn: false, principal: PRINCIPAL } as IntegrationEntry)
}

/** The Account answers every request with `answer` of what it was sent. */
function answers (fixture: WalletFixture, answer: (request: SignRequest) => Uint8Array): void {
  fixture.operate.mockImplementation(async (_id, request) => ({ ok: true, signature: answer(request) }))
}

/** The signature by the key of the input, of a hash type no whole-transaction signer writes. */
function signedUnder (sent: Uint8Array, hashType: number): Uint8Array {
  const tx = readPsbt(sent)
  if (tx === null) throw new Error('not a PSBT')
  return withPartial(sent, 0, pubAt(BIP84(0)), ecdsaOver(digestV0(tx, 0, pubAt(BIP84(0)), hashType), keyAt(BIP84(0)), hashType))
}

describe('a Bitcoin request the Crypto cannot finish', () => {
  it('says which Crypto did not take the answer, leaves a note, logs the line as failed and strikes no Account, though the Account answered as its request said', async () => {
    const { fixture, tab } = await ready()
    installed(fixture)
    answers(fixture, (request) => signedUnder(request.payload, SigHash.NONE))
    // An input of the person's that lists its key origin and names such a hash type is refused before any sheet; without the origin it reaches the Account, and the Crypto cannot finish the answer.
    expect(await codeOf(fixture.call('BTC_0_1', 'signTransaction', [payment({ sighashType: SigHash.NONE, path: undefined })], { tab }))).toBe('unavailable')
    expect(fixture.sheets[0]?.failures).toEqual([NOT_TAKEN])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['failed'])
    expect(fixture.struck).toEqual([])
    expect(notes.map((note) => note.code)).toEqual(['crypto-refused-answer'])
  })

  it('is the same for an input with no amount to commit to: nothing proves it, the Account signs it, and no one is struck', async () => {
    const { fixture, tab } = await ready()
    installed(fixture)
    // Neither a witness UTXO nor the previous transaction: the Account signs it as its request said, and the answer that comes back cannot be judged against an amount.
    answers(fixture, (request) => edited(request.payload, (tx) => tx.updateInput(0, { partialSig: [[pubAt(BIP84(0)), Uint8Array.of(1)]] }, true)))
    const bare = buildPsbt([spend({ proof: false, noWitnessUtxo: true })], [{ script: outside, amount: 90_000n }, change]).bytes
    expect(await codeOf(fixture.call('BTC_0_1', 'signTransaction', [bare], { tab }))).toBe('unavailable')
    expect(fixture.struck).toEqual([])
    expect(notes.map((note) => note.code)).toEqual(['crypto-refused-answer'])
  })
})

describe('a Bitcoin answer the Crypto judged and refused', () => {
  it('shows whose word it is, strikes no Account, and leaves a note', async () => {
    const { fixture, tab } = await ready()
    installed(fixture)
    answers(fixture, (request) => edited(honest(request.payload), (tx) => tx.updateOutput(0, { amount: 95_000n }, true)))
    expect(await codeOf(fixture.call('BTC_0_1', 'signTransaction', [payment()], { tab }))).toBe('unavailable')
    expect(fixture.sheets[0]?.failures).toEqual([SAID])
    expect(fixture.struck).toEqual([])
    expect(notes.map((note) => note.code)).toEqual(['crypto-says-bad-signature'])
    expect(fixture.said.some((line) => line.includes('not of its key'))).toBe(true)
  })

  it('strikes nothing for the built-in Account, and a right answer signs as before', async () => {
    const { fixture, tab } = await ready()
    const signed = await fixture.call('BTC_0_1', 'signTransaction', [payment()], { tab }) as { txHex: string | null }
    expect(signed.txHex).toMatch(/^0[0-9a-f]+$/)
    expect(fixture.struck).toEqual([])
    expect(notes).toEqual([])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['signed'])
  })
})

describe('the keys the check of a Bitcoin answer reads', () => {
  it('are asked of the Account before the person confirms, and never after it answered, so an Account that refuses a later question cannot fail a right answer', async () => {
    const { fixture, tab } = await ready()
    installed(fixture)
    const real = fixture.account.accountGetKey.bind(fixture.account)
    const late: string[] = []
    vi.spyOn(fixture.account, 'accountGetKey').mockImplementation(async (id, request, scope) => {
      if (fixture.operate.mock.calls.length > 0) {
        late.push(request.path)
        return { ok: false, reason: 'failed' }
      }
      return await real(id, request, scope)
    })
    const signed = await fixture.call('BTC_0_1', 'signTransaction', [payment()], { tab }) as { txHex: string | null }
    expect(signed.txHex).toMatch(/^0[0-9a-f]+$/)
    expect(late).toEqual([])
    expect(fixture.struck).toEqual([])
    expect(notes).toEqual([])
  })

  it('leave out the script of a key the Account gave none of when it was asked, as the sheet does, and the answer is judged by what is left', async () => {
    const { fixture, tab } = await ready()
    installed(fixture)
    const real = fixture.account.accountGetKey.bind(fixture.account)
    vi.spyOn(fixture.account, 'accountGetKey').mockImplementation(async (id, request, scope) => request.path === BIP84(0, 1) ? { ok: false, reason: 'path-not-served' } : await real(id, request, scope))
    const signed = await fixture.call('BTC_0_1', 'signTransaction', [payment()], { tab }) as { txHex: string | null }
    expect(signed.txHex).toMatch(/^0[0-9a-f]+$/)
    expect(fixture.struck).toEqual([])
  })

  it('are the ones prepare named, asked before any sheet is shown, so finish has them whatever the reading answered', async () => {
    const finish = vi.fn<Replaced>(async (_args, own) => await own())
    const { fixture, tab } = await ready({ replace: { read: async () => ({ ok: false, reason: 'unavailable' }), finish } })
    installed(fixture)
    const sheetsAtAsk: number[] = []
    const real = fixture.account.accountGetKey.bind(fixture.account)
    vi.spyOn(fixture.account, 'accountGetKey').mockImplementation(async (id, request, scope) => {
      if (request.path === BIP84(0)) sheetsAtAsk.push(fixture.sheets.length)
      return await real(id, request, scope)
    })
    const text = new TextEncoder().encode('prove it')
    answers(fixture, (request) => signSimple(text, keyAt(request.path), ownScript(request.path, 'p2wpkh')) as Uint8Array)
    await fixture.call('BTC_0_1', 'signMessage', ['prove it'], { tab })
    expect(sheetsAtAsk[0]).toBe(0)
    expect((finish.mock.calls[0]?.[0][4] as Array<{ path: string }>).map((key) => key.path)).toEqual([BIP84(0)])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['signed'])
  })
})
