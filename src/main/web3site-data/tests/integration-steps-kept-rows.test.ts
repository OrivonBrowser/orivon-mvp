import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { add } from '../../../integrations/registry-edit.js'
import { keysOf } from '../../../integrations/registry-model.js'
import { librariesOf } from '../../integrations/install-entry-points.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { setAsideKept } from '../../integrations/kept-set-aside.js'
import { installed } from '../../integrations/tests/support.js'
import { A, B, NOTHING_NAMED, cleanRigs, entryOf, hashOf, indexOf, rig } from '../../libraries/tests/store-rig.js'
import { deleteSiteData, keptRecordsStep } from '../delete-site-data.js'
import { namedLibraries, sharedLibrariesStep } from '../integration-steps.js'

// A Delete of a site whose library is a row of installed.json this build cannot read: the shared copies the site was served go with it only when no other site uses them.
afterEach(() => { cleanRigs() })

const adder = { type: 'library', id: 'adder', name: 'Shared adder', library: 'lib.add@1.0.0', module: 'lib/add.wasm', hash: hashOf('only mine') } as unknown as Integration

/** A profile whose site A has a library it added and a row beside it that a newer build wrote. */
function siteWithKeptRow () {
  const userData = mkdtempSync(join(tmpdir(), 'orivon-delete-rows-'))
  const first = createIntegrationsService({ userData, privateSession: false, log: () => {} })
  expect(first.change((rows) => add(rows, installed(adder, keysOf(adder)[0] ?? '', A))).ok).toBe(true)
  const path = join(userData, 'integrations', 'installed.json')
  const held = JSON.parse(readFileSync(path, 'utf8')) as { entries: unknown[] }
  held.entries.push({ id: `${A}#lib`, origin: A, type: 'teleport' })
  writeFileSync(path, JSON.stringify(held))
  return createIntegrationsService({ userData, privateSession: false, log: () => {} })
}

describe('what a Delete lets go of for a site that kept a library as a row this build cannot read', () => {
  it('names the libraries of the site only when setting the row aside frees it', () => {
    const service = siteWithKeptRow()
    expect(librariesOf(service, A)).toEqual([])
    expect(librariesOf(service, A, true)).toEqual([{ id: `${A}#adder`, name: 'Shared adder' }])
    expect([...namedLibraries(service, A, [`${A}#adder`])]).toEqual([])
    expect([...namedLibraries(service, A, [`${A}#adder`], true)]).toEqual([`${A}#adder`])
  })

  it('forgets the site from the shared copies once the row is set aside, and keeps a copy another site still uses', async () => {
    const made = rig()
    made.put('only mine')
    made.put('shared')
    made.index(indexOf([entryOf('only mine', { usedBy: [A] }), entryOf('shared', { usedBy: [A, B] })]))
    const store = made.start({ named: NOTHING_NAMED })
    const service = siteWithKeptRow()
    const forgetGrants = vi.fn()
    const deps = { integrations: () => service, forgetGrants, forgetHeld: async () => {}, dropAccountUse: () => {}, forgetChoice: () => {}, principalsOf: () => [] }
    const named = namedLibraries(service, A, [`${A}#adder`], true)
    const step = sharedLibrariesStep({ integrations: () => service, libraries: () => store, chosen: [], named, spared: () => {} })

    expect(await deleteSiteData({ refusals: [], steps: [step] }, A)).toEqual({ ok: true, failed: [] })
    expect(store.list().map((row) => row.usedBy)).toEqual([[A], [A, B]])

    const set = keptRecordsStep(true, async (origin) => await setAsideKept(deps, origin, { release: false }))
    expect(await deleteSiteData({ refusals: [], steps: [set, step] }, A)).toEqual({ ok: true, failed: [] })
    expect(forgetGrants).toHaveBeenCalledWith(`integration:${A}#lib`)
    expect(store.list().map((row) => row.usedBy)).toEqual([[B]])
    expect(made.wasm()).toEqual([`${hashOf('shared')}.wasm`])
  })
})
