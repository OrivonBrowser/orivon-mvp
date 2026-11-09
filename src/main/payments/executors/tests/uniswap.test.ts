import { hexToBytes } from '@noble/hashes/utils.js'
import { bytesToHex, decodeFunctionData, parseAbi, serializeTransaction } from 'viem'
import type { TransactionSerializable } from 'viem'
import { describe, expect, it } from 'vitest'
import { amountInMaxOf } from '../../../../payments/facilitators/uniswap-swap.js'
import { ethereumAsset } from '../../../../payments/assets.js'
import { MAX_ETH_FEE_PER_GAS } from '../../../../payments/fees.js'
import type { LegRequest } from '../../../../payments/types.js'
import { decodeEth } from '../../../../wallet/eth/eth-decoder.js'
import { readSignedTransaction } from '../../../../wallet/eth/eth-signed.js'
import { PERMIT2 } from '../../../../wallet/eth/eth-known.js'
import { ethPayload } from '../../../../wallet/sign-payloads/eth.js'
import { parseExecute } from '../../../../wallet/eth/decoders/universal-router-parse.js'
import { confirmedLeg, LegError, REFUSAL_GRACE_MS } from '../executor.js'
import type { ConfirmedLeg, LegState } from '../executor.js'
import { createDirectTransferExecutor } from '../direct-transfer.js'
import { createNonceLedger } from '../nonce-ledger.js'
import { PortError } from '../ports.js'
import { MIN_LEFT_MS } from '../uniswap.js'
import { ask as askDirect, ETH_ADDRESS, NOW, PAYEE, PAYER, receiptOf, rig, waitsForAddress } from './rig.js'
import type { SwapRig } from './uniswap-rig.js'
import { DAI, DAI_PRICE, ETH_PRICE, ROUTER, swapRig, USDC, WETH } from './uniswap-rig.js'
import { single } from '../../../../payments/facilitators/tests/uniswap-node.js'

const ask = (from: string, to: string, amount: bigint): LegRequest => ({ from: ethereumAsset('mainnet', from), to: ethereumAsset('mainnet', to), amount })
const USD_1500 = 1_500_000_000n
const ETH_CAP = amountInMaxOf(ETH_PRICE)
const DAI_CAP = amountInMaxOf(DAI_PRICE)
const approvalAbi = parseAbi(['function approve(address spender, uint256 amount) returns (bool)'])
const permit2Abi = parseAbi(['function approve(address token, address spender, uint160 amount, uint48 expiration)'])

const refusal = async (promise: Promise<unknown>): Promise<LegError> => {
  const error: unknown = await promise.then(() => undefined, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(LegError)
  return error as LegError
}

const dataOf = (state: LegState): Uint8Array => (readSignedTransaction(hexToBytes(state.signedHex)) ?? { data: new Uint8Array() }).data

/** The transactions the wallet was asked to sign, in order. */
function watchSigning (r: SwapRig): Array<{ to: string, value?: string, data?: Uint8Array, nonce: number, gas: number }> {
  const asked: Array<{ to: string, value?: string, data?: Uint8Array, nonce: number, gas: number }> = []
  const base = r.ports.sign.ethereum
  r.ports.sign.ethereum = async (transaction, payer, signal) => {
    asked.push(transaction)
    return await base(transaction, payer, signal)
  }
  return asked
}

describe('a swap of Ether for a token', () => {
  it('signs one router call that wraps the cap, swaps for exactly the amount asked and unwraps the rest to the caller', async () => {
    const r = swapRig()
    const asked = watchSigning(r)
    const leg = await r.confirm(ask('ETH', 'USDC', USD_1500), ETH_ADDRESS)
    expect(leg.leg.input).toBe(ETH_CAP)
    const state = await r.executor().start(leg, r.signal)
    expect(state).toMatchObject({ executor: 'uniswap', phase: 'signed', network: 'ethereum', chainId: 1, from: ETH_ADDRESS, nonce: 5, expected: { kind: 'token', to: ETH_ADDRESS, amount: USD_1500.toString(), token: USDC } })
    expect(asked).toHaveLength(1)
    expect(r.eth.world.sent).toHaveLength(0)
    const read = readSignedTransaction(hexToBytes(state.signedHex))
    expect(read).toMatchObject({ txid: state.txid, to: ROUTER.toLowerCase(), value: ETH_CAP, nonce: 5, chainId: 1 })
    const parsed = parseExecute(dataOf(state))
    expect(parsed?.commands.map((command) => command.name)).toEqual(['WRAP_ETH', 'V3_SWAP_EXACT_OUT', 'UNWRAP_WETH'])
    expect(parsed?.commands[0]).toMatchObject({ kind: 'wrap', recipient: 'router', amount: ETH_CAP })
    expect(parsed?.commands[1]).toMatchObject({ kind: 'swap', exact: 'out', recipient: 'sender', amount: USD_1500, limit: ETH_CAP, tokens: [WETH, USDC], fees: [500], payerIsUser: false })
    expect(parsed?.commands[2]).toMatchObject({ kind: 'unwrap', recipient: 'sender', amountMin: 0n })
    expect(parsed?.commands.every((command) => !command.allowRevert)).toBe(true)
    expect(parsed?.deadline).toBe(BigInt(Math.floor(leg.leg.expiresAt / 1000)))
  })

  it('asks for the signature on the paying tab, and the sheet reads the amount the person was shown', async () => {
    const r = swapRig()
    const asked: Array<{ transaction: Parameters<typeof r.ports.sign.ethereum>[0], payer: unknown }> = []
    const base = r.ports.sign.ethereum
    r.ports.sign.ethereum = async (transaction, payer, signal) => { asked.push({ transaction, payer }); return await base(transaction, payer, signal) }
    await r.executor().start(await r.confirm(ask('ETH', 'USDC', USD_1500), PAYEE), r.signal)
    expect(asked).toHaveLength(1)
    expect(asked[0]?.payer).toBe(PAYER)
    const sent = asked[0]?.transaction as NonNullable<(typeof asked)[0]>['transaction']
    const unsigned = serializeTransaction({
      type: 'eip1559', chainId: sent.chainId, nonce: sent.nonce, to: sent.to as `0x${string}`, value: BigInt(sent.value ?? '0x0'), data: bytesToHex(sent.data ?? new Uint8Array()),
      gas: BigInt(sent.gas), maxFeePerGas: BigInt(sent.maxFeePerGas), maxPriorityFeePerGas: BigInt(sent.maxPriorityFeePerGas)
    } as TransactionSerializable)
    const facts = decodeEth(ethPayload('eth-transaction', hexToBytes(unsigned.slice(2))))
    expect(facts).toContain('Swap up to 0.5025 ETH for 1,500 USDC to 0x2222...2222 on Uniswap')
    expect(facts).toContain('Pays out to: 0x2222222222222222222222222222222222222222')
  })

  it('pays a payee other than the payer in the swap itself, and the payer\'s own address by the caller constant', async () => {
    const r = swapRig()
    const other = await r.executor().start(await r.confirm(ask('ETH', 'USDC', USD_1500), PAYEE), r.signal)
    expect(parseExecute(dataOf(other))?.commands[1]).toMatchObject({ kind: 'swap', recipient: '0x2222222222222222222222222222222222222222' })
    expect(other.expected.to).toBe('0x2222222222222222222222222222222222222222')
  })

  it('goes on to done only when the light client shows the token reach the payee for exactly the amount, and never signs again', async () => {
    const r = swapRig()
    const executor = r.executor()
    let state = await executor.start(await r.confirm(ask('ETH', 'USDC', USD_1500), PAYEE), r.signal)
    r.eth.world.receipts.set(state.txid, { receipt: receiptOf(state.txid, 1, { token: USDC, to: '0x2222222222222222222222222222222222222222', amount: USD_1500 }), verified: true })
    state = await executor.advance(state, r.signal)
    expect(state).toMatchObject({ phase: 'done', delivered: USD_1500.toString() })
    expect(r.eth.world.signs).toBe(1)
    expect(r.eth.world.sent).toHaveLength(1)
    expect(bytesToHex(r.eth.world.sent[0] as Uint8Array).slice(2)).toBe(state.signedHex)
  })

  it.each([
    ['a receipt of status 0', (txid: string) => receiptOf(txid, 0)],
    ['a receipt with no Transfer to the payee', (txid: string) => receiptOf(txid, 1)],
    ['a Transfer of less than was asked', (txid: string) => receiptOf(txid, 1, { token: USDC, to: PAYEE, amount: USD_1500 - 1n })],
    ['a Transfer of another token', (txid: string) => receiptOf(txid, 1, { token: DAI, to: PAYEE, amount: USD_1500 })],
    ['a Transfer to someone else', (txid: string) => receiptOf(txid, 1, { token: USDC, to: '0x3333333333333333333333333333333333333333', amount: USD_1500 })]
  ])('fails the leg on %s', async (_name, receipt) => {
    const r = swapRig()
    const executor = r.executor()
    let state = await executor.start(await r.confirm(ask('ETH', 'USDC', USD_1500), PAYEE), r.signal)
    r.eth.world.receipts.set(state.txid, { receipt: receipt(state.txid), verified: true })
    state = await executor.advance(state, r.signal)
    expect(state.phase).toBe('failed')
  })

  it('sends the held bytes after a restart and gives the nonce back to the new ledger', async () => {
    const r = swapRig()
    const before = await r.executor().start(await r.confirm(ask('ETH', 'USDC', USD_1500), PAYEE), r.signal)
    const stored = JSON.parse(JSON.stringify(before)) as LegState
    const restarted = r.executor()
    restarted.adopt(stored)
    // The address is held again for the leg, so a payment of the new launch waits for it and signs the nonce after it.
    expect(await waitsForAddress(async (signal) => await restarted.start(await r.confirm(ask('ETH', 'USDC', USD_1500), PAYEE), signal), () => r.eth.world.signs)).toBe(true)
    r.world.mine = false
    const after = await restarted.advance(stored, r.signal)
    expect(after.phase).toBe('broadcast')
    expect(after.signedHex).toBe(stored.signedHex)
    r.eth.world.count = 6
    r.eth.world.receipts.set(stored.txid, { receipt: receiptOf(stored.txid, 1, { token: USDC, to: PAYEE, amount: USD_1500 }), verified: true })
    expect((await restarted.advance(after, r.signal)).phase).toBe('done')
    expect((await restarted.start(await r.confirm(ask('ETH', 'USDC', USD_1500), PAYEE), r.signal)).nonce).toBe(6)
    expect(r.eth.world.signs).toBe(2)
  })
})

describe('a swap of a token', () => {
  it('lets Permit2 take exactly the cap and the router take it until the quote ends, each mined before the next is signed, then signs the swap', async () => {
    const r = swapRig()
    const asked = watchSigning(r)
    const leg = await r.confirm(ask('DAI', 'USDC', USD_1500), PAYEE)
    expect(leg.leg.input).toBe(DAI_CAP)
    r.eth.world.token = DAI_CAP
    const state = await r.executor().start(leg, r.signal)
    expect(asked.map((entry) => entry.nonce)).toEqual([5, 6, 7])
    expect(r.eth.world.sent).toHaveLength(2)
    expect(asked[0]?.to).toBe(DAI)
    expect(decodeFunctionData({ abi: approvalAbi, data: bytesToHex(asked[0]?.data ?? new Uint8Array()) }).args).toEqual([PERMIT2, DAI_CAP])
    expect(asked[1]?.to).toBe(PERMIT2)
    expect(decodeFunctionData({ abi: permit2Abi, data: bytesToHex(asked[1]?.data ?? new Uint8Array()) }).args).toEqual([DAI, ROUTER, DAI_CAP, Math.floor(leg.leg.expiresAt / 1000)])
    expect(asked[2]?.to).toBe(ROUTER)
    expect(asked[2]?.value).toBeUndefined()
    expect(state).toMatchObject({ phase: 'signed', nonce: 7, expected: { kind: 'token', to: PAYEE, amount: USD_1500.toString(), token: USDC } })
    expect(parseExecute(dataOf(state))?.commands).toHaveLength(1)
    expect(parseExecute(dataOf(state))?.commands[0]).toMatchObject({ kind: 'swap', recipient: PAYEE, limit: DAI_CAP, tokens: [DAI, USDC], payerIsUser: true })
  })

  it('never asks for an allowance with no limit, which the sheet would rate at the top', async () => {
    const r = swapRig()
    const asked = watchSigning(r)
    r.eth.world.token = DAI_CAP
    await r.executor().start(await r.confirm(ask('DAI', 'USDC', USD_1500), PAYEE), r.signal)
    for (const entry of asked.slice(0, 2)) {
      const facts = decodeEth(ethPayload('eth-transaction', hexToBytes(serializeTransaction({
        type: 'eip1559', chainId: 1, nonce: entry.nonce, to: entry.to as `0x${string}`, data: bytesToHex(entry.data ?? new Uint8Array()), gas: BigInt(entry.gas), maxFeePerGas: 1n, maxPriorityFeePerGas: 1n
      }).slice(2)))) ?? ''
      expect(facts).not.toContain('no limit')
      expect(facts).not.toContain('Unlimited')
    }
  })

  it('skips an allowance the chain already holds, whole or in part', async () => {
    const whole = swapRig()
    const asked = watchSigning(whole)
    whole.eth.world.token = DAI_CAP
    whole.world.tokenAllowance = DAI_CAP
    const leg = await whole.confirm(ask('DAI', 'USDC', USD_1500), PAYEE)
    whole.world.permit2 = { amount: DAI_CAP, expiration: BigInt(Math.floor(leg.leg.expiresAt / 1000)) }
    await whole.executor().start(leg, whole.signal)
    expect(asked.map((entry) => entry.to)).toEqual([ROUTER])

    const part = swapRig()
    const partAsked = watchSigning(part)
    part.eth.world.token = DAI_CAP
    part.world.tokenAllowance = DAI_CAP
    part.world.permit2 = { amount: DAI_CAP, expiration: 1n }
    await part.executor().start(await part.confirm(ask('DAI', 'USDC', USD_1500), PAYEE), part.signal)
    expect(partAsked.map((entry) => entry.to)).toEqual([PERMIT2, ROUTER])
  })

  it('stops with nothing more signed when the person declines an allowance, or the chain says it did not go through', async () => {
    const declined = swapRig()
    declined.eth.world.token = DAI_CAP
    let count = 0
    const base = declined.ports.sign.ethereum
    declined.ports.sign.ethereum = async (transaction, payer, signal) => {
      count += 1
      if (count === 2) throw new LegError('declined', 'the person closed the sheet')
      return await base(transaction, payer, signal)
    }
    expect((await refusal(declined.executor().start(await declined.confirm(ask('DAI', 'USDC', USD_1500), PAYEE), declined.signal))).kind).toBe('declined')
    expect(count).toBe(2)

    const failed = swapRig()
    failed.eth.world.token = DAI_CAP
    const signed = failed.ports.sign.ethereum
    failed.ports.sign.ethereum = async (transaction, payer, signal) => {
      const raw = await signed(transaction, payer, signal)
      failed.world.failing.add(readSignedTransaction(raw)?.txid ?? '')
      return raw
    }
    const error = await refusal(failed.executor().start(await failed.confirm(ask('DAI', 'USDC', USD_1500), PAYEE), failed.signal))
    expect(error.kind).toBe('refused')
    expect(failed.eth.world.signs).toBe(1)
  })

  it('ends with an allowance that is not mined before the quote does, and signs no swap', async () => {
    const r = swapRig()
    r.eth.world.token = DAI_CAP
    r.world.mine = false
    const error = await refusal(r.executor().start(await r.confirm(ask('DAI', 'USDC', USD_1500), PAYEE), r.signal))
    expect(error.kind).toBe('unavailable')
    expect(r.eth.world.signs).toBe(1)
  })

  it('refuses when the payer holds less of the token than the cap, or too little Ether for the fees', async () => {
    const r = swapRig()
    r.eth.world.token = DAI_CAP - 1n
    expect((await refusal(r.executor().start(await r.confirm(ask('DAI', 'USDC', USD_1500), PAYEE), r.signal))).kind).toBe('refused')
    r.eth.world.token = DAI_CAP
    r.eth.world.coin = 1_000n
    expect((await refusal(r.executor().start(await r.confirm(ask('DAI', 'USDC', USD_1500), PAYEE), r.signal))).kind).toBe('refused')
    expect(r.eth.world.signs).toBe(0)
  })
})

describe('what the executor refuses before anything is signed', () => {
  async function refused (r: SwapRig, leg: ConfirmedLeg, kind: 'refused' | 'unavailable' = 'refused'): Promise<void> {
    expect((await refusal(r.executor().start(leg, r.signal))).kind).toBe(kind)
    expect(r.eth.world.signs).toBe(0)
    expect(r.eth.world.sent).toHaveLength(0)
  }
  const forged = (leg: ConfirmedLeg): ConfirmedLeg => ({ leg: leg.leg, prepared: leg.prepared, destination: leg.destination, payer: leg.payer }) as unknown as ConfirmedLeg

  it('takes only a confirmed leg of Uniswap, with the amounts the person confirmed and the pinned router', async () => {
    const r = swapRig()
    const leg = await r.confirm(ask('ETH', 'USDC', USD_1500), PAYEE)
    await refused(r, forged(leg))
    await refused(r, confirmedLeg({ ...leg, leg: { ...leg.leg, facilitator: 'builtin:direct-transfer' } }))
    await refused(r, confirmedLeg({ ...leg, leg: { ...leg.leg, mechanism: 'transfer' } }))
    await refused(r, confirmedLeg({ ...leg, leg: { ...leg.leg, to: ethereumAsset('mainnet', 'WETH') } }))
    await refused(r, confirmedLeg({ ...leg, prepared: { ...leg.prepared, input: leg.prepared.input + 1n } }))
    await refused(r, confirmedLeg({ ...leg, prepared: { ...leg.prepared, output: leg.prepared.output + 1n } }))
    await refused(r, confirmedLeg({ ...leg, prepared: { ...leg.prepared, target: PAYEE } }))
  })

  it('refuses a payee that could not give the funds back', async () => {
    const r = swapRig()
    const leg = await r.confirm(ask('ETH', 'USDC', USD_1500), PAYEE)
    for (const destination of ['0x0000000000000000000000000000000000000000', USDC, 'shop.eth']) await refused(r, confirmedLeg({ ...leg, destination }))
  })

  it('refuses without the light client, on another chain than the leg\'s, at an absurd fee, and when the quote has run out', async () => {
    const r = swapRig()
    const leg = await r.confirm(ask('ETH', 'USDC', USD_1500), PAYEE)
    r.settings.receiptsProvable = false
    await refused(r, leg)
    r.settings.receiptsProvable = true
    r.eth.world.chain = 11155111
    await refused(r, leg)
    r.eth.world.chain = 1
    r.eth.world.fees = { maxFeePerGas: MAX_ETH_FEE_PER_GAS + 1n, maxPriorityFeePerGas: 1n }
    await refused(r, leg)
    r.eth.world.fees = { maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n }
    r.world.now = leg.leg.expiresAt - MIN_LEFT_MS
    await refused(r, leg)
  })

  it('refuses when the price has moved past the cap that was confirmed, and says nothing is priced when no pool answers', async () => {
    const r = swapRig()
    const leg = await r.confirm(ask('ETH', 'USDC', USD_1500), PAYEE)
    r.world.pools = (key) => key === single(WETH, USDC, 500) ? ETH_CAP + 1n : undefined
    await refused(r, leg)
    r.world.pools = () => undefined
    await refused(r, leg, 'unavailable')
    r.world.callFails = true
    await refused(r, leg, 'unavailable')
  })

  it('caps what it wraps and approves at the fresh price, never above what the quote it priced again allows', async () => {
    const coin = swapRig()
    const coinLeg = await coin.confirm(ask('ETH', 'USDC', USD_1500), PAYEE)
    coin.world.pools = (key) => key === single(WETH, USDC, 500) ? ETH_PRICE / 2n : undefined
    const cheaper = amountInMaxOf(ETH_PRICE / 2n)
    expect(cheaper).toBeLessThan(coinLeg.leg.input)
    const state = await coin.executor().start(coinLeg, coin.signal)
    expect(readSignedTransaction(hexToBytes(state.signedHex))?.value).toBe(cheaper)
    const parsed = parseExecute(dataOf(state))
    expect(parsed?.commands[0]).toMatchObject({ kind: 'wrap', amount: cheaper })
    expect(parsed?.commands[1]).toMatchObject({ kind: 'swap', limit: cheaper })

    const token = swapRig()
    const asked = watchSigning(token)
    const tokenLeg = await token.confirm(ask('DAI', 'USDC', USD_1500), PAYEE)
    token.eth.world.token = DAI_CAP
    token.world.pools = (key) => key === single(DAI, USDC, 500) ? DAI_PRICE / 2n : undefined
    const lower = amountInMaxOf(DAI_PRICE / 2n)
    await token.executor().start(tokenLeg, token.signal)
    expect(decodeFunctionData({ abi: approvalAbi, data: bytesToHex(asked[0]?.data ?? new Uint8Array()) }).args).toEqual([PERMIT2, lower])
    expect(decodeFunctionData({ abi: permit2Abi, data: bytesToHex(asked[1]?.data ?? new Uint8Array()) }).args[2]).toBe(lower)
    expect(parseExecute(asked[2]?.data ?? new Uint8Array())?.commands[0]).toMatchObject({ kind: 'swap', limit: lower })
  })

  it('refuses when the payer holds less Ether than the cap and the fee', async () => {
    const r = swapRig()
    const leg = await r.confirm(ask('ETH', 'USDC', USD_1500), PAYEE)
    r.eth.world.coin = ETH_CAP
    await refused(r, leg)
  })

  it('says unavailable when the swap cannot be simulated, instead of signing a call that would revert', async () => {
    const r = swapRig()
    const leg = await r.confirm(ask('ETH', 'USDC', USD_1500), PAYEE)
    r.ports.eth.estimateGas = async () => { throw new Error('execution reverted') }
    await refused(r, leg, 'unavailable')
  })

  it('refuses a call that asks for more gas than a swap needs', async () => {
    const r = swapRig()
    const leg = await r.confirm(ask('ETH', 'USDC', USD_1500), PAYEE)
    r.eth.world.gas = 5_000_000
    await refused(r, leg)
  })

  it('refuses the signed bytes of a transaction that is not the one asked, and keeps the nonce for the next', async () => {
    const r = swapRig()
    const leg = await r.confirm(ask('ETH', 'USDC', USD_1500), PAYEE)
    r.eth.world.tamper = (transaction) => ({ ...transaction, value: `0x${(ETH_CAP * 2n).toString(16)}` })
    expect((await refusal(r.executor().start(leg, r.signal))).kind).toBe('refused')
    r.eth.world.tamper = (transaction) => ({ ...transaction, to: PAYEE })
    expect((await refusal(r.executor().start(leg, r.signal))).kind).toBe('refused')
    r.eth.world.tamper = (transaction) => ({ ...transaction, data: Uint8Array.from([...transaction.data ?? [], 0]) })
    expect((await refusal(r.executor().start(leg, r.signal))).kind).toBe('refused')
  })

  it('makes every read for the paying site, and none for another', async () => {
    const r = swapRig()
    await r.executor().start(await r.confirm(ask('ETH', 'USDC', USD_1500), PAYEE), r.signal)
    expect(new Set(r.origins)).toEqual(new Set([PAYER.origin]))
  })
})

describe('the clock of the executor', () => {
  it('has the leg\'s expiry in seconds as the router deadline', async () => {
    const r = swapRig()
    const leg = await r.confirm(ask('ETH', 'USDC', USD_1500), PAYEE)
    expect(leg.leg.expiresAt).toBe(NOW + 60_000)
    const state = await r.executor().start(leg, r.signal)
    expect(parseExecute(dataOf(state))?.deadline).toBe(BigInt((NOW + 60_000) / 1000))
  })
})

describe('a payment that ends before its router call is signed', () => {
  it('gives the nonce of an allowance back when the network refuses it, so the next payment does not wait behind a gap', async () => {
    const r = swapRig()
    r.eth.world.token = DAI_CAP
    const asked = watchSigning(r)
    const executor = r.executor()
    const leg = await r.confirm(ask('DAI', 'USDC', USD_1500), PAYEE)
    r.eth.world.sendError = new PortError('rejected')
    expect((await refusal(executor.start(leg, r.signal))).kind).toBe('unavailable')
    r.eth.world.sendError = null
    await executor.start(leg, r.signal)
    expect(asked.map((transaction) => transaction.nonce).slice(0, 2)).toEqual([5, 5])
  })

  it('keeps the address and the nonce of an allowance whose send timed out or was cut off by a quit, since the network may still take it', async () => {
    const r = swapRig()
    r.eth.world.token = DAI_CAP
    const asked = watchSigning(r)
    const executor = r.executor()
    const leg = await r.confirm(ask('DAI', 'USDC', USD_1500), PAYEE)
    r.eth.world.sendError = new PortError('unknown')
    expect((await refusal(executor.start(leg, r.signal))).kind).toBe('unavailable')
    r.eth.world.sendError = null
    r.world.now = NOW
    expect(await waitsForAddress(async (signal) => await executor.start(leg, signal), () => r.eth.world.signs)).toBe(true)
    r.eth.world.count = 6
    await executor.start(leg, r.signal)
    expect(asked.map((transaction) => transaction.nonce).slice(0, 2)).toEqual([5, 6])
  })

  it('holds nothing and keeps the nonce free when the quote ends while the person is signing', async () => {
    const r = swapRig()
    const executor = r.executor()
    const leg = await r.confirm(ask('ETH', 'USDC', USD_1500), PAYEE)
    const base = r.ports.sign.ethereum
    r.ports.sign.ethereum = async (transaction, payer, signal) => {
      const raw = await base(transaction, payer, signal)
      r.world.now = leg.leg.expiresAt
      return raw
    }
    expect((await refusal(executor.start(leg, r.signal))).kind).toBe('refused')
    expect(r.eth.world.sent).toHaveLength(0)
    r.ports.sign.ethereum = base
    r.world.now = NOW
    expect((await executor.start(leg, r.signal)).nonce).toBe(5)
  })

  it('signs the router call of a first token payment when each person-confirmed allowance takes half a minute', async () => {
    const r = swapRig()
    r.eth.world.token = DAI_CAP
    const base = r.ports.sign.ethereum
    r.ports.sign.ethereum = async (transaction, payer, signal) => {
      r.world.now += 30_000
      return await base(transaction, payer, signal)
    }
    const state = await r.executor().start(await r.confirm(ask('DAI', 'USDC', USD_1500), PAYEE), r.signal)
    expect(state.phase).toBe('signed')
    expect(r.eth.world.signs).toBe(3)
  })

  it('never signs one nonce for a swap and a direct transfer started together from one address', async () => {
    const swap = swapRig()
    const direct = rig()
    const nonces = createNonceLedger()
    // Each payment is in a block as soon as it is signed, so none waits for another's hold: what is tested is that two never take one nonce.
    const hold = nonces.hold
    nonces.hold = (key, nonce, until) => { hold(key, nonce, until); nonces.unhold(key, nonce) }
    const noBitcoin = direct.btc.port
    const transfer = createDirectTransferExecutor({
      now: () => NOW, monotonic: () => NOW, testNetworks: () => false, receiptsProvable: () => true, nonces,
      portsFor: () => ({ eth: direct.eth.port, btc: noBitcoin, sign: { ...direct.eth.sign, ...direct.btc.sign } })
    })
    const [swapState, transferState] = await Promise.all([
      swap.executor({ nonces }).start(await swap.confirm(ask('ETH', 'USDC', USD_1500), PAYEE), swap.signal),
      direct.confirm(askDirect(ethereumAsset('mainnet', 'ETH'), 10n ** 17n), PAYEE).then(async (leg) => await transfer.start(leg, direct.signal))
    ])
    expect(new Set([swapState.nonce, transferState.nonce]).size).toBe(2)
  })
})

describe('a swap given up when the site stops accepting the payment', () => {
  async function held () {
    const r = swapRig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm(ask('ETH', 'USDC', USD_1500), PAYEE), r.signal)
    return { r, executor, state }
  }

  it('is failed with nothing sent when the network does not know the router call, and its nonce goes back', async () => {
    const { r, executor, state } = await held()
    r.world.now = NOW + REFUSAL_GRACE_MS + 1
    const gone = await executor.abandon?.(state, r.signal)
    expect(gone).toMatchObject({ phase: 'failed', txid: state.txid })
    expect(gone?.failure).toMatch(/before it was sent/)
    expect(r.eth.world.sent).toHaveLength(0)
    expect((await executor.start(await r.confirm(ask('ETH', 'USDC', USD_1500), PAYEE), r.signal)).nonce).toBe(state.nonce)
  })

  it('is left as it is when the network holds the call, waits inside the grace and when the network cannot say, and refuses a leg that is not its own', async () => {
    const { r, executor, state } = await held()
    r.world.now = NOW + REFUSAL_GRACE_MS
    expect(await executor.abandon?.(state, r.signal)).toBeUndefined()
    r.world.now += 1
    r.eth.port.isKnown = async () => { throw new PortError('unavailable') }
    expect(await executor.abandon?.(state, r.signal)).toBeUndefined()
    r.eth.port.isKnown = async (txid) => txid === state.txid
    expect(await executor.abandon?.(state, r.signal)).toEqual(state)
    await expect(executor.abandon?.({ ...state, executor: 'thorchain' }, r.signal)).rejects.toBeInstanceOf(LegError)
  })
})
