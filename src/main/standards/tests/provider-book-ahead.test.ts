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
