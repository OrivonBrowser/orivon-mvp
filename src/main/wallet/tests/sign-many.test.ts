// A site's series and a storage plan as core signs them over what the Crypto answered: one confirmation that shows every step, all signed or none, sent in order, a
// signature finished by the Crypto before it is kept, the bytes the Account signs those the Crypto was handed to read, and nothing asked of anyone for a `many` that is not
// one. The Crypto is the Ethereum package's rules behind the client core asks it through; the Account, the sheet and the node are the wallet fixture's.
import { randomBytes } from 'node:crypto'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { parseTransaction } from 'viem'
import { describe, expect, it, vi } from 'vitest'
import { encodeUpload } from '../../../packages/ethfs/integration/library/encoding.js'
import { FakeChain } from '../../../packages/ethfs/integration/library/tests/chain.test-helpers.js'
import { planWrite, signable } from '../../../packages/ethfs/integration/library/write.js'
import type { SignManyResult, SignRequest } from '../../../wallet/account.js'
import type { PlainValue } from '../../../wallet/crypto.js'
import { decodePlain, encodePlain } from '../../../wallet/plain-wire.js'
import { recordCall } from '../series-call.js'
import { newAsked, partiesOf, sendMany } from './many-support.js'
import type { Twist } from './many-support.js'
import { call, callWithoutGas, nodeAnswers, recordingDoor, seriesOf, storagePlan, transfer, untilEnds } from './series-support.js'
import { codeOf, INTEGRATION, nextSheet, SITE, walletFixture } from './wallet-fixture.js'
import type { WalletFixture } from './wallet-fixture.js'

const WORDS = 'Fixture coin says the signature does not match the key of your account.'
const steps = (count: number): unknown[] => Array.from({ length: count }, (_unused, at) => at % 2 === 0 ? transfer(`0x${(at + 1).toString(16)}`) : call())
const series = (count: number, extra: Record<string, unknown> = {}): PlainValue => seriesOf(steps(count), extra) as PlainValue
const nonceOf = (raw: Uint8Array): number => parseTransaction(`0x${bytesToHex(raw)}`).nonce as number
const hex = (bytes: Uint8Array): string => bytesToHex(bytes)

/** What the node was handed to send. */
function sentTo (fixture: WalletFixture): Uint8Array[] {
  const raws: Uint8Array[] = []
  nodeAnswers(fixture, { sendRawTransaction: (args: readonly unknown[]) => { raws.push(args[0] as Uint8Array); return `0x${bytesToHex(args[0] as Uint8Array).slice(-64)}` }, getCode: new Uint8Array(0) })
  return raws
}

async function setUp (answer: 'confirm' | 'reject' | undefined = 'confirm') {
  const door = recordingDoor()
  const fixture = await walletFixture({ nonces: door })
  fixture.auto.answer = answer
  return { door, fixture, raws: sentTo(fixture), asked: newAsked(), operated: (): string[] => fixture.operate.mock.calls.map((each) => hex((each[1] as SignRequest).payload)) }
}

type Reply = Record<string, unknown>
/** The `many` answer of `prepare`, changed by `change`; every other answer as it is. */
const manyAs = (change: (many: string[], checks: string[]) => Reply): Twist => (fn, _args, answer) => {
  const reply = answer as { kind?: string, many?: string[], checks?: string[] }
  return fn === 'prepare' && reply.kind === 'many' ? { ...reply, ...change([...reply.many ?? []], [...reply.checks ?? []]) } : answer
}
/** The first operation text of `many`, changed by `change`. */
const rewritten = (change: (operation: Reply, transaction: Reply) => Reply): Twist => manyAs((many) => ({
  many: many.map((text, at) => {
    const operation = decodePlain(text, 262_144) as Reply
    const transaction = (operation['args'] as Reply[])[0] as Reply
    return at === 0 ? encodePlain(change(operation, transaction), 262_144) as string : text
  })
}))
const onNetwork = (chainId: number): Twist => manyAs((many) => ({
  many: many.map((text) => {
    const operation = decodePlain(text, 262_144) as Reply
    return encodePlain({ ...operation, args: [{ ...(operation['args'] as Reply[])[0], chainId }] }, 262_144) as string
  })
}))

describe('a series signed over what the Crypto answered', () => {
  it('asks once, signs every step at its number, records them signed, logs each and sends them in order', async () => {
    const { door, fixture, raws, asked } = await setUp()
    const asking = seriesOf([transfer(), callWithoutGas(), call()], { title: 'Join the pool' }) as PlainValue
    const progress = await sendMany({ fixture, asked }, 'sendSeries', asking)
    expect((await untilEnds(fixture, progress.id)).state).toBe('done')
    expect(fixture.sheets).toHaveLength(1)
    const body = fixture.sheets[0]?.spec.body
    expect(body).toMatchObject({ kind: 'series', title: 'Join the pool' })
    expect(body?.kind === 'series' ? body.steps.map((step) => step.gas) : []).toEqual(['21,000', expect.stringMatching(/ \(estimated\)$/), '100,000'])
    expect(fixture.sheets[0]?.spec).toMatchObject({ verb: 'send 3 transactions, one after another', confirmLabel: 'Sign and send', readBy: { name: 'Fixture coin', quoted: true } })
    expect(fixture.sheets[0]?.spec.facts.headline).toBe('Send 3 transactions in a row')
    expect(raws.map(nonceOf)).toEqual([0, 1, 2])
    expect(door.signed.map((raw) => raw !== undefined)).toEqual([true, true, true])
    expect(door.unsigned).toEqual([])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['signed', 'signed', 'signed'])
    expect(fixture.log.recent().map((line) => line.readBy)).toEqual(['Fixture coin', 'Fixture coin', 'Fixture coin'])
  })

  it('hands the Account the very bytes the Crypto read, one reading of each step and one of all of them', async () => {
    const { fixture, asked, operated } = await setUp()
    await sendMany({ fixture, asked }, 'sendSeries', series(3))
    expect(operated()).toHaveLength(3)
    expect(asked.alone.map(hex)).toEqual(operated())
    expect(asked.together.flat().map(hex)).toEqual(operated())
    expect(asked.abouts[0]).toHaveProperty('checks')
  })

  it('signs what the Crypto was handed to read even when it writes over the bytes it was given', async () => {
    const { fixture, asked, raws } = await setUp()
    const twist: Twist = (fn, args, answer) => {
      if (fn === 'readMany') for (const request of args[1] as { payload: Uint8Array }[]) request.payload.fill(0)
      return answer
    }
    const progress = await sendMany({ fixture, asked, twist }, 'sendSeries', series(2))
    expect((await untilEnds(fixture, progress.id)).state).toBe('done')
    expect(raws.map(nonceOf)).toEqual([0, 1])
  })

  it('keeps the conditions the Crypto wrote for a step, and reads them before that step is sent', async () => {
    const condition = { to: '0x7777777777777777777777777777777777777777', data: hexToBytes('deadbeef'), result: hexToBytes('01') }
    const { fixture, asked, raws } = await setUp()
    nodeAnswers(fixture, { call: { data: hexToBytes('02'), revert: null, offchainLookup: null } })
    const progress = await sendMany({ fixture, asked }, 'sendSeries', seriesOf([transfer(), { ...call(), checks: [condition] }]) as PlainValue)
    const ended = await untilEnds(fixture, progress.id)
    expect(ended.steps[1]?.reason).toBe('check-failed')
    expect(raws.map(nonceOf)).toEqual([0])
  })

  it('signs nothing, sends nothing and lets every place go when the person rejects', async () => {
    const { door, fixture, raws, asked, operated } = await setUp('reject')
    expect(await codeOf(sendMany({ fixture, asked }, 'sendSeries', series(3)))).toBe('denied')
    expect(operated()).toEqual([])
    expect([...door.unsigned].sort()).toEqual([0, 1, 2])
    expect(raws).toEqual([])
    expect(fixture.series?.kept(`${SITE}\n${SITE}`)).toBe(0)
  })

  it('keeps nothing, and sends nothing, when the person cancels while the Account signs', async () => {
    const { door, fixture, raws, asked } = await setUp(undefined)
    let release = (): void => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    const real = fixture.account.accountOperate.bind(fixture.account)
    let reached = 0
    fixture.account.accountOperate = async (...args) => { reached += 1; if (reached === 2) await gate; return await real(...args) }
    const work = codeOf(sendMany({ fixture, asked }, 'sendSeries', series(3)))
    const sheet = await nextSheet(fixture)
    sheet.answer('confirm')
    await vi.waitFor(() => { expect(reached).toBe(2) })
    sheet.interrupt('cancel')
    expect(await work).toBe('denied')
    release()
    expect(door.signed).toEqual([])
    expect([...door.unsigned].sort()).toEqual([0, 1, 2])
    expect(raws).toEqual([])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['rejected', 'rejected', 'rejected'])
  })

  it('signs no place and sends nothing for a signature the Crypto says is not the Account\'s, says who judged it, and counts nobody', async () => {
    const { door, fixture, raws, asked } = await setUp()
    const made: Uint8Array[] = []
    fixture.account.accountOperateMany = async (accountId, requests, scope): Promise<SignManyResult> => {
      for (const request of requests) {
        const done = await fixture.account.accountOperate(accountId, request, scope)
        if (done.ok) made.push(done.signature)
      }
      return { ok: true, signatures: [made[0] as Uint8Array, made[1] as Uint8Array, made[0] as Uint8Array] }
    }
    expect(await codeOf(sendMany({ fixture, asked }, 'sendSeries', series(3)))).toBe('unavailable')
    expect(fixture.struck).toEqual([])
    expect(door.signed).toEqual([])
    expect([...door.unsigned].sort()).toEqual([0, 1, 2])
    expect(fixture.sheets[0]?.failures).toEqual([WORDS])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['failed', 'failed', 'failed'])
    expect(raws).toEqual([])
  })

  it('keeps no answer the Crypto did not finish, and counts no Account for a Crypto that refuses', async () => {
    const { door, fixture, raws, asked } = await setUp()
    let finished = 0
    const twist: Twist = (fn, _args, answer) => fn === 'finish' && (finished += 1) === 2 ? { ok: false, reason: 'failed' } : answer
    expect(await codeOf(sendMany({ fixture, asked, twist }, 'sendSeries', series(3)))).toBe('unavailable')
    expect(finished).toBe(2)
    expect(fixture.struck).toEqual([])
    expect(door.signed).toEqual([])
    expect(raws).toEqual([])
    expect(fixture.series?.kept(`${SITE}\n${SITE}`)).toBe(0)
  })

  it('goes one request at a time when the Account\'s first call to sign several answers unsupported', async () => {
    const { fixture, asked, operated } = await setUp()
    let batches = 0
    fixture.account.accountOperateMany = async (): Promise<SignManyResult> => { batches += 1; return { ok: false, reason: 'unsupported' } }
    const progress = await sendMany({ fixture, asked }, 'sendSeries', series(3))
    expect((await untilEnds(fixture, progress.id)).state).toBe('done')
    expect(batches).toBe(1)
    expect(operated()).toHaveLength(3)
  })

  it('is never asked for by the browser\'s own callers', async () => {
    const { fixture, asked } = await setUp()
    expect(await codeOf(sendMany({ fixture, asked, parties: { internal: true } }, 'sendSeries', series(2)))).toBe('denied')
    expect(fixture.sheets).toEqual([])
  })
})

describe('what the person must be able to read of a series', () => {
  const condition = { to: '0x7777777777777777777777777777777777777777', data: hexToBytes('deadbeef'), result: hexToBytes('01') }
  const guarded = seriesOf([transfer(), { ...call(), checks: [condition] }]) as PlainValue

  it('draws the words of each condition apart from the rows, so no row cuts one off', async () => {
    const { fixture, asked } = await setUp('reject')
    const twist: Twist = (fn, _args, answer) => fn === 'read' ? { ...answer as object, facts: { ...(answer as { facts: object }).facts, rows: Array.from({ length: 40 }, (_, at) => ({ label: `Row ${String(at)}`, value: 'x' })) } } : answer
    await codeOf(sendMany({ fixture, asked, twist }, 'sendSeries', guarded))
    const steps = (fixture.sheets[0]?.spec.body as unknown as { steps: Array<{ checks: string[] }> }).steps
    expect(steps.map((step) => step.checks.length)).toEqual([0, 1])
    expect(steps[1]?.checks[0]).toContain('Sent only if')
  })

  it.each([
    ['no word of a condition', undefined],
    ['more conditions than the step has', ['Sent only if a', 'Sent only if b']]
  ])('asks nobody and signs nothing when the reading has %s', async (_name, conditions) => {
    const { fixture, asked, operated } = await setUp()
    const twist: Twist = (fn, _args, answer) => {
      if (fn !== 'read') return answer
      const { conditions: said, ...rest } = answer as Record<string, unknown>
      return said === undefined || conditions === undefined ? rest : { ...rest, conditions }
    }
    expect(await codeOf(sendMany({ fixture, asked, twist }, 'sendSeries', guarded))).toBe('unavailable')
    expect(fixture.sheets).toEqual([])
    expect(operated()).toEqual([])
  })
})

describe('a `many` that is not one', () => {
  const cases: ReadonlyArray<readonly [string, Twist]> = [
    ['a transaction that names its own number', rewritten((operation, transaction) => ({ ...operation, args: [{ ...transaction, nonce: 7 }] }))],
    ['another function than a transaction', rewritten((operation) => ({ ...operation, name: 'signMessage' }))],
    ['two networks', rewritten((operation, transaction) => ({ ...operation, args: [{ ...transaction, chainId: 10 }] }))],
    ['fewer texts of conditions than transactions', manyAs((_many, checks) => ({ checks: checks.slice(1) }))],
    ['conditions that are not conditions', manyAs((_many, checks) => ({ checks: checks.map(() => '{"conditions":[{"to":1}],"pointer":null}') }))],
    ['more steps than a series sheet has', manyAs((many, checks) => ({ many: Array(9).fill(many[0]), checks: Array(9).fill(checks[0]) }))]
  ]

  it.each(cases)('asks nothing, takes no place and counts the Crypto for %s', async (_name, twist) => {
    const { door, fixture, asked, operated } = await setUp()
    expect(await codeOf(sendMany({ fixture, asked, twist }, 'sendSeries', series(2)))).toBe('unavailable')
    expect(asked.struck).toHaveLength(1)
    expect(fixture.sheets).toEqual([])
    expect(operated()).toEqual([])
    expect(door.claims).toEqual([])
  })

  it('refuses transactions for a network that is not the browser\'s, with no strike and no place taken', async () => {
    const { door, fixture, asked } = await setUp()
    expect(await codeOf(sendMany({ fixture, asked, twist: onNetwork(10) }, 'sendSeries', series(2)))).toBe('invalid')
    expect(asked.struck).toEqual([])
    expect(door.claims).toEqual([])
    expect(fixture.sheets).toEqual([])
  })

  it('ends the call, with every place let go, when a step is prepared as something else than a request to sign', async () => {
    const { door, fixture, asked } = await setUp()
    let prepared = 0
    const twist: Twist = (fn, _args, answer) => fn === 'prepare' && (prepared += 1) === 3 ? { ok: true, kind: 'answer', value: '1' } : answer
    expect(await codeOf(sendMany({ fixture, asked, twist }, 'sendSeries', series(2)))).toBe('unavailable')
    expect(asked.struck).toHaveLength(1)
    expect([...door.unsigned].sort()).toEqual([0, 1])
    expect(fixture.sheets).toEqual([])
  })
})

describe('a storage plan signed over what the Crypto answered', () => {
  const planOf = async (filename: string, bytes: Uint8Array): Promise<PlainValue> => {
    const upload = encodeUpload(bytes, filename, { type: 'application/octet-stream' })
    const planned = await planWrite(new FakeChain().reader(), { chainId: 1, filename, content: upload.content, metadata: upload.metadata })
    return storagePlan(planned.transactions.map((each) => signable(each))) as PlainValue
  }
  const small = async (): Promise<PlainValue> => await planOf('index.html', new TextEncoder().encode('<p>hello</p>'))
  const large = async (): Promise<PlainValue> => await planOf('large.bin', new Uint8Array(randomBytes(690_000)))
  const countOf = (plan: PlainValue): number => (plan as { steps: unknown[] }).steps.length
  const asIntegration = { caller: INTEGRATION, root: INTEGRATION, onBehalfOf: SITE }

  it('asks once over one reading of all, reads no step alone, and sends every one in order', async () => {
    const { fixture, asked, raws } = await setUp()
    const plan = await small()
    await sendMany({ fixture, asked }, 'sendPlan', plan)
    await vi.waitFor(() => { expect(raws).toHaveLength(countOf(plan)) })
    expect(asked.alone).toEqual([])
    expect(fixture.sheets).toHaveLength(1)
    expect(fixture.sheets[0]?.spec.body.kind).not.toBe('series')
    expect(fixture.sheets[0]?.spec).toMatchObject({ confirmLabel: 'Sign and send' })
    expect(fixture.sheets[0]?.spec.facts.rows.map((row) => row.label)).toContain('Kept')
    expect(asked.abouts[0]).not.toHaveProperty('checks')
    expect(raws.map(nonceOf)).toEqual(Array.from({ length: countOf(plan) }, (_unused, at) => at))
  })

  it('takes a plan of the largest size, read in chunks that carry what was read, and signs exactly what the chunks held', async () => {
    const { fixture, asked, operated } = await setUp()
    const plan = await large()
    await sendMany({ fixture, asked }, 'sendPlan', plan)
    expect(asked.together.length).toBeGreaterThan(1)
    expect(asked.soFar[0]).toBeNull()
    expect(asked.soFar.slice(1).every((each) => each !== null)).toBe(true)
    expect(asked.together.flat()).toHaveLength(countOf(plan))
    expect(asked.together.flat().map(hex)).toEqual(operated())
  }, 60_000)

  it('refuses a plan whose chunk was answered with nothing carried over, and lets every place go', async () => {
    const { door, fixture, asked, operated } = await setUp()
    const twist: Twist = (fn, _args, answer) => { if (fn !== 'readMany') return answer; const { soFar: _lost, ...rest } = answer as Reply; return rest }
    expect(await codeOf(sendMany({ fixture, asked, twist }, 'sendPlan', await large()))).toBe('unavailable')
    expect(asked.struck).toHaveLength(1)
    expect(door.unsigned).toHaveLength(door.claims.length)
    expect(operated()).toEqual([])
  }, 60_000)

  it('asks nobody and signs nothing over a reading it could not get', async () => {
    const { fixture, asked, operated } = await setUp()
    const twist: Twist = (fn, _args, answer) => fn === 'readMany' ? { ok: false, reason: 'failed' } : answer
    expect(await codeOf(sendMany({ fixture, asked, twist }, 'sendPlan', await small()))).toBe('unavailable')
    expect(fixture.sheets).toEqual([])
    expect(operated()).toEqual([])
  })

  it('is asked at High when the Crypto says no risk', async () => {
    const { fixture, asked } = await setUp('reject')
    const twist: Twist = (fn, _args, answer) => { if (fn !== 'readMany') return answer; const { risk: _unsaid, ...rest } = answer as Reply; return rest }
    await codeOf(sendMany({ fixture, asked, twist }, 'sendPlan', await small()))
    expect(fixture.sheets[0]?.spec.risk).toBe('high')
  })

  it('is asked by an integration for its site, and by no integration with no site behind it', async () => {
    const { fixture, asked } = await setUp()
    const plan = await small()
    await sendMany({ fixture, asked, parties: asIntegration }, 'sendPlan', plan)
    expect(fixture.sheets).toHaveLength(1)
    expect(await codeOf(sendMany({ fixture, asked, parties: { caller: INTEGRATION } }, 'sendPlan', plan))).toBe('denied')
  })
})

describe('a record of what the browser sends', () => {
  it('is told and stopped for the one that asked for it and for no other', async () => {
    const { fixture, asked } = await setUp()
    const parties = partiesOf(fixture.newTab(1))
    const progress = await sendMany({ fixture, asked }, 'sendSeries', series(1))
    const deps = fixture.providerDeps
    expect(recordCall(deps, { parties, do: 'status', id: progress.id })).toMatchObject({ id: progress.id })
    const other = { ...parties, caller: 'https://other.example' }
    expect(recordCall(deps, { parties: other, do: 'status', id: progress.id })).toBeNull()
    expect(recordCall(deps, { parties: other, do: 'cancel', id: progress.id })).toBe(false)
    expect(() => recordCall(deps, { parties: { ...parties, internal: true }, do: 'status', id: progress.id })).toThrow()
  })
})
