// Which installed integrations answer the groups a site holds: the ones whose metered groups the site's panel lists a line for. Over a real
// standards service, as code-grant-facts.test.ts is, with providers added by hand.
import { describe, expect, it, vi } from 'vitest'
import type { CodeGrant } from '../../../broker/grants/code-grant-storage.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { answeringIntegrations } from '../answering-integrations.js'
import { createStandardsService } from '../standards-service.js'
import type { CodeProvider } from '../standard-router.js'

const SITE = 'https://chat.eth'
const DESK = integrationPrincipal(SITE, 'desk') ?? ''
const OTHER = integrationPrincipal(SITE, 'other') ?? ''

const provider = (id: string, name: string, over: Partial<CodeProvider> = {}): CodeProvider => ({ id, name, where: 'a hidden page of chat.eth', codes: ['BTC_NET_0_1'], call: async () => null, ...over })
const row = (code: string, group: string): CodeGrant => ({ principal: SITE, code, group, grantedAt: 1, duration: 'remembered', askedAtInstall: false })

describe('the integrations that answer what a site holds', () => {
  it('names each installed integration that answers a group the site holds, by the name it is installed under, once', () => {
    const service = createStandardsService()
    service.providers.add(provider(DESK, 'Summary desk'))
    service.providers.add(provider(OTHER, 'Other desk'))
    const found = answeringIntegrations(service, () => [row('BTC_NET_0_1', 'read'), row('BTC_NET_0_1', 'broadcast')])
    expect(found(SITE)).toEqual([{ principal: DESK, name: 'Summary desk' }, { principal: OTHER, name: 'Other desk' }])
  })

  it('asks for the grants of the site it is asked about, and for those alone', () => {
    const service = createStandardsService()
    service.providers.add(provider(DESK, 'Summary desk'))
    const granted = vi.fn((_site: string) => [row('BTC_NET_0_1', 'read')])
    answeringIntegrations(service, granted)('https://third.eth')
    expect(granted).toHaveBeenCalledWith('https://third.eth')
  })

  it('leaves out a provider that is not an installed integration', () => {
    const service = createStandardsService()
    service.providers.add(provider('node', 'My node'))
    service.providers.add(provider(DESK, 'Summary desk'))
    expect(answeringIntegrations(service, () => [row('BTC_NET_0_1', 'read')])(SITE).map((found) => found.name)).toEqual(['Summary desk'])
  })

  it('leaves out an integration that does not answer the group the site holds', () => {
    const service = createStandardsService()
    service.providers.add(provider(DESK, 'Summary desk', { groups: { BTC_NET_0_1: ['broadcast'] } }))
    expect(answeringIntegrations(service, () => [row('BTC_NET_0_1', 'read')])(SITE)).toEqual([])
    expect(answeringIntegrations(service, () => [row('BTC_NET_0_1', 'broadcast')])(SITE)).toHaveLength(1)
  })

  it('leaves out a group that is itself metered, which has its own budget, and a code no module defines', () => {
    const service = createStandardsService()
    service.providers.add(provider(DESK, 'Summary desk', { codes: ['LLM_0_1'] }))
    expect(answeringIntegrations(service, () => [row('LLM_0_1', 'respond'), row('NOPE_0_1@nope.eth', 'read'), row('BTC_NET_0_1', 'nope')])(SITE)).toEqual([])
  })

  it('has none for a site that holds nothing', () => {
    const service = createStandardsService()
    service.providers.add(provider(DESK, 'Summary desk'))
    expect(answeringIntegrations(service, () => [])(SITE)).toEqual([])
  })
})
