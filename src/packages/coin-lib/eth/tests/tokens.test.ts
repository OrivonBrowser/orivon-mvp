import { describe, expect, it } from 'vitest'
import { toChecksumAddress, parseAddress } from '../../sign-payloads/eth-address.js'
import { isPinnedContract, PINNED_TOKENS, pinnedToken, pinnedTokenBySymbol, pinnedTokensOf, SEPOLIA_CHAIN_ID } from '../tokens.js'
import { knownToken } from '../eth-known.js'
import { readKnownCall } from '../eth-calldata.js'

describe('the pinned token table', () => {
  it('spells every contract in EIP-55 and names where it came from', () => {
    for (const token of PINNED_TOKENS) {
      const bytes = parseAddress(token.contract)
      expect(bytes, token.symbol).not.toBeNull()
      expect(toChecksumAddress(bytes as Uint8Array), token.symbol).toBe(token.contract)
      expect(token.source.length).toBeGreaterThan(8)
      expect(Number.isInteger(token.decimals) && token.decimals >= 0 && token.decimals <= 36).toBe(true)
    }
  })

  it('holds no chain and symbol twice, and no contract twice on one chain', () => {
    const symbols = PINNED_TOKENS.map((token) => `${String(token.chainId)}:${token.symbol}`)
    const contracts = PINNED_TOKENS.map((token) => `${String(token.chainId)}:${token.contract.toLowerCase()}`)
    expect(new Set(symbols).size).toBe(symbols.length)
    expect(new Set(contracts).size).toBe(contracts.length)
  })

  it('lists USDC, USDT, DAI and WETH on mainnet and USDC on Sepolia', () => {
    expect(pinnedTokensOf(1).map((token) => token.symbol)).toEqual(['USDC', 'USDT', 'DAI', 'WETH'])
    expect(pinnedTokensOf(SEPOLIA_CHAIN_ID).map((token) => token.symbol)).toEqual(['USDC'])
    expect(pinnedTokenBySymbol(1, 'USDC')?.decimals).toBe(6)
    expect(pinnedTokenBySymbol(1, 'DAI')?.decimals).toBe(18)
  })

  it('finds a contract in any case and only on its own chain', () => {
    const usdc = pinnedTokenBySymbol(1, 'USDC')
    expect(pinnedToken(1, (usdc?.contract ?? '').toLowerCase())).toBe(usdc)
    expect(pinnedToken(1n, (usdc?.contract ?? '').toUpperCase().replace('0X', '0x'))).toBe(usdc)
    expect(pinnedToken(SEPOLIA_CHAIN_ID, usdc?.contract ?? '')).toBeUndefined()
    expect(pinnedToken(1, '0x0000000000000000000000000000000000000001')).toBeUndefined()
  })

  it('knows a symbol on a chain only when the table has it, never another chain\'s contract', () => {
    expect(pinnedTokenBySymbol(SEPOLIA_CHAIN_ID, 'USDT')).toBeUndefined()
    expect(pinnedTokenBySymbol(1, 'usdc')).toBeUndefined()
    expect(pinnedTokenBySymbol(1, '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48')).toBeUndefined()
  })

  it('recognises a pinned contract on any chain, for the recipients that lose funds', () => {
    for (const token of PINNED_TOKENS) expect(isPinnedContract(token.contract.toLowerCase())).toBe(true)
    expect(isPinnedContract('0x1111111111111111111111111111111111111111')).toBe(false)
  })
})

describe('what the decoder reads of it', () => {
  it('names a pinned token through knownToken, on each chain it is pinned for', () => {
    expect(knownToken(1, '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48')).toEqual({ symbol: 'USDC', decimals: 6 })
    expect(knownToken(SEPOLIA_CHAIN_ID, '0x1c7d4b196cb0c7b01d743fbc6116a902379c7238')).toEqual({ symbol: 'USDC', decimals: 6 })
    expect(knownToken(SEPOLIA_CHAIN_ID, '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48')).toBeUndefined()
  })

  it('reads an unlisted token as its address with raw base units, never with a symbol', () => {
    const lookalike = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB49'
    const word = (value: bigint): string => value.toString(16).padStart(64, '0')
    const data = Uint8Array.from(Buffer.from(`a9059cbb${word(0x2222222222222222222222222222222222222222n)}${word(25_000_000n)}`, 'hex'))
    const reading = readKnownCall(lookalike, 1n, data)
    expect(reading?.headline).toContain('25000000 (smallest units)')
    expect(reading?.headline).not.toContain('USDC')
    expect(reading?.rows.find((row) => row.label === 'Token')?.value).toBe(lookalike)
    expect(reading?.warnings.join(' ')).toContain('not one the browser knows')
  })

  it('reads the real USDC contract as 25 USDC', () => {
    const word = (value: bigint): string => value.toString(16).padStart(64, '0')
    const data = Uint8Array.from(Buffer.from(`a9059cbb${word(0x2222222222222222222222222222222222222222n)}${word(25_000_000n)}`, 'hex'))
    const reading = readKnownCall('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 1n, data)
    expect(reading?.headline).toContain('25 USDC')
  })
})
