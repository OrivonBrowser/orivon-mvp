import { describe, expect, it } from 'vitest'
import type { WebContents } from 'electron'
import type { Integration } from '../../../contracts/index.js'
import { claimedSchemes } from '../../../integrations/claimed-schemes.js'
import { recordTypeDefinition } from '../../../standards/record-types/index.js'
import { integrationsDomain } from '../integrations-domain.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { PageList } from '../page-rows.js'
import { installed, profile } from './support.js'

const caller = { page: 'settings' as const, contents: {} as WebContents }
const quiet = (): void => {}
const protocol = (id: string, schemes: readonly string[], identity?: string): Integration => ({ type: 'protocol', id, name: id.toUpperCase(), schemes, ...(identity === undefined ? {} : { identity }) }) as Integration

function over (revoked: (id: string) => boolean = () => false) {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: quiet })
  service.seedBuiltIns([])
  for (const [id, scheme, identity] of [['one', 'anet', 'ipfs'], ['two', 'bnet', 'ipfs'], ['three', 'cnet', 'ipfs'], ['lone', 'lnet', 'swarm']] as const) {
    expect(service.install(installed(protocol(id, [scheme], identity), scheme)).ok).toBe(true)
  }
  const domain = integrationsDomain({ service, modules: [], remove: async () => ({ ok: false, reason: 'unknown' }), revocationOf: (row) => revoked(row.id) ? 'withdrawn' : undefined })
  const ask = async (command: unknown): Promise<unknown> => await domain.handle(command, caller)
  const order = (): string[] => claimedSchemes(service.entries(), () => undefined).map((claim) => claim.scheme)
  return { service, ask, order }
}

describe('the integrations domain: the order of the schemes that share an identity', () => {
  it('lists, in the person\'s order, the schemes served now that share an identity, and no scheme that stands alone', async () => {
    const { ask } = over()
    const list = await ask({ type: 'list' }) as PageList
    expect(list.schemeOrder?.map((group) => [group.identity, group.claims.map((claim) => claim.key)])).toEqual([['ipfs', ['anet', 'bnet', 'cnet']]])
    // The group carries the name its record type has, so the page titles it by that and not by the identity's id.
    expect(list.schemeOrder?.map((group) => group.name)).toEqual([recordTypeDefinition('ipfs')?.name])
    expect(list.schemeOrder?.[0]?.name).toBeTruthy()
  })

  it('lists nothing when no two served schemes share an identity, and leaves out a scheme that is revoked', async () => {
    const { ask } = over((id) => id.endsWith('#two') || id.endsWith('#three'))
    expect(((await ask({ type: 'list' })) as PageList).schemeOrder).toBeUndefined()
  })

  it('moves a scheme to a place among the ones the page shows, and the registry\'s order follows', async () => {
    const { ask, order } = over()
    const rows = ((await ask({ type: 'list' })) as PageList).rows
    const three = rows.find((row) => row.key === 'cnet')
    expect(await ask({ type: 'moveClaim', id: three?.id, key: 'cnet', toIndex: 0 })).toEqual({ ok: true })
    expect(order()).toEqual(['cnet', 'anet', 'bnet', 'lnet'])
    const list = await ask({ type: 'list' }) as PageList
    expect(list.schemeOrder?.[0]?.claims.map((claim) => claim.key)).toEqual(['cnet', 'anet', 'bnet'])
    expect(await ask({ type: 'moveClaim', id: three?.id, key: 'cnet', toIndex: 2 })).toEqual({ ok: true })
    expect(order()).toEqual(['anet', 'bnet', 'cnet', 'lnet'])
  })

  it('refuses a place that is no place, a scheme that is not served or has no identity, and a request that is no text', async () => {
    const { ask, order, service } = over()
    const id = (key: string): string => service.entries().find((row) => row.key === key)?.id ?? ''
    expect(await ask({ type: 'moveClaim', id: id('anet'), key: 'anet', toIndex: -1 })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await ask({ type: 'moveClaim', id: id('anet'), key: 'anet', toIndex: 1.5 })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await ask({ type: 'moveClaim', id: 7, key: 'anet', toIndex: 0 })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await ask({ type: 'moveClaim', id: 'nobody', key: 'anet', toIndex: 0 })).toEqual({ ok: false, reason: 'unknown-entry' })
    // A scheme standing alone in its identity has no order to move in.
    expect(await ask({ type: 'moveClaim', id: id('lnet'), key: 'lnet', toIndex: 0 })).toEqual({ ok: true })
    expect(order()).toEqual(['anet', 'bnet', 'cnet', 'lnet'])
  })
})
