import { describe, expect, it } from 'vitest'
import { fail } from '../../../broker/errors.js'
import type { CodeProvider } from '../standard-router.js'
import { createStandardsService } from '../standards-service.js'

const CODE = 'ETH_NET_0_1'
const SITE = 'https://site.example'
const BROWSER = 'internal:wallet'

/** A provider of CODE that answers `answer` to every call, or fails `unavailable` when `answer` is undefined, and writes its id in `asked` each time it is asked. */
function provider (id: string, answer: number | undefined, asked: string[]): CodeProvider {
  return {
    id,
    name: id,
    where: 'this computer',
    codes: [CODE],
    call: async () => {
      asked.push(id)
      if (answer === undefined) throw fail('unavailable', 'no provider can answer this call now')
      return answer
    }
  }
}

const blockNumber = async (service: ReturnType<typeof createStandardsService>): Promise<unknown> => await service.router.callInternal(BROWSER, CODE, 'blockNumber', [], {})

describe('the provider a test build stands in for another provider', () => {
  it('is held apart: it is in no table anyone else reads, and names the provider whose turn it takes', () => {
    const service = createStandardsService({ now: Date.now })
    service.providers.add(provider('row', 8, []))
    service.providers.add(provider('stand-in', 7, []), { inPlaceOf: 'row' })
    expect(service.providers.standInsFor(CODE).map((entry) => [entry.provider.id, entry.inPlaceOf])).toEqual([['stand-in', 'row']])
    expect(service.providers.providersFor(CODE).map((entry) => entry.id)).toEqual(['row'])
    expect(service.providers.held(CODE).map((entry) => entry.id)).toEqual(['row'])
    expect(service.providers.coreFor(CODE)).toEqual([])
  })

  it('is asked at the turn of its row: what the person put above the row answers first, and moving the row moves it', async () => {
    const asked: string[] = []
    const service = createStandardsService({ now: Date.now })
    service.providers.add(provider('above', 1, asked))
    service.providers.add(provider('row', 8, asked))
    service.providers.add(provider('below', 2, asked))
    service.providers.add(provider('stand-in', 7, asked), { inPlaceOf: 'row' })
    await expect(blockNumber(service)).resolves.toBe(1)
    expect(asked).toEqual(['above'])

    asked.length = 0
    service.providers.order(CODE, ['row', 'above', 'below'])
    await expect(blockNumber(service)).resolves.toBe(7)
    expect(asked).toEqual(['stand-in'])
  })

  it('answers before what the person put below its row, and the row stays behind it for a call it cannot answer', async () => {
    const asked: string[] = []
    const service = createStandardsService({ now: Date.now })
    service.providers.add(provider('row', 8, asked))
    service.providers.add(provider('below', 2, asked))
    service.providers.add(provider('stand-in', undefined, asked), { inPlaceOf: 'row' })
    await expect(blockNumber(service)).resolves.toBe(8)
    expect(asked).toEqual(['stand-in', 'row'])
  })

  it('is never asked once its row is off or gone, as an ordinary build asks no row that is off', async () => {
    const asked: string[] = []
    const service = createStandardsService({ now: Date.now })
    service.providers.add(provider('other', 2, asked))
    service.providers.add(provider('stand-in', 7, asked), { inPlaceOf: 'row' })
    await expect(blockNumber(service)).resolves.toBe(2)
    expect(asked).toEqual(['other'])
    expect(service.useRouter.hasProvider(CODE, SITE)).toBe(true)
  })

  it('answers a code no row answers, since there is no order to keep, and only the codes it lists', async () => {
    const service = createStandardsService({ now: Date.now })
    service.providers.add(provider('stand-in', 7, []), { inPlaceOf: 'row' })
    expect(service.providers.standInsFor('BTC_NET_0_1')).toEqual([])
    await expect(blockNumber(service)).resolves.toBe(7)
  })

  it('may name its row by a choice among the rows the person\'s order holds, and is unasked when none is chosen', async () => {
    const asked: string[] = []
    const service = createStandardsService({ now: Date.now })
    service.providers.add(provider('first', 1, asked))
    service.providers.add(provider('last', 2, asked))
    service.providers.add(provider('chosen', 7, asked), { inPlaceOf: (rows) => rows.findLast((row) => row.id === 'last') })
    service.providers.add(provider('unchosen', 9, asked), { inPlaceOf: () => undefined })
    expect(service.providers.walkFor(CODE).map((entry) => entry.id)).toEqual(['first', 'chosen', 'last'])
    await expect(blockNumber(service)).resolves.toBe(1)
    service.providers.order(CODE, ['last', 'first'])
    expect(service.providers.walkFor(CODE).map((entry) => entry.id)).toEqual(['chosen', 'last', 'first'])
  })

  it('keeps one id for the whole book, and is removed as any provider is', () => {
    const service = createStandardsService({ now: Date.now })
    service.providers.add(provider('stand-in', 7, []), { inPlaceOf: 'row' })
    expect(() => { service.providers.add(provider('stand-in', 8, [])) }).toThrow('already')
    expect(service.providers.remove('stand-in')).toBe(true)
    expect(service.providers.standInsFor(CODE)).toEqual([])
  })
})

describe('whether anything answers a code, as the router asks it', () => {
  it('counts a stand-in where the router would ask it, for a page and for the browser alike, and the call is answered', async () => {
    const service = createStandardsService({ now: Date.now })
    expect(service.useRouter.hasProvider(CODE, SITE)).toBe(false)
    expect(service.router.hasProvider(CODE, BROWSER)).toBe(false)
    service.providers.add(provider('stand-in', 7, []), { inPlaceOf: 'row' })
    expect(service.useRouter.hasProvider(CODE, SITE)).toBe(true)
    expect(service.router.hasProvider(CODE, BROWSER)).toBe(true)
    await expect(blockNumber(service)).resolves.toBe(7)
  })

  it('is as it was when there is no stand-in: the rows alone decide', () => {
    const service = createStandardsService({ now: Date.now })
    expect(service.providers.standInsFor(CODE)).toEqual([])
    expect(service.useRouter.hasProvider(CODE, SITE)).toBe(false)
    service.providers.add(provider('row', 8, []))
    expect(service.useRouter.hasProvider(CODE, SITE)).toBe(true)
    expect(service.providers.remove('row')).toBe(true)
    expect(service.useRouter.hasProvider(CODE, SITE)).toBe(false)
  })
})
