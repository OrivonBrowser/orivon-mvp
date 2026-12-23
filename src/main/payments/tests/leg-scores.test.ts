import { describe, expect, it, vi } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../../../payments/assets.js'
import { MAX_LEGS, MAX_ROUTES } from '../../../payments/compose.js'
import type { AssetRef, Leg, Route } from '../../../payments/types.js'
import { weakestLeg } from '../../../payments/weakest-leg.js'
import { mixOperation, NOT_RATED } from '../../../trust/operation-mix.js'
import type { OperationMix } from '../../../trust/operation-mix.js'
import type { OperationTarget } from '../../../trust/operation-subject.js'
import type { ProviderVerdict } from '../../../trust/score-provider.js'
import { SCORE_STANDARD } from '../../../trust/score-provider.js'
import type { ScoreSource } from '../../../trust/score-mix.js'
import { createMixedScoreClient } from '../../browsing/mixed-score-client.js'
import type { FetchedJson } from '../../browsing/score-provider-client.js'
import { createOperationScore } from '../../browsing/operation-score.js'
import { createLegScores, legSubject, legSubjects, MAX_LOOKUPS } from '../leg-scores.js'
import { PERMIT2 } from '../../../trust/payment-pins.js'
import { UNISWAP_DEPLOYMENTS } from '../../../../test/support/recorded-coin-pins.js'

const SITE = 'https://shop.eth'
const USDC_CONTRACT = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const ROUTER = '0x3fC91A3afd70395Cd496C647d5a6CC9D4B2b7FAD'
const OTHER_ROUTER = '0xE592427A0AEce92De3Edee1F18E0157C05861564'
const UNISWAP_ROUTER = UNISWAP_DEPLOYMENTS[0]?.router ?? ''
const DAI = ethereumAsset('mainnet', 'DAI')
const ETH = ethereumAsset('mainnet', 'ETH')
const USDC = ethereumAsset('mainnet', 'USDC')

const DAI_CONTRACT = '0x6B175474E89094C44Da98b954EedeAC495271d0F'
const USDT_CONTRACT = '0xdAC17F958D2ee523a2206206994597C13D831ec7'
/** A swap of a token whose quote named the router, Permit2 and the token it takes in, as Uniswap's does. */
const swapOfToken = (from = DAI, token = DAI_CONTRACT): Leg => leg({ from, to: USDC, target: UNISWAP_ROUTER, contracts: [token, PERMIT2, UNISWAP_ROUTER] })

const leg = (over: Partial<Leg> = {}): Leg => ({
  from: USDC,
  to: BITCOIN_ASSET,
  mechanism: 'swap',
  input: 10n,
  output: 9n,
  fee: { asset: USDC, amount: 1n },
  expiresAt: 1_800_000_060_000,
  duration: { expected: 60, worst: 600 },
  custody: 'none',
  ifItFails: 'The transaction reverts and nothing moves.',
  facilitator: 'builtin:test',
  provider: 'orivon://test',
  score: 'not-rated',
  inputs: { custody: 'none', timelockBlocks: null, whoCanStop: ['nobody'] },
  ...over
})

const route = (legs: readonly Leg[], id = 'route'): Route => ({ id, paymentType: 'ethereum', legs, score: 'not-rated', expiresAt: 1_800_000_060_000, duration: { expected: 60, worst: 600 } })

const mix = (level: number, by = 'Attila'): OperationMix => ({ shown: { level, privacy: false, by }, disagreeing: [], providers: [], functions: [], named: null })

/** A lookup that rates each contract by its lowercase address and reads everything else as not rated. */
function lookup (levels: Readonly<Record<string, OperationMix>>) {
  const asked: Array<{ target: OperationTarget, origin: string | undefined }> = []
  const scoreOf = async (target: OperationTarget, origin?: string): Promise<OperationMix> => {
    asked.push({ target, origin })
    return levels[target.address.toLowerCase()] ?? NOT_RATED
  }
  return { scoreOf, asked }
}

describe('the subject of a leg', () => {
  it('is the contract the leg names, on the chain of the asset the person spends', () => {
    expect(legSubject(leg({ from: USDC, to: USDC, target: USDC_CONTRACT }))?.id).toBe('caip10:eip155:1:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48')
    expect(legSubject(leg({ from: ETH, target: ROUTER }))?.id).toBe('caip10:eip155:1:0x3fc91a3afd70395cd496c647d5a6cc9d4b2b7fad')
    expect(legSubject(leg({ from: ethereumAsset('sepolia', 'ETH'), target: ROUTER }))?.id).toBe('caip10:eip155:11155111:0x3fc91a3afd70395cd496c647d5a6cc9d4b2b7fad')
    expect(legSubject(leg({ from: ETH, target: ROUTER }))?.target).toEqual({ chainId: 1, address: ROUTER })
  })

  it('is the same contract in any letter case, so one lookup serves the legs that write it differently', () => {
    expect(legSubject(leg({ target: ROUTER.toLowerCase() }))?.id).toBe(legSubject(leg({ target: ROUTER }))?.id)
  })

  it('is none for a leg that spends a token to change assets and names that token, so a rated token lends no level to a facilitator', () => {
    expect(legSubject(leg({ from: USDC, to: BITCOIN_ASSET, mechanism: 'swap', target: USDC_CONTRACT }))).toBeUndefined()
  })

  it('is none for a coin sent to an address, which calls no contract', () => {
    expect(legSubject(leg({ from: ETH, mechanism: 'transfer' }))).toBeUndefined()
  })

  it('is none for a Bitcoin or Lightning leg, whatever its target says, because this build has no subject for them', () => {
    expect(legSubject(leg({ from: BITCOIN_ASSET, target: ROUTER }))).toBeUndefined()
    expect(legSubject(leg({ from: BITCOIN_ASSET, target: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq' }))).toBeUndefined()
    expect(legSubject(leg({ from: { code: 'LN_0_1', asset: 'BTC' }, target: ROUTER }))).toBeUndefined()
  })

  it('is none for a target that is not a 0x address, and never a guess from the leg', () => {
    for (const target of ['', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', '0x1234', `0x${'g'.repeat(40)}`, 'vitalik.eth', ` ${ROUTER}`]) {
      expect(legSubject(leg({ from: ETH, target }))).toBeUndefined()
    }
  })

  it('is none when the asset the person spends is not one this build reads', () => {
    const unknown: AssetRef[] = [{ code: 'ETH_0_1', asset: 'FAKE' }, { code: 'ETH_0_1', asset: 'usdc' }, { code: 'ETH_0_1', asset: 'USDC@goerli' }, { code: 'SOL_0_1', asset: 'SOL' }]
    for (const from of unknown) expect(legSubject(leg({ from, target: ROUTER }))).toBeUndefined()
  })
})

describe('every contract a leg signs for', () => {
  it('is the router alone for a swap of Ether, which gives no allowance', () => {
    expect(legSubjects(leg({ from: ETH, to: USDC, target: UNISWAP_ROUTER })).map((subject) => subject.id)).toEqual([`caip10:eip155:1:${UNISWAP_ROUTER.toLowerCase()}`])
  })

  it('is every contract the quote named but the token going in, so an allowance that outlives the swap counts', () => {
    const subjects = legSubjects(swapOfToken())
    expect(subjects.map((subject) => subject.id)).toEqual([`caip10:eip155:1:${PERMIT2.toLowerCase()}`, `caip10:eip155:1:${UNISWAP_ROUTER.toLowerCase()}`])
    expect(subjects[0]?.target).toEqual({ chainId: 1, address: PERMIT2 })
  })

  it('is the contract the leg targets when its quote named no list, and nothing for a leg with no subject', () => {
    expect(legSubjects(leg({ from: DAI, to: USDC, target: OTHER_ROUTER })).map((subject) => subject.target.address)).toEqual([OTHER_ROUTER])
    expect(legSubjects(leg({ from: USDC, to: USDC, mechanism: 'transfer', target: USDC_CONTRACT })).map((subject) => subject.target.address)).toEqual([USDC_CONTRACT])
    expect(legSubjects(leg({ from: BITCOIN_ASSET, target: UNISWAP_ROUTER }))).toEqual([])
  })
})

describe('rating routes', () => {
  it('fills each leg from the providers, and the route with its weakest leg', async () => {
    const providers = lookup({ [USDC_CONTRACT.toLowerCase()]: mix(4), [ROUTER.toLowerCase()]: mix(2) })
    const swap = leg({ from: USDC, target: ROUTER })
    const approval = leg({ from: USDC, to: USDC, target: USDC_CONTRACT, mechanism: 'transfer' })
    const [rated] = await createLegScores({ scoreOf: providers.scoreOf }).rate([route([approval, swap])], SITE)
    expect(rated?.legs.map((one) => one.score)).toEqual([4, 2])
    expect(rated?.score).toBe(2)
  })

  it('asks for the app the payment is for, once for each contract however many legs name it', async () => {
    const providers = lookup({ [ROUTER.toLowerCase()]: mix(3) })
    const routes = [route([leg({ from: ETH, target: ROUTER })], 'a'), route([leg({ from: ETH, target: ROUTER.toLowerCase() })], 'b'), route([leg({ from: USDC, target: OTHER_ROUTER })], 'c')]
    const rated = await createLegScores({ scoreOf: providers.scoreOf }).rate(routes, SITE)
    expect(providers.asked).toHaveLength(2)
    expect(providers.asked.every((ask) => ask.origin === SITE)).toBe(true)
    expect(rated.map((one) => one.id)).toEqual(['a', 'b', 'c'])
    expect(rated.map((one) => one.score)).toEqual([3, 3, 'not-rated'])
  })

  it('reads not rated for a leg no provider rated, and so for the route', async () => {
    const [rated] = await createLegScores({ scoreOf: lookup({}).scoreOf }).rate([route([leg({ from: ETH, target: ROUTER })])], SITE)
    expect(rated?.legs[0]?.score).toBe('not-rated')
    expect(rated?.score).toBe('not-rated')
  })

  it('leaves a route not rated when one leg has no subject, however well the other is rated', async () => {
    const providers = lookup({ [ROUTER.toLowerCase()]: mix(4) })
    const [rated] = await createLegScores({ scoreOf: providers.scoreOf }).rate([route([leg({ from: ETH, target: ROUTER }), leg({ from: BITCOIN_ASSET, mechanism: 'atomic-swap' })])], SITE)
    expect(rated?.legs.map((one) => one.score)).toEqual([4, 'not-rated'])
    expect(rated?.score).toBe('not-rated')
    expect(providers.asked).toHaveLength(1)
  })

  it('asks nobody about a Bitcoin or Lightning leg or a coin sent to an address', async () => {
    const providers = lookup({})
    await createLegScores({ scoreOf: providers.scoreOf }).rate([route([leg({ from: BITCOIN_ASSET, target: ROUTER }), leg({ from: ETH, mechanism: 'transfer' }), leg({ from: { code: 'LN_0_1', asset: 'BTC' } })])], SITE)
    expect(providers.asked).toEqual([])
  })

  it('never keeps a score the leg came with', async () => {
    const [rated] = await createLegScores({ scoreOf: lookup({}).scoreOf }).rate([route([leg({ from: BITCOIN_ASSET, score: 4 }), leg({ from: ETH, target: ROUTER, score: 3 })])], SITE)
    expect(rated?.legs.map((one) => one.score)).toEqual(['not-rated', 'not-rated'])
  })

  it('reads not rated for a level that is not on the scale and for a lookup that fails', async () => {
    const odd = lookup({ [ROUTER.toLowerCase()]: mix(9), [OTHER_ROUTER.toLowerCase()]: mix(Number.NaN) })
    const failing = vi.fn(async (): Promise<OperationMix> => { throw new Error('boom') })
    const routes = [route([leg({ from: ETH, target: ROUTER })], 'a'), route([leg({ from: ETH, target: OTHER_ROUTER })], 'b')]
    expect((await createLegScores({ scoreOf: odd.scoreOf }).rate(routes, SITE)).map((one) => one.score)).toEqual(['not-rated', 'not-rated'])
    expect((await createLegScores({ scoreOf: failing }).rate(routes, SITE)).map((one) => one.score)).toEqual(['not-rated', 'not-rated'])
    expect(failing).toHaveBeenCalledTimes(2)
  })

  it('asks about no more contracts than a composed ask can hold, and leaves the rest not rated', async () => {
    const providers = lookup(Object.fromEntries(Array.from({ length: MAX_LOOKUPS + 5 }, (_, index) => [`0x${index.toString(16).padStart(40, '0')}`, mix(3)])))
    const legs = Array.from({ length: MAX_LOOKUPS + 5 }, (_, index) => leg({ from: ETH, target: `0x${index.toString(16).padStart(40, '0')}` }))
    const rated = await createLegScores({ scoreOf: providers.scoreOf }).rate(legs.map((one, index) => route([one], String(index))), SITE)
    expect(MAX_LOOKUPS).toBe(MAX_ROUTES * MAX_LEGS)
    expect(providers.asked).toHaveLength(MAX_LOOKUPS)
    expect(rated.filter((one) => one.score === 3)).toHaveLength(MAX_LOOKUPS)
    expect(rated.filter((one) => one.score === 'not-rated')).toHaveLength(5)
  })

  it('rates a swap of a token by the lower of the router and Permit2, and leaves it not rated while either is unrated', async () => {
    const swap = swapOfToken()
    const both = lookup({ [UNISWAP_ROUTER.toLowerCase()]: mix(4), [PERMIT2.toLowerCase()]: mix(2) })
    const [lower] = await createLegScores({ scoreOf: both.scoreOf }).rate([route([swap])], SITE)
    expect(lower?.legs[0]?.score).toBe(2)
    expect(lower?.score).toBe(2)
    expect(both.asked.map((ask) => ask.target.address.toLowerCase()).sort()).toEqual([PERMIT2.toLowerCase(), UNISWAP_ROUTER.toLowerCase()].sort())

    const routerOnly = lookup({ [UNISWAP_ROUTER.toLowerCase()]: mix(4) })
    const [unrated] = await createLegScores({ scoreOf: routerOnly.scoreOf }).rate([route([swap])], SITE)
    expect(unrated?.legs[0]?.score).toBe('not-rated')
    expect(unrated?.score).toBe('not-rated')
  })

  it('asks about Permit2 once however many legs sign for it, and counts it against the most one call looks up', async () => {
    const providers = lookup({ [UNISWAP_ROUTER.toLowerCase()]: mix(3), [PERMIT2.toLowerCase()]: mix(3) })
    await createLegScores({ scoreOf: providers.scoreOf }).rate([route([swapOfToken()], 'a'), route([swapOfToken(ethereumAsset('mainnet', 'USDT'), USDT_CONTRACT)], 'b')], SITE)
    expect(providers.asked).toHaveLength(2)

    const crowd = lookup({})
    const legs = Array.from({ length: MAX_LOOKUPS }, (_, index) => leg({ from: ETH, target: `0x${index.toString(16).padStart(40, '0')}` }))
    const rated = await createLegScores({ scoreOf: crowd.scoreOf }).rate([...legs.map((one, index) => route([one], String(index))), route([swapOfToken()], 'swap')], SITE)
    expect(crowd.asked).toHaveLength(MAX_LOOKUPS)
    expect(rated.at(-1)?.score).toBe('not-rated')
  })

  it('keeps everything else of the route as it was', async () => {
    const original = route([leg({ from: ETH, target: ROUTER })], 'kept')
    const [rated] = await createLegScores({ scoreOf: lookup({ [ROUTER.toLowerCase()]: mix(3) }).scoreOf }).rate([original], SITE)
    expect(rated).toEqual({ ...original, legs: [{ ...original.legs[0], score: 3 }], score: 3 })
    expect(original.legs[0]?.score).toBe('not-rated')
  })
})

describe('over the operation lookup', () => {
  const verdict = (by: string, level: number): ProviderVerdict => ({
    status: 'judged',
    provider: { name: by, address: `https://${by}.example/score` },
    evaluation: { id: 'caip10:eip155:1:0x3fc91a3afd70395cd496c647d5a6cc9d4b2b7fad', name: 'router', version: undefined, evaluated: '2026-10-03', trustlessity: { level, privacy: false }, summary: undefined, operations: [], connections: [], evidence: [], names: [] }
  })

  it('shows the lowest level when the providers disagree, as a confirmation does', async () => {
    const scores = { operationFor: async () => mixOperation([verdict('Attila', 4), verdict('Other', 2)], ['Attila', 'Other']) }
    const [rated] = await createLegScores({ scoreOf: createOperationScore({ scores }).scoreOf }).rate([route([leg({ from: ETH, target: ROUTER })])], SITE)
    expect(rated?.legs[0]?.score).toBe(2)
    expect(rated?.score).toBe(2)
  })

  it('reads not rated for every leg while the provider publishes no operation bucket', async () => {
    const source: ScoreSource = { id: 'https://first.example#first', name: 'Attila', address: 'https://first.example/score' }
    const files: Record<string, FetchedJson> = { [`${source.address}/provider.json`]: { kind: 'ok', body: { standard: SCORE_STANDARD, name: 'Attila', bucketHexChars: 2 } } }
    const asked: string[] = []
    const scores = createMixedScoreClient({
      sources: () => [source],
      mixOn: () => true,
      isDevEthName: () => false,
      fetchJson: async (url) => { asked.push(url); return files[url] ?? { kind: 'missing' } }
    })
    const routes = [route([leg({ from: ETH, target: ROUTER })], 'a'), route([leg({ from: USDC, to: USDC, target: USDC_CONTRACT, mechanism: 'transfer' })], 'b'), route([leg({ from: BITCOIN_ASSET, mechanism: 'atomic-swap' })], 'c')]
    const rated = await createLegScores({ scoreOf: createOperationScore({ scores }).scoreOf }).rate(routes, SITE)
    expect(rated.flatMap((one) => one.legs.map((each) => each.score))).toEqual(['not-rated', 'not-rated', 'not-rated'])
    expect(rated.map((one) => one.score)).toEqual(['not-rated', 'not-rated', 'not-rated'])
    expect(asked.filter((url) => url.includes('/operation/'))).toHaveLength(2)
    expect(weakestLeg(rated.flatMap((one) => one.legs))).toBe('not-rated')
  })
})
