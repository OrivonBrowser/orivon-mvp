import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BuiltinEnvironment, BuiltinVerifier } from '../builtin-providers/environment.js'
import type { CodeProvider } from '../standard-router.js'
import { createStandardsService } from '../standards-service.js'

const BROWSER = 'internal:wallet'
const HELD_BY = `0x${'a1'.repeat(20)}`
const FIXTURES = {
  'held.eth': { 'content.https': 'https://example.org/held', owner: `0x${'A1'.repeat(20)}` },
  'shop.og': { 'content.https': 'https://example.net/shop' }
}
const environment: BuiltinEnvironment = { now: Date.now, partiesOf: () => ({ caller: BROWSER, internal: true }), routedApp: () => false }
const FROM_FIXTURE = { ownerDefault: null, records: [{ type: 'https', value: 'https://example.org/held' }], provenance: { by: 'fixture', proven: false } }

/** The host's reply for a name's records: the fixture's. */
const verifier = { verifierNameRecords: async () => ({ ok: true, ownerDefault: null, records: [{ type: 'https', value: 'https://example.org/held' }], provenance: { by: 'fixture', proven: false } }) } as unknown as Pick<BuiltinVerifier, 'verifierNameRecords'>

/** A name resolver row for `key`: answers a name's records with its own id, or `unavailable` when it has none to give; each call is written in `asked`. */
function row (id: string, key: string, asked: string[], answering = true): CodeProvider {
  return {
    id,
    name: id,
    where: 'this computer',
    keys: [key],
    codes: ['NAMES_0_1', 'NAMES_OWNER_0_1'],
    call: async (_code, fn) => {
      asked.push(id)
      if (!answering) throw Object.assign(new Error('unavailable'), { code: 'unavailable' })
      return fn === 'owner' ? { owner: null, provenance: { by: id, proven: false } } : { ownerDefault: null, records: [], provenance: { by: id, proven: false } }
    }
  }
}

/** The stand-ins a suite that maps FIXTURES gets in a test build, put in a service the way the standards put them. */
async function standIns (service: ReturnType<typeof createStandardsService>, map: unknown = FIXTURES): Promise<void> {
  vi.stubGlobal('__ORIVON_DEV_GRANT_ENABLED__', true)
  process.env['ORIVON_TEST_ETH_FIXTURES'] = JSON.stringify(map)
  vi.resetModules()
  const { fixtureNamesProviders } = await import('../fixture-names.js')
  for (const { provider, inPlaceOf } of fixtureNamesProviders(verifier, environment)) {
    const tracked: CodeProvider = { ...provider, call: async (...call) => { serving.push(provider.id); return await provider.call(...call) } }
    service.providers.add(tracked, { inPlaceOf })
  }
}
/** The stand-ins that were asked, in order. */
const serving: string[] = []
const resolve = async (service: ReturnType<typeof createStandardsService>, name: string): Promise<unknown> => await service.router.callInternal(BROWSER, 'NAMES_0_1', 'resolve', [name], {})

afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env['ORIVON_TEST_ETH_FIXTURES']
  serving.length = 0
})

describe('the names a test build\'s suite maps answer in place of a row, at that row\'s turn', () => {
  it('lets a resolver row the person put above the last row of the namespace answer first, and is not asked then', async () => {
    const asked: string[] = []
    const service = createStandardsService({ now: Date.now })
    service.providers.add(row('ens', '.eth', asked))
    service.providers.add(row('above', '.eth', asked))
    service.providers.order('NAMES_0_1', ['above', 'ens'])
    await standIns(service)
    await expect(resolve(service, 'held.eth')).resolves.toMatchObject({ provenance: { by: 'above' } })
    expect(asked).toEqual(['above'])
    expect(serving).toEqual([])
  })

  it('answers when the last row of its namespace has its turn, so the rows above it that cannot answer are asked and the last row is not', async () => {
    const asked: string[] = []
    const service = createStandardsService({ now: Date.now })
    service.providers.add(row('first', '.eth', asked, false))
    service.providers.add(row('last', '.eth', asked))
    await standIns(service)
    await expect(resolve(service, 'held.eth')).resolves.toEqual(FROM_FIXTURE)
    expect(asked).toEqual(['first'])
    expect(serving).toEqual(['orivon-dev-fixture-names.eth'])
  })

  it('takes the turn of the rows of the name\'s own namespace, whatever rows another namespace has', async () => {
    const asked: string[] = []
    const service = createStandardsService({ now: Date.now })
    service.providers.add(row('ens', '.eth', asked))
    service.providers.add(row('og-first', '.og', asked, false))
    service.providers.add(row('og', '.og', asked))
    await standIns(service)
    await expect(resolve(service, 'shop.og')).resolves.toEqual(FROM_FIXTURE)
    expect(asked).toEqual(['og-first'])
    await expect(resolve(service, 'held.eth')).resolves.toEqual(FROM_FIXTURE)
    expect(asked).toEqual(['og-first'])
  })

  it('passes on a name the map lacks, so the rows answer it as the person ordered them', async () => {
    const asked: string[] = []
    const service = createStandardsService({ now: Date.now })
    service.providers.add(row('ens', '.eth', asked))
    await standIns(service)
    await expect(resolve(service, 'other.eth')).resolves.toMatchObject({ provenance: { by: 'ens' } })
    expect(serving).toEqual(['orivon-dev-fixture-names.eth'])
    expect(asked).toEqual(['ens'])
  })

  it('stands for nothing once the row it stands in for is off or gone, while the code has other rows', async () => {
    const asked: string[] = []
    const service = createStandardsService({ now: Date.now })
    service.providers.add(row('ens', '.eth', asked))
    await standIns(service)
    await expect(resolve(service, 'shop.og')).rejects.toMatchObject({ code: 'unavailable' })
    expect(asked).toEqual([])
    expect(serving).toEqual([])
  })

  it('answers alone for a code with no row at all, as the stand-in for a node does', async () => {
    const service = createStandardsService({ now: Date.now })
    await standIns(service)
    await expect(resolve(service, 'shop.og')).resolves.toEqual(FROM_FIXTURE)
    expect(service.useRouter.hasProvider('NAMES_0_1', 'https://site.example')).toBe(true)
  })

  it('answers the owner of a name asked in capitals, the account as the module declares it (lower case), with no name of its own in the answer', async () => {
    const service = createStandardsService({ now: Date.now })
    service.providers.add(row('ens', '.eth', []))
    await standIns(service)
    const answer = await service.router.callInternal(BROWSER, 'NAMES_OWNER_0_1', 'owner', ['HELD.ETH'], {})
    expect(answer).toEqual({ owner: HELD_BY, provenance: { by: 'fixture', proven: true } })
  })

  it('is none in an ordinary build, whatever the suite maps', async () => {
    const service = createStandardsService({ now: Date.now })
    process.env['ORIVON_TEST_ETH_FIXTURES'] = JSON.stringify(FIXTURES)
    vi.resetModules()
    const { fixtureNamesProviders } = await import('../fixture-names.js')
    expect(fixtureNamesProviders(verifier, environment)).toEqual([])
    expect(service.providers.standInsFor('NAMES_0_1')).toEqual([])
  })
})
