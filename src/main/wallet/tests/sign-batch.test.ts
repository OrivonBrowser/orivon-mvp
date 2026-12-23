// A series signed through an Account that signs several requests in one call: one call for a site's series, calls of at most eight for a longer one, a
// fallback to one request at a time, and all or none: a signature that fails after the Account made the others marks no place signed, shows the words on the
// sheet, fails every line of the log and lets every place go.
import { FIXTURE_ACCOUNT_ID } from './test-account.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { parseTransaction } from 'viem'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { encodeUpload } from '../../../packages/ethfs/integration/library/encoding.js'
import { FakeChain } from '../../../packages/ethfs/integration/library/tests/chain.test-helpers.js'
import { planWrite, signable } from '../../../packages/ethfs/integration/library/write.js'
import type { AccountRefusal, SignManyResult, SignRequest } from '../../../wallet/account.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'

import { FIXTURE_CRYPTO_ID, FIXTURE_CRYPTO_NAME } from './one-path-support.js'
import { call, nodeAnswers, recordingDoor, sendSeries, seriesOf, storeAsIntegration, transfer, untilEnds } from './series-support.js'
import type { StoredPlan } from './series-support.js'
import { codeOf, SITE, walletFixture } from './wallet-fixture.js'
import type { WalletFixture } from './wallet-fixture.js'

const WORDS = `${FIXTURE_CRYPTO_NAME} says the signature does not match the key of your account.`
const PRINCIPAL = 'integration:https://acct.example#keys'

afterEach(() => { setProblemNoter(() => undefined) })

interface Behaviour {
  /** The place of the signature the Account swaps for another member's: well formed, and wrong. */
  readonly lieAt?: number
  /** The reason the Account answers instead of signing, for each call of the batch in turn (`undefined` signs). */
  readonly answers?: ReadonlyArray<AccountRefusal | undefined>
  /** Holds each batch until it is let go, so that a spec can act while the Account works. */
  readonly gate?: Promise<void>
  readonly reached?: () => void
}

interface Batching {
  /** The requests of each call of `accountOperateMany`. */
  readonly asked: SignRequest[][]
  /** The scope of each call. */
  readonly scopes: Array<{ readonly signal?: AbortSignal | undefined }>
  /** The calls to `accountOperate` the wallet made itself: the ones that are not the batching Account signing its own. */
  readonly direct: () => number
}

/** Gives the person's Account `accountOperateMany`, which signs as it signs one at a time. */
function batching (fixture: WalletFixture, behaviour: Behaviour = {}): Batching {
  const asked: SignRequest[][] = []
  const scopes: Batching['scopes'] = []
  let own = 0
  fixture.account.accountOperateMany = async (accountId, requests, scope): Promise<SignManyResult> => {
    asked.push([...requests])
    scopes.push({ signal: scope?.signal })
    behaviour.reached?.()
    await behaviour.gate
    const refusal = behaviour.answers?.[asked.length - 1]
    if (refusal !== undefined) return { ok: false, reason: refusal }
    const signatures: Uint8Array[] = []
    for (const request of requests) {
      own += 1
      const done = await fixture.account.accountOperate(accountId, request, scope)
      if (!done.ok) return done
      signatures.push(done.signature)
    }
    const other = behaviour.lieAt === undefined ? undefined : signatures[(behaviour.lieAt + 1) % signatures.length]
    return { ok: true, signatures: behaviour.lieAt === undefined ? signatures : signatures.map((signature, at) => at === behaviour.lieAt ? other as Uint8Array : signature) }
  }
  return { asked, scopes, direct: () => fixture.operate.mock.calls.length - own }
}

/** What the node was handed to send. */
function sent (fixture: WalletFixture): Uint8Array[] {
  const raws: Uint8Array[] = []
  nodeAnswers(fixture, { sendRawTransaction: (args: readonly unknown[]) => { raws.push(args[0] as Uint8Array); return `0x${bytesToHex(args[0] as Uint8Array).slice(-64)}` } })
  return raws
}

/** Gives the person's Account the row of an installed one, which the wallet may count a lie against. */
function installed (fixture: WalletFixture): void {
  const row = fixture.flow.entryOf(FIXTURE_ACCOUNT_ID) as IntegrationEntry
  vi.spyOn(fixture.flow, 'entryOf').mockReturnValue({ ...row, builtIn: false, principal: PRINCIPAL } as IntegrationEntry)
}

const steps = (count: number): unknown[] => Array.from({ length: count }, (_unused, at) => at % 2 === 0 ? transfer(`0x${(at + 1).toString(16)}`) : call())
const nonceOf = (raw: Uint8Array): number => parseTransaction(`0x${bytesToHex(raw)}`).nonce as number

describe('a site\'s series signed by an Account that signs several requests in one call', () => {
  it('is one call to the Account with every step in the order of the series, and every transaction is sent', async () => {
    const door = recordingDoor()
    const fixture = await walletFixture({ newPath: true, nonces: door })
    fixture.auto.answer = 'confirm'
    const raws = sent(fixture)
    const account = batching(fixture)
    const progress = await sendSeries(fixture, seriesOf(steps(3)))
    expect((await untilEnds(fixture, progress.id)).state).toBe('done')
    expect(fixture.sheets).toHaveLength(1)
    expect(account.asked).toHaveLength(1)
    expect(account.asked[0]?.map((request) => request.payloadType)).toEqual(['eth-transaction', 'eth-transaction', 'eth-transaction'])
    expect(account.direct()).toBe(0)
    expect(raws.map(nonceOf)).toEqual([0, 1, 2])
    expect(door.signed.map((raw) => raw !== undefined)).toEqual([true, true, true])
    expect(door.unsigned).toEqual([])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['signed', 'signed', 'signed'])
  })

  it('asks the Account for what the sheet showed and nothing else: each request is the one the Crypto prepared for its step', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    sent(fixture)
    const account = batching(fixture)
    await sendSeries(fixture, seriesOf(steps(3)))
    const requests = account.asked[0] as SignRequest[]
    expect(requests.map((request) => parseTransaction(`0x${bytesToHex(request.payload.subarray(1))}`).nonce)).toEqual([0, 1, 2])
    expect(new Set(requests.map((request) => request.path)).size).toBe(1)
    expect(new Set(requests.map((request) => request.scheme))).toEqual(new Set(['secp256k1-ecdsa']))
  })

  it('goes one request at a time, as it always did, when the Account offers no batch', async () => {
    const door = recordingDoor()
    const fixture = await walletFixture({ newPath: true, nonces: door })
    fixture.auto.answer = 'confirm'
    const raws = sent(fixture)
    expect(fixture.account.accountOperateMany).toBeUndefined()
    const progress = await sendSeries(fixture, seriesOf(steps(3)))
    expect((await untilEnds(fixture, progress.id)).state).toBe('done')
    expect(fixture.operate).toHaveBeenCalledTimes(3)
    expect(raws.map(nonceOf)).toEqual([0, 1, 2])
    expect(door.signed.map((raw) => raw !== undefined)).toEqual([true, true, true])
  })

  it('goes one request at a time when the first call answers unsupported, and signs every step once', async () => {
    const door = recordingDoor()
    const fixture = await walletFixture({ newPath: true, nonces: door })
    fixture.auto.answer = 'confirm'
    const raws = sent(fixture)
    const account = batching(fixture, { answers: ['unsupported'] })
    const progress = await sendSeries(fixture, seriesOf(steps(3)))
    expect((await untilEnds(fixture, progress.id)).state).toBe('done')
    expect(account.asked).toHaveLength(1)
    expect(account.direct()).toBe(3)
    expect(fixture.operate).toHaveBeenCalledTimes(3)
    expect(raws.map(nonceOf)).toEqual([0, 1, 2])
    expect(fixture.sheets).toHaveLength(1)
  })

  it('asks a series of one step in the way it always asked, with the one request', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    sent(fixture)
    const account = batching(fixture)
    const progress = await sendSeries(fixture, seriesOf(steps(1)))
    expect((await untilEnds(fixture, progress.id)).state).toBe('done')
    expect(account.asked).toEqual([])
    expect(fixture.operate).toHaveBeenCalledTimes(1)
  })
})

describe('what a signature that fails does to the whole series', () => {
  it('marks no place signed, shows the words, fails every line of the log, lets every place go and sends nothing, when the third of five does not match its key', async () => {
    const door = recordingDoor()
    const fixture = await walletFixture({ newPath: true, nonces: door })
    fixture.auto.answer = 'confirm'
    const raws = sent(fixture)
    const account = batching(fixture, { lieAt: 2 })
    expect(await codeOf(sendSeries(fixture, seriesOf(steps(5))))).toBe('unavailable')
    expect(account.asked).toHaveLength(1)
    // The Account made all five, and none of them left the main process.
    expect(account.asked[0]).toHaveLength(5)
    expect(door.signed).toEqual([])
    expect([...door.unsigned].sort()).toEqual([0, 1, 2, 3, 4])
    expect(fixture.sheets[0]?.failures).toEqual([WORDS])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['failed', 'failed', 'failed', 'failed', 'failed'])
    expect(raws).toEqual([])
    expect(fixture.series?.kept(`${SITE}\n${SITE}`)).toBe(0)
  })

  it('does not ask the Account again, one at a time, after a signature that was wrong', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    const account = batching(fixture, { lieAt: 1 })
    await codeOf(sendSeries(fixture, seriesOf(steps(3))))
    expect(account.asked).toHaveLength(1)
    expect(account.direct()).toBe(0)
  })

  it('counts nobody for a signature the Crypto calls wrong, and notes the Crypto and the Account once, whatever the number of signatures that followed it', async () => {
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return undefined })
    const fixture = await walletFixture({ newPath: true })
    installed(fixture)
    fixture.auto.answer = 'confirm'
    batching(fixture, { lieAt: 1 })
    await codeOf(sendSeries(fixture, seriesOf(steps(4))))
    expect(fixture.struck).toEqual([])
    expect(noted.map((each) => each.code)).toEqual(['crypto-says-bad-signature'])
    expect(noted[0]?.detail).toContain(FIXTURE_CRYPTO_ID)
    expect(noted[0]?.detail).toContain(fixture.log.recent()[0]?.accountEntryId as string)
  })

  it('counts nothing against the Account, and marks nothing signed, when the person rejects on the device', async () => {
    const door = recordingDoor()
    const fixture = await walletFixture({ newPath: true, nonces: door })
    installed(fixture)
    fixture.auto.answer = 'confirm'
    const raws = sent(fixture)
    batching(fixture, { answers: ['rejected'] })
    const outcome = await codeOf(sendSeries(fixture, seriesOf(steps(3))))
    expect(outcome).not.toBe('resolved')
    expect(fixture.struck).toEqual([])
    expect(door.signed).toEqual([])
    expect([...door.unsigned].sort()).toEqual([0, 1, 2])
    expect(raws).toEqual([])
  })

  it('does not judge, count or keep an answer that comes after the person pressed Cancel, and passes the Account the signal that ends its call', async () => {
    const door = recordingDoor()
    const fixture = await walletFixture({ newPath: true, nonces: door })
    installed(fixture)
    fixture.auto.answer = 'confirm'
    const raws = sent(fixture)
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    let reach: () => void = () => {}
    const reached = new Promise<void>((resolve) => { reach = resolve })
    // The answer that comes after the Cancel is a wrong one, which would be a lie counted if it were judged.
    const account = batching(fixture, { lieAt: 1, gate, reached: reach })
    const pending = codeOf(sendSeries(fixture, seriesOf(steps(3))))
    await reached
    fixture.sheets[0]?.interrupt('cancel')
    await vi.waitFor(() => { expect(account.scopes[0]?.signal?.aborted).toBe(true) })
    release()
    expect(await pending).toBe('denied')
    expect(fixture.struck).toEqual([])
    expect(fixture.sheets[0]?.failures).toEqual([])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['rejected', 'rejected', 'rejected'])
    expect(door.signed).toEqual([])
    expect(raws).toEqual([])
  })
})

describe('a plan of storage an integration asks for a site, which may be longer than a call carries', () => {
  async function upload (count: number): Promise<Array<ReturnType<typeof signable>>> {
    const chain = new FakeChain()
    const planned: Array<ReturnType<typeof signable>> = []
    for (let i = 0; i < count; i++) {
      const file = encodeUpload(new TextEncoder().encode(`file number ${String(i)}`), `site/f${String(i)}.txt`, { type: 'text/plain' })
      const plan = await planWrite(chain.reader(), { chainId: 1, filename: file.filename, content: file.content, metadata: file.metadata })
      planned.push(...plan.transactions.map(signable))
    }
    return planned
  }
  /** The plan as an integration asks for it, and what the Account signed of it, which is what reached the node. */
  const sign = async (fixture: WalletFixture, transactions: Array<ReturnType<typeof signable>>): Promise<StoredPlan> => await storeAsIntegration(fixture, transactions)

  it('is asked in calls of at most eight requests, each in the order of the series, and every transaction is signed once', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    const account = batching(fixture)
    const planned = await upload(5)
    expect(planned).toHaveLength(10)
    const { sent: signed } = await sign(fixture, planned)
    expect(signed.map(nonceOf)).toEqual([...planned.keys()])
    expect(account.asked.map((requests) => requests.length)).toEqual([8, 2])
    expect(account.direct()).toBe(0)
    expect(fixture.sheets).toHaveLength(1)
  })

  it('asks the last request of a series, when it is alone in its call, as one request: a batch of one is no batch', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    const account = batching(fixture)
    const planned = await upload(5)
    const { sent: signed } = await sign(fixture, planned.slice(0, 9))
    expect(signed).toHaveLength(9)
    expect(account.asked.map((requests) => requests.length)).toEqual([8])
    expect(account.direct()).toBe(1)
  })

  it('goes one at a time from the start when the first call answers unsupported, without asking for a batch again', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    const account = batching(fixture, { answers: ['unsupported'] })
    const { sent: signed } = await sign(fixture, await upload(5))
    expect(signed).toHaveLength(10)
    expect(account.asked).toHaveLength(1)
    expect(account.direct()).toBe(10)
  })

  it('ends the series, with nothing signed, when a later call answers unsupported after the first was signed', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    const account = batching(fixture, { answers: [undefined, 'unsupported'] })
    expect(typeof (await sign(fixture, await upload(5))).answer).toBe('string')
    expect(account.asked.map((requests) => requests.length)).toEqual([8, 2])
    expect(account.direct()).toBe(0)
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(Array.from({ length: 10 }, () => 'failed'))
  })

  it('ends at the call that holds a wrong signature and asks for no more, though the series goes on past it', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    const account = batching(fixture, { lieAt: 1 })
    // The lie is in the second signature of the first call, so the second call is never made.
    expect((await sign(fixture, await upload(5))).answer).toBe('unavailable')
    expect(account.asked.map((requests) => requests.length)).toEqual([8])
    expect(fixture.sheets[0]?.failures).toEqual([WORDS])
  })
})
