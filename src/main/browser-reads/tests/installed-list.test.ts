import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { BUILTIN_PROTOCOLS } from '../../../protocols/builtin.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import type { IntegrationsService } from '../../integrations/integrations-service.js'
import { createPackageNames } from '../../integrations/package-names.js'
import type { PackageRecord } from '../../integrations/package-names.js'
import { builtinEnv, seedBuiltins } from '../../integrations/seed-builtins.js'
import { listInstalled } from '../installed-list.js'
import type { PinFacts } from '../installed-list.js'

const PRICES = 'https://prices.example'
const DESK = 'https://desk.example'
const SOLO = 'https://solo.example'
const HASH = 'a1'.repeat(32)

const open = (): IntegrationsService => {
  const service = createIntegrationsService({ userData: mkdtempSync(join(tmpdir(), 'orivon-browser-reads-')), privateSession: false, log: () => {} })
  seedBuiltins(service, builtinEnv(service))
  return service
}

const node = (id: string, codes: readonly string[]): Integration => ({ type: 'network-node', id, name: id.toUpperCase(), codes })
const crypto = (id: string): Integration => ({ type: 'crypto', id, name: id.toUpperCase(), codes: ['XMR_0_1'] })

function install (service: IntegrationsService, declaration: Integration, key: string, origin: string): void {
  const result = service.install({ builtIn: false, origin, declaration, declarationHash: declarationHashOf(declaration), key, installedAt: 2 })
  expect(result.ok).toBe(true)
}

const pins = (held: Record<string, PinFacts>): ((origin: string) => Promise<PinFacts | null>) => async (origin) => held[origin] ?? null

async function listOf (service: IntegrationsService, records: readonly PackageRecord[], held: Record<string, PinFacts> = {}) {
  const names = createPackageNames({ userData: undefined })
  for (const record of records) names.keep(record, () => true)
  return await listInstalled({ entries: service.entries(), names, protocols: BUILTIN_PROTOCOLS, pinOf: pins(held) })
}

const PRICES_RECORD: PackageRecord = { origin: PRICES, name: 'com.example.prices', title: 'Prices' }

describe('the installed list: a built-in package', () => {
  it('is named and counted, owned by the browser, and carries no version, hash or source', async () => {
    const list = await listOf(open(), [])
    const shipped = list.filter((each) => each.builtIn)
    expect(shipped.length).toBeGreaterThan(0)
    for (const each of shipped) {
      expect(Object.keys(each).sort()).toEqual(['builtIn', 'members', 'name', 'package', 'types'])
      expect(each.package).toMatch(/^orivon\./)
      expect(each.members).toBeGreaterThan(0)
      expect(each.types.length).toBeGreaterThan(0)
    }
  })

  it('never asks for a pin', async () => {
    const asked: string[] = []
    const names = createPackageNames({ userData: undefined })
    await listInstalled({ entries: open().entries(), names, protocols: BUILTIN_PROTOCOLS, pinOf: async (origin) => { asked.push(origin); return null } })
    expect(asked).toEqual([])
  })
})

describe('the installed list: a package a site offered', () => {
  it('holds the name the manifest gave it, its types in order, the count of its members, and what its pin says', async () => {
    const service = open()
    install(service, node('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)
    install(service, crypto('xmr'), 'XMR_0_1', PRICES)
    const list = await listOf(service, [PRICES_RECORD], { [PRICES]: { version: '1.4.2', bundleHash: `sha256:${HASH}`, content: { cid: 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi', via: 'ipfs', pointersVerified: true } } })
    expect(list.find((each) => each.package === 'com.example.prices')).toEqual({
      package: 'com.example.prices',
      name: 'Prices',
      version: '1.4.2',
      sha256: HASH,
      types: ['crypto', 'network-node'],
      members: 2,
      source: 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
      builtIn: false
    })
  })

  it('names a Swarm reference as bzz:// whether the pin says the swarm or the bzz record', async () => {
    const service = open()
    install(service, node('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)
    install(service, crypto('xmr'), 'XMR_0_1', DESK)
    const reference = 'b'.repeat(64)
    const list = await listOf(service, [PRICES_RECORD, { origin: DESK, name: 'com.example.desk', title: 'Desk' }], {
      [PRICES]: { version: '1.0.0', bundleHash: `sha256:${HASH}`, content: { cid: reference, via: 'swarm', pointersVerified: true } },
      [DESK]: { version: '1.0.0', bundleHash: `sha256:${HASH}`, content: { cid: reference, via: 'dnslink', record: 'bzz', pointersVerified: false } }
    })
    expect(list.find((each) => each.package === 'com.example.prices')?.source).toBe(`bzz://${reference}`)
    expect(list.find((each) => each.package === 'com.example.desk')?.source).toBe(`bzz://${reference}`)
  })

  it('names the origin as its source when the bundle was not fetched from content, and the version and hash when the pin holds them', async () => {
    const service = open()
    install(service, node('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)
    const list = await listOf(service, [PRICES_RECORD], { [PRICES]: { version: '0.3.0', bundleHash: `sha256:${HASH}` } })
    expect(list.find((each) => each.package === 'com.example.prices')).toMatchObject({ source: PRICES, version: '0.3.0', sha256: HASH, builtIn: false })
  })

  it('names the origin as its source and gives no version or hash when the browser holds no pin for it', async () => {
    const service = open()
    install(service, node('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)
    const found = (await listOf(service, [PRICES_RECORD])).find((each) => each.package === 'com.example.prices')
    expect(found).toEqual({ package: 'com.example.prices', name: 'Prices', types: ['network-node'], members: 1, source: PRICES, builtIn: false })
  })

  it('gives no hash for a bundle hash that is not 64 lower-case hex digits', async () => {
    const service = open()
    install(service, node('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)
    for (const bundleHash of ['sha256:XYZ', `sha256:${HASH.toUpperCase()}`, HASH, `sha256:${HASH}00`]) {
      const found = (await listOf(service, [PRICES_RECORD], { [PRICES]: { version: '1.0.0', bundleHash } })).find((each) => each.package === 'com.example.prices')
      expect(found).not.toHaveProperty('sha256')
      expect(found?.version).toBe('1.0.0')
    }
  })
})

describe('the installed list: a single integration', () => {
  it('is a package of one, named by its origin\'s reversed host when no name was kept', async () => {
    const service = open()
    install(service, crypto('xmr'), 'XMR_0_1', SOLO)
    const found = (await listOf(service, [])).find((each) => each.source === SOLO)
    expect(found).toMatchObject({ package: 'example.solo', types: ['crypto'], members: 1, builtIn: false })
  })
})

describe('the installed list as a whole', () => {
  it('is sorted by package name, built-ins and installed alike', async () => {
    const service = open()
    install(service, node('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)
    install(service, crypto('xmr'), 'XMR_0_1', SOLO)
    const names = (await listOf(service, [PRICES_RECORD])).map((each) => each.package)
    expect(names).toEqual([...names].sort())
    expect(names).toContain('com.example.prices')
    expect(names.some((name) => name.startsWith('orivon.'))).toBe(true)
  })

  it('holds nothing but the fields of an entry, so no grant, setting or order of the person leaks into it', async () => {
    const service = open()
    install(service, node('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)
    const allowed = new Set(['package', 'name', 'version', 'sha256', 'types', 'members', 'source', 'builtIn'])
    const list = await listOf(service, [PRICES_RECORD], { [PRICES]: { version: '1.0.0', bundleHash: `sha256:${HASH}`, content: { cid: 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi', via: 'ipfs', pointersVerified: true } } })
    for (const each of list) for (const key of Object.keys(each)) expect(allowed.has(key)).toBe(true)
  })

  it('reads the pin of an origin once per package and asks for no origin that offers nothing', async () => {
    const service = open()
    install(service, node('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)
    install(service, crypto('xmr'), 'XMR_0_1', PRICES)
    const asked: string[] = []
    const names = createPackageNames({ userData: undefined })
    await listInstalled({ entries: service.entries(), names, protocols: BUILTIN_PROTOCOLS, pinOf: async (origin) => { asked.push(origin); return null } })
    expect(asked).toEqual([PRICES])
  })
})
