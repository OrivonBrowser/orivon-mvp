// What the send form calls the answerer of an ending: a resolver the person installed or one Orivon ships, read from the order the consent question reads.
import { describe, expect, it } from 'vitest'
import { createStandardsService } from '../../standards/standards-service.js'
import type { CodeProvider } from '../../standards/standard-router.js'
import { sendAnswererOf } from '../send-answerer.js'

const PAY = 'NAMES_PAY_0_1'
const resolver = (id: string, keys: readonly string[]): CodeProvider => ({ id, name: id, where: 'this computer', codes: [PAY, 'NAMES_0_1'], keys, call: async () => null })
const BUILTIN = 'builtin-ens'
const INSTALLED = 'integration:https://names.example#fixturens'

describe('who answers an ending', () => {
  it('is Orivon\'s own for the resolver it ships and installed for an integration the person installed, whichever the order puts first', () => {
    const service = createStandardsService()
    service.providers.add(resolver(BUILTIN, ['.eth']))
    service.providers.add(resolver(INSTALLED, ['.eth', '.fixturens']))
    const answererOf = sendAnswererOf(() => service)
    expect(answererOf('eth')).toBe('orivon')
    expect(answererOf('fixturens')).toBe('installed')
    service.providers.order(PAY, [INSTALLED, BUILTIN])
    expect(answererOf('eth')).toBe('installed')
  })

  it('reads the order at each call, so a resolver installed a moment ago is the one named', () => {
    const service = createStandardsService()
    service.providers.add(resolver(BUILTIN, ['.eth']))
    const answererOf = sendAnswererOf(() => service)
    expect(answererOf('eth')).toBe('orivon')
    service.providers.add(resolver(INSTALLED, ['.eth']))
    service.providers.order(PAY, [INSTALLED, BUILTIN])
    expect(answererOf('eth')).toBe('installed')
  })

  it('reads an ending in lower case without its dot, and one written in other letters as the router keys it', () => {
    const service = createStandardsService()
    service.providers.add(resolver(INSTALLED, ['.xn--p1ai']))
    const answererOf = sendAnswererOf(() => service)
    expect(answererOf('xn--p1ai')).toBe('installed')
    expect(answererOf('рф')).toBe('installed')
  })

  it('is undefined for an ending nothing serves, and before the standards have started', () => {
    const service = createStandardsService()
    service.providers.add(resolver(BUILTIN, ['.eth']))
    expect(sendAnswererOf(() => service)('nothing')).toBeUndefined()
    expect(sendAnswererOf(() => undefined)('eth')).toBeUndefined()
  })
})
