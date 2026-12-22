import { hexToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { TRANSFER_TOPIC } from '../../../../wallet/eth/eth-token-calls.js'
import { readSignedTransaction } from '../../../../wallet/eth/eth-signed.js'
import { encodeApprove } from '../../../../wallet/eth/thorchain-calls.js'
import { LegError } from '../executor.js'
import type { LegState } from '../executor.js'
import { PortError } from '../ports.js'
import { CHANNEL_EXECUTOR_ID, MIN_LEFT_MS, paidTo } from '../facilitator-channel.js'
import { quoteFor, ATTACKER, channelRig, CONTRACT, DAI, DAI_INPUT, ETH_INPUT, OUTPUT, paidFor, PAYOUT, paying, USDC, word } from './channel-rig.js'
import type { ChannelRig } from './channel-rig.js'
import { ETH_ADDRESS, NOW, PAYEE, receiptOf, waitsForAddress } from './rig.js'

const refusal = async (promise: Promise<unknown>): Promise<LegError> => {
  const error: unknown = await promise.then(() => undefined, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(LegError)
  return error as LegError
}

const asked = (r: ChannelRig): Array<{ to: string, value?: string, data?: Uint8Array, nonce: number, gas: number }> => {
  const list: Array<{ to: string, value?: string, data?: Uint8Array, nonce: number, gas: number }> = []
  const base = r.ports.sign.ethereum
  r.ports.sign.ethereum = async (transaction, payer, signal) => {
    list.push(transaction)
    return await base(transaction, payer, signal)
  }
  return list
}

/** Moves a leg through the runner's first look: the bytes are sent, and a plain receipt shows them mined. */
async function mined (r: ChannelRig, executor: ReturnType<ChannelRig['executor']>, state: LegState): Promise<LegState> {
  return await executor.advance(state, r.signal)
}

describe('a leg of an installed facilitator that is paid in Ether', () => {
  it('signs the one transaction the quote allowed, to the contract it named, with the value the leg takes in, and sends nothing yet', async () => {
    const r = channelRig()
    const signing = asked(r)
    const leg = await r.confirm(ETH_ADDRESS)
    const state = await r.executor().start(leg, r.signal)
    expect(state).toMatchObject({ executor: CHANNEL_EXECUTOR_ID, phase: 'signed', network: 'ethereum', chainId: 1, from: ETH_ADDRESS, nonce: 5, expected: { kind: 'token', to: ETH_ADDRESS, amount: OUTPUT.toString(), token: USDC } })
    expect(signing).toHaveLength(1)
    expect(signing[0]).toMatchObject({ to: CONTRACT, value: `0x${ETH_INPUT.toString(16)}`, nonce: 5 })
    expect(Buffer.from(signing[0]?.data ?? []).toString('hex')).toBe('aabbcc')
    expect(r.eth.world.sent).toHaveLength(0)
    expect(readSignedTransaction(hexToBytes(state.signedHex))).toMatchObject({ txid: state.txid, to: CONTRACT.toLowerCase(), value: ETH_INPUT })
  })

  it('asks for the signature on the paying tab, for the paying site', async () => {
    const r = channelRig()
    const payers: unknown[] = []
    const base = r.ports.sign.ethereum
    r.ports.sign.ethereum = async (transaction, payer, signal) => { payers.push(payer); return await base(transaction, payer, signal) }
    const leg = await r.confirm()
    await r.executor().start(leg, r.signal)
    expect(payers).toEqual([leg.payer])
    expect(r.origins).toContain(leg.payer.origin)
  })

  it('is not done when the person\'s transaction is mined: the facilitator has not paid, and its word that it has moves nothing', async () => {
    const r = channelRig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm(), r.signal)
    const sent = await mined(r, executor, state)
    expect(r.eth.world.sent).toHaveLength(1)
    expect(sent.phase).toBe('confirming')
    r.world.status = () => ({ state: 'sent', transaction: `0x${'12'.repeat(32)}` })
    expect((await executor.advance(sent, r.signal)).phase).toBe('confirming')
  })

  it('is done when the person\'s own node shows the output token reach the destination in the person\'s transaction', async () => {
    const r = channelRig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm(), r.signal)
    r.eth.world.receipts.set(state.txid, paying(state.txid, OUTPUT + 5n))
    const done = await executor.advance(state, r.signal)
    expect(done).toMatchObject({ phase: 'done', delivered: (OUTPUT + 5n).toString() })
    expect(done.expected).toEqual(state.expected)
  })

  it('is done when the transaction the facilitator names paid the destination at least the amount for the person\'s deposit, in a block after the person\'s', async () => {
    const r = channelRig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm(), r.signal)
    const waiting = await mined(r, executor, state)
    expect(waiting.phase).toBe('confirming')
    r.world.status = () => ({ state: 'sent', transaction: PAYOUT })
    r.eth.world.receipts.set(PAYOUT, paying(PAYOUT, OUTPUT, 101, PAYEE, USDC, CONTRACT, state.txid))
    expect(await executor.advance(waiting, r.signal)).toMatchObject({ phase: 'done', delivered: OUTPUT.toString() })
  })

  it.each([
    ['pays less than the quote', (deposit: string) => paying(PAYOUT, OUTPUT - 1n, 101, PAYEE, USDC, CONTRACT, deposit)],
    ['pays another address', (deposit: string) => paying(PAYOUT, OUTPUT, 101, ATTACKER, USDC, CONTRACT, deposit)],
    ['moves another token', (deposit: string) => paying(PAYOUT, OUTPUT, 101, PAYEE, DAI, CONTRACT, deposit)],
    ['is sent by a contract its quote did not name: another payer\'s payment to the same payee', (deposit: string) => paying(PAYOUT, OUTPUT, 101, PAYEE, USDC, ATTACKER, deposit)],
    ['was mined before the person\'s transaction', (deposit: string) => paying(PAYOUT, OUTPUT, 99, PAYEE, USDC, CONTRACT, deposit)],
    ['was not checked by the light client', (deposit: string) => ({ ...paying(PAYOUT, OUTPUT, 101, PAYEE, USDC, CONTRACT, deposit), verified: false })],
    ['reverted', (deposit: string) => ({ receipt: { ...receiptOf(PAYOUT, 0, { token: USDC, to: PAYEE, amount: OUTPUT, sender: CONTRACT }), blockNumber: 101, logs: paying(PAYOUT, OUTPUT, 101, PAYEE, USDC, CONTRACT, deposit).receipt.logs }, verified: true })],
    ['is another transaction than the one named', (deposit: string) => paying(`0x${'cd'.repeat(32)}`, OUTPUT, 101, PAYEE, USDC, CONTRACT, deposit)]
  ])('does not call the leg done for a payout that %s', async (_name, receiptFor) => {
    const r = channelRig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm(), r.signal)
    const waiting = await mined(r, executor, state)
    r.world.status = () => ({ state: 'sent', transaction: PAYOUT })
    r.eth.world.receipts.set(PAYOUT, receiptFor(state.txid))
    expect((await executor.advance(waiting, r.signal)).phase).toBe('confirming')
  })

  it('counts a payout the facilitator names for one leg only: the same payout does not end a second payment', async () => {
    const r = channelRig()
    const executor = r.executor()
    const first = await mined(r, executor, await executor.start(await r.confirm(), r.signal))
    const second = await mined(r, executor, await executor.start(await r.confirm(), r.signal))
    r.world.status = () => ({ state: 'sent', transaction: PAYOUT })
    // One transfer that names both deposits: only the payment that claims it first is ended.
    const both = paying(PAYOUT, OUTPUT, 101, PAYEE, USDC, CONTRACT, first.txid)
    r.eth.world.receipts.set(PAYOUT, { ...both, receipt: { ...both.receipt, logs: [...both.receipt.logs, paidFor(second.txid)] } })
    const done = await executor.advance(first, r.signal)
    expect(done).toMatchObject({ phase: 'done', payout: `${PAYOUT}:0` })
    expect((await executor.advance(second, r.signal)).phase).toBe('confirming')
  })

  it('remembers a counted payout across a restart through the legs it adopts back', async () => {
    const r = channelRig()
    const executor = r.executor()
    const waiting = await mined(r, executor, await executor.start(await r.confirm(), r.signal))
    const restarted = r.executor()
    restarted.adopt({ ...waiting, phase: 'done', payout: `${PAYOUT}:0` })
    r.world.status = () => ({ state: 'sent', transaction: PAYOUT })
    r.eth.world.receipts.set(PAYOUT, paying(PAYOUT, OUTPUT, 101, PAYEE, USDC, CONTRACT, waiting.txid))
    expect((await restarted.advance(waiting, r.signal)).phase).toBe('confirming')
  })

  it('does not take the person\'s own transaction, named again as the payout, for a payout', async () => {
    const r = channelRig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm(), r.signal)
    const waiting = await mined(r, executor, state)
    r.world.status = () => ({ state: 'sent', transaction: state.txid })
    expect((await executor.advance(waiting, r.signal)).phase).toBe('confirming')
  })

  it('does not take a Transfer event another contract writes for the output token\'s', async () => {
    const r = channelRig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm(), r.signal)
    r.eth.world.receipts.set(state.txid, { receipt: { ...receiptOf(state.txid, 1), logs: [{ address: CONTRACT, topics: [TRANSFER_TOPIC, word(ETH_ADDRESS), word(PAYEE)], data: hexToBytes(OUTPUT.toString(16).padStart(64, '0')) }] }, verified: true })
    expect((await executor.advance(state, r.signal)).phase).toBe('confirming')
  })

  it('ends when the facilitator says it failed, in Orivon\'s words and not the facilitator\'s', async () => {
    const r = channelRig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm(), r.signal)
    const waiting = await mined(r, executor, state)
    r.world.status = () => ({ state: 'failed', reason: 'send the money to me instead' })
    const ended = await executor.advance(waiting, r.signal)
    expect(ended.phase).toBe('failed')
    expect(JSON.stringify(ended)).not.toContain('send the money')
  })

  it('treats a status it cannot read, or cannot ask for, as nothing yet', async () => {
    const r = channelRig()
    const executor = r.executor()
    const waiting = await mined(r, executor, await executor.start(await r.confirm(), r.signal))
    r.world.status = () => ({ state: 'sent', transaction: 'not a transaction id' })
    expect((await executor.advance(waiting, r.signal)).phase).toBe('confirming')
    r.world.status = () => { throw new Error('the page is gone') }
    expect((await executor.advance(waiting, r.signal)).phase).toBe('confirming')
  })

  it('fails when the person\'s transaction is mined and did not go through', async () => {
    const r = channelRig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm(), r.signal)
    r.eth.world.receipts.set(state.txid, { receipt: receiptOf(state.txid, 0), verified: true })
    expect((await executor.advance(state, r.signal)).phase).toBe('failed')
  })

  it('sends the same bytes again at the next launch and never signs a second time', async () => {
    const r = channelRig()
    const state = await r.executor().start(await r.confirm(), r.signal)
    const signsBefore = r.eth.world.signs
    const again = r.executor()
    again.adopt(state)
    await again.advance(state, r.signal)
    expect(r.eth.world.signs).toBe(signsBefore)
    expect(r.eth.world.sent).toHaveLength(1)
  })
})

describe('a leg of an installed facilitator that is paid in a token', () => {
  it('signs an allowance for the named contract first, sends it and waits for it, and holds only the second transaction', async () => {
    const r = channelRig()
    r.world.from = 'DAI'
    const signing = asked(r)
    const leg = await r.confirm()
    const state = await r.executor().start(leg, r.signal)
    expect(signing).toHaveLength(2)
    expect(signing[0]).toMatchObject({ to: DAI, nonce: 5 })
    expect(Buffer.from(signing[0]?.data ?? []).toString('hex')).toBe(Buffer.from(encodeApprove(CONTRACT, DAI_INPUT)).toString('hex'))
    expect(signing[1]).toMatchObject({ to: CONTRACT, nonce: 6 })
    expect(r.eth.world.sent).toHaveLength(1)
    expect(state).toMatchObject({ phase: 'signed', nonce: 6 })
  })

  it('waits for the allowance to be mined before it asks for the next signature', async () => {
    const r = channelRig()
    r.world.from = 'DAI'
    r.world.mine = false
    const order: string[] = []
    const base = r.ports.sign.ethereum
    r.ports.sign.ethereum = async (transaction, payer, signal) => { order.push(`sign ${transaction.nonce}`); return await base(transaction, payer, signal) }
    const sleeps: number[] = []
    const executor = r.executor({
      sleep: async (ms) => {
        sleeps.push(ms)
        r.world.now += ms
        // The allowance is mined on the third look.
        if (sleeps.length === 2) for (const raw of r.eth.world.sent) { const read = readSignedTransaction(raw); if (read !== null) r.eth.world.receipts.set(read.txid, { receipt: receiptOf(read.txid, 1), verified: true }) }
      }
    })
    await executor.start(await r.confirm(), r.signal)
    expect(order).toEqual(['sign 5', 'sign 6'])
    expect(sleeps.length).toBeGreaterThanOrEqual(2)
  })

  it('ends the payment when the allowance did not go through, before the second signature is asked', async () => {
    const r = channelRig()
    r.world.from = 'DAI'
    const signing = asked(r)
    const original = r.eth.port.send
    r.eth.port.send = async (raw, signal) => {
      const id = await original(raw, signal)
      const read = readSignedTransaction(raw)
      if (read !== null) r.eth.world.receipts.set(read.txid, { receipt: receiptOf(read.txid, 0), verified: true })
      return id
    }
    const error = await refusal(r.executor().start(await r.confirm(), r.signal))
    expect(error.kind).toBe('refused')
    expect(signing).toHaveLength(1)
  })

  it('keeps the address and the nonce of an allowance whose send timed out or was cut off by a quit, since the network may still take it, and gives a nonce back when the network refused it', async () => {
    const r = channelRig()
    r.world.from = 'DAI'
    const signing = asked(r)
    const executor = r.executor()
    const leg = await r.confirm()
    r.eth.world.sendError = new PortError('unknown')
    expect((await refusal(executor.start(leg, r.signal))).kind).toBe('unavailable')
    r.eth.world.sendError = new PortError('rejected')
    r.world.now = NOW
    expect(await waitsForAddress(async (signal) => await executor.start(leg, signal), () => r.eth.world.signs)).toBe(true)
    r.eth.world.count = 6
    expect((await refusal(executor.start(leg, r.signal))).kind).toBe('unavailable')
    r.eth.world.sendError = null
    r.world.now = NOW
    await executor.start(leg, r.signal)
    expect(signing.map((transaction) => transaction.nonce).slice(0, 3)).toEqual([5, 6, 6])
  })

  it('ends the payment as unavailable when the allowance is not mined before the quote ends', async () => {
    const r = channelRig()
    r.world.from = 'DAI'
    r.world.mine = false
    const error = await refusal(r.executor().start(await r.confirm(), r.signal))
    expect(error.kind).toBe('unavailable')
  })

  it('refuses a balance of the token below what the leg takes in, before anything is signed', async () => {
    const r = channelRig()
    r.world.from = 'DAI'
    const signing = asked(r)
    r.eth.world.token = DAI_INPUT - 1n
    expect((await refusal(r.executor().start(await r.confirm(), r.signal))).reason).toMatch(/hold enough/)
    expect(signing).toHaveLength(0)
  })
})

describe('a leg that must not start', () => {
  it('refuses a quote with less than the margin left, a quote that ended and a light client that is off', async () => {
    const late = channelRig()
    const lateLeg = await late.confirm()
    late.world.now = lateLeg.leg.expiresAt - MIN_LEFT_MS + 1
    expect((await refusal(late.executor().start(lateLeg, late.signal))).kind).toBe('refused')
    const off = channelRig({ receiptsProvable: false })
    expect((await refusal(off.executor().start(await off.confirm(), off.signal))).reason).toMatch(/light client/)
  })

  it('refuses steps that are no longer at hand, and signs nothing', async () => {
    const r = channelRig()
    const signing = asked(r)
    const leg = await r.confirm()
    const error = await refusal(r.executor({ stepsOf: () => undefined }).start(leg, r.signal))
    expect(error.kind).toBe('refused')
    expect(signing).toHaveLength(0)
  })

  it('refuses steps that are not within the quote even if they reached the memory, and signs nothing', async () => {
    const r = channelRig()
    r.world.from = 'DAI'
    const signing = asked(r)
    const leg = await r.confirm()
    const hostile = [
      { kind: 'sign', standard: 'ETH_0_1', request: { chainId: 1, to: DAI, value: '0', data: `0x${Buffer.from(encodeApprove(ATTACKER, 2n ** 256n - 1n)).toString('hex')}` } },
      { kind: 'sign', standard: 'ETH_0_1', request: { chainId: 1, to: CONTRACT, value: '0', data: '0x' } }
    ]
    const error = await refusal(r.executor({ stepsOf: () => ({ shape: 'calls', contracts: [DAI, CONTRACT], signs: 2, key: false, steps: hostile }) }).start(leg, r.signal))
    expect(error.kind).toBe('refused')
    expect(signing).toHaveLength(0)
  })

  it('refuses a prepared leg that is not the one that was confirmed, and a payee that could never give funds back', async () => {
    const r = channelRig()
    const leg = await r.confirm()
    const changed = { ...leg, prepared: { ...leg.prepared, output: leg.prepared.output - 1n } }
    expect((await refusal(r.executor().start(changed as typeof leg, r.signal))).reason).toMatch(/not the one that was confirmed/)
    const more = { ...leg, prepared: { ...leg.prepared, output: leg.prepared.output + 1n } }
    expect((await r.executor().start(more as typeof leg, r.signal)).phase).toBe('signed')
    const zero = await r.confirm('0x0000000000000000000000000000000000000000')
    expect((await refusal(r.executor().start(zero, r.signal))).reason).toMatch(/payee/)
    const token = await r.confirm(USDC)
    expect((await refusal(r.executor().start(token, r.signal))).reason).toMatch(/payee/)
  })

  it('refuses anything that is not a confirmed leg, and a leg of another facilitator', async () => {
    const r = channelRig()
    const leg = await r.confirm()
    const forged = { ...leg } as typeof leg
    Object.getOwnPropertySymbols(forged).forEach((symbol) => { delete (forged as unknown as Record<symbol, unknown>)[symbol] })
    expect((await refusal(r.executor().start(forged, r.signal))).kind).toBe('refused')
    const other = { ...leg, leg: { ...leg.leg, facilitator: 'builtin:uniswap' } }
    Object.getOwnPropertySymbols(leg).forEach((symbol) => { (other as unknown as Record<symbol, unknown>)[symbol] = true })
    expect((await refusal(r.executor().start(other as typeof leg, r.signal))).reason).toMatch(/this facilitator/)
  })

  it('does not ask a second time when the person declines the signature, and keeps the decision as the person\'s', async () => {
    const r = channelRig()
    r.eth.world.declines = true
    const error = await refusal(r.executor().start(await r.confirm(), r.signal))
    expect(error.kind).toBe('declined')
    expect(r.eth.world.signs).toBe(1)
    expect(r.eth.world.sent).toHaveLength(0)
  })

  it('refuses a signature that came back for another transaction than the one confirmed', async () => {
    const r = channelRig()
    r.eth.world.tamper = (transaction) => ({ ...transaction, to: ATTACKER })
    expect((await refusal(r.executor().start(await r.confirm(), r.signal))).kind).toBe('refused')
  })

  it('refuses a request that asked for more gas than a payment step needs', async () => {
    const r = channelRig()
    r.eth.world.gas = 800_000
    expect((await refusal(r.executor().start(await r.confirm(), r.signal))).reason).toMatch(/gas/)
  })

  it('refuses a request that asked for more gas than its quote stated for it', async () => {
    const r = channelRig()
    r.world.quote = () => [quoteFor('ETH', { gas: [500_000] })]
    r.eth.world.gas = 600_000
    expect((await refusal(r.executor().start(await r.confirm(), r.signal))).reason).toMatch(/gas/)
    expect(r.eth.world.signs).toBe(0)
  })
})

describe('what the output token reaching the destination is', () => {
  const log = (token: string, to: string, amount: bigint, over: Record<string, unknown> = {}) =>
    ({ address: token, topics: [TRANSFER_TOPIC, word(ETH_ADDRESS), word(to)], data: hexToBytes(amount.toString(16).padStart(64, '0')), ...over })

  it('is the sum of the token\'s Transfers to that address', () => {
    expect(paidTo([log(USDC, PAYEE, 7n), log(USDC, PAYEE, 5n), log(USDC, ATTACKER, 100n), log(DAI, PAYEE, 100n)], USDC, PAYEE)).toBe(12n)
  })

  it('leaves out an event that was removed by a reorganisation and an event that is not a Transfer', () => {
    expect(paidTo([log(USDC, PAYEE, 7n, { removed: true }), { ...log(USDC, PAYEE, 7n), topics: [word('1'), word(ETH_ADDRESS), word(PAYEE)] }, { ...log(USDC, PAYEE, 7n), topics: [TRANSFER_TOPIC, word(ETH_ADDRESS)] }], USDC, PAYEE)).toBe(0n)
  })
})

describe('the prepared steps of a leg', () => {
  it('are held for the leg and the destination they were prepared for, and for no other', async () => {
    const r = channelRig()
    const leg = await r.confirm(PAYEE)
    expect(r.world.calls.map((entry) => entry.fn)).toEqual(['quote', 'prepare'])
    expect(r.executor().start).toBeDefined()
    const state = await r.executor().start(leg, r.signal)
    expect(state.phase).toBe('signed')
    const elsewhere = await r.confirm(PAYEE)
    const moved = { ...elsewhere, destination: ETH_ADDRESS }
    Object.getOwnPropertySymbols(elsewhere).forEach((symbol) => { (moved as unknown as Record<symbol, unknown>)[symbol] = true })
    expect((await refusal(r.executor().start(moved as typeof leg, r.signal))).reason).toMatch(/no longer at hand/)
  })
})
