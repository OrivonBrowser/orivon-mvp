// What the wallet does with an Account's answer before the sheet closes: the Crypto's finish judges it. A Crypto that says the answer is not the Account's is named to the person and
// nobody is counted against; an Account's own proxy refusing an answer is told in the browser's words.
import { FIXTURE_ACCOUNT_ID } from './test-account.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { mnemonicToAccount } from 'viem/accounts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { encodeUpload } from '../../../packages/ethfs/integration/library/encoding.js'
import { FakeChain } from '../../../packages/ethfs/integration/library/tests/chain.test-helpers.js'
import { planWrite, signable } from '../../../packages/ethfs/integration/library/write.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { encodePlain } from '../../../wallet/plain-wire.js'
import { ethDigest } from '../../../packages/coin-lib/sign-payloads/eth.js'
import { signEthPayload } from '../../../packages/coin-lib/sign-payloads/eth-sign.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'

import { FIXTURE_CRYPTO_NAME } from './one-path-support.js'
import type { Replaced } from './one-path-support.js'
import { PHRASE_A } from './phrases.js'
import { storeAsIntegration } from './series-support.js'
import { codeOf, SITE, walletFixture } from './wallet-fixture.js'
import type { FixtureOptions, WalletFixture } from './wallet-fixture.js'

/** What the person reads when the Crypto says the answer is not the Account's. */
const SAID = `${FIXTURE_CRYPTO_NAME} says the signature does not match the key of your account.`
/** What the person reads when the Account's own proxy refused the answer. */
const WORDS = 'Your account returned a signature that does not match its key.'
const GENERIC = 'The account could not complete this request (failed).'
const NOT_TAKEN = `${FIXTURE_CRYPTO_NAME} did not take the answer of your account, so nothing was signed.`
const OTHER_KEY = hexToBytes('11'.repeat(32))
const PRINCIPAL = 'integration:https://acct.example#keys'
const message = new TextEncoder().encode('hello from the shop')
const notes: NewProblem[] = []

afterEach(() => {
  setProblemNoter(() => undefined)
  notes.length = 0
})

/** Gives the person's Account the row of an installed one, with the principal the wallet counts a lie against. */
function installed (fixture: WalletFixture): void {
  const row = fixture.flow.entryOf(FIXTURE_ACCOUNT_ID) as IntegrationEntry
  vi.spyOn(fixture.flow, 'entryOf').mockReturnValue({ ...row, builtIn: false, principal: PRINCIPAL } as IntegrationEntry)
}

/** The Account answers every request with the signature of another key over the right digest: well formed, and wrong. */
function lies (fixture: WalletFixture): void {
  fixture.operate.mockImplementation(async (_id, request) => ({ ok: true, signature: signEthPayload(request.payloadType, request.payload, OTHER_KEY) as Uint8Array }))
}

async function ready (options: FixtureOptions = {}): Promise<{ fixture: WalletFixture, tab: ReturnType<WalletFixture['newTab']> }> {
  setProblemNoter((problem) => { notes.push(problem); return 'id' })
  const fixture = await walletFixture(options)
  fixture.auto.answer = 'confirm'
  return { fixture, tab: fixture.newTab(1) }
}

describe('an answer the Crypto says is not of the Account\'s key', () => {
  it('shows who says so on the sheet, logs the line as failed, leaves a note for a report and gives the page nothing', async () => {
    const { fixture, tab } = await ready()
    lies(fixture)
    expect(await codeOf(fixture.call('ETH_0_1', 'signMessage', [message], { tab }))).toBe('unavailable')
    expect(fixture.sheets[0]?.failures).toEqual([SAID])
    expect(fixture.sheets[0]?.failureKinds).toEqual(['browser'])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['failed'])
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ area: 'wallet', code: 'crypto-says-bad-signature' })
    expect(`${notes[0]?.summary ?? ''}${notes[0]?.detail ?? ''}`).not.toMatch(/0x[0-9a-fA-F]{8}|hello from the shop|integration:/)
    expect(fixture.said.some((line) => line.includes('not of its key'))).toBe(true)
  })

  it('counts against no Account, whichever kind of row it is', async () => {
    for (const isInstalled of [false, true]) {
      const { fixture, tab } = await ready()
      if (isInstalled) installed(fixture)
      lies(fixture)
      await codeOf(fixture.call('ETH_0_1', 'signMessage', [message], { tab }))
      expect(fixture.struck).toEqual([])
    }
  })

  it('is the same for a Bitcoin message and a Nostr event, each judged by its Crypto', async () => {
    const { fixture, tab } = await ready()
    installed(fixture)
    fixture.operate.mockResolvedValue({ ok: true, signature: new Uint8Array(64).fill(3) })
    expect(await codeOf(fixture.call('BTC_0_1', 'signMessage', ['prove it'], { tab }))).toBe('unavailable')
    expect(await codeOf(fixture.call('NOSTR_0_1', 'signEvent', [{ createdAt: 1_700_000_000, kind: 1, tags: [], content: 'hello' }], { tab }))).toBe('unavailable')
    expect(fixture.sheets.map((sheet) => sheet.failures)).toEqual([[SAID], [SAID]])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['failed', 'failed'])
    expect(fixture.struck).toEqual([])
    expect(notes.map((note) => note.code)).toEqual(['crypto-says-bad-signature', 'crypto-says-bad-signature'])
  })

  it('shows the browser\'s words, logs the same line and leaves a note when an installed Account\'s proxy refused an answer that is no signature of the shape allowed, and strikes nothing a second time', async () => {
    const { fixture, tab } = await ready()
    installed(fixture)
    // The proxy counts that answer against the Account itself, before anything could read it.
    fixture.operate.mockResolvedValue({ ok: false, reason: 'bad-signature' })
    expect(await codeOf(fixture.call('ETH_0_1', 'signMessage', [message], { tab }))).toBe('unavailable')
    expect(fixture.sheets[0]?.failures).toEqual([WORDS])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['failed'])
    expect(fixture.struck).toEqual([])
    expect(notes.map((note) => note.code)).toEqual(['account-bad-signature'])
    expect(fixture.said.some((line) => line.includes('does not match'))).toBe(true)
  })

  it('signs as before when the answer is right: the log says signed and nothing is struck or noted', async () => {
    const { fixture, tab } = await ready()
    installed(fixture)
    await fixture.call('ETH_0_1', 'signMessage', [message], { tab })
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['signed'])
    expect(fixture.struck).toEqual([])
    expect(notes).toEqual([])
  })
})

describe('an installed Ethereum Crypto', () => {
  it('is handed the answer as the Account gave it, even one another key made: the browser does not judge it first', async () => {
    const finish = vi.fn<Replaced>(async () => ({ ok: false, reason: 'bad-signature' }))
    const { fixture, tab } = await ready({ replace: { finish } })
    installed(fixture)
    lies(fixture)
    expect(await codeOf(fixture.call('ETH_0_1', 'signMessage', [message], { tab }))).toBe('unavailable')
    const answered = await fixture.operate.mock.results[0]?.value as { signature: Uint8Array }
    expect(finish.mock.calls[0]?.[0][3]).toEqual(answered.signature)
    expect(fixture.sheets[0]?.failures).toEqual([SAID])
    expect(fixture.struck).toEqual([])
  })

  it('may refuse an answer: the sheet says which Crypto did not take it and nothing is struck', async () => {
    const finish = vi.fn<Replaced>(async () => ({ ok: false, reason: 'failed' }))
    const { fixture, tab } = await ready({ replace: { finish } })
    installed(fixture)
    expect(await codeOf(fixture.call('ETH_0_1', 'signMessage', [message], { tab }))).toBe('unavailable')
    expect(finish).toHaveBeenCalledTimes(1)
    expect(fixture.sheets[0]?.failures).toEqual([NOT_TAKEN])
    expect(notes.map((note) => note.summary)).toEqual([NOT_TAKEN])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['failed'])
    expect(fixture.struck).toEqual([])
    expect(notes.map((note) => note.code)).toEqual(['crypto-refused-answer'])
  })

  it('answers the page what its own finish made of the answer', async () => {
    const finish = vi.fn<Replaced>(async () => ({ ok: true, result: encodePlain(Uint8Array.of(7, 7), 1_024) }))
    const { fixture, tab } = await ready({ replace: { finish } })
    await expect(fixture.call('ETH_0_1', 'signMessage', [message], { tab })).resolves.toEqual(Uint8Array.of(7, 7))
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['signed'])
  })
})

describe('a series signed after one confirmation', () => {
  async function planned (count: number): Promise<Array<ReturnType<typeof signable>>> {
    const chain = new FakeChain()
    const members = []
    for (let i = 0; i < count; i++) {
      const upload = encodeUpload(new TextEncoder().encode(`file number ${String(i)}`), `site/f${String(i)}.txt`, { type: 'text/plain' })
      members.push(...(await planWrite(chain.reader(), { chainId: 1, filename: upload.filename, content: upload.content, metadata: upload.metadata })).transactions.map(signable))
    }
    return members
  }

  const rightAnswer = async (type: string, payload: Uint8Array): Promise<Uint8Array> => {
    const hash = ethDigest(type, payload) as Uint8Array
    return hexToBytes((await mnemonicToAccount(PHRASE_A).sign({ hash: `0x${bytesToHex(hash)}` })).slice(2))
  }

  it('fails whole, with the words, when one member\'s answer is another key\'s: every line is logged failed, and no Account is counted', async () => {
    const { fixture } = await ready()
    installed(fixture)
    fixture.newTab(4)
    let asked = 0
    fixture.operate.mockImplementation(async (_id, request) => {
      asked += 1
      const wrong = asked === 2
      return { ok: true, signature: wrong ? signEthPayload(request.payloadType, request.payload, OTHER_KEY) as Uint8Array : await rightAnswer(request.payloadType, request.payload) }
    })
    const members = await planned(2)
    expect((await storeAsIntegration(fixture, members)).answer).toBe('unavailable')
    expect(fixture.sheets).toHaveLength(1)
    expect(fixture.sheets[0]?.failures).toEqual([SAID])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(Array.from({ length: members.length }, () => 'failed'))
    expect(fixture.struck).toEqual([])
    expect(notes).toHaveLength(1)
  })
})
