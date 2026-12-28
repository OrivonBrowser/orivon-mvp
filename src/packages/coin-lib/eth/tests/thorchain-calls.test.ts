import { describe, expect, it } from 'vitest'
import { decodeApprove, DEPOSIT_TOPIC, depositLog, encodeApprove, encodeDepositWithExpiry, readDepositEvent, readTransferFailed, readTransferOut, TRANSFER_FAILED_TOPIC, TRANSFER_OUT_TOPIC, transferFailedLog, transferOutLog } from '../thorchain-calls.js'
import { readRouterDeposit } from '../decoders/thorchain-router.js'

const VAULT = '0x4444444444444444444444444444444444444444'
const TO = '0x2222222222222222222222222222222222222222'
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const ROUTER = '0xD37BbE5744D730a1d98d8DC97c42F0Ca46aD7146'

describe('the router\'s events', () => {
  it('are told by the topics THORChain\'s router emits: keccak-256 of the event signatures', () => {
    expect(TRANSFER_OUT_TOPIC).toBe('0xa9cd03aa3c1b4515114539cd53d22085129d495cb9e9f9af77864526240f1bf7')
    expect(DEPOSIT_TOPIC).toBe('0xef519b7eb82aaf6ac376a6df2d793843ebfd593de5f1a0601d3cc6ab49ebb395')
    expect(TRANSFER_FAILED_TOPIC).toBe('0xa6a370fa655359af5f69091e908830c250b8daffb80f6b578741423ae4c47ab1')
    expect(transferFailedLog({ vault: VAULT, to: TO, asset: null, amount: 1n, memo: 'OUT:A' }).topics[0]).toBe(TRANSFER_FAILED_TOPIC)
    expect(transferOutLog({ vault: VAULT, to: TO, asset: null, amount: 1n, memo: 'OUT:A' }).topics[0]).toBe(TRANSFER_OUT_TOPIC)
    expect(depositLog({ vault: VAULT, asset: null, amount: 1n, memo: '=:BTC.BTC:x' }).topics[0]).toBe(DEPOSIT_TOPIC)
  })

  it('read a payout back: the vault, the payee, the asset (null for the chain\'s own coin), the amount and the memo', () => {
    const log = { address: ROUTER, ...transferOutLog({ vault: VAULT, to: TO, asset: USDC, amount: 123_456n, memo: 'OUT:ABC' }) }
    expect(readTransferOut(log)).toEqual({ vault: VAULT, to: TO, asset: USDC.toLowerCase(), amount: 123_456n, memo: 'OUT:ABC' })
    expect(readTransferOut({ address: ROUTER, ...transferOutLog({ vault: VAULT, to: TO, asset: null, amount: 7n, memo: 'REFUND:ABC' }) })?.asset).toBeNull()
  })

  it('read a payout that bounced back: the same fields as a payout, from the router\'s own `TransferFailed`', () => {
    const log = { address: ROUTER, ...transferFailedLog({ vault: VAULT, to: TO, asset: null, amount: 5n, memo: 'OUT:ABC' }) }
    expect(readTransferFailed(log)).toEqual({ vault: VAULT, to: TO, asset: null, amount: 5n, memo: 'OUT:ABC' })
    expect(readTransferOut(log)).toBeNull()
    expect(readTransferFailed({ address: ROUTER, ...transferOutLog({ vault: VAULT, to: TO, asset: null, amount: 5n, memo: 'OUT:ABC' }) })).toBeNull()
    expect(readTransferFailed({ address: ROUTER, topics: log.topics, data: log.data.slice(0, 40) })).toBeNull()
  })

  it('read a deposit back', () => {
    const log = { address: ROUTER, ...depositLog({ vault: VAULT, asset: USDC, amount: 9n, memo: '=:BTC.BTC:bc1q' }) }
    expect(readDepositEvent(log)).toEqual({ vault: VAULT, asset: USDC.toLowerCase(), amount: 9n, memo: '=:BTC.BTC:bc1q' })
  })

  it('are not mistaken for each other, and a log of any other shape reads as nothing', () => {
    const payout = transferOutLog({ vault: VAULT, to: TO, asset: null, amount: 1n, memo: 'OUT:A' })
    const deposit = depositLog({ vault: VAULT, asset: null, amount: 1n, memo: 'x' })
    expect(readDepositEvent({ address: ROUTER, ...payout })).toBeNull()
    expect(readTransferOut({ address: ROUTER, ...deposit })).toBeNull()
    expect(readTransferOut({ address: ROUTER, topics: payout.topics.slice(0, 2), data: payout.data })).toBeNull()
    expect(readTransferOut({ address: ROUTER, topics: payout.topics, data: payout.data.slice(0, 40) })).toBeNull()
    expect(readTransferOut({ address: ROUTER, topics: [], data: new Uint8Array() })).toBeNull()
    expect(readTransferOut({ address: ROUTER, topics: ['0x1', '0x2', '0x3'], data: payout.data })).toBeNull()
  })
})

describe('the calls a swap makes', () => {
  it('encode a deposit the decoder reads back whole', () => {
    const data = encodeDepositWithExpiry(VAULT, USDC, 5_000_000n, '=:BTC.BTC:bc1q:1', 1_800_000_600n)
    expect(readRouterDeposit(data)).toMatchObject({ vault: VAULT, asset: USDC, amount: 5_000_000n, memo: '=:BTC.BTC:bc1q:1', expiration: 1_800_000_600n })
    expect(readRouterDeposit(encodeDepositWithExpiry(VAULT, null, 1n, 'm', 1n))?.asset).toBeNull()
  })

  it('encode an allowance of exactly one amount, which decodes to the spender and the amount and nothing else', () => {
    const data = encodeApprove(ROUTER, 42n)
    expect(data).toHaveLength(68)
    expect(decodeApprove(data)).toEqual({ spender: ROUTER.toLowerCase(), amount: 42n })
    expect(decodeApprove(data.slice(0, 67))).toBeNull()
    expect(decodeApprove(Uint8Array.from([...data.slice(0, 4).map((byte) => byte ^ 1), ...data.slice(4)]))).toBeNull()
    const dirty = Uint8Array.from(data)
    dirty[5] = 1
    expect(decodeApprove(dirty)).toBeNull()
  })
})
