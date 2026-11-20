// The count the Standards list puts under a standard that is off: the sites and integrations that still hold a grant of one of its codes, and only for a
// standard the person switched off. Read through the domain's `list`, as the page reads it, so a switch the person moved is the one counted.
import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { setState } from '../../../integrations/registry-edit.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { standardId } from '../builtins/standards.js'
import { integrationsDomain } from '../integrations-domain.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import type { PageList } from '../page-rows.js'
import { holdersFactsOf, holdersOf, withStandardHolders } from '../standard-holders.js'
import type { HolderCodes, HoldersFacts } from '../standard-holders.js'
import { seedBuiltins } from '../seed-builtins.js'
import { profile } from './support.js'

const caller = { page: 'settings' as const, contents: {} as WebContents }
const READ = 'ETH_NET_0_1'
const IPFS = 'IPFS_0_1'

/** The module a code belongs to: the code without a profile, as the registry's lookup answers it. */
const moduleOf = (code: string): string | undefined => code.startsWith('ETH_NET_0_1') ? READ : code.startsWith('IPFS_0_1') ? IPFS : undefined

const site = (...codes: string[]): HolderCodes => ({ kind: 'site', codes })
const integration = (...codes: string[]): HolderCodes => ({ kind: 'integration', codes })

describe('who holds a grant of a standard', () => {
  it('counts each site and each integration once for the standard, however many of its codes it holds, a profile of a code with the code', () => {
    const held = [site(READ, 'ETH_NET_0_1_READONLY'), site(READ), site(IPFS), integration('ETH_NET_0_1_READONLY'), integration(IPFS)]
    expect(holdersOf(READ, held, moduleOf)).toEqual({ sites: 2, integrations: 1 })
    expect(holdersOf(IPFS, held, moduleOf)).toEqual({ sites: 1, integrations: 1 })
  })

  it('says nothing for a standard nobody holds, and does not count a code no module describes', () => {
    expect(holdersOf(READ, [site(IPFS), integration('MYSTERY_0_1')], moduleOf)).toBeUndefined()
    expect(holdersOf('NAMES_0_1', [site(READ)], moduleOf)).toBeUndefined()
    expect(holdersOf(READ, [], moduleOf)).toBeUndefined()
  })
})

describe('who is read as holding a grant', () => {
  const sources = (over: Partial<Parameters<typeof holdersFactsOf>[0]> = {}): Parameters<typeof holdersFactsOf>[0] => ({
    origins: () => ['https://a.example', 'https://b.example'],
    siteCodes: (origin) => origin === 'https://a.example' ? [READ] : [],
    integrationUses: () => [[{ code: READ, groups: ['read'] }], [{ code: READ, groups: [] }, { code: IPFS, groups: ['pin'] }]],
    moduleOf,
    ...over
  })

  it('reads a site by the codes the broker lists for it and an integration by the groups its grant record holds', () => {
    const facts = holdersFactsOf(sources())
    expect(facts.held()).toEqual([site(READ), site(), integration(READ), integration(IPFS)])
    expect(holdersOf(READ, facts.held(), facts.moduleOf)).toEqual({ sites: 1, integrations: 1 })
    expect(holdersOf(IPFS, facts.held(), facts.moduleOf)).toEqual({ sites: 0, integrations: 1 })
  })

  it('reads the records at every ask, so a grant taken back is not held at the next one', () => {
    let uses: Array<Array<{ code: string, groups: string[] }>> = [[{ code: READ, groups: ['read'] }]]
    const facts = holdersFactsOf(sources({ origins: () => [], integrationUses: () => uses }))
    expect(holdersOf(READ, facts.held(), facts.moduleOf)).toEqual({ sites: 0, integrations: 1 })
    uses = [[{ code: READ, groups: [] }]]
    expect(holdersOf(READ, facts.held(), facts.moduleOf)).toBeUndefined()
  })
})

function rig (): IntegrationsService {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  seedBuiltins(service, { modules: OFFICIAL_MODULES })
  return service
}

const switchStandard = (service: IntegrationsService, code: string, state: 'on' | 'off'): void => {
  expect(service.change((rows) => setState(rows, { id: standardId(code), key: 'standard' }, state)).ok).toBe(true)
}

async function listOf (service: IntegrationsService, standardHolders: HoldersFacts | undefined): Promise<PageList> {
  const domain = integrationsDomain({ service, modules: [], ...(standardHolders === undefined ? {} : { standardHolders }) })
  return await domain.handle({ type: 'list' }, caller) as PageList
}

const heldOf = (list: PageList): Array<[string | undefined, unknown]> => list.rows.filter((row) => row.held !== undefined).map((row) => [row.code, row.held])

describe('the Standards list the domain sends', () => {
  const facts = (held: readonly HolderCodes[]): HoldersFacts => ({ held: () => held, moduleOf })

  it('carries the holders on a standard that is off and held, and on no other row', async () => {
    const service = rig()
    switchStandard(service, READ, 'off')
    const list = await listOf(service, facts([site(READ), site('ETH_NET_0_1_READONLY'), integration(READ), site(IPFS)]))
    expect(heldOf(list)).toEqual([[READ, { sites: 2, integrations: 1 }]])
  })

  it('says nothing for a standard that is on, held or not, so the line is the switch\'s doing and not the grant\'s', async () => {
    const service = rig()
    expect(heldOf(await listOf(service, facts([site(READ), integration(IPFS)])))).toEqual([])
  })

  it('says nothing for a standard that is off and that nobody holds', async () => {
    const service = rig()
    switchStandard(service, READ, 'off')
    expect(heldOf(await listOf(service, facts([site(IPFS)])))).toEqual([])
  })

  it('reads the switch and the grants at every list, so turning the standard on takes the line away and off puts it back', async () => {
    const service = rig()
    const held = vi.fn(() => [site(READ)])
    const over = { held, moduleOf }
    switchStandard(service, READ, 'off')
    expect(heldOf(await listOf(service, over))).toEqual([[READ, { sites: 1, integrations: 0 }]])
    switchStandard(service, READ, 'on')
    expect(heldOf(await listOf(service, over))).toEqual([])
    switchStandard(service, READ, 'off')
    expect(heldOf(await listOf(service, over))).toEqual([[READ, { sites: 1, integrations: 0 }]])
  })

  it('reads no grant at all while every standard is on, and sends a list as before in a build that has no count', async () => {
    const service = rig()
    const held = vi.fn(() => [site(READ)])
    await listOf(service, { held, moduleOf })
    expect(held).not.toHaveBeenCalled()
    switchStandard(service, READ, 'off')
    expect(heldOf(await listOf(service, undefined))).toEqual([])
  })

  it('still sends the list when the grants cannot be read, counting none', async () => {
    const service = rig()
    switchStandard(service, READ, 'off')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const list = await listOf(service, { held: () => { throw new Error('the ledger could not be listed') }, moduleOf })
    expect(heldOf(list)).toEqual([])
    expect(list.rows.some((row) => row.type === 'standard' && row.code === READ && row.state === 'off')).toBe(true)
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('leaves a list with no standard off the object it was', () => {
    const list = { rows: [], groups: [], gaps: [] } as PageList
    expect(withStandardHolders(list, facts([site(READ)]), () => false)).toBe(list)
  })
})
