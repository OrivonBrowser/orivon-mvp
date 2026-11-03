import { describe, expect, it } from 'vitest'
import { NOT_RATED } from '../../../trust/operation-mix.js'
import type { OperationMix } from '../../../trust/operation-mix.js'
import { rateOperation } from '../operation-rating.js'

const TOKEN = { chainId: 1, address: '0x1111111111111111111111111111111111111111' }
const SPENDER = { chainId: 1, address: '0x2222222222222222222222222222222222222222' }

const rated = (level: number, by = 'Attila'): OperationMix => ({ shown: { level, privacy: false, by }, disagreeing: [], providers: [] })
const scoring = (levels: Record<string, OperationMix>, asked: string[] = []) => async (target: { address: string }): Promise<OperationMix> => {
  asked.push(target.address)
  return levels[target.address] ?? NOT_RATED
}

describe('the operation score of a request', () => {
  it('is the contract\'s level, with the provider that gave it', async () => {
    await expect(rateOperation({ contract: TOKEN }, scoring({ [TOKEN.address]: rated(3) }))).resolves.toEqual({ level: 3, provider: 'Attila' })
  })

  it('is not rated when nothing names a contract or nobody judged it', async () => {
    await expect(rateOperation({}, scoring({}))).resolves.toBe('not rated')
    await expect(rateOperation({ contract: TOKEN }, scoring({}))).resolves.toBe('not rated')
  })

  it('is the lower of the token\'s and the spender\'s level for an approval', async () => {
    const levels = { [TOKEN.address]: rated(4, 'Attila'), [SPENDER.address]: rated(2, 'Other') }
    await expect(rateOperation({ contract: TOKEN, power: SPENDER }, scoring(levels))).resolves.toEqual({ level: 2, provider: 'Other' })
    const reverse = { [TOKEN.address]: rated(2, 'Attila'), [SPENDER.address]: rated(4, 'Other') }
    await expect(rateOperation({ contract: TOKEN, power: SPENDER }, scoring(reverse))).resolves.toEqual({ level: 2, provider: 'Attila' })
  })

  it('is not rated when the spender has none, whatever the token earned', async () => {
    await expect(rateOperation({ contract: TOKEN, power: SPENDER }, scoring({ [TOKEN.address]: rated(5) }))).resolves.toBe('not rated')
  })

  it('is not rated when the token has none, whatever the spender earned: an unrated contract lends nothing of the spender\'s level', async () => {
    await expect(rateOperation({ contract: TOKEN, power: SPENDER }, scoring({ [SPENDER.address]: rated(4) }))).resolves.toBe('not rated')
    await expect(rateOperation({ contract: TOKEN, power: SPENDER }, scoring({ [TOKEN.address]: rated(4), [SPENDER.address]: rated(4) }))).resolves.toEqual({ level: 4, provider: 'Attila' })
  })

  it('rates a spender alone when the request names no token contract', async () => {
    await expect(rateOperation({ power: SPENDER }, scoring({ [SPENDER.address]: rated(3) }))).resolves.toEqual({ level: 3, provider: 'Attila' })
  })

  it('asks no one about a request that names neither a contract nor a spender, as a token\'s own authorisation reads', async () => {
    const asked: string[] = []
    await expect(rateOperation({}, scoring({ [TOKEN.address]: rated(5) }, asked))).resolves.toBe('not rated')
    expect(asked).toEqual([])
  })

  it('rates a witness transfer permit by its spender alone, since Permit2 is not named', async () => {
    await expect(rateOperation({ power: SPENDER }, scoring({ [SPENDER.address]: rated(2, 'Other') }))).resolves.toEqual({ level: 2, provider: 'Other' })
  })

  it('asks for the origin it was given', async () => {
    const seen: Array<string | undefined> = []
    await rateOperation({ contract: TOKEN }, async (_target, origin) => { seen.push(origin); return NOT_RATED }, 'https://shop.example')
    expect(seen).toEqual(['https://shop.example'])
  })
})
