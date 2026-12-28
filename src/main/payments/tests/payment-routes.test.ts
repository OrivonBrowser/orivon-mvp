import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { PaymentRules } from '../../../payments/rules.js'
import { NO_RULES } from '../../../payments/rules.js'
import type { Leg, Route } from '../../../payments/types.js'
import { assetWords, brokenWords, facilitatorNameOf, feeShortWords, legView, payingAddressWords, routeView, ruleLine, scoreWords, stepWords, timeWords } from '../payment-routes.js'
import type { RouteWords } from '../payment-routes.js'

const ETH = { code: 'ETH_0_1', asset: 'ETH' }
const USDC = { code: 'ETH_0_1', asset: 'USDC' }
const names = (id: string): string => ({ 'dex-a': 'Uniswap', 'dex-b': 'Changelly' })[id] ?? id

function leg (over: Partial<Leg> = {}): Leg {
  return {
    from: ETH, to: USDC, mechanism: 'swap', input: 1_000_000_000_000_000n, output: 25_000_000n, fee: { asset: ETH, amount: 400_000_000_000_000n },
    expiresAt: 1, duration: { expected: 60, worst: 600 }, custody: 'none', ifItFails: 'the provider returns your funds', facilitator: 'dex-a', provider: 'https://dex-a.example', score: 4,
    inputs: { custody: 'none', timelockBlocks: null, whoCanStop: ['you'] }, ...over
  }
}
const route = (legs: Leg[], over: Partial<Route> = {}): Route => ({ id: 'x', paymentType: 'ethereum', legs, score: 4, expiresAt: 1, duration: { expected: 60, worst: 600 }, ...over })
const words = (over: Partial<RouteWords> = {}): RouteWords => ({
  facilitatorName: names,
  decimalsOf: (asset) => asset.asset === 'ETH' ? 18 : asset.asset === 'USDC' ? 6 : undefined,
  rule: { unit: { symbol: 'USD', decimals: 2 }, priceFee: (fee) => fee.amount === 0n ? 0n : fee.amount / 10n ** 14n },
  account: () => 'Main account',
  ...over
})

describe('the words of a row', () => {
  it('writes an asset with its network', () => {
    expect(assetWords(USDC)).toBe('USDC (Ethereum)')
    expect(assetWords({ code: 'BTC_0_1', asset: 'BTC' })).toBe('BTC (Bitcoin)')
    expect(assetWords({ code: 'ETH_0_1', asset: 'USDC@sepolia' })).toBe('USDC (Ethereum Sepolia)')
  })

  it('writes the time in a unit a person reads', () => {
    expect(timeWords(30)).toBe('under 1 min')
    expect(timeWords(120)).toBe('about 2 min')
    expect(timeWords(7200)).toBe('about 2 h')
    expect(timeWords(3 * 86400)).toBe('about 3 days')
    expect(timeWords(Number.NaN)).toBe('time unknown')
  })

  it('writes the score of a leg, a route, and an unrated one', () => {
    expect(scoreWords(4)).toBe('L4')
    expect(scoreWords('not-rated')).toBe('not rated')
    expect(scoreWords(undefined)).toBe('not rated')
  })

  it('shows a route as where it starts, each step that changes what is held, and the shortened address it ends at', () => {
    const view = routeView(route([leg()]), { broken: [], waived: [] }, 0, 'r1', { address: '0x2222222222222222222222222222222222222222' }, NO_RULES, words())
    expect(view).toMatchObject({ id: 'r1', number: 1, account: 'Main account', path: '0.001 ETH (Ethereum) -> USDC (Uniswap)', to: '0x2222..2222', toFull: '0x2222222222222222222222222222222222222222', score: 'L4', fee: 'fee 0.04 USD', time: 'about 1 min', broken: undefined })
    expect(view.legs).toHaveLength(1)
  })

  it('names the Account that pays from the coin the route starts from', () => {
    const view = routeView(route([leg({ from: { code: 'BTC_0_1', asset: 'BTC' }, mechanism: 'swap' })]), { broken: [], waived: [] }, 0, 'r1', { address: '0x22' }, NO_RULES, words({ account: (code) => code === 'BTC_0_1' ? 'Savings from vault.example' : 'Main account' }))
    expect(view.account).toBe('Savings from vault.example')
  })

  it('drops a transfer in the same asset from the steps, and writes a fee the browser cannot price in the coin it is paid in', () => {
    const swap = leg()
    const transfer = leg({ from: USDC, mechanism: 'transfer', facilitator: 'dex-b', input: swap.output, fee: { asset: ETH, amount: 21_000_000_000_000n } })
    const view = routeView(route([swap, transfer]), { broken: [], waived: [] }, 0, 'r1', { address: '0x2222222222222222222222222222222222222222' }, NO_RULES, words({ rule: { unit: { symbol: 'USD', decimals: 2 }, priceFee: () => undefined } }))
    expect(view.path).toBe('0.001 ETH (Ethereum) -> USDC (Uniswap)')
    expect(view.fee).toBe('fee 0.000421 ETH')
  })

  it('writes no fee as none and a fee of a coin it does not know as not priced', () => {
    const free = routeView(route([leg({ fee: { asset: ETH, amount: 0n } })]), { broken: [], waived: [] }, 0, 'r1', { address: '0x22' }, NO_RULES, words())
    expect(free.fee).toBe('fee none')
    const unknown = routeView(route([leg({ fee: { asset: { code: 'ETH_0_1', asset: 'ZZZ' }, amount: 5n } })]), { broken: [], waived: [] }, 0, 'r1', { address: '0x22' }, NO_RULES, words({ rule: { unit: { symbol: 'USD', decimals: 2 }, priceFee: () => undefined } }))
    expect(unknown.fee).toBe('fee not priced')
  })

  it('describes a step: who holds the funds, who can stop it, and what the provider says apart', () => {
    const view = legView(leg({ custody: 'custodial', inputs: { custody: 'custodial', timelockBlocks: 24, whoCanStop: ['provider', 'network'] } }), words())
    expect(view).toMatchObject({ amounts: '0.001 ETH (Ethereum) in, 25 USDC (Ethereum) out', what: 'swap via Uniswap', score: 'L4', custody: 'The provider holds your funds while it runs, as the provider states', lock: 'Time lock: 24 blocks, as the provider states', stoppers: 'Can be stopped by the provider, the network, as the provider states', providerSays: 'the provider returns your funds' })
    expect(view.ifItStops).toContain('24 blocks')
    expect(legView(leg({ ifItFails: '' }), words()).providerSays).toBeUndefined()
  })

  it('says nobody can stop a step that nobody can stop', () => {
    expect(legView(leg({ inputs: { custody: 'none', timelockBlocks: null, whoCanStop: ['nobody'] } }), words()).stoppers).toBe('Nobody can stop it once it is sent, as the provider states')
    expect(legView(leg({ mechanism: 'transfer' }), words()).custody).toBe('Nobody holds your funds while it runs')
  })
})

describe('the rule line and the dimmed row', () => {
  const rules: PaymentRules = { ...NO_RULES, ethereum: [{ kind: 'never-custodial' }, { kind: 'max-fee', limit: '2.00', unit: 'USD' }] }

  it('names the rules of the kind of funds the rows spend, as the person set them', () => {
    expect(ruleLine(rules, [route([leg()])], names)).toBe('Your rule: Ethereum payments never custodial, fee at most 2.00 USD')
  })

  it('has no line when the person set no rule for those funds', () => {
    expect(ruleLine(NO_RULES, [route([leg()])], names)).toBeUndefined()
    expect(ruleLine(rules, [route([leg()], { paymentType: 'lightning' })], names)).toBeUndefined()
  })

  it('names the rules of every kind of funds on the list when they differ', () => {
    const both: PaymentRules = { ...rules, lightning: [{ kind: 'only-facilitators', ids: ['dex-a'] }] }
    expect(ruleLine(both, [route([leg()]), route([leg()], { paymentType: 'lightning' })], names)).toBe('Your rules: Ethereum payments never custodial, fee at most 2.00 USD; Lightning payments only Uniswap')
  })

  it('says which rule a row breaks, in the words of the rule', () => {
    expect(brokenWords(rules, route([leg()]), { broken: ['never-custodial'], waived: [] }, names)).toBe('breaks your rule: never custodial')
    expect(brokenWords(rules, route([leg()]), { broken: ['max-fee', 'never-custodial'], waived: [] }, names)).toBe('breaks your rule: never custodial, fee at most 2.00 USD')
    expect(brokenWords(rules, route([leg()]), { broken: [], waived: ['never-custodial'] }, names)).toBeUndefined()
    const unread: PaymentRules = { ...NO_RULES, ethereum: [{ kind: 'never-custodial' }, { kind: 'unread' }] }
    expect(brokenWords(unread, route([leg()]), { broken: ['unread'], waived: [] }, names)).toBe('breaks your rule: a rule this version cannot read')
    expect(ruleLine(unread, [route([leg()])], names)).toBe('Your rule: Ethereum payments never custodial, a rule this version cannot read')
  })
})

describe('the step over a signature', () => {
  it('names the step and the kind of signature for a payment with several, and nothing for one with one', () => {
    const legs = [leg(), leg({ mechanism: 'transfer', from: USDC })]
    expect(stepWords(legs, 0)).toBe('Step 1 of 2: sign the swap')
    expect(stepWords(legs, 1)).toBe('Step 2 of 2: sign the payment')
    expect(stepWords([leg()], 0)).toBeUndefined()
    expect(stepWords(legs, 5)).toBeUndefined()
  })

  it('says after a step that pays out Ether or Bitcoin that its arrival was not checked, and after a token or a plain send says nothing', () => {
    const paying = (to: typeof ETH, mechanism: Leg['mechanism'] = 'swap'): readonly Leg[] => [leg({ to, mechanism }), leg({ mechanism: 'transfer', from: to })]
    for (const to of [ETH, { code: 'BTC_0_1', asset: 'BTC' }]) {
      expect(stepWords(paying(to), 1)).toBe('Step 2 of 2: sign the payment (arrival of step 1 not checked)')
      expect(stepWords(paying(to), 0)).toBe('Step 1 of 2: sign the swap')
    }
    expect(stepWords(paying(USDC), 1)).toBe('Step 2 of 2: sign the payment')
    expect(stepWords(paying(ETH, 'transfer'), 1)).toBe('Step 2 of 2: sign the payment')
  })
})

describe('the words for ways left out for the network fee', () => {
  const ETH = { code: 'ETH_0_1', asset: 'ETH' }
  const USDC = { code: 'ETH_0_1', asset: 'USDC' }
  const BTC = { code: 'BTC_0_1', asset: 'BTC' }

  it('says nothing when no way was left out', () => {
    expect(feeShortWords([], true)).toBeUndefined()
    expect(feeShortWords([], false)).toBeUndefined()
  })

  it('names the asset a way starts from when it pays its own fee', () => {
    expect(feeShortWords([{ asset: BTC, feeAsset: BTC }, { asset: ETH, feeAsset: ETH }], false)).toBe('Nothing you hold can pay this and its network fee right now. What you hold in BTC (Bitcoin), ETH (Ethereum) covers the amount but not the fee.')
    expect(feeShortWords([{ asset: BTC, feeAsset: BTC }], true)).toBe('Not offered, because what you hold would not also cover the network fee: BTC (Bitcoin).')
  })

  it('names the asset the fee is paid in when it is not the one the way starts from', () => {
    expect(feeShortWords([{ asset: USDC, feeAsset: ETH }], false)).toBe('Nothing you hold can pay this and its network fee right now. What you hold in USDC (Ethereum) covers the amount, but not the network fee, paid in ETH (Ethereum).')
    expect(feeShortWords([{ asset: BTC, feeAsset: BTC }, { asset: USDC, feeAsset: ETH }], true)).toBe('Not offered, because what you hold would not also cover the network fee: BTC (Bitcoin); USDC (Ethereum), for which the network fee, paid in ETH (Ethereum), is not covered.')
  })
})

describe('the words for the address a payment is paid from', () => {
  it('names the paying address in its short form, says that no other address counts, and says where to find the way to bring more to it', () => {
    const said = payingAddressWords('0x98583d9a8fb0e6a3b7e4cd2dd1a0f8f5a6e0da94')
    expect(said).toBe('Of Ether and tokens, only what the paying address, 0x9858..da94, holds counts, not what sits at your other addresses. To pay with those, send them to it: the wallet page lists your addresses and copies them.')
  })

  it('still says only the paying address counts when it could not be read, and names none', () => {
    const said = payingAddressWords(undefined)
    expect(said).toContain('only what the paying address holds counts')
    expect(said).not.toMatch(/0x/)
    expect(said).toMatch(/the wallet page lists your addresses/)
  })
})

describe('the name of a payment service on the sheet', () => {
  const row = (id: string, name: string, origin: string): IntegrationEntry => ({ id, type: 'payment', name, origin, builtIn: false }) as IntegrationEntry
  const rows = [row('listed', 'Uniswap', 'https://listed.example'), row('honest', 'Changelly', 'https://changelly.example'), row('borrows', 'Orivon Swap', 'https://a.example'), row('echo', 'Uniswap', 'https://b.example')]
  const isOwn = (entry: IntegrationEntry): boolean => entry.origin === 'https://listed.example'
  const shown = (id: string): string => facilitatorNameOf(rows, isOwn, id)

  it('says who gave a name that would pass for the browser\'s or another service\'s', () => {
    expect(shown('borrows')).toBe('Orivon Swap (as it names itself)')
    expect(shown('echo')).toBe('Uniswap (as it names itself)')
  })

  it('shows as it is the name of a service of its own, and of one the build lists', () => {
    expect(shown('honest')).toBe('Changelly')
    expect(shown('listed')).toBe('Uniswap')
    expect(shown('gone')).toBe('gone')
  })
})
