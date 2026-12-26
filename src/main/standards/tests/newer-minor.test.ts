// A newer minor of a maker's standard added beside an older one changes nothing for a code already served: the meaning a grant was given under, and who answers it.
import { describe, expect, it } from 'vitest'
import type { StandardModule } from '../../../standards/module-format.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { createLiveRegistry } from '../live-registry.js'
import { createStandardsService } from '../standards-service.js'
import type { CodeProvider } from '../standard-router.js'

const BISQ = { official: false, host: 'https://bisq.eth' } as const
const coded = (code: string): StandardModule => ({ ...moduleJson(), code }) as StandardModule
const provider = (id: string, code: string, asked: string[]): CodeProvider => ({ id, name: id, where: 'here', codes: [code], call: async (as) => { asked.push(`${id} ${as}`) } })

describe('a newer minor beside an older one', () => {
  it('leaves the older code meaning what its own module says, and its providers answering', async () => {
    const service = createStandardsService({ registry: createLiveRegistry() })
    const asked: string[] = []
    expect(service.registry.install(coded('TRADE_1_0@bisq.eth'), BISQ)).toMatchObject({ ok: true })
    service.providers.add(provider('old', 'TRADE_1_0@bisq.eth', asked))
    expect(service.registry.install(coded('TRADE_1_1@bisq.eth'), BISQ).ok).toBe(true)
    service.providers.add(provider('new', 'TRADE_1_1@bisq.eth', asked))

    expect(service.registry.view.lookup('TRADE_1_0@bisq.eth')?.code).toBe('TRADE_1_0@bisq.eth')
    const listed = service.providers.providersFor('TRADE_1_0@bisq.eth')
    expect(listed.map((each) => [each.id, each.codes])).toEqual([['old', ['TRADE_1_0@bisq.eth']], ['new', ['TRADE_1_0@bisq.eth']]])
    for (const each of listed) await each.call('TRADE_1_0@bisq.eth', 'read', [], undefined as never)
    expect(asked).toEqual(['old TRADE_1_0@bisq.eth', 'new TRADE_1_1@bisq.eth'])
    expect(service.providers.providersFor('TRADE_1_1@bisq.eth').map((each) => each.id)).toEqual(['new'])
  })
})
