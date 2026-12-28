import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { setState } from '../../../integrations/registry-edit.js'
import { topLevel } from '../../../standards/call-context.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import type { IntegrationsService } from '../../integrations/integrations-service.js'
import { ORIGIN, builtIn, installed, nodeDeclaration, profile } from '../../integrations/tests/support.js'
import { createRegistryProviders } from '../registry-providers.js'
import type { RegistryProvidersOptions } from '../registry-providers.js'
import type { CodeProvider } from '../standard-router.js'
import { createStandardsService } from '../standards-service.js'
import type { StandardsService } from '../standards-service.js'

const never = new AbortController().signal
const SITE = 'https://bisq.eth'
const OTHER = 'https://other.eth'
const READ = 'ETH_NET_0_1_READONLY'
const NET = 'ETH_NET_0_1'
const PRICE = 'BTC_PRICE_0_1'
const OWN = integrationPrincipal(SITE, 'price') ?? ''
const SIBLING = integrationPrincipal(SITE, 'sibling') ?? ''
const SITE_ANSWER = { price: '1.00', at: 1, sources: 1 }

const siteCopy = (code: string): CodeProvider => ({ id: OWN, name: 'Site price', where: 'a hidden page', codes: [code], call: async () => SITE_ANSWER })
const helios: CodeProvider = { id: 'helios', name: 'helios', where: 'this computer', codes: [NET], call: async () => 100 }

interface Setup {
  readonly service: IntegrationsService
  readonly standards: StandardsService
  /** Every caller the scoped door was asked for, with the code. */
  readonly asked: Array<readonly [string, Principal | undefined]>
}

/** The browser's own node answering the Ethereum read code, and a site's copy offered for the site and for the integration it runs. */
function setup (extra: Partial<RegistryProvidersOptions> = {}): Setup {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  service.seedBuiltIns([builtIn('helios', 'network-node', READ, { provides: [READ] })])
  const standards = createStandardsService({ now: Date.now })
  const asked: Array<readonly [string, Principal | undefined]> = []
  const table = createRegistryProviders({
    integrations: service,
    held: (code) => standards.providers.held(code),
    coreFor: (code) => standards.providers.coreFor(code),
    scoped: (code, caller, wide) => {
      asked.push([code, caller])
      if (caller !== SITE && caller !== OWN) return []
      if (code !== PRICE && code !== NET) return []
      return wide(undefined) ? [] : [siteCopy(code)]
    },
    ...extra
  })
  standards.providers.govern(table)
  standards.providers.add(helios)
  table.bind('builtin:helios', 'helios')
  return { service, standards, asked }
}

const ask = async (standards: StandardsService, caller: string, call: { code: string, fn: string, args: unknown[] } = { code: PRICE, fn: 'price', args: ['USD'] }): Promise<unknown> =>
  await standards.useRouter.call({ ...topLevel(caller, Date.now(), 10_000), ...call }, never)
const failure = async (standards: StandardsService, caller: string): Promise<Error> => await ask(standards, caller).then(() => new Error('answered'), (error: Error) => error)

describe('a provider scoped to a caller', () => {
  it('is listed for the caller in its scope, and answers that caller\'s call', async () => {
    const { standards } = setup()
    expect(standards.useRouter.hasProvider(PRICE, SITE)).toBe(true)
    expect(standards.providers.providersFor(PRICE, SITE).map((entry) => entry.id)).toEqual([OWN])
    await expect(ask(standards, SITE)).resolves.toEqual(SITE_ANSWER)
  })

  it('is given to no other caller, which is refused as if nobody had a provider', async () => {
    const { standards } = setup()
    expect(standards.useRouter.hasProvider(PRICE, OTHER)).toBe(false)
    expect(standards.providers.providersFor(PRICE, OTHER)).toEqual([])
    const bare = createStandardsService({ now: Date.now })
    const refused = await failure(standards, OTHER)
    expect(refused).toMatchObject({ code: 'unavailable' })
    // What the caller is told is what a browser with no such entry at all tells it.
    expect(refused).toMatchObject({ code: (await failure(bare, OTHER) as { code?: string }).code, message: (await failure(bare, OTHER)).message })
  })

  it('is given to no one without a caller, and not to the browser\'s own calls', async () => {
    const { standards, asked } = setup()
    expect(standards.providers.providersFor(PRICE)).toEqual([])
    expect(standards.router.hasProvider(PRICE, 'internal:browser')).toBe(false)
    await expect(standards.router.callInternal('internal:browser', PRICE, 'price', ['USD'], {})).rejects.toMatchObject({ code: 'unavailable' })
    expect(asked.every(([, caller]) => caller === undefined || caller === 'internal:browser')).toBe(true)
  })

  it('answers the integration the site runs for itself, and not another integration of the site', async () => {
    const { standards } = setup()
    expect(standards.useRouter.hasProvider(PRICE, OWN)).toBe(true)
    expect(standards.useRouter.hasProvider(PRICE, SIBLING)).toBe(false)
    await expect(failure(standards, SIBLING)).resolves.toMatchObject({ code: 'unavailable' })
  })

  it('is left out for a code the browser answers, so the browser\'s provider is the only one', async () => {
    const { standards } = setup()
    expect(standards.useRouter.hasProvider(NET, SITE)).toBe(true)
    expect(standards.providers.providersFor(NET, SITE).map((entry) => entry.id)).toEqual(['helios'])
    await expect(ask(standards, SITE, { code: READ, fn: 'blockNumber', args: [] })).resolves.toBe(100)
  })

  it('is left out for a code whose only browser row is passed over for failing, so a failing provider never hands its code to the site\'s copy', () => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    expect(service.install(installed(nodeDeclaration('mine', [READ]), READ)).ok).toBe(true)
    const principal = service.entries().find((entry) => entry.id === `${ORIGIN}#mine`)?.principal
    const standards = createStandardsService({ now: Date.now })
    const table = createRegistryProviders({
      integrations: service,
      held: (code) => standards.providers.held(code),
      coreFor: (code) => standards.providers.coreFor(code),
      skip: (each) => each === principal,
      scoped: (code, caller, wide) => caller === SITE && !wide(undefined) ? [siteCopy(code)] : []
    })
    standards.providers.govern(table)
    standards.providers.add({ ...helios, id: 'mine-adapter' })
    table.bind(`${ORIGIN}#mine`, 'mine-adapter')
    expect(standards.providers.providersFor(NET, SITE)).toEqual([])
    expect(standards.useRouter.hasProvider(NET, SITE)).toBe(false)
  })

  it('is offered for a code whose only browser row is off, as the browser then has no provider for it', () => {
    const { service, standards } = setup()
    service.change((entries) => setState(entries, { id: 'builtin:helios', key: READ }, 'off'))
    expect(standards.providers.providersFor(NET, SITE).map((entry) => entry.id)).toEqual([OWN])
  })

  it('is told, through `wide`, the keys the browser answers, ignoring case, and none for a code it does not answer', () => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    service.seedBuiltIns([builtIn('resolver', 'name-resolution', 'eth', { provides: ['NAMES_0_1'] })])
    const standards = createStandardsService({ now: Date.now })
    const seen: Array<readonly [string | undefined, boolean]> = []
    standards.providers.govern(createRegistryProviders({
      integrations: service,
      held: (code) => standards.providers.held(code),
      coreFor: (code) => standards.providers.coreFor(code),
      scoped: (_code, _caller, wide) => {
        seen.push(['ETH', wide('ETH')], ['eth', wide('eth')], ['crypto', wide('crypto')])
        return []
      }
    }))
    standards.providers.providersFor('NAMES_0_1', SITE)
    expect(seen).toEqual([['ETH', true], ['eth', true], ['crypto', false]])
  })
})
