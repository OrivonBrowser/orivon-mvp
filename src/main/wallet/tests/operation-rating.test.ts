import { describe, expect, it } from 'vitest'
import { confirmedBy, NOT_RATED } from '../../../trust/operation-mix.js'
import type { OperationMix } from '../../../trust/operation-mix.js'
import type { ScoreFunction } from '../../../trust/operation-functions.js'
import { rateSubjects } from '../operation-rating.js'
import type { Rating } from '../operation-rating.js'

const TOKEN = { chainId: 1, address: '0x1111111111111111111111111111111111111111' }
const SPENDER = { chainId: 1, address: '0x2222222222222222222222222222222222222222' }

const rated = (level: number, by = 'Attila', extra: Partial<OperationMix> = {}): OperationMix => ({ ...NOT_RATED, shown: { level, privacy: false, by }, ...extra })
const scoring = (levels: Record<string, OperationMix>, asked: string[] = []) => async (target: { address: string }): Promise<OperationMix> => {
  asked.push(target.address)
  return levels[target.address] ?? NOT_RATED
}

interface Named { readonly contract?: typeof TOKEN, readonly power?: typeof SPENDER }

/** The rating of the subjects a Crypto names for a request: the contract it calls, the address it gives power to, or both. */
const rateFully = async (named: Named, scoreOf: (target: { address: string }) => Promise<OperationMix>): Promise<Rating> => await rateSubjects([
  ...(named.contract === undefined ? [] : [{ role: 'contract' as const, id: named.contract.address }]),
  ...(named.power === undefined ? [] : [{ role: 'power' as const, id: named.power.address }])
], async (id) => await scoreOf({ address: id }))
const rate = async (named: Named, scoreOf: (target: { address: string }) => Promise<OperationMix>): Promise<Rating['score']> => (await rateFully(named, scoreOf)).score

describe('the operation score of a request', () => {
  it('is the contract\'s level, with the provider that gave it', async () => {
    await expect(rate({ contract: TOKEN }, scoring({ [TOKEN.address]: rated(3) }))).resolves.toEqual({ level: 3, provider: 'Attila' })
  })

  it('is not rated when nothing names a contract or nobody judged it', async () => {
    await expect(rate({}, scoring({}))).resolves.toBe('not rated')
    await expect(rate({ contract: TOKEN }, scoring({}))).resolves.toBe('not rated')
  })

  it('is the lower of the token\'s and the spender\'s level for an approval', async () => {
    const levels = { [TOKEN.address]: rated(4, 'Attila'), [SPENDER.address]: rated(2, 'Other') }
    await expect(rate({ contract: TOKEN, power: SPENDER }, scoring(levels))).resolves.toEqual({ level: 2, provider: 'Other' })
    const reverse = { [TOKEN.address]: rated(2, 'Attila'), [SPENDER.address]: rated(4, 'Other') }
    await expect(rate({ contract: TOKEN, power: SPENDER }, scoring(reverse))).resolves.toEqual({ level: 2, provider: 'Attila' })
  })

  it('is not rated when the spender has none, whatever the token earned', async () => {
    await expect(rate({ contract: TOKEN, power: SPENDER }, scoring({ [TOKEN.address]: rated(5) }))).resolves.toBe('not rated')
  })

  it('is not rated when the token has none, whatever the spender earned: an unrated contract lends nothing of the spender\'s level', async () => {
    await expect(rate({ contract: TOKEN, power: SPENDER }, scoring({ [SPENDER.address]: rated(4) }))).resolves.toBe('not rated')
    await expect(rate({ contract: TOKEN, power: SPENDER }, scoring({ [TOKEN.address]: rated(4), [SPENDER.address]: rated(4) }))).resolves.toEqual({ level: 4, provider: 'Attila' })
  })

  it('rates a spender alone when the request names no token contract', async () => {
    await expect(rate({ power: SPENDER }, scoring({ [SPENDER.address]: rated(3) }))).resolves.toEqual({ level: 3, provider: 'Attila' })
  })

  it('asks no one about a request that names neither a contract nor a spender, as a token\'s own authorisation reads', async () => {
    const asked: string[] = []
    await expect(rate({}, scoring({ [TOKEN.address]: rated(5) }, asked))).resolves.toBe('not rated')
    expect(asked).toEqual([])
  })

  it('rates an address given power alone by that address, with the provider that rated it', async () => {
    await expect(rate({ power: SPENDER }, scoring({ [SPENDER.address]: rated(2, 'Other') }))).resolves.toEqual({ level: 2, provider: 'Other' })
  })
})

const TRANSFER: ScoreFunction = { selector: '0xa9059cbb', signature: 'transfer(address,uint256)', params: ['to', 'amount'], does: 'Send {amount} to {to}', movesValue: true, grantsPower: false }

describe('the operation score of a request, with what the providers say of the call', () => {
  it('gives the score of the request', async () => {
    const mix = rated(3)
    expect((await rateFully({ contract: TOKEN }, scoring({ [TOKEN.address]: mix }))).score).toEqual({ level: 3, provider: 'Attila' })
    expect((await rateFully({}, scoring({}))).score).toBe('not rated')
  })

  it('carries the functions the providers explain of the contract a request calls', async () => {
    const functions = [{ by: 'Attila', functions: [TRANSFER] }]
    const rating = await rateFully({ contract: TOKEN }, scoring({ [TOKEN.address]: rated(3, 'Attila', { functions }) }))
    expect(rating.functions).toEqual(functions)
    expect(rating.spender).toBeNull()
  })

  it('carries the functions even where the contract has no level to show', async () => {
    const functions = [{ by: 'Attila', functions: [TRANSFER] }]
    const rating = await rateFully({ contract: TOKEN }, scoring({ [TOKEN.address]: { ...NOT_RATED, functions } }))
    expect(rating.score).toBe('not rated')
    expect(rating.functions).toEqual(functions)
  })

  it('has none of a contract no one judged, and asks no one about a request that names none', async () => {
    const asked: string[] = []
    expect((await rateFully({ contract: TOKEN }, scoring({}, asked))).functions).toEqual([])
    expect((await rateFully({}, scoring({}, asked))).functions).toEqual([])
    expect(asked).toEqual([TOKEN.address])
  })

  it('carries what each provider that was asked said of the contract, whether or not it judged it', async () => {
    const providers = [{ name: 'Attila', first: true, says: { level: 3 } }, { name: 'Kann', first: false, says: 'asking' as const }]
    const rating = await rateFully({ contract: TOKEN }, scoring({ [TOKEN.address]: rated(3, 'Attila', { providers }) }))
    expect(rating.providers).toEqual(providers)
  })

  it('carries the name calls each provider confirms on its row, beside the answer it gave', async () => {
    const CALL = `sha256:${'0a'.repeat(32)}`
    const providers = [{ name: 'Attila', first: true, says: { level: 3 }, nameCalls: [CALL] }, { name: 'Kann', first: false, says: 'no-answer' as const }]
    const rating = await rateFully({ contract: TOKEN }, scoring({ [TOKEN.address]: rated(3, 'Attila', { providers }) }))
    expect(rating.providers).toEqual(providers)
    expect(confirmedBy(CALL, rating.providers)).toEqual({ kind: 'dormant', why: 'some-silent' })
    expect(rating.score).toEqual({ level: 3, provider: 'Attila' })
  })

  it('has no provider for a contract no one was asked about, and none for an approval, whose words are Orivon\'s own', async () => {
    expect((await rateFully({}, scoring({}))).providers).toEqual([])
    const providers = [{ name: 'Attila', first: true, says: { level: 3 } }]
    expect((await rateFully({ contract: TOKEN, power: SPENDER }, scoring({ [TOKEN.address]: rated(3, 'Attila', { providers }), [SPENDER.address]: rated(3, 'Attila', { providers }) }))).providers).toEqual([])
  })

  it('names the spender by what the first provider that judged it calls it, from the same lookup', async () => {
    const asked: string[] = []
    const levels = { [TOKEN.address]: rated(4), [SPENDER.address]: rated(3, 'Attila', { named: { name: 'Orivon ID v1 registrar', by: 'Attila' } }) }
    const rating = await rateFully({ contract: TOKEN, power: SPENDER }, scoring(levels, asked))
    expect(rating.spender).toEqual({ name: 'Orivon ID v1 registrar', by: 'Attila' })
    expect(rating.score).toEqual({ level: 3, provider: 'Attila' })
    expect([...asked].sort()).toEqual([SPENDER.address, TOKEN.address].sort())
  })

  it('names the spender although the token has no score, and carries no functions of an approval', async () => {
    const spender = rated(3, 'Attila', { named: { name: 'A router', by: 'Attila' }, functions: [{ by: 'Attila', functions: [TRANSFER] }] })
    const rating = await rateFully({ contract: TOKEN, power: SPENDER }, scoring({ [SPENDER.address]: spender }))
    expect(rating.score).toBe('not rated')
    expect(rating.spender).toEqual({ name: 'A router', by: 'Attila' })
    expect(rating.functions).toEqual([])
  })

  it('names no spender when no provider judged it', async () => {
    expect((await rateFully({ contract: TOKEN, power: SPENDER }, scoring({ [TOKEN.address]: rated(3) }))).spender).toBeNull()
  })
})

describe('how the lookup by code figured in a rating', () => {
  it('carries the note of the contract a request calls, and none when the address answered every provider', async () => {
    expect((await rateFully({ contract: TOKEN }, scoring({ [TOKEN.address]: rated(3, 'Attila', { code: 'by-code' }) }))).code).toBe('by-code')
    expect((await rateFully({ contract: TOKEN }, scoring({ [TOKEN.address]: { ...NOT_RATED, code: 'not-proven' } }))).code).toBe('not-proven')
    expect('code' in await rateFully({ contract: TOKEN }, scoring({ [TOKEN.address]: rated(3) }))).toBe(false)
  })

  it('carries none for an approval, whose contract and spender are rated by their addresses alone', async () => {
    const levels = { [TOKEN.address]: rated(4, 'Attila', { code: 'by-code' }), [SPENDER.address]: rated(3, 'Attila', { code: 'by-code' }) }
    expect('code' in await rateFully({ contract: TOKEN, power: SPENDER }, scoring(levels))).toBe(false)
  })
})
