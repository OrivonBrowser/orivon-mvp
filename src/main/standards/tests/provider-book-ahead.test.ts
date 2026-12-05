import { describe, expect, it } from 'vitest'
import type { CodeProvider } from '../standard-router.js'
import { createStandardsService } from '../standards-service.js'

const CODE = 'ETH_NET_0_1'
const provider = (id: string): CodeProvider => ({ id, name: id, where: 'this computer', codes: [CODE], call: async () => id === 'stand-in' ? 7 : 8 })

describe('the providers a test build puts ahead of every row', () => {
  it('are asked first by the router and are in no table anyone else reads', () => {
    const service = createStandardsService({ now: Date.now })
    service.providers.add(provider('row'))
    service.providers.add(provider('stand-in'), { ahead: true })
    expect(service.providers.aheadFor(CODE).map((entry) => entry.id)).toEqual(['stand-in'])
    expect(service.providers.providersFor(CODE).map((entry) => entry.id)).toEqual(['row'])
    expect(service.providers.held(CODE).map((entry) => entry.id)).toEqual(['row'])
    expect(service.providers.coreFor(CODE)).toEqual([])
  })

  it('answer the codes they list and no other, and a call that no row answers is still answered by them', async () => {
    const service = createStandardsService({ now: Date.now })
    service.providers.add(provider('stand-in'), { ahead: true })
    expect(service.providers.aheadFor('BTC_NET_0_1')).toEqual([])
    await expect(service.router.callInternal('internal:wallet', CODE, 'blockNumber', [], {})).resolves.toBe(7)
  })

  it('keep one id for the whole book, and are removed as any provider is', () => {
    const service = createStandardsService({ now: Date.now })
    service.providers.add(provider('stand-in'), { ahead: true })
    expect(() => { service.providers.add(provider('stand-in')) }).toThrow('already')
    expect(service.providers.remove('stand-in')).toBe(true)
    expect(service.providers.aheadFor(CODE)).toEqual([])
  })
})

describe('whether anything answers a code, as the router asks it', () => {
  const SITE = 'https://site.example'
  const BROWSER = 'internal:wallet'

  it('counts a stand-in with no row, for a page and for the browser alike, and the call is answered', async () => {
    const service = createStandardsService({ now: Date.now })
    expect(service.useRouter.hasProvider(CODE, SITE)).toBe(false)
    expect(service.router.hasProvider(CODE, BROWSER)).toBe(false)
    service.providers.add(provider('stand-in'), { ahead: true })
    expect(service.useRouter.hasProvider(CODE, SITE)).toBe(true)
    expect(service.router.hasProvider(CODE, BROWSER)).toBe(true)
    await expect(service.router.callInternal(BROWSER, CODE, 'blockNumber', [], {})).resolves.toBe(7)
  })

  it('counts a stand-in for the codes it lists and no other', () => {
    const service = createStandardsService({ now: Date.now })
    service.providers.add(provider('stand-in'), { ahead: true })
    expect(service.useRouter.hasProvider('BTC_NET_0_1', SITE)).toBe(false)
  })

  it('answers as it did when there is no stand-in: the rows alone decide', () => {
    const service = createStandardsService({ now: Date.now })
    expect(service.useRouter.hasProvider(CODE, SITE)).toBe(false)
    service.providers.add(provider('row'))
    expect(service.useRouter.hasProvider(CODE, SITE)).toBe(true)
    expect(service.providers.remove('row')).toBe(true)
    expect(service.useRouter.hasProvider(CODE, SITE)).toBe(false)
  })
})
