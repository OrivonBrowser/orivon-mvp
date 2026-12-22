import { hexToBytes } from '@noble/hashes/utils.js'
import { hex } from '@scure/base'
import { serializeTransaction } from 'viem'
import type { TransactionSerializable } from 'viem'
import { describe, expect, it } from 'vitest'
import type { SignRequest } from '../../../wallet/account.js'
import { encodeAddress } from '../../../wallet/btc/btc-address.js'
import { BIP84, buildPsbt, MASTER_FINGERPRINT, ownScript } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { ethPayload } from '../../../wallet/sign-payloads/eth.js'
import { isOwnSendRoot, ownSendPayer, ownSendRootOf, ownSendTokenOf } from '../own-send-origin.js'
import { paysEntry } from '../own-send-bytes.js'
import { createSendBook as createBook, OWN_SEND_ORIGIN } from '../send-book.js'
import type { PaidAsset, SendEntry } from '../send-book.js'

/** The book as a signature meets it: the entry of the payer's token and coin, held to what the bytes pay (`own-send-check.ts`). */
const createSendBook = () => {
  const book = createBook()
  const find = (origin: string, code: string, request: SignRequest, owns?: (script: Uint8Array) => boolean): SendEntry | undefined => {
    const held = book.find(origin, code)
    return held !== undefined && paysEntry(held, code, request, owns) ? held : undefined
  }
  return { ...book, find, byToken: book.find }
}

const word = (value: string): string => value.replace(/^0x/, '').padStart(64, '0')
const PAYEE = '0x2222222222222222222222222222222222222222'
const ELSEWHERE = '0x3333333333333333333333333333333333333333'
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const DAI = '0x6B175474E89094C44Da98b954EedeAC495271d0F'
const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2'
const SEPOLIA_USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238'
const SEPOLIA = 11155111
const UNPINNED = '0x4444444444444444444444444444444444444444'
const transferData = (to: string, amount = 25_000_000n): `0x${string}` => `0xa9059cbb${word(to)}${word(amount.toString(16))}`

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

const TOKEN = 'send-token-1'
/** The payer a payment of the entry made by `entry()` carries to the signature. */
const PAYER = ownSendPayer(TOKEN)

const ETHER: PaidAsset = { kind: 'ether', chainId: 1 }
const USDC_MAINNET: PaidAsset = { kind: 'token', chainId: 1, contract: USDC }
const BITCOIN: PaidAsset = { kind: 'bitcoin' }
/** An entry of an account the person typed, paid 5 wei of Ether unless a test says otherwise. */
const entry = (account: string, over: Record<string, unknown> = {}): SendEntry =>
  ({ kind: 'typed', token: TOKEN, account, asset: ETHER, amount: 5n, rows: [{ label: 'Paid to', value: 'alice.example' }], cautions: ['Not proven'], ...over }) as SendEntry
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
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: PAYEE, value: 5n }))).toBe(mine)
  })

  it('finds it whatever the case the account is written in', () => {
    const book = createSendBook()
    const mine = entry('0xAbCdEf0123456789aBcDeF0123456789AbCdEf01')
    held(book, mine)
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: '0xabcdef0123456789abcdef0123456789abcdef01', value: 5n }))).toBe(mine)
  })

  it('finds none for a transaction paying another account', () => {
    const book = createSendBook()
    held(book, entry(PAYEE))
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: ELSEWHERE, value: 5n }))).toBeUndefined()
  })

  it('finds none for a call to a contract, a contract creation, a message or bytes that are no transaction', () => {
    const book = createSendBook()
    held(book, entry(PAYEE))
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: UNPINNED, data: transferData(PAYEE) }))).toBeUndefined()
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: PAYEE, data: '0x12345678' }))).toBeUndefined()
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: PAYEE, value: 5n }, { payload: ethPayload('eth-personal-message', new TextEncoder().encode(PAYEE)) }))).toBeUndefined()
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: PAYEE, value: 5n }, { payload: Uint8Array.of(1, 2, 3) }))).toBeUndefined()
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: PAYEE, value: 5n }, { payloadType: 'eth-personal-message' }))).toBeUndefined()
  })
})

describe('the send book, for a pinned token\'s transfer', () => {
  const usdc = (over: Record<string, unknown> = {}): SendEntry => entry(PAYEE, { asset: USDC_MAINNET, amount: 25_000_000n, ...over })

  it('finds the entry of the recipient the `transfer` names, to the contract and on the chain the entry was made for', () => {
    const book = createSendBook()
    const mine = usdc()
    held(book, mine)
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: USDC, data: transferData(PAYEE) }))).toBe(mine)
  })

  it('finds a Sepolia token\'s transfer for an entry made for that token on that chain, and for no other', () => {
    const book = createSendBook()
    const mine = usdc({ asset: { kind: 'token', chainId: SEPOLIA, contract: SEPOLIA_USDC } })
    held(book, mine)
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: SEPOLIA_USDC, chainId: SEPOLIA, data: transferData(PAYEE) }))).toBe(mine)
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: USDC, data: transferData(PAYEE) }))).toBeUndefined()
  })

  it('finds none when the recipient is another account, even if the contract is the one that was asked for', () => {
    const book = createSendBook()
    held(book, usdc())
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: USDC, data: transferData(ELSEWHERE) }))).toBeUndefined()
  })

  it('finds none when the contract is not one the wallet pins on the chain of the transaction, or the call is not a transfer of that shape', () => {
    const book = createSendBook()
    held(book, usdc())
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: UNPINNED, data: transferData(PAYEE) }))).toBeUndefined()
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: SEPOLIA_USDC, data: transferData(PAYEE) }))).toBeUndefined()
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: USDC, data: `${transferData(PAYEE)}00` }))).toBeUndefined()
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: USDC, data: transferData(PAYEE), value: 1n }))).toBeUndefined()
  })

  it('does not read the account out of the token contract\'s own address', () => {
    const book = createSendBook()
    held(book, entry(USDC, { asset: USDC_MAINNET, amount: 25_000_000n }))
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: USDC, data: transferData(PAYEE) }))).toBeUndefined()
  })
})

describe('what a send is bound to besides its account', () => {
  const usdc = (): SendEntry => entry(PAYEE, { asset: USDC_MAINNET, amount: 25_000_000n })

  it('does not find a USDC transfer for the same account as a DAI, a WETH, a Sepolia USDC or an Ether transfer', () => {
    const book = createSendBook()
    held(book, usdc())
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: DAI, data: transferData(PAYEE) }))).toBeUndefined()
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: WETH, data: transferData(PAYEE) }))).toBeUndefined()
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: SEPOLIA_USDC, chainId: SEPOLIA, data: transferData(PAYEE) }))).toBeUndefined()
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: PAYEE, value: 25_000_000n }))).toBeUndefined()
  })

  it('does not find a USDC transfer of another amount, by one token unit either way', () => {
    const book = createSendBook()
    held(book, usdc())
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: USDC, data: transferData(PAYEE, 25_000_001n) }))).toBeUndefined()
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: USDC, data: transferData(PAYEE, 24_999_999n) }))).toBeUndefined()
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: USDC, data: transferData(PAYEE, 25_000_000n) }))).toBeDefined()
  })

  it('does not find an Ether transfer of another amount, a token transfer for an Ether entry, or an Ether transfer on another chain', () => {
    const book = createSendBook()
    held(book, entry(PAYEE, { amount: 1_000_000_000_000_000_000n }))
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: PAYEE, value: 1_000_000_000_000_000_001n }))).toBeUndefined()
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: PAYEE, value: 1_000_000_000_000_000_000n, chainId: SEPOLIA }))).toBeUndefined()
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: USDC, data: transferData(PAYEE, 1_000_000_000_000_000_000n) }))).toBeUndefined()
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: PAYEE, value: 1_000_000_000_000_000_000n }))).toBeDefined()
  })

  it('compares the token contract in any case, and finds nothing, without throwing, for an entry whose chain id is no whole number', () => {
    const book = createSendBook()
    held(book, entry(PAYEE, { asset: { kind: 'token', chainId: 1, contract: USDC.toLowerCase() }, amount: 25_000_000n }))
    expect(book.find(PAYER, 'ETH_0_1', ethRequest({ to: USDC, data: transferData(PAYEE) }))).toBeDefined()
    const other = createSendBook()
    held(other, entry(PAYEE, { asset: { kind: 'ether', chainId: 1.5 }, amount: 5n }))
    expect(other.find(PAYER, 'ETH_0_1', ethRequest({ to: PAYEE, value: 5n }))).toBeUndefined()
  })

  it('does not find a Bitcoin payment for an entry of another amount, and finds the sum of what the payee is paid', () => {
    const bitcoin = (amount: bigint): SendEntry => entry(outsideAddress(0x11), { asset: BITCOIN, amount })
    const request = btcRequest([{ script: outside(0x11), amount: 40_000n }, { script: outside(0x11), amount: 50_000n }, { script: change, amount: 9_000n }])
    const wrong = createSendBook()
    held(wrong, bitcoin(40_000n))
    expect(wrong.find(PAYER, 'BTC_0_1', request, own)).toBeUndefined()
    const right = createSendBook()
    const mine = bitcoin(90_000n)
    held(right, mine)
    expect(right.find(PAYER, 'BTC_0_1', request, own)).toBe(mine)
    const lower = createSendBook()
    held(lower, bitcoin(89_999n))
    expect(lower.find(PAYER, 'BTC_0_1', request, own)).toBeUndefined()
  })

  it('does not find a Bitcoin entry bound to an Ethereum asset, nor an Ethereum entry bound to Bitcoin', () => {
    const book = createSendBook()
    held(book, entry(outsideAddress(0x11), { asset: ETHER, amount: 99_000n }))
    expect(book.find(PAYER, 'BTC_0_1', btcRequest([{ script: outside(0x11), amount: 99_000n }]))).toBeUndefined()
    const other = createSendBook()
    held(other, entry(PAYEE, { asset: BITCOIN, amount: 5n }))
    expect(other.find(PAYER, 'ETH_0_1', ethRequest({ to: PAYEE, value: 5n }))).toBeUndefined()
  })
})

describe('the send book, for a Bitcoin payment', () => {
  const bitcoin = (account: string, over: Record<string, unknown> = {}): SendEntry => entry(account, { asset: BITCOIN, amount: 90_000n, ...over })

  it('finds the entry of the address the one outside output pays, the change being the wallet\'s own', () => {
    const book = createSendBook()
    const mine = bitcoin(outsideAddress(0x11))
    held(book, mine)
    const request = btcRequest([{ script: outside(0x11), amount: 90_000n }, { script: change, amount: 9_000n }])
    expect(book.find(PAYER, 'BTC_0_1', request, own)).toBe(mine)
  })

  it('finds the entry of a single output with nothing said about change', () => {
    const book = createSendBook()
    const mine = bitcoin(outsideAddress(0x11), { amount: 99_000n })
    held(book, mine)
    expect(book.find(PAYER, 'BTC_0_1', btcRequest([{ script: outside(0x11), amount: 99_000n }]))).toBe(mine)
  })

  it('finds none for a payment to another address', () => {
    const book = createSendBook()
    held(book, bitcoin(outsideAddress(0x11)))
    expect(book.find(PAYER, 'BTC_0_1', btcRequest([{ script: outside(0x22), amount: 90_000n }, { script: change, amount: 9_000n }]), own)).toBeUndefined()
  })

  it('finds none when an output beside the held address pays someone else, whatever the amounts', () => {
    const book = createSendBook()
    held(book, bitcoin(outsideAddress(0x11), { amount: 1_000n }))
    const request = btcRequest([{ script: outside(0x11), amount: 1_000n }, { script: outside(0x22), amount: 89_000n }, { script: change, amount: 9_000n }])
    expect(book.find(PAYER, 'BTC_0_1', request, own)).toBeUndefined()
  })

  it('finds none when the outputs carry data, or a payment is read with the change counted as the payee', () => {
    const book = createSendBook()
    held(book, bitcoin(outsideAddress(0x11)))
    const note = Uint8Array.of(0x6a, 0x02, 0x68, 0x69)
    expect(book.find(PAYER, 'BTC_0_1', btcRequest([{ script: outside(0x11), amount: 90_000n }, { script: note, amount: 0n }]))).toBeUndefined()
    expect(book.find(PAYER, 'BTC_0_1', btcRequest([{ script: outside(0x11), amount: 90_000n }, { script: change, amount: 9_000n }]))).toBeUndefined()
  })

  it('finds none for a test network, a message, or bytes that are no PSBT', () => {
    const book = createSendBook()
    held(book, bitcoin(outsideAddress(0x11), { amount: 99_000n }))
    const outputs = [{ script: outside(0x11), amount: 99_000n }]
    expect(book.find(PAYER, 'BTC_0_1', btcRequest(outputs, { context: { chain: 'bitcoin', network: 'testnet' } }))).toBeUndefined()
    expect(book.find(PAYER, 'BTC_0_1', btcRequest(outputs, { payloadType: 'btc-bip322' }))).toBeUndefined()
    expect(book.find(PAYER, 'BTC_0_1', btcRequest(outputs, { payload: Uint8Array.of(1, 2, 3) }))).toBeUndefined()
  })

  it('does not find a Bitcoin entry for an Ethereum request, nor an Ethereum entry for a Bitcoin one', () => {
    const book = createSendBook()
    held(book, bitcoin(outsideAddress(0x11)))
    held(book, entry(PAYEE))
    expect(book.find(PAYER, 'BTC_0_1', ethRequest({ to: PAYEE, value: 5n }))).toBeUndefined()
    expect(book.find(PAYER, 'ETH_0_1', btcRequest([{ script: outside(0x11), amount: 99_000n }]))).toBeUndefined()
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
    expect(book.find(`https://shop.example#${TOKEN}`, 'ETH_0_1', request)).toBeUndefined()
  })

  it('finds nothing once the entry is released, and releasing twice is harmless', () => {
    const book = createSendBook()
    const first = held(book, entry(PAYEE))
    const request = ethRequest({ to: PAYEE, value: 5n })
    expect(book.find(PAYER, 'ETH_0_1', request)).toBeDefined()
    first.release()
    expect(book.find(PAYER, 'ETH_0_1', request)).toBeUndefined()
    first.release()
    const second = held(book, entry(PAYEE, { cautions: ['Second'] }))
    first.release()
    expect(book.find(PAYER, 'ETH_0_1', request)?.cautions).toEqual(['Second'])
    second.release()
    expect(book.find(PAYER, 'ETH_0_1', request)).toBeUndefined()
  })

  it('says whether an entry is held now: while it is, never after its release, and never of an entry another one replaced', () => {
    const book = createSendBook()
    const mine = entry(PAYEE)
    expect(book.holds(mine)).toBe(false)
    const first = held(book, mine)
    expect(book.holds(mine)).toBe(true)
    expect(book.holds(entry(PAYEE))).toBe(false)
    first.release()
    expect(book.holds(mine)).toBe(false)
    const again = entry(PAYEE)
    held(book, again)
    expect(book.holds(mine)).toBe(false)
    expect(book.holds(again)).toBe(true)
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
    expect(book.hold(entry(outsideAddress(0x11), { asset: BITCOIN })).ok).toBe(true)
    one.release()
  })

  it('tells a Bitcoin address by its spelling: bech32 in either case is one account, a base58 address is read as written', () => {
    const book = createSendBook()
    held(book, entry('bc1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4', { asset: BITCOIN }))
    expect(book.hold(entry('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', { asset: BITCOIN }))).toEqual({ ok: false, reason: 'busy' })
    held(book, entry('1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2', { asset: BITCOIN }))
    expect(book.hold(entry('1bvbmseystwetqtfn5au4m4gfg7xjanvn2', { asset: BITCOIN })).ok).toBe(true)
  })

  it('keeps what the entry carried, and the recheck a name entry was given', () => {
    const book = createSendBook()
    const recheck = async (): Promise<string | undefined> => undefined
    const mine = entry(PAYEE, { kind: 'name', recheck, rows: [{ label: 'Account', value: PAYEE }] })
    held(book, mine)
    const found = book.find(PAYER, 'ETH_0_1', ethRequest({ to: PAYEE, value: 5n }))
    expect(found?.kind === 'name' ? found.recheck : undefined).toBe(recheck)
    expect(found?.rows).toEqual([{ label: 'Account', value: PAYEE }])
  })
})

describe('an entry belongs to the payment its send began', () => {
  const request = ethRequest({ to: PAYEE, value: 5n })

  it('is found for the payer that carries its token, and for no other payer of the wallet page', () => {
    const book = createSendBook()
    const mine = entry(PAYEE)
    held(book, mine)
    expect(book.find(ownSendPayer(TOKEN), 'ETH_0_1', request)).toBe(mine)
    expect(book.find(OWN_SEND_ORIGIN, 'ETH_0_1', request)).toBeUndefined()
    expect(book.find(ownSendPayer('another-send'), 'ETH_0_1', request)).toBeUndefined()
    expect(book.find(`${OWN_SEND_ORIGIN}#`, 'ETH_0_1', request)).toBeUndefined()
  })

  it('is not found for the payment of another send that pays the same account, the same asset and the same amount', () => {
    const book = createSendBook()
    const first = held(book, entry(PAYEE))
    first.release()
    const second = entry(PAYEE, { token: 'second-send' })
    held(book, second)
    expect(book.find(ownSendPayer(TOKEN), 'ETH_0_1', request)).toBeUndefined()
    expect(book.find(ownSendPayer('second-send'), 'ETH_0_1', request)).toBe(second)
  })

  it('is read as a payer of the wallet page only when the token follows the mark', () => {
    expect(ownSendTokenOf(ownSendPayer(TOKEN))).toBe(TOKEN)
    expect(ownSendTokenOf(OWN_SEND_ORIGIN)).toBeUndefined()
    expect(ownSendTokenOf(`${OWN_SEND_ORIGIN}#`)).toBeUndefined()
    expect(ownSendTokenOf('https://shop.example')).toBeUndefined()
    expect(isOwnSendRoot(ownSendPayer(TOKEN))).toBe(true)
    expect(isOwnSendRoot(OWN_SEND_ORIGIN)).toBe(true)
    expect(isOwnSendRoot('orivon://wallet-two')).toBe(false)
    expect(isOwnSendRoot('https://wallet')).toBe(false)
    expect(ownSendRootOf(ownSendPayer(TOKEN))).toBe(OWN_SEND_ORIGIN)
    expect(ownSendRootOf('https://shop.example')).toBe('https://shop.example')
  })
})

describe('an entry is a typed account or a name that is read again', () => {
  const base = { token: TOKEN, account: PAYEE, asset: ETHER, amount: 5n, rows: [], cautions: [] }

  it('takes a name entry only with the check that reads the name again, and a typed entry with none', () => {
    const book = createSendBook()
    // @ts-expect-error a name entry must carry its recheck
    book.hold({ ...base, kind: 'name' })
    // @ts-expect-error a typed entry has nothing to read again
    book.hold({ ...base, account: ELSEWHERE, kind: 'typed', recheck: async () => undefined })
    expect(book.hold({ ...base, account: '0x5555555555555555555555555555555555555555', kind: 'name', recheck: async () => undefined }).ok).toBe(true)
    expect(book.hold({ ...base, account: '0x6666666666666666666666666666666666666666', kind: 'typed' }).ok).toBe(true)
  })
})

describe('the send book alone', () => {
  it('finds an entry by the payer\'s token and the coin of its asset, reading no byte', () => {
    const book = createSendBook()
    const mine = entry(PAYEE)
    held(book, mine)
    expect(book.byToken(PAYER, 'ETH_0_1')).toBe(mine)
    expect(book.byToken(PAYER, 'BTC_0_1')).toBeUndefined()
    expect(book.byToken(ownSendPayer('another-send'), 'ETH_0_1')).toBeUndefined()
    expect(book.byToken(OWN_SEND_ORIGIN, 'ETH_0_1')).toBeUndefined()
  })
})
