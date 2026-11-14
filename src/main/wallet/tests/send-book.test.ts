import { hexToBytes } from '@noble/hashes/utils.js'
import { hex } from '@scure/base'
import { serializeTransaction } from 'viem'
import type { TransactionSerializable } from 'viem'
import { describe, expect, it } from 'vitest'
import type { SignRequest } from '../../../wallet/account.js'
import { encodeAddress } from '../../../wallet/btc/btc-address.js'
import { BIP84, buildPsbt, MASTER_FINGERPRINT, ownScript } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { ethPayload } from '../../../wallet/sign-payloads/eth.js'
import { createSendBook, OWN_SEND_ORIGIN } from '../send-book.js'
import type { SendEntry } from '../send-book.js'

const word = (value: string): string => value.replace(/^0x/, '').padStart(64, '0')
const PAYEE = '0x2222222222222222222222222222222222222222'
const ELSEWHERE = '0x3333333333333333333333333333333333333333'
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const SEPOLIA_USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238'
const UNPINNED = '0x4444444444444444444444444444444444444444'
const transferData = (to: string): `0x${string}` => `0xa9059cbb${word(to)}${word((25_000_000).toString(16))}`

const FEES = { type: 'eip1559', nonce: 7, gas: 70_000n, maxFeePerGas: 3_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n } as const
const ethRequest = (fields: Partial<TransactionSerializable> & { to: string }, over: Partial<SignRequest> = {}): SignRequest => ({
  scheme: 'secp256k1-ecdsa', path: "m/44'/60'/0'/0/0", payloadType: 'eth-transaction', context: {},
  payload: ethPayload('eth-transaction', hexToBytes(serializeTransaction({ chainId: 1, ...FEES, ...fields } as TransactionSerializable).slice(2))),
  ...over
})

const outside = (fill: number): Uint8Array => hex.decode(`0014${fill.toString(16).padStart(2, '0').repeat(20)}`)
const outsideAddress = (fill: number): string => encodeAddress(outside(fill), 'mainnet') ?? ''
const change = ownScript(BIP84(0, 1), 'p2wpkh')
const own = (script: Uint8Array): boolean => hex.encode(script) === hex.encode(change)
const spend = { script: ownScript(BIP84(0), 'p2wpkh'), amount: 100_000n, path: BIP84(0), fingerprint: MASTER_FINGERPRINT, proof: true }
const btcRequest = (outputs: readonly { script: Uint8Array, amount: bigint }[], over: Partial<SignRequest> = {}): SignRequest => ({
  scheme: 'secp256k1-ecdsa', path: BIP84(0), payloadType: 'btc-psbt', context: { chain: 'bitcoin', network: 'mainnet' },
  payload: buildPsbt([spend], outputs).bytes,
  ...over
})

const entry = (account: string, over: Partial<SendEntry> = {}): SendEntry => ({ code: 'ETH_0_1', account, rows: [{ label: 'Paid to', value: 'alice.example' }], cautions: ['Not proven'], ...over })
const held = (book: ReturnType<typeof createSendBook>, value: SendEntry): { release: () => void } => {
  const result = book.hold(value)
  if (!result.ok) throw new Error(result.reason)
  return result
}

describe('the send book, for an Ether transfer', () => {
  it('finds the entry of the account the transaction sends to, the `to` read from the bytes', () => {
    const book = createSendBook()
    const mine = entry(PAYEE)
    held(book, mine)
    expect(book.find(OWN_SEND_ORIGIN, 'ETH_0_1', ethRequest({ to: PAYEE, value: 5n }))).toBe(mine)
  })

  it('finds it whatever the case the account is written in', () => {
    const book = createSendBook()
    const mine = entry('0xAbCdEf0123456789aBcDeF0123456789AbCdEf01')
    held(book, mine)
    expect(book.find(OWN_SEND_ORIGIN, 'ETH_0_1', ethRequest({ to: '0xabcdef0123456789abcdef0123456789abcdef01', value: 1n }))).toBe(mine)
  })

  it('finds none for a transaction paying another account', () => {
    const book = createSendBook()
    held(book, entry(PAYEE))
    expect(book.find(OWN_SEND_ORIGIN, 'ETH_0_1', ethRequest({ to: ELSEWHERE, value: 5n }))).toBeUndefined()
  })

  it('finds none for a call to a contract, a contract creation, a message or bytes that are no transaction', () => {
    const book = createSendBook()
    held(book, entry(PAYEE))
    expect(book.find(OWN_SEND_ORIGIN, 'ETH_0_1', ethRequest({ to: UNPINNED, data: transferData(PAYEE) }))).toBeUndefined()
    expect(book.find(OWN_SEND_ORIGIN, 'ETH_0_1', ethRequest({ to: PAYEE, data: '0x12345678' }))).toBeUndefined()
    expect(book.find(OWN_SEND_ORIGIN, 'ETH_0_1', ethRequest({ to: PAYEE, value: 1n }, { payload: ethPayload('eth-personal-message', new TextEncoder().encode(PAYEE)) }))).toBeUndefined()
    expect(book.find(OWN_SEND_ORIGIN, 'ETH_0_1', ethRequest({ to: PAYEE, value: 1n }, { payload: Uint8Array.of(1, 2, 3) }))).toBeUndefined()
    expect(book.find(OWN_SEND_ORIGIN, 'ETH_0_1', ethRequest({ to: PAYEE, value: 1n }, { payloadType: 'eth-personal-message' }))).toBeUndefined()
  })
})

describe('the send book, for a pinned token\'s transfer', () => {
  it('finds the entry of the recipient the `transfer` names, to the token\'s contract', () => {
    const book = createSendBook()
    const mine = entry(PAYEE)
    held(book, mine)
    expect(book.find(OWN_SEND_ORIGIN, 'ETH_0_1', ethRequest({ to: USDC, data: transferData(PAYEE) }))).toBe(mine)
    expect(book.find(OWN_SEND_ORIGIN, 'ETH_0_1', ethRequest({ to: SEPOLIA_USDC, chainId: 11155111, data: transferData(PAYEE) }))).toBe(mine)
  })

  it('finds none when the recipient is another account, even if the contract is the one that was asked for', () => {
    const book = createSendBook()
    held(book, entry(PAYEE))
    expect(book.find(OWN_SEND_ORIGIN, 'ETH_0_1', ethRequest({ to: USDC, data: transferData(ELSEWHERE) }))).toBeUndefined()
  })

  it('finds none when the contract is not one the wallet pins on the chain of the transaction, or the call is not a transfer of that shape', () => {
    const book = createSendBook()
    held(book, entry(PAYEE))
    expect(book.find(OWN_SEND_ORIGIN, 'ETH_0_1', ethRequest({ to: UNPINNED, data: transferData(PAYEE) }))).toBeUndefined()
    expect(book.find(OWN_SEND_ORIGIN, 'ETH_0_1', ethRequest({ to: SEPOLIA_USDC, data: transferData(PAYEE) }))).toBeUndefined()
    expect(book.find(OWN_SEND_ORIGIN, 'ETH_0_1', ethRequest({ to: USDC, data: `${transferData(PAYEE)}00` }))).toBeUndefined()
    expect(book.find(OWN_SEND_ORIGIN, 'ETH_0_1', ethRequest({ to: USDC, data: transferData(PAYEE), value: 1n }))).toBeUndefined()
  })

  it('does not read the account out of the token contract\'s own address', () => {
    const book = createSendBook()
    held(book, entry(USDC))
    expect(book.find(OWN_SEND_ORIGIN, 'ETH_0_1', ethRequest({ to: USDC, data: transferData(PAYEE) }))).toBeUndefined()
  })
})

describe('the send book, for a Bitcoin payment', () => {
  const bitcoin = (account: string, over: Partial<SendEntry> = {}): SendEntry => entry(account, { code: 'BTC_0_1', ...over })

  it('finds the entry of the address the one outside output pays, the change being the wallet\'s own', () => {
    const book = createSendBook()
    const mine = bitcoin(outsideAddress(0x11))
    held(book, mine)
    const request = btcRequest([{ script: outside(0x11), amount: 90_000n }, { script: change, amount: 9_000n }])
    expect(book.find(OWN_SEND_ORIGIN, 'BTC_0_1', request, own)).toBe(mine)
  })

  it('finds the entry of a single output with nothing said about change', () => {
    const book = createSendBook()
    const mine = bitcoin(outsideAddress(0x11))
    held(book, mine)
    expect(book.find(OWN_SEND_ORIGIN, 'BTC_0_1', btcRequest([{ script: outside(0x11), amount: 99_000n }]))).toBe(mine)
  })

  it('finds none for a payment to another address', () => {
    const book = createSendBook()
    held(book, bitcoin(outsideAddress(0x11)))
    expect(book.find(OWN_SEND_ORIGIN, 'BTC_0_1', btcRequest([{ script: outside(0x22), amount: 90_000n }, { script: change, amount: 9_000n }]), own)).toBeUndefined()
  })

  it('finds none when an output beside the held address pays someone else, whatever the amounts', () => {
    const book = createSendBook()
    held(book, bitcoin(outsideAddress(0x11)))
    const request = btcRequest([{ script: outside(0x11), amount: 1_000n }, { script: outside(0x22), amount: 89_000n }, { script: change, amount: 9_000n }])
    expect(book.find(OWN_SEND_ORIGIN, 'BTC_0_1', request, own)).toBeUndefined()
  })

  it('finds none when the outputs carry data, or a payment is read with the change counted as the payee', () => {
    const book = createSendBook()
    held(book, bitcoin(outsideAddress(0x11)))
    const note = Uint8Array.of(0x6a, 0x02, 0x68, 0x69)
    expect(book.find(OWN_SEND_ORIGIN, 'BTC_0_1', btcRequest([{ script: outside(0x11), amount: 90_000n }, { script: note, amount: 0n }]))).toBeUndefined()
    expect(book.find(OWN_SEND_ORIGIN, 'BTC_0_1', btcRequest([{ script: outside(0x11), amount: 90_000n }, { script: change, amount: 9_000n }]))).toBeUndefined()
  })

  it('finds none for a test network, a message, or bytes that are no PSBT', () => {
    const book = createSendBook()
    held(book, bitcoin(outsideAddress(0x11)))
    const outputs = [{ script: outside(0x11), amount: 99_000n }]
    expect(book.find(OWN_SEND_ORIGIN, 'BTC_0_1', btcRequest(outputs, { context: { chain: 'bitcoin', network: 'testnet' } }))).toBeUndefined()
    expect(book.find(OWN_SEND_ORIGIN, 'BTC_0_1', btcRequest(outputs, { payloadType: 'btc-bip322' }))).toBeUndefined()
    expect(book.find(OWN_SEND_ORIGIN, 'BTC_0_1', btcRequest(outputs, { payload: Uint8Array.of(1, 2, 3) }))).toBeUndefined()
  })

  it('does not find a Bitcoin entry for an Ethereum request, nor an Ethereum entry for a Bitcoin one', () => {
    const book = createSendBook()
    held(book, bitcoin(outsideAddress(0x11)))
    held(book, entry(PAYEE))
    expect(book.find(OWN_SEND_ORIGIN, 'BTC_0_1', ethRequest({ to: PAYEE, value: 1n }))).toBeUndefined()
    expect(book.find(OWN_SEND_ORIGIN, 'ETH_0_1', btcRequest([{ script: outside(0x11), amount: 99_000n }]))).toBeUndefined()
  })
})

describe('what holds an entry, and what releases it', () => {
  it('finds nothing for another origin, whatever the bytes say', () => {
    const book = createSendBook()
    held(book, entry(PAYEE))
    const request = ethRequest({ to: PAYEE, value: 5n })
    expect(book.find('https://shop.example', 'ETH_0_1', request)).toBeUndefined()
    expect(book.find('orivon://wallet/', 'ETH_0_1', request)).toBeUndefined()
    expect(book.find('internal:wallet', 'ETH_0_1', request)).toBeUndefined()
  })

  it('finds nothing once the entry is released, and releasing twice is harmless', () => {
    const book = createSendBook()
    const first = held(book, entry(PAYEE))
    const request = ethRequest({ to: PAYEE, value: 5n })
    expect(book.find(OWN_SEND_ORIGIN, 'ETH_0_1', request)).toBeDefined()
    first.release()
    expect(book.find(OWN_SEND_ORIGIN, 'ETH_0_1', request)).toBeUndefined()
    first.release()
    const second = held(book, entry(PAYEE, { cautions: ['Second'] }))
    first.release()
    expect(book.find(OWN_SEND_ORIGIN, 'ETH_0_1', request)?.cautions).toEqual(['Second'])
    second.release()
    expect(book.find(OWN_SEND_ORIGIN, 'ETH_0_1', request)).toBeUndefined()
  })

  it('refuses a second hold of an account already held, in any case, until the first is released', () => {
    const book = createSendBook()
    const first = held(book, entry(PAYEE))
    expect(book.hold(entry(PAYEE))).toEqual({ ok: false, reason: 'busy' })
    expect(book.hold(entry(PAYEE.toUpperCase().replace('0X', '0x')))).toEqual({ ok: false, reason: 'busy' })
    first.release()
    expect(book.hold(entry(PAYEE)).ok).toBe(true)
  })

  it('holds two accounts at once, and one account of each coin', () => {
    const book = createSendBook()
    const one = held(book, entry(PAYEE))
    expect(book.hold(entry(ELSEWHERE)).ok).toBe(true)
    expect(book.hold(entry(outsideAddress(0x11), { code: 'BTC_0_1' })).ok).toBe(true)
    one.release()
  })

  it('tells a Bitcoin address by its spelling: bech32 in either case is one account, a base58 address is read as written', () => {
    const book = createSendBook()
    held(book, entry('bc1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4', { code: 'BTC_0_1' }))
    expect(book.hold(entry('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', { code: 'BTC_0_1' }))).toEqual({ ok: false, reason: 'busy' })
    held(book, entry('1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2', { code: 'BTC_0_1' }))
    expect(book.hold(entry('1bvbmseystwetqtfn5au4m4gfg7xjanvn2', { code: 'BTC_0_1' })).ok).toBe(true)
  })

  it('keeps what the entry carried, and the recheck it was given', () => {
    const book = createSendBook()
    const recheck = async (): Promise<string | undefined> => undefined
    const mine = entry(PAYEE, { recheck, rows: [{ label: 'Account', value: PAYEE }] })
    held(book, mine)
    const found = book.find(OWN_SEND_ORIGIN, 'ETH_0_1', ethRequest({ to: PAYEE, value: 5n }))
    expect(found?.recheck).toBe(recheck)
    expect(found?.rows).toEqual([{ label: 'Account', value: PAYEE }])
  })
})
