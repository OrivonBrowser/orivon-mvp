// test:changed reads src/main/integrations/ src/main/preinstalled/ src/main/install/ src/integrations/
// The search package's own files, added at a profile's first start through the install every added integration takes: what that records is what an Add of the same files records, and a site that is live
// under its name without the manifest changes nothing at a look.
import { afterEach, describe, expect, it } from 'vitest'
import { MANIFEST_PATH } from '../../../../broker/policy/canonical-path.js'
import type { SearchIntegration } from '../../../../contracts/index.js'
import { DDOC_PATH } from '../../../../loader/ddoc-declaration.js'
import { MANIFEST_URL, ORIGIN, utf8 } from '../../../../loader/tests/test-helpers.js'
import { setProblemNoter } from '../../../../main/diagnostics/problem-hook.js'
import type { NewProblem } from '../../../../main/diagnostics/problem-notes.js'
import { createInstalledIcons } from '../../../../main/integrations/installed-icons.js'
import { createRig } from '../../../../main/integrations/tests/install-rig.js'
import type { Rig } from '../../../../main/integrations/tests/install-rig.js'
import { ALICE, ens, updatesRig } from '../../../../main/integrations/tests/updates-rig.js'
import { createTurns } from '../../../../main/integrations/turns.js'
import { carriedPacketsOf } from '../../../../main/preinstalled/listed.js'
import { listedFrom } from '../../../../main/preinstalled/tests/site-fixture.js'
import { assemblePacket } from '../../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { startPreinstalls } from '../../../../main/preinstalled/start.js'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { SEARCH_ENGINES } from '../../integration/engines.js'
import { SEARCH_PACKET } from '../index.js'
import { packet } from '../../packet.js'

const paired = (name: string, origin: string): boolean => name === 'orivon.search' && origin === ORIGIN
const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose(); setProblemNoter(() => undefined) })

/** A rig whose site serves the package's own built files, as they would be served at the package's name. */
async function serving (): Promise<Rig> {
  const built = await assemblePacket(SEARCH_PACKET, packet, {})
  const made = createRig({ paired })
  rigs.push(made)
  for (const key of Object.keys(made.routes)) delete made.routes[key]
  for (const [path, body] of built.files) made.routes[path === MANIFEST_PATH ? MANIFEST_URL : `${ORIGIN}${path}`] = { body }
  made.routes[`${ORIGIN}${DDOC_PATH}`] = { status: 404, body: utf8('') }
  return made
}

const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''
const rowsOf = (made: Rig) => made.integrations.entries().filter((entry) => !entry.builtIn).map(({ installedAt: _at, ...rest }) => rest)

describe('the search package added at a profile\'s first start', () => {
  it('records the nine rows, and each integration\'s grants, as an Add of the same files records them, and asks nothing', async () => {
    const network = await serving()
    expect(await network.runner.install({ hintedUrl: `${ORIGIN}/` })).toMatchObject({ outcome: 'installed' })
    const listed = await listedFrom(network, SEARCH_PACKET.ids)
    const made = createRig({ paired })
    rigs.push(made)
    expect(await startPreinstalls({ install: made.deps, turns: createTurns(), userData: made.userData, privateSession: false, sites: [listed] })).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(made.asked).toEqual([])
    expect(rowsOf(made).map((row) => row.id)).toEqual(SEARCH_PACKET.ids.map((id) => `${ORIGIN}#${id}`))
    expect(rowsOf(made)).toEqual(rowsOf(network))
    for (const id of SEARCH_PACKET.ids) {
      const strip = (target: Rig) => { const { grantedAt: _at, publisher: _publisher, conformance: _conformance, ...rest } = target.integrations.grants.get(principalOf(id)) ?? { missing: true }; return rest }
      expect(strip(made), id).toEqual(strip(network))
      expect(made.ledger.granted(principalOf(id)), id).toEqual(network.ledger.granted(principalOf(id)))
    }
    expect(made.packageNames.of(ORIGIN)?.name).toBe('orivon.search')
  })

  it('draws each engine with the icon its own files carry, which the carried package keeps', async () => {
    const network = await serving()
    await network.runner.install({ hintedUrl: `${ORIGIN}/` })
    const urls = await createInstalledIcons(network.bundles, carriedPacketsOf([await listedFrom(network, SEARCH_PACKET.ids)])).urlsFor(network.integrations.entries().filter((row) => row.type === 'search'))
    expect([...urls.keys()]).toEqual(SEARCH_ENGINES.map((engine) => `${ORIGIN}#${engine.id}`))
    for (const url of urls.values()) expect(url).toMatch(/^data:image\/(?:svg\+xml|png);base64,/)
  })
})

describe('the packet while its name leads to a site that has no manifest', () => {
  const lookAt = async (served: 'a page and no manifest' | 'nothing readable'): Promise<{ made: Rig, noted: NewProblem[], held: string, after: () => Promise<string> }> => {
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'note' })
    const made = await serving()
    const up = updatesRig(made)
    up.publishes(ens(ALICE))
    expect(await up.runner.install({ hintedUrl: `${ORIGIN}/` })).toMatchObject({ outcome: 'installed' })
    const state = async (): Promise<string> => JSON.stringify([rowsOf(made), SEARCH_PACKET.ids.map((id) => made.integrations.grants.get(principalOf(id))), await made.bundles.pinnedHash(ORIGIN)])
    const held = await state()
    made.asked.length = 0
    for (const key of Object.keys(made.routes)) delete made.routes[key]
    if (served === 'a page and no manifest') {
      made.routes[`${ORIGIN}/`] = { body: utf8('<!doctype html><title>Orivon Search</title><p>A search engine for Web3.</p>') }
      made.routes[`${ORIGIN}/index.html`] = { body: utf8('<!doctype html><title>Orivon Search</title>') }
      made.routes[MANIFEST_URL] = { status: 404, body: utf8('') }
    }
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'none' })
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'none' })
    expect(up.sleep).not.toHaveBeenCalled()
    expect(made.asked).toEqual([])
    return { made, noted, held, after: state }
  }

  it.each(['a page and no manifest', 'nothing readable'] as const)('keeps the nine rows it was added with, notes nothing, stops nothing and offers nothing at a look, when it serves %s', async (served) => {
    const { made, noted, held, after } = await lookAt(served)
    expect(await after()).toBe(held)
    for (const id of SEARCH_PACKET.ids) expect(made.integrations.grants.get(principalOf(id))?.stopped, id).toBeUndefined()
    expect(noted).toEqual([])
    expect(made.integrations.entries().filter((row) => row.type === 'search' && !row.builtIn)).toHaveLength(SEARCH_ENGINES.length)
    expect((made.integrations.entries().find((row) => row.id === `${ORIGIN}#explore`)?.declaration as SearchIntegration | undefined)?.mode).toBe('web3')
  })
})
