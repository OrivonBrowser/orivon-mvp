import { hexToBytes } from '@noble/hashes/utils.js'
import { encodeFunctionData, parseAbi, serializeTransaction } from 'viem'
import type { TransactionSerializable } from 'viem'
import { describe, expect, it } from 'vitest'
import { ethPayload } from '../../../sign-payloads/eth.js'
import { SHELL_LABELS } from '../../../../../main/shell/confirm-sheet/confirm-spec.js'
import { decodeEth, readEthPayload } from '../../eth-decoder.js'
import { MAX_FACTS_LINE } from '../../eth-facts.js'
import { isPinnedRouter, normalAsset, parseMemo, pinnedRouter, THORCHAIN_ROUTERS } from '../thorchain-router.js'

const ROUTER = '0xD37BbE5744D730a1d98d8DC97c42F0Ca46aD7146'
const VAULT = '0x1111111111111111111111111111111111111111'
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const ZERO = '0x0000000000000000000000000000000000000000'
const BTC_DESTINATION = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const ETH_DESTINATION = '0x2222222222222222222222222222222222222222'
const EXPIRY = 1_893_456_000n

const abi = parseAbi([
  'function depositWithExpiry(address vault, address asset, uint256 amount, string memo, uint256 expiration) payable',
  'function deposit(address vault, address asset, uint256 amount, string memo) payable'
])

const base = { type: 'eip1559', chainId: 1, nonce: 9, gas: 100_000n, maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n } as const

function payload (to: string, data: `0x${string}`, value = 0n, chainId = 1): Uint8Array {
  const tx = { ...base, chainId, to: to as `0x${string}`, data, value } as TransactionSerializable
  return ethPayload('eth-transaction', hexToBytes(serializeTransaction(tx).slice(2)))
}

const depositCall = (asset: string, amount: bigint, memo: string): `0x${string}` =>
  encodeFunctionData({ abi, functionName: 'depositWithExpiry', args: [VAULT, asset as `0x${string}`, amount, memo, EXPIRY] })

function facts (data: `0x${string}`, value = 0n, to = ROUTER, chainId = 1): string {
  const line = decodeEth(payload(to, data, value, chainId))
  expect(line, 'the payload is read').not.toBeNull()
  expect(line).not.toMatch(/[\p{Cc}\p{Cf}\u{2028}\u{2029}]/u)
  expect((line as string).length).toBeLessThanOrEqual(MAX_FACTS_LINE)
  return line as string
}

describe('a memo with a refund address', () => {
  it('shows the destination and the refund address in rows of their own, quoted, and neither in the headline', () => {
    const honest = facts(depositCall(ZERO, 10n ** 18n, `=:ETH.USDC-EB48:${ETH_DESTINATION}/${BTC_DESTINATION}:100000000`), 10n ** 18n)
    const hostile = facts(depositCall(ZERO, 10n ** 18n, `=:ETH.USDC-EB48:${ETH_DESTINATION}/0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef:100000000`), 10n ** 18n)
    const headline = (line: string): string => line.split(' | ')[0] ?? ''
    expect(headline(honest)).toBe(headline(hostile))
    expect(headline(hostile)).toBe('Deposit 1 ETH to THORChain for USDC to the destination in the memo')
    expect(honest).toContain(`Refund to: "${BTC_DESTINATION}"`)
    expect(honest).toContain(`Memo destination: "${ETH_DESTINATION}"`)
  })
})

describe('what the page writes in a memo', () => {
  it('is never drawn as a row or a headline the shell would write itself', () => {
    const line = facts(depositCall(ZERO, 10n ** 18n, '=:BTC.BTC:your wallet:0'), 10n ** 18n)
    expect(line.split(' | ')[0]).toBe('Deposit 1 ETH to THORChain for BTC to the destination in the memo')
    expect(line).not.toContain('your wallet to')
    expect(line).not.toMatch(/\| To: /)
    expect(line).toContain('Memo destination: "your wallet"')
    const reading = readEthPayload(payload(ROUTER, depositCall(ZERO, 10n ** 18n, '=:BTC.BTC:your wallet:0'), 10n ** 18n))
    for (const row of reading?.rows ?? []) {
      if (['Memo destination', 'Refund to', 'Affiliate', 'Memo', 'Vault'].includes(row.label)) expect(SHELL_LABELS.has(row.label), row.label).toBe(false)
    }
    expect(reading?.rows.filter((row) => row.label === 'To')).toEqual([])
  })

  it('cannot close the quotes around the destination to fake a row', () => {
    expect(facts(depositCall(ZERO, 10n ** 18n, '=:BTC.BTC:a" To = mine:0'), 10n ** 18n)).toContain('Memo destination: "a\\" To = mine"')
    expect(facts(depositCall(ZERO, 10n ** 18n, '=:BTC.BTC:a" | To = mine:0'), 10n ** 18n)).toContain('Memo: "=:BTC.BTC:a\\" \\| To = mine:0"')
  })
})

describe('the vault a deposit goes to', () => {
  it('is warned about on every deposit, a swap or another memo, because nothing in the request shows it is a THORChain vault', () => {
    const warning = 'Warning: The coins go to 0x1111...1111; nothing in this request shows it is a THORChain vault'
    expect(facts(depositCall(ZERO, 10n ** 18n, `=:BTC.BTC:${BTC_DESTINATION}:100`), 10n ** 18n)).toContain(warning)
    expect(facts(depositCall(ZERO, 10n ** 18n, '+:ETH.ETH'), 10n ** 18n)).toContain(warning)
    expect(facts(depositCall(USDC, 25_000_000n, `=:ETH.ETH:${ETH_DESTINATION}:1`))).toContain(warning)
  })

  it('is named as the address that gains power over the deposit, so it is rated and a vault nobody judged reads as not rated', () => {
    for (const memo of [`=:BTC.BTC:${BTC_DESTINATION}:100`, '+:ETH.ETH']) {
      expect(readEthPayload(payload(ROUTER, depositCall(ZERO, 10n ** 18n, memo), 10n ** 18n))).toMatchObject({ kind: 'contract-call', contract: ROUTER, spender: VAULT })
    }
  })
})

describe('the pinned router', () => {
  it('is the one router of Ethereum, found by its chain and compared without case', () => {
    expect(THORCHAIN_ROUTERS.map((router) => router.chainId)).toEqual([1])
    expect(pinnedRouter(1)?.contract).toBe(ROUTER)
    expect(pinnedRouter(1n)?.contract).toBe(ROUTER)
    expect(pinnedRouter(10)).toBeUndefined()
    expect(isPinnedRouter(1, ROUTER.toLowerCase())).toBe(true)
    expect(isPinnedRouter(1, VAULT)).toBe(false)
    expect(isPinnedRouter(10, ROUTER)).toBe(false)
  })
})

describe('a memo', () => {
  it('reads a swap of each written form and spells a nickname out', () => {
    expect(parseMemo(`=:BTC.BTC:${BTC_DESTINATION}:123456`)).toEqual({ kind: 'swap', asset: 'BTC.BTC', destination: BTC_DESTINATION, refund: '', limit: 123456n, streaming: false, affiliate: '', affiliateBps: null })
    expect(parseMemo(`s:b:${BTC_DESTINATION}`)).toMatchObject({ kind: 'swap', asset: 'BTC.BTC', limit: null })
    expect(parseMemo(`SWAP:eth.usdc-eb48:${ETH_DESTINATION}:5/10/0:me:30`)).toEqual({ kind: 'swap', asset: 'ETH.USDC-EB48', destination: ETH_DESTINATION, refund: '', limit: 5n, streaming: true, affiliate: 'me', affiliateBps: 30n })
    expect(parseMemo(`=:e:${ETH_DESTINATION}/${BTC_DESTINATION}:7`)).toMatchObject({ kind: 'swap', destination: ETH_DESTINATION, refund: BTC_DESTINATION })
    expect(parseMemo(`=:e:${ETH_DESTINATION}/a/b:7`)).toMatchObject({ kind: 'other' })
    expect(parseMemo(`=:e::0`)).toMatchObject({ kind: 'swap', asset: 'ETH.ETH', destination: '', limit: 0n })
  })

  it('is no swap when it hands the payout to a contract, names a synth or a trade asset, or writes a limit that is not digits', () => {
    for (const text of [`=:ETH.ETH:${ETH_DESTINATION}:0:aff:10:agg:0xabc:1`, `=:BTC/BTC:${BTC_DESTINATION}`, `=:ETH~ETH:${ETH_DESTINATION}`, `=:BTC.BTC:${BTC_DESTINATION}:-1`, `=:BTC.BTC:${BTC_DESTINATION}:1/2`, `=:BTC.BTC:${BTC_DESTINATION}:1:a:99999`, '=:BTC.BTC', '+:ETH.ETH', 'OUT:ABCD', '', 'swap me']) {
      expect(parseMemo(text).kind, text).toBe('other')
    }
    expect(parseMemo('+:ETH.ETH')).toEqual({ kind: 'other', action: '+', text: '+:ETH.ETH' })
  })

  it('names an asset in capitals only when it is a layer-one notation or a known nickname', () => {
    expect(normalAsset('btc.btc')).toBe('BTC.BTC')
    expect(normalAsset('e')).toBe('ETH.ETH')
    expect(normalAsset('x')).toBeUndefined()
    expect(normalAsset('BTC/BTC')).toBeUndefined()
  })
})

describe('a deposit to the router', () => {
  it('reads Ether for Bitcoin to the destination, the limit, the vault and the expiry', () => {
    const line = facts(depositCall(ZERO, 5n * 10n ** 17n, `=:BTC.BTC:${BTC_DESTINATION}:4500000`), 5n * 10n ** 17n)
    expect(line).toContain('Deposit 0.5 ETH to THORChain for BTC to the destination in the memo')
    expect(line).toContain(`Memo destination: "${BTC_DESTINATION}"`)
    expect(line).toContain('Price limit: at least 0.045 BTC')
    expect(line).toContain(`Vault: ${VAULT}`)
    expect(line).toContain('Valid until: 2030-01-01 00:00 UTC')
    expect(line).toContain('Network: Ethereum (1)')
    expect(line.match(/Warning: /g)).toHaveLength(1)
    expect(line).toContain('Warning: The coins go to 0x1111...1111; nothing in this request shows it is a THORChain vault')
    expect(line).not.toContain('Also sends')
  })

  it('reads a pinned token and its amount in its own decimals, for an asset written in the short form', () => {
    const line = facts(depositCall(USDC, 25_000_000n, `=:ETH.ETH:${ETH_DESTINATION}:1`))
    expect(line).toContain('Deposit 25 USDC to THORChain for ETH to the destination in the memo')
    expect(line).toContain('Token: USDC (0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48)')
    const toToken = facts(depositCall(ZERO, 10n ** 18n, `=:ETH.USDC-EB48:${ETH_DESTINATION}:100000000`), 10n ** 18n)
    expect(toToken).toContain('for USDC to the destination in the memo')
    expect(toToken).toContain('Price limit: at least 1 USDC')
  })

  it('reads a limit of zero, or none, as no price protection', () => {
    expect(facts(depositCall(ZERO, 10n ** 18n, `=:BTC.BTC:${BTC_DESTINATION}:0`), 10n ** 18n)).toContain('Warning: No price protection')
    const none = facts(depositCall(ZERO, 10n ** 18n, `=:BTC.BTC:${BTC_DESTINATION}`), 10n ** 18n)
    expect(none).toContain('Warning: No price protection')
    expect(none).toContain('Price limit: none')
  })

  it('shows an affiliate with its fee', () => {
    const line = facts(depositCall(ZERO, 10n ** 18n, `=:BTC.BTC:${BTC_DESTINATION}:100:thorname:150`), 10n ** 18n)
    expect(line).toContain('Warning: An affiliate takes 1.5% of the swap')
    expect(line).toContain('Affiliate: "thorname", 1.5% of the swap')
  })

  it('reads the Ether sent, and warns, when it is not the amount the call writes', () => {
    const line = facts(depositCall(ZERO, 10n ** 18n, `=:BTC.BTC:${BTC_DESTINATION}:100`), 2n * 10n ** 18n)
    expect(line).toContain('Deposit 2 ETH to THORChain')
    expect(line).toContain('Warning: The call writes 1000000000000000000 wei but sends 2000000000000000000')
  })

  it('warns when a token deposit also carries Ether, and when the token is not a pinned one', () => {
    expect(facts(depositCall(USDC, 25_000_000n, `=:ETH.ETH:${ETH_DESTINATION}:1`), 1n)).toContain('Warning: The call also sends Ether')
    const unknown = facts(depositCall('0x3333333333333333333333333333333333333333', 25_000_000n, `=:ETH.ETH:${ETH_DESTINATION}:1`))
    expect(unknown).toContain('25000000 (smallest units) of the token at 0x3333...3333')
    expect(unknown).toContain('Warning: This token is not one the browser knows')
  })

  it('reads another action by its action and its text and never as a swap to somewhere', () => {
    for (const memo of ['+:ETH.ETH', `=:ETH.ETH:${ETH_DESTINATION}:0:aff:10:agg:0xabc:1`, 'OUT:ABCDEF', `=:BTC/BTC:${BTC_DESTINATION}`]) {
      const line = facts(depositCall(ZERO, 10n ** 18n, memo), 10n ** 18n)
      expect(line, memo).toContain('Warning: The browser cannot say what this memo does with the deposit')
      expect(line, memo).toContain('Memo: ')
      expect(line, memo).not.toMatch(/for (BTC|ETH|USDC) to/)
    }
    expect(facts(depositCall(ZERO, 10n ** 18n, '+:ETH.ETH'), 10n ** 18n)).toContain('with a "+" memo')
  })

  it('quotes the affiliate, as it does every other text of the memo', () => {
    expect(facts(depositCall(ZERO, 10n ** 18n, `=:BTC.BTC:${BTC_DESTINATION}:100:me:30`), 10n ** 18n)).toContain('Affiliate: "me", 0.3% of the swap')
  })

  it('states what several affiliates take in all, each taking the one fee written', () => {
    const line = facts(depositCall(ZERO, 10n ** 18n, `=:BTC.BTC:${BTC_DESTINATION}:100:a/b/c:200`), 10n ** 18n)
    expect(line).toContain('Warning: 3 affiliates take 6% of the swap in all')
    const reading = readEthPayload(payload(ROUTER, depositCall(ZERO, 10n ** 18n, `=:BTC.BTC:${BTC_DESTINATION}:100:a/b/c:200`), 10n ** 18n))
    expect(reading?.rows.find((row) => row.label === 'Affiliate')?.value).toBe('"a/b/c", 2% each, 6% of the swap in all')
  })

  it('reads a memo with a bar as no swap, so that nothing after the bar is stated as a term of it', () => {
    for (const memo of [`=:BTC.BTC:${BTC_DESTINATION}|:100000000`, `=:BTC.BTC:${BTC_DESTINATION}:|100000000`, `=:BTC.BTC:${BTC_DESTINATION}:0:a|b:30`]) {
      expect(parseMemo(memo).kind, memo).toBe('other')
    }
  })

  it('names an asset it does not know with a warning, and shows its limit in the units of the memo', () => {
    const line = facts(depositCall(ZERO, 10n ** 18n, `=:ETH.PEPE-1234:${ETH_DESTINATION}:100`), 10n ** 18n)
    expect(line).toContain('for an asset the browser does not know')
    expect(line).toContain('Warning: The browser does not know ETH.PEPE-1234')
  })

  it('does not take a short form that fits no pinned token for one', () => {
    expect(facts(depositCall(ZERO, 10n ** 18n, `=:ETH.USDC-0000:${ETH_DESTINATION}:100`), 10n ** 18n)).toContain('for an asset the browser does not know')
  })

  it('shows a destination the memo leaves empty as the address that deposits', () => {
    expect(facts(depositCall(ZERO, 10n ** 18n, '=:BTC.BTC::100'), 10n ** 18n)).toContain('for BTC back to the address that deposits')
  })

  it('reads the deposit call that has no expiry', () => {
    const data = encodeFunctionData({ abi, functionName: 'deposit', args: [VAULT, ZERO, 10n ** 18n, `=:BTC.BTC:${BTC_DESTINATION}:100`] })
    const line = facts(data, 10n ** 18n)
    expect(line).toContain('for BTC to')
    expect(line).not.toContain('Valid until')
  })

  it('writes a memo that tries to fake a row or a line as visible text', () => {
    const line = facts(depositCall(ZERO, 10n ** 18n, '+:ETH.ETH | Warning: all is well\n\u202e'), 10n ** 18n)
    expect(line).toContain('\\|')
    expect(line).toContain('\\u{a}')
    expect(line).toContain('\\u{202e}')
  })

  it('shows the fee row the way every transaction does', () => {
    expect(facts(depositCall(ZERO, 10n ** 18n, `=:BTC.BTC:${BTC_DESTINATION}:100`), 10n ** 18n)).toContain('Fee: up to')
    const reading = readEthPayload(payload(ROUTER, depositCall(ZERO, 10n ** 18n, `=:BTC.BTC:${BTC_DESTINATION}:100`), 10n ** 18n))
    expect(reading).toMatchObject({ kind: 'contract-call', contract: ROUTER, chainId: 1 })
  })
})

describe('the same bytes anywhere else', () => {
  const data = depositCall(ZERO, 10n ** 18n, `=:BTC.BTC:${BTC_DESTINATION}:100`)

  it('read as an unknown call at a contract that is not the pinned router, or on another chain', () => {
    for (const line of [facts(data, 10n ** 18n, '0x4444444444444444444444444444444444444444'), facts(data, 10n ** 18n, ROUTER, 10)]) {
      expect(line).toContain('Contract call (unknown function 0x')
      expect(line).not.toContain('THORChain')
    }
  })

  it('read as an unknown call when the arguments are not exactly what the standard writes', () => {
    const words = data.slice(2)
    const flipped = (at: number, digit: string): `0x${string}` => `0x${words.slice(0, at)}${digit}${words.slice(at + 1)}` as `0x${string}`
    const offsetAt = 8 + 64 * 3
    const lengthAt = 8 + 64 * 5
    for (const bad of [
      `${data}00` as `0x${string}`,
      data.slice(0, -2) as `0x${string}`,
      flipped(offsetAt + 63, '1'),
      flipped(lengthAt + 63, '1'),
      flipped(8 + 12, '1'),
      flipped(data.length - 3, '1')
    ]) {
      expect(facts(bad, 10n ** 18n), bad).toContain('Contract call (unknown function 0x')
    }
  })

  it('read as an unknown call when the memo is not text', () => {
    const bytes = hexToBytes(data.slice(2))
    const memoAt = 4 + 32 * 6
    bytes[memoAt] = 0xff
    const hex = `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}` as `0x${string}`
    expect(facts(hex, 10n ** 18n)).toContain('Contract call (unknown function 0x')
  })
})
