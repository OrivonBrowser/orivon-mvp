// Whose fault a refused Bitcoin answer is, in the signing flow of the real wallet: an answer judged against a request that could be judged and failing is the Account's
// (the bad-signature words and a strike); a request the wallet could not judge is nobody's (the generic words, a note for a report, and no strike). And the keys the check
// reads are the ones the wallet asked the Account for before the person confirmed: the Account is never asked for one after it answered.
import { FIXTURE_ACCOUNT_ID } from './test-account.js'
import { hex } from '@scure/base'
import { SigHash } from '@scure/btc-signer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { SignRequest } from '../../../wallet/account.js'
import { signSimple } from '../../../wallet/btc/bip322.js'
import { readPsbt } from '../../../wallet/btc/psbt-inspect.js'
import { digestV0, ecdsaOver, edited, honest, keyAt, pubAt, withPartial } from '../../../wallet/btc/tests/answer-fixtures.js'
import { BIP84, buildPsbt, MASTER_FINGERPRINT, ownScript } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'

import { codeOf, walletFixture } from './wallet-fixture.js'
import type { WalletFixture } from './wallet-fixture.js'

/** What the signing flow asked `pinKeysFor` for, and how many sheets were open when it did; the real function still runs. */
const pinning = vi.hoisted(() => ({ calls: [] as Array<{ path: string, payloadType: string, sheetsOpen: number }>, sheetsOpen: (): number => 0 }))
vi.mock('../answer-finish.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../answer-finish.js')>()
  return {
    ...original,
    pinKeysFor: async (session: Parameters<typeof original.pinKeysFor>[0], request: Parameters<typeof original.pinKeysFor>[1]) => {
      pinning.calls.push({ path: request.path, payloadType: request.payloadType, sheetsOpen: pinning.sheetsOpen() })
      await original.pinKeysFor(session, request)
    }
  }
})

const WORDS = 'Your account returned a signature that does not match its key.'
const GENERIC = 'The account could not complete this request (failed).'
const PRINCIPAL = 'integration:https://acct.example#keys'
const outside = hex.decode('0014' + '11'.repeat(20))
const own = (index: number): Uint8Array => ownScript(BIP84(index), 'p2wpkh')
const spend = (over: Record<string, unknown> = {}) => ({ script: own(0), amount: 100_000n, path: BIP84(0), fingerprint: MASTER_FINGERPRINT, proof: true, ...over })
const change = { script: ownScript(BIP84(0, 1), 'p2wpkh'), amount: 9_000n, path: BIP84(0, 1) }
const notes: NewProblem[] = []

afterEach(() => {
  setProblemNoter(() => undefined)
  notes.length = 0
  pinning.calls.length = 0
  pinning.sheetsOpen = () => 0
})

/** A payment of 90,000 sats out of one coin of the main address, with its 9,000 sat change coming back. */
const payment = (over: Record<string, unknown> = {}): Uint8Array => buildPsbt([spend(over)], [{ script: outside, amount: 90_000n }, change]).bytes

async function ready (): Promise<{ fixture: WalletFixture, tab: ReturnType<WalletFixture['newTab']> }> {
  setProblemNoter((problem) => { notes.push(problem); return 'id' })
  const fixture = await walletFixture()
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

describe('a Bitcoin request the wallet cannot judge', () => {
  it('shows the generic words, leaves a note naming the reason, logs the line as failed and strikes no Account, though the Account answered as its request said', async () => {
    const { fixture, tab } = await ready()
    installed(fixture)
    answers(fixture, (request) => signedUnder(request.payload, SigHash.NONE))
    // An input of the person's that lists its key origin and names such a hash type is refused before any sheet; without the origin it reaches the Account, whose answer is then judged against the request first.
    expect(await codeOf(fixture.call('BTC_0_1', 'signTransaction', [payment({ sighashType: SigHash.NONE, path: undefined })], { tab }))).toBe('unavailable')
    expect(fixture.sheets[0]?.failures).toEqual([GENERIC])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['failed'])
    expect(fixture.struck).toEqual([])
    expect(notes.map((note) => note.code)).toEqual(['request-not-judged'])
    expect(notes[0]?.detail).toContain('sighash-asked')
    expect(fixture.said.some((line) => line.includes('sighash-asked'))).toBe(true)
  })

  it('is the same for an input with no amount to commit to: nothing proves it, the Account signs it, and no one is struck', async () => {
    const { fixture, tab } = await ready()
    installed(fixture)
    // Neither a witness UTXO nor the previous transaction: the Account signs it as its request said, and the answer that comes back cannot be judged against an amount.
    answers(fixture, (request) => edited(request.payload, (tx) => tx.updateInput(0, { partialSig: [[pubAt(BIP84(0)), Uint8Array.of(1)]] }, true)))
    const bare = buildPsbt([spend({ proof: false, noWitnessUtxo: true })], [{ script: outside, amount: 90_000n }, change]).bytes
    expect(await codeOf(fixture.call('BTC_0_1', 'signTransaction', [bare], { tab }))).toBe('unavailable')
    expect(fixture.struck).toEqual([])
    expect(notes.map((note) => note.code)).toEqual(['request-not-judged'])
    expect(notes[0]?.detail).toContain('missing-prevout')
  })
})

describe('a Bitcoin answer the wallet judged and refused', () => {
  it('shows the bad-signature words, strikes the installed Account once, and names the check\'s reason in the log and in the note', async () => {
    const { fixture, tab } = await ready()
    installed(fixture)
    answers(fixture, (request) => edited(honest(request.payload), (tx) => tx.updateOutput(0, { amount: 95_000n }, true)))
    expect(await codeOf(fixture.call('BTC_0_1', 'signTransaction', [payment()], { tab }))).toBe('unavailable')
    expect(fixture.sheets[0]?.failures).toEqual([WORDS])
    expect(fixture.struck).toEqual([{ entryId: FIXTURE_ACCOUNT_ID, reason: 'answered a signature that does not match its key' }])
    expect(notes.map((note) => note.code)).toEqual(['account-bad-signature'])
    expect(notes[0]?.detail).toContain('altered')
    expect(fixture.said.some((line) => line.includes('(altered)'))).toBe(true)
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

  it('are asked for by the signing flow itself, with the request it signs, before any sheet is shown: whatever the Crypto read, the check is never left without a key for want of a read', async () => {
    const { fixture, tab } = await ready()
    installed(fixture)
    pinning.sheetsOpen = () => fixture.sheets.length
    const text = new TextEncoder().encode('prove it')
    answers(fixture, (request) => signSimple(text, keyAt(request.path), ownScript(request.path, 'p2wpkh')) as Uint8Array)
    await fixture.call('BTC_0_1', 'signMessage', ['prove it'], { tab })
    expect(pinning.calls).toEqual([{ path: BIP84(0), payloadType: 'btc-bip322', sheetsOpen: 0 }])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['signed'])
  })
})
