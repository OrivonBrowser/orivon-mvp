import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { validateModule } from '../../../standards/validate-module.js'
import { deleteSiteData, integrationsStep, releasedStep } from '../../web3site-data/delete-site-data.js'
import { blockedWords } from '../blocked-lists.js'
import { add, addWidget } from '../../../integrations/registry-edit.js'
import { keysOf } from '../../../integrations/registry-model.js'
import { librariesOf, providedBy } from '../install-entry-points.js'
import { releaseIfLast, removeIntegration } from '../remove-integration.js'
import { createReleasesOwed } from '../releases-owed.js'
import type { RemoveDeps } from '../remove-integration.js'
import { ORIGIN, TRADE, createRig, scoreDeclaration, searchDeclaration, sha256, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { installed as installedRow } from './support.js'

// The Delete of a site that added integrations, over the real install and the real removal: the step lists what the site added,
// removes every integration with what it held, and a standard the site defined takes the grants on its code with it.

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const VISITOR = 'https://visitor.example'
const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''

const depsOf = (made: Rig): RemoveDeps =>
  ({ integrations: made.integrations, bundles: made.bundles, registry: made.registry, use: made.use, broker: made.broker, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const })

async function installedAll (): Promise<Rig> {
  const file = tradeFile()
  const made = createRig({ site: {
    integrations: [scoreDeclaration(), searchDeclaration({ uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'To read.' }] }), standardDeclaration(file)],
    files: { 'trade.json': file }
  } })
  rigs.push(made)
  expect((await made.runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
  return made
}

/** The plan of a Delete in which the person ticked `chosen` (by default every integration the site added). */
const planOf = (made: Rig, chosen: readonly string[] = providedBy(made.integrations, ORIGIN).map((entry) => entry.id)) => ({
  refusals: [],
  steps: [
    integrationsStep({ providedBy: (origin) => providedBy(made.integrations, origin), chosen, remove: async (id) => await removeIntegration(depsOf(made), id) }),
    releasedStep(async (origin) => await releaseIfLast(depsOf(made), origin))
  ]
})

describe('Delete of a site that added integrations', () => {
  it('lists what the site added, once each and by name', async () => {
    const made = await installedAll()
    expect(providedBy(made.integrations, ORIGIN).map((entry) => [entry.name, entry.typeWords])).toEqual([['Site score', 'Web3 Score'], ['Site search', 'search'], ['Trade', 'standard']])
    expect(providedBy(made.integrations, 'https://other.example')).toEqual([])
  })

  it('leaves every integration installed, with its record, code grants, defined standard and files, when none was ticked', async () => {
    const made = await installedAll()
    expect(await deleteSiteData(planOf(made, []), ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(providedBy(made.integrations, ORIGIN).map((entry) => entry.name)).toEqual(['Site score', 'Site search', 'Trade'])
    expect(made.integrations.grants.list()).not.toEqual([])
    expect(made.ledger.granted(principalOf('search')).length).toBeGreaterThan(0)
    expect(made.registry.view.lookup(TRADE)).not.toBeNull()
    expect(await made.bundles.pinnedHash(ORIGIN)).toBeDefined()
  })

  it('removes only the ticked integration, and the files stay while another of the site remains', async () => {
    const made = await installedAll()
    expect(await deleteSiteData(planOf(made, [`${ORIGIN}#search`]), ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(providedBy(made.integrations, ORIGIN).map((entry) => entry.name)).toEqual(['Site score', 'Trade'])
    expect(made.ledger.granted(principalOf('search'))).toEqual([])
    expect(made.registry.view.lookup(TRADE)).not.toBeNull()
    expect(await made.bundles.pinnedHash(ORIGIN)).toBeDefined()
  })

  it('removes every ticked integration with its rows, record, code grants, defined standard and the files it ran from', async () => {
    const made = await installedAll()
    expect(made.ledger.granted(principalOf('search')).length).toBeGreaterThan(0)
    expect(made.registry.view.lookup(TRADE)).not.toBeNull()
    expect(await deleteSiteData(planOf(made), ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
    expect(made.integrations.grants.list()).toEqual([])
    for (const id of ['score', 'search', 'trade']) expect(made.ledger.granted(principalOf(id))).toEqual([])
    expect(made.registry.view.lookup(TRADE)).toBeNull()
    expect(await made.bundles.pinnedHash(ORIGIN)).toBeUndefined()
  })

  describe('with a library installed beside them', () => {
    const wasm = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
    const library = { type: 'library', id: 'adder', name: 'Shared adder', library: 'lib.add@1.0.0', module: 'lib/add.wasm', hash: sha256(wasm) } as unknown as Integration

    async function withLibrary (): Promise<Rig> {
      const keep = vi.fn(async () => ({ ok: true as const, stored: true }))
      const made = createRig({ site: { integrations: [scoreDeclaration(), searchDeclaration(), library], files: { 'lib/add.wasm': wasm } }, libraries: { keep } })
      rigs.push(made)
      expect((await made.runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
      return made
    }

    it('offers the integrations and not the library, which is named apart', async () => {
      const made = await withLibrary()
      expect(providedBy(made.integrations, ORIGIN).map((entry) => entry.name)).toEqual(['Site score', 'Site search'])
      expect(librariesOf(made.integrations, ORIGIN).map((library) => library.name)).toEqual(['Shared adder'])
    })

    it('keeps the library while an integration of the site stays', async () => {
      const made = await withLibrary()
      expect(await deleteSiteData(planOf(made, [`${ORIGIN}#score`]), ORIGIN)).toEqual({ ok: true, failed: [] })
      expect(librariesOf(made.integrations, ORIGIN).map((library) => library.name)).toEqual(['Shared adder'])
      expect(await made.bundles.pinnedHash(ORIGIN)).toBeDefined()
    })

    it('takes the library when a widget is the last row of the site to go', async () => {
      const made = await withLibrary()
      expect(made.integrations.change((rows) => addWidget(rows, { origin: ORIGIN, widget: { id: 'weather', name: 'Weather', entry: 'weather.html' }, installedAt: 6 })).ok).toBe(true)
      expect(await deleteSiteData(planOf(made, [`${ORIGIN}#score`, `${ORIGIN}#search`]), ORIGIN)).toEqual({ ok: true, failed: [] })
      expect(librariesOf(made.integrations, ORIGIN).map((library) => library.name)).toEqual(['Shared adder'])
      expect(await made.bundles.pinnedHash(ORIGIN)).toBeDefined()
      expect(await deleteSiteData(planOf(made, [`${ORIGIN}#widget:weather`]), ORIGIN)).toEqual({ ok: true, failed: [] })
      expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
      expect(await made.bundles.pinnedHash(ORIGIN)).toBeUndefined()
    })

    it('takes the library of a site whose only install is a library, with nothing ticked', async () => {
      const made = createRig()
      rigs.push(made)
      expect(made.integrations.change((rows) => add(rows, installedRow(library, keysOf(library)[0] ?? '', ORIGIN))).ok).toBe(true)
      expect(librariesOf(made.integrations, ORIGIN).map((library) => library.name)).toEqual(['Shared adder'])
      expect(providedBy(made.integrations, ORIGIN)).toEqual([])
      expect(await deleteSiteData(planOf(made, []), ORIGIN)).toEqual({ ok: true, failed: [] })
      expect(librariesOf(made.integrations, ORIGIN).map((library) => library.name)).toEqual([])
    })

    it('says it tries again, and keeps the library, when the sweep of the site could not be made', async () => {
      const made = await withLibrary()
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      const stuck = { ...depsOf(made), owed: createReleasesOwed({ userData: undefined }), use: { ...made.use, forgetPrincipal: (principal: string) => { if (principal.endsWith('#adder')) throw new Error('disk'); made.use.forgetPrincipal(principal) } } }
      const plan = { refusals: [], steps: [
        integrationsStep({ providedBy: (origin) => providedBy(made.integrations, origin), chosen: [`${ORIGIN}#score`, `${ORIGIN}#search`], remove: async (id) => await removeIntegration(stuck, id) }),
        releasedStep(async (origin) => await releaseIfLast(stuck, origin))
      ] }
      expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: false, failed: [], later: [expect.stringContaining('next time it starts')] })
      warn.mockRestore()
      error.mockRestore()
      expect(librariesOf(made.integrations, ORIGIN).map((library) => library.name)).toEqual(['Shared adder'])
    })

    it('takes the library with the last integration of the site, and reports no failure for it, however the integrations were ticked', async () => {
      const made = await withLibrary()
      expect(await deleteSiteData(planOf(made, [`${ORIGIN}#score`, `${ORIGIN}#search`, `${ORIGIN}#adder`]), ORIGIN)).toEqual({ ok: true, failed: [] })
      expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
      expect(await made.bundles.pinnedHash(ORIGIN)).toBeUndefined()
    })
  })

  it('names integrations when one cannot be removed, and removes the others', async () => {
    const made = await installedAll()
    const plan = {
      refusals: [],
      steps: [integrationsStep({
        providedBy: (origin) => providedBy(made.integrations, origin),
        chosen: providedBy(made.integrations, ORIGIN).map((entry) => entry.id),
        remove: async (id) => id.endsWith('#search') ? { ok: false as const, reason: 'host-running' } : await removeIntegration(depsOf(made), id)
      }), releasedStep(async (origin) => await releaseIfLast(depsOf(made), origin))]
    }
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: false, failed: ['integrations'] })
    expect(providedBy(made.integrations, ORIGIN).map((entry) => entry.name)).toEqual(['Site search'])
  })

  it('leaves a redefined standard no grant of the site that held the old one: its call to a function moved into its group is denied', async () => {
    const made = await installedAll()
    // A visitor holds `read` of the standard the site defined, and not `broadcast`.
    made.use.grant(VISITOR, made.use.plan(VISITOR, [TRADE]), { decision: 'remembered', groups: [{ code: TRADE, groups: ['read'] }] })
    made.use.authorize(VISITOR, TRADE, 'getBlockHeight', []).release()
    expect(() => made.use.authorize(VISITOR, TRADE, 'broadcastTransaction', [new Uint8Array(1)])).toThrow()

    expect(await deleteSiteData(planOf(made), ORIGIN)).toEqual({ ok: true, failed: [] })

    // The site offers the standard again with `broadcastTransaction` moved into `read`.
    const moved = JSON.parse(tradeFile()) as { groups: Record<string, unknown>, functions: Record<string, { group: string }>, profiles?: unknown }
    moved.functions['broadcastTransaction']!.group = 'read'
    delete moved.groups['broadcast']
    const checked = validateModule(moved)
    expect(checked.ok).toBe(true)
    if (!checked.ok) return
    expect(made.registry.install(checked.module, { official: false, host: ORIGIN }).ok).toBe(true)

    expect(made.ledger.has(VISITOR, TRADE, 'read')).toBe(false)
    expect(() => made.use.authorize(VISITOR, TRADE, 'broadcastTransaction', [new Uint8Array(1)])).toThrow(/denied|not granted/i)
    expect(() => made.use.authorize(VISITOR, TRADE, 'getBlockHeight', [])).toThrow()
  })
})

describe('Delete of a site whose integrations cannot be removed because a file of the registry cannot be used', () => {
  it.each([
    ['grants.json', JSON.stringify({ version: 2, grants: [{ principal: 'integration:https://newer.example#thing', future: true }] })],
    ['builtins.json', JSON.stringify({ version: 2, entries: [] })]
  ])('tells it in its own words, with the restart and the way out, and never Try again, when %s is a newer version\'s', async (name, text) => {
    const first = await installedAll()
    writeFileSync(join(first.userData, 'integrations', name), text)
    const made = createRig({ userData: first.userData, site: first.site })
    rigs.push(made)
    expect(made.integrations.blockedFiles()).toEqual([name])
    const steps: string[] = []
    const plan = {
      refusals: [],
      steps: [integrationsStep({
        providedBy: (origin) => providedBy(made.integrations, origin),
        chosen: providedBy(made.integrations, ORIGIN).map((entry) => entry.id),
        remove: async (id) => await removeIntegration({ ...depsOf(made), endHost: async () => { steps.push('end') } }, id)
      })]
    }
    const report = await deleteSiteData(plan, ORIGIN)
    expect(report).toEqual({ ok: false, failed: [], later: [`Orivon could not remove the integrations you chose, so they are still installed. ${blockedWords([name as 'grants.json'])}`] })
    expect(steps).toEqual([])
    expect(providedBy(made.integrations, ORIGIN)).toHaveLength(3)
    const told = report.ok ? [] : report.later ?? []
    expect(told.join(' ')).not.toContain('Try again')
    expect(told.join(' ')).toContain('Integrations, Health says how')
  })
})
