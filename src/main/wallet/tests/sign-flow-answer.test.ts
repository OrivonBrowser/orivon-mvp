// What the wallet does with an Account's answer before the sheet closes: its own check of the payload type, then the Crypto's finish.
import { FIXTURE_ACCOUNT_ID } from './test-account.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { mnemonicToAccount } from 'viem/accounts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { encodeUpload } from '../../../protocols/ethfs/encoding.js'
import { FakeChain } from '../../../protocols/ethfs/tests/chain.test-helpers.js'
import { planWrite, signable } from '../../../protocols/ethfs/write.js'
import { ETHFS_PRINCIPAL } from '../../../broker/policy/principal.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { CryptoProvider, FinishResult } from '../../../wallet/crypto.js'
import { ethDigest } from '../../../wallet/sign-payloads/eth.js'
import { signEthPayload } from '../../../wallet/sign-payloads/eth-sign.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'

import { PHRASE_A } from './phrases.js'
import { codeOf, SITE, walletFixture } from './wallet-fixture.js'
import type { FixtureOptions, WalletFixture } from './wallet-fixture.js'

const WORDS = 'Your account returned a signature that does not match its key.'
const GENERIC = 'The account could not complete this request (failed).'
const OTHER_KEY = hexToBytes('11'.repeat(32))
const PRINCIPAL = 'integration:https://acct.example#keys'
const message = new TextEncoder().encode('hello from the shop')
const notes: NewProblem[] = []

afterEach(() => {
  setProblemNoter(() => undefined)
  notes.length = 0
})

/** Gives the person's Account the row of an installed one, which the wallet may count a lie against. */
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

/** An installed Crypto that prepares as the build's does, and finishes as `finish` says. */
const cryptoWith = (finish: CryptoProvider['finish']): NonNullable<FixtureOptions['cryptos']> => ({ cryptoFor: (_code, built) => ({ ...(built as CryptoProvider), finish }) })

describe('an answer the build\'s own Crypto refuses', () => {
  it('shows the words on the sheet, logs the line as failed, leaves a note for a report and gives the page nothing', async () => {
    const { fixture, tab } = await ready()
    lies(fixture)
    expect(await codeOf(fixture.call('ETH_0_1', 'signMessage', [message], { tab }))).toBe('unavailable')
    expect(fixture.sheets[0]?.failures).toEqual([WORDS])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['failed'])
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ area: 'wallet', code: 'account-bad-signature' })
    expect(`${notes[0]?.summary ?? ''}${notes[0]?.detail ?? ''}`).not.toMatch(/0x[0-9a-fA-F]{8}|hello from the shop|integration:/)
    expect(fixture.said.some((line) => line.includes('does not match'))).toBe(true)
  })

  it('counts the lie against an installed Account, once, and never against a row that is built in', async () => {
    const own = await ready()
    const row = own.fixture.flow.entryOf(FIXTURE_ACCOUNT_ID) as IntegrationEntry
    vi.spyOn(own.fixture.flow, 'entryOf').mockReturnValue({ ...row, builtIn: true } as IntegrationEntry)
    lies(own.fixture)
    await codeOf(own.fixture.call('ETH_0_1', 'signMessage', [message], { tab: own.tab }))
    expect(own.fixture.struck).toEqual([])
    expect(notes).toHaveLength(1)

    const away = await ready()
    installed(away.fixture)
    lies(away.fixture)
    await codeOf(away.fixture.call('ETH_0_1', 'signMessage', [message], { tab: away.tab }))
    expect(away.fixture.struck).toEqual([{ entryId: FIXTURE_ACCOUNT_ID, reason: 'answered a signature that does not match its key' }])
  })

  it('is the same for a Bitcoin message and a Nostr event, each judged by the build\'s own Crypto', async () => {
    const { fixture, tab } = await ready()
    installed(fixture)
    fixture.operate.mockResolvedValue({ ok: true, signature: new Uint8Array(64).fill(3) })
    expect(await codeOf(fixture.call('BTC_0_1', 'signMessage', ['prove it'], { tab }))).toBe('unavailable')
    expect(await codeOf(fixture.call('NOSTR_0_1', 'signEvent', [{ createdAt: 1_700_000_000, kind: 1, tags: [], content: 'hello' }], { tab }))).toBe('unavailable')
    expect(fixture.sheets.map((sheet) => sheet.failures)).toEqual([[WORDS], [WORDS]])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['failed', 'failed'])
    expect(fixture.struck).toHaveLength(2)
    expect(notes.map((note) => note.code)).toEqual(['account-bad-signature', 'account-bad-signature'])
  })

  it('shows the same words, logs the same line and leaves the same note when an installed Account\'s proxy refused an answer that is no signature of the shape allowed, and strikes nothing a second time', async () => {
    const { fixture, tab } = await ready()
    installed(fixture)
    // The proxy counts that answer against the Account itself, before the wallet's check could read it.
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
  it('never sees an answer another key gave: the wallet\'s check refuses it first, and the Account is struck', async () => {
    const finish = vi.fn(async (): Promise<FinishResult> => ({ ok: true, result: new Uint8Array(65) }))
    const { fixture, tab } = await ready({ cryptos: cryptoWith(finish) })
    installed(fixture)
    lies(fixture)
    expect(await codeOf(fixture.call('ETH_0_1', 'signMessage', [message], { tab }))).toBe('unavailable')
    expect(finish).not.toHaveBeenCalled()
    expect(fixture.sheets[0]?.failures).toEqual([WORDS])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['failed'])
    expect(fixture.struck).toHaveLength(1)
  })

  it('may still refuse an answer that passed the check: the sheet shows the generic words and nothing is struck, because the Account answered correctly', async () => {
    const finish = vi.fn(async (): Promise<FinishResult> => ({ ok: false, reason: 'failed' }))
    const { fixture, tab } = await ready({ cryptos: cryptoWith(finish) })
    installed(fixture)
    expect(await codeOf(fixture.call('ETH_0_1', 'signMessage', [message], { tab }))).toBe('unavailable')
    expect(finish).toHaveBeenCalledTimes(1)
    expect(fixture.sheets[0]?.failures).toEqual([GENERIC])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['failed'])
    expect(fixture.struck).toEqual([])
    expect(notes.map((note) => note.code)).toEqual(['crypto-refused-answer'])
  })

  it('answers the page what its own finish made of an answer that passed', async () => {
    const finish = vi.fn(async (): Promise<FinishResult> => ({ ok: true, result: Uint8Array.of(7, 7) }))
    const { fixture, tab } = await ready({ cryptos: cryptoWith(finish) })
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

  it('fails whole, with the words, when one member\'s answer is another key\'s: every line is logged failed, and the Account is struck', async () => {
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
    expect(await codeOf(fixture.router.callInternal(ETHFS_PRINCIPAL, 'ETH_0_1', 'signTransactions', [members], { onBehalfOf: SITE, sender: 4 }))).toBe('unavailable')
    expect(fixture.sheets).toHaveLength(1)
    expect(fixture.sheets[0]?.failures).toEqual([WORDS])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(Array.from({ length: members.length }, () => 'failed'))
    expect(fixture.struck).toHaveLength(1)
    expect(notes).toHaveLength(1)
  })
})
