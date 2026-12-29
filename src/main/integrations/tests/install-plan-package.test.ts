// The package a plan makes of the site that offers integrations: the name it takes, who may hold it, and what the plan carries for the install to keep.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { buildInstallPlan } from '../install-plan.js'
import type { InstallPlanResult } from '../install-plan.js'
import { createPackageNames } from '../package-names.js'
import { manifestRead, planDeps } from './plan-support.js'
import { ORIGIN, OTHER_ORIGIN, cryptoDeclaration, installed, nodeDeclaration, seeded } from './support.js'

const declarations: readonly Integration[] = [cryptoDeclaration('xmr')]

async function planAt (origin: string, over: Record<string, unknown>, deps: Parameters<typeof planDeps>[1] = {}): Promise<InstallPlanResult> {
  return await buildInstallPlan(planDeps(manifestRead(declarations, origin, over), deps).deps, { hintedUrl: origin })
}

/** The origin holds the name: it is recorded and holds a row. */
function holding (origin: string, name: string): Parameters<typeof planDeps>[1] {
  const packageNames = createPackageNames({ userData: undefined })
  packageNames.keep({ origin, name, title: 'Holder' }, () => true)
  return { packageNames, integrations: { ...planDeps(manifestRead(declarations)).deps.integrations, entries: () => seeded(installed(nodeDeclaration('held', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', origin)) } }
}

const refusalOf = (result: InstallPlanResult): { code: string, words: string } | undefined => result.ok ? undefined : result.refusal

describe('the package of a plan', () => {
  it('is named by the manifest id, titled by its name and carries the package block it served', async () => {
    const result = await planAt(ORIGIN, { id: 'com.example.prices', name: 'Prices', package: { summary: 'Coin prices', homepage: 'https://example.com/prices' } })
    expect(result.ok && result.plan.package).toEqual({ name: 'com.example.prices', record: { origin: ORIGIN, name: 'com.example.prices', title: 'Prices', info: { summary: 'Coin prices', homepage: 'https://example.com/prices' } } })
  })

  it('falls back to the origin\'s reversed host when the id is not a name an origin may take, and to the host as the title when there is no name', async () => {
    const reserved = await planAt(ORIGIN, { id: 'orivon.wallet', name: 'Not the wallet' })
    expect(reserved.ok && reserved.plan.package).toEqual({ name: 'example.site', record: { origin: ORIGIN, name: 'example.site', title: 'Not the wallet' } })
    const bare = await planAt(ORIGIN, {})
    expect(bare.ok && bare.plan.package?.record.title).toBe('site.example')
  })

  it('takes a name under the browser\'s prefix from the one origin the build\'s list pairs it with, and from no other', async () => {
    const packageNames = createPackageNames({ userData: undefined, paired: (name, origin) => name === 'orivon.fixture' && origin === ORIGIN })
    const own = await planAt(ORIGIN, { id: 'orivon.fixture', name: 'Fixture' }, { packageNames })
    expect(own.ok && own.plan.package).toEqual({ name: 'orivon.fixture', record: { origin: ORIGIN, name: 'orivon.fixture', title: 'Fixture' } })
    const other = await planAt(OTHER_ORIGIN, { id: 'orivon.fixture', name: 'Fixture' }, { packageNames })
    expect(other.ok && other.plan.package?.name).toBe('example.other')
    const unlisted = await planAt(ORIGIN, { id: 'orivon.unlisted', name: 'Fixture' }, { packageNames })
    expect(unlisted.ok && unlisted.plan.package?.name).toBe('example.site')
  })

  it('passes for the paired origin that holds the name, which is how a packet updates', async () => {
    const packageNames = createPackageNames({ userData: undefined, paired: (name, origin) => name === 'orivon.fixture' && origin === ORIGIN })
    packageNames.keep({ origin: ORIGIN, name: 'orivon.fixture', title: 'Fixture' }, () => true)
    const integrations = { ...planDeps(manifestRead(declarations)).deps.integrations, entries: () => seeded(installed(nodeDeclaration('held', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', ORIGIN)) }
    const again = await planAt(ORIGIN, { id: 'orivon.fixture', name: 'Fixture' }, { packageNames, integrations })
    expect(again.ok && again.plan.package?.name).toBe('orivon.fixture')
  })

  it('is refused for a name another origin that holds integrations has, in words that name that origin', async () => {
    const refused = refusalOf(await planAt(ORIGIN, { id: 'com.example.prices', name: 'Prices' }, holding(OTHER_ORIGIN, 'com.example.prices')))
    expect(refused?.code).toBe('package-name-held')
    expect(refused?.words).toContain(OTHER_ORIGIN)
    expect(refused?.words).toContain('com.example.prices')
  })

  it('is refused for the name a site with rows and no record has by its host', async () => {
    const legacy = { integrations: { ...planDeps(manifestRead(declarations)).deps.integrations, entries: () => seeded(installed(nodeDeclaration('held', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', OTHER_ORIGIN)) } }
    expect(refusalOf(await planAt(ORIGIN, { id: 'example.other', name: 'Other' }, legacy))?.code).toBe('package-name-held')
  })

  it('passes for the origin that holds the name, which is how it updates', async () => {
    expect((await planAt(ORIGIN, { id: 'com.example.prices', name: 'Prices' }, holding(ORIGIN, 'com.example.prices'))).ok).toBe(true)
  })

  it('passes for a name the holder gave up by holding nothing now', async () => {
    const packageNames = createPackageNames({ userData: undefined })
    packageNames.keep({ origin: OTHER_ORIGIN, name: 'com.example.prices', title: 'Gone' }, () => true)
    expect((await planAt(ORIGIN, { id: 'com.example.prices', name: 'Prices' }, { packageNames })).ok).toBe(true)
  })

  it('is refused for an origin whose address gives no name to a package', async () => {
    const refused = refusalOf(await planAt('https://my_host.example', { id: 'Not A Name', name: 'Underscored' }))
    expect(refused?.code).toBe('no-package-name')
    expect(refused?.words).toContain('https://my_host.example')
  })

  it('is left out for a site whose address cannot name a publisher, whose items are refused for it already', async () => {
    const result = await planAt('not an origin', {})
    expect(result.ok && result.plan.package).toBeUndefined()
    expect(result.ok && result.plan.items.flatMap((item) => item.refusals.map((refusal) => refusal.code))).toEqual(['unsafe-origin'])
  })

  it('is refused while the file of names cannot be used, whatever the name', async () => {
    const packageNames = { ...createPackageNames({ userData: undefined }), usable: () => false }
    const refused = refusalOf(await planAt(ORIGIN, { id: 'com.example.prices', name: 'Prices' }, { packageNames }))
    expect(refused?.code).toBe('package-names-unreadable')
  })
})
