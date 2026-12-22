import { describe, expect, it } from 'vitest'
import { THORCHAIN_ROUTERS } from '../../wallet/eth/decoders/thorchain-router.js'
import { PERMIT2 } from '../../wallet/eth/eth-known.js'
import { MULTICALL3 } from '../../wallet/eth/eth-token-calls.js'
import { UNISWAP_DEPLOYMENTS } from '../../wallet/eth/uniswap-contracts.js'
import { readDeclaredLegs } from '../declared-legs.js'
import type { DeclaredLeg } from '../declared-legs.js'
import { MAX_QUOTE_AHEAD_MS, MAX_WORST_SECONDS, readQuotedLeg, wireLeg, wireRequest } from '../facilitator-wire.js'
import type { LegRequest } from '../types.js'

const NOW = 1_800_000_000_000
const ETH = { code: 'ETH_0_1', asset: 'ETH' }
const USDC = { code: 'ETH_0_1', asset: 'USDC' }
const ROUTER = '0x1111111254EEB25477B68fb85Ed929f73A960582'
const USDC_CONTRACT = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const DAI_CONTRACT = '0x6B175474E89094C44Da98b954EedeAC495271d0F'
const request: LegRequest = { from: ETH, to: USDC, amount: 25_000_000n }
const declared: readonly DeclaredLeg[] = (() => { const read = readDeclaredLegs(['swap:ETH>USDC']); if (!read.ok) throw new Error('declared'); return read.legs })()
const quoter = { id: 'https://swap.eth#swap', origin: 'https://swap.eth', mechanisms: ['swap', 'atomic-swap', 'bridge'] as const }

const wire = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  from: { standard: 'ETH_0_1', asset: 'ETH' },
  to: { standard: 'ETH_0_1', asset: 'USDC' },
  mechanism: 'swap',
  input: '10000000000000000',
  output: '25000000',
  fee: { asset: { standard: 'ETH_0_1', asset: 'ETH' }, amount: '300000000000000' },
  expiresAt: NOW + 60_000,
  duration: { expected: 120, worst: 600 },
  custody: 'none',
  whoCanStop: ['nobody'],
  ifItFails: 'The transaction reverts and nothing moves.',
  target: ROUTER,
  contracts: [ROUTER],
  steps: 1,
  ...over
})

const read = (raw: unknown) => readQuotedLeg(raw, request, declared, quoter, NOW)
const dropped = (over: Record<string, unknown>): string => { const result = read(wire(over)); return result.ok ? 'ok' : result.drop }

describe('a quote an installed facilitator answers', () => {
  it('reads into a quoted leg with decimal amounts as bigints, the contract it will sign for and how many signatures it needs', () => {
    const result = read(wire())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.quoted.leg).toMatchObject({ mechanism: 'swap', input: 10_000_000_000_000_000n, output: 25_000_000n, fee: { amount: 300_000_000_000_000n }, target: ROUTER })
    expect(result.quoted.contracts).toEqual([ROUTER])
    expect(result.quoted.signs).toBe(1)
  })

  it('never reads a score or a provider the answer carries', () => {
    const result = read(wire({ score: 100, provider: 'https://elsewhere.example', facilitator: 'builtin:direct-transfer' }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(Object.keys(result.quoted.leg)).not.toContain('score')
    expect(Object.keys(result.quoted.leg)).not.toContain('provider')
    expect(Object.keys(result.quoted.leg)).not.toContain('facilitator')
  })

  it('never reads a network fee the answer states: only the browser\'s own facilitators say what the network charges', () => {
    const result = read(wire({ network: { kind: 'gas', asset: { standard: 'ETH_0_1', asset: 'ETH' }, amount: '0' }, networkFee: '0' }))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(Object.keys(result.quoted.leg)).not.toContain('network')
  })

  it('drops a leg for another pair than the one asked, whichever end differs', () => {
    expect(dropped({ from: { standard: 'ETH_0_1', asset: 'USDT' } })).toBe('wrong-pair')
    expect(dropped({ to: { standard: 'ETH_0_1', asset: 'DAI' } })).toBe('wrong-pair')
    expect(dropped({ to: { standard: 'BTC_0_1', asset: 'BTC' } })).toBe('wrong-pair')
  })

  it('drops a mechanism the integration did not declare at install, and one the browser does not know', () => {
    expect(dropped({ mechanism: 'bridge' })).toBe('not-declared')
    expect(dropped({ mechanism: 'lightning' })).toBe('not-declared')
    expect(dropped({ mechanism: 'teleport' })).toBe('malformed')
  })

  it('drops amounts that are not decimal digits, a fee that is not, an output below the amount asked and an input of nothing', () => {
    for (const over of [{ input: '1e18' }, { input: '0x10' }, { input: '-5' }, { input: '1.5' }, { input: 5 }, { output: 'a' }, { fee: { asset: { standard: 'ETH_0_1', asset: 'ETH' }, amount: '0.9' } }, { fee: { asset: { standard: 'ETH_0_1', asset: 'ETH' }, amount: 900 } }]) {
      expect(dropped(over), JSON.stringify(over)).toBe('malformed')
    }
    expect(dropped({ output: '24999999' })).toBe('bad-bounds')
    expect(dropped({ input: '0' })).toBe('malformed')
  })

  it('drops a quote that has ended or that stands for longer than the browser trusts one to', () => {
    expect(dropped({ expiresAt: NOW })).toBe('bad-bounds')
    expect(dropped({ expiresAt: NOW - 1 })).toBe('bad-bounds')
    expect(dropped({ expiresAt: NOW + MAX_QUOTE_AHEAD_MS + 1 })).toBe('bad-bounds')
    expect(dropped({ expiresAt: NOW + MAX_QUOTE_AHEAD_MS })).toBe('ok')
    expect(dropped({ expiresAt: Number.POSITIVE_INFINITY })).toBe('malformed')
    expect(dropped({ expiresAt: '2030' })).toBe('malformed')
  })

  it('drops a duration whose worst case is below the expected one, negative or longer than a week', () => {
    expect(dropped({ duration: { expected: 600, worst: 120 } })).toBe('malformed')
    expect(dropped({ duration: { expected: -1, worst: 120 } })).toBe('malformed')
    expect(dropped({ duration: { expected: 10, worst: MAX_WORST_SECONDS + 1 } })).toBe('bad-bounds')
    expect(dropped({ duration: { expected: 10 } })).toBe('malformed')
  })

  it('drops a custody the browser has no word for, who can stop it that it cannot read, and an if-it-fails sentence that is long or has control characters', () => {
    expect(dropped({ custody: 'trust-me' })).toBe('malformed')
    expect(dropped({ whoCanStop: ['the moon'] })).toBe('malformed')
    expect(dropped({ ifItFails: 'x'.repeat(301) })).toBe('malformed')
    expect(dropped({ ifItFails: 'refund‮txt.exe' })).toBe('malformed')
    expect(dropped({ ifItFails: 'line one\nline two' })).toBe('malformed')
    expect(dropped({ ifItFails: 'x'.repeat(300) })).toBe('ok')
  })

  it('drops a leg that names no contract, one that is not an address, a target outside the named ones, or a signature count it cannot hold', () => {
    expect(dropped({ contracts: [] })).toBe('bad-contract')
    expect(dropped({ contracts: ['router.eth'] })).toBe('bad-contract')
    expect(dropped({ target: '0x2222222254EEB25477B68fb85Ed929f73A960582' })).toBe('bad-contract')
    expect(dropped({ target: undefined })).toBe('bad-contract')
    expect(dropped({ contracts: ['0x0000000000000000000000000000000000000000'], target: '0x0000000000000000000000000000000000000000' })).toBe('bad-contract')
    expect(dropped({ steps: 0 })).toBe('malformed')
    expect(dropped({ steps: 5 })).toBe('malformed')
    expect(dropped({ steps: 1.5 })).toBe('malformed')
  })

  it('drops a leg that names as a contract of its own one no request may call: a pinned token other than the one that goes in, or Multicall3', () => {
    for (const address of [USDC_CONTRACT, MULTICALL3]) {
      expect(dropped({ contracts: [ROUTER, address] }), address).toBe('bad-contract')
      expect(dropped({ contracts: [address.toLowerCase()], target: address }), address).toBe('bad-contract')
    }
  })

  it('keeps a leg that names Permit2 or a router the browser\'s decoders read: what a request to it may say is held when it is signed', () => {
    const [uniswap] = UNISWAP_DEPLOYMENTS
    const [thorchain] = THORCHAIN_ROUTERS
    for (const address of [PERMIT2, uniswap?.router, thorchain?.contract] as string[]) expect(dropped({ contracts: [ROUTER, address] }), address).toBe('ok')
  })

  it('keeps a leg that names the token that goes in, which the approval of it is asked on, and still drops any other token', () => {
    const token = readDeclaredLegs(['swap:DAI>USDC'])
    if (!token.ok) throw new Error('declared')
    const asked: LegRequest = { from: { code: 'ETH_0_1', asset: 'DAI' }, to: USDC, amount: 25_000_000n }
    const quote = (over: Record<string, unknown>) => readQuotedLeg(wire({ from: { standard: 'ETH_0_1', asset: 'DAI' }, ...over }), asked, token.legs, quoter, NOW)
    expect(quote({ contracts: [DAI_CONTRACT, ROUTER] }).ok).toBe(true)
    expect(quote({ contracts: [DAI_CONTRACT, USDC_CONTRACT, ROUTER] })).toEqual({ ok: false, drop: 'bad-contract' })
  })

  it('drops what is not an object at all', () => {
    for (const raw of [null, undefined, 'a quote', 5, [], [wire()]]) expect(read(raw).ok, String(raw)).toBe(false)
  })

  it('goes back on the wire as the quote read, with the pair and the amount of a request and no more', () => {
    const result = read(wire())
    if (!result.ok) throw new Error('quote did not read')
    expect(wireLeg(result.quoted.leg, result.quoted)).toEqual(wire())
    expect(wireRequest(request)).toEqual({ from: { standard: 'ETH_0_1', asset: 'ETH' }, to: { standard: 'ETH_0_1', asset: 'USDC' }, amount: '25000000' })
  })
})
