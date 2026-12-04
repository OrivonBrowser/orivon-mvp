// test:changed reads src/main/integrations/ src/main/preinstalled/ src/integrations/ scripts/build/
import { fileURLToPath } from 'node:url'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { builtPackets } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import type { BuiltPacket } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { PairedNames } from '../../../integrations/package-name.js'
import { allowedInPrivateWindows } from '../../../integrations/registry-model.js'
import { createTurns } from '../../../main/integrations/turns.js'
import { conformanceStandIn } from '../../../main/dev/dev-integration-calls.js'
import { createInstallRunner } from '../../../main/integrations/install-runner.js'
import { ORIGIN, createRig, refusingNodes } from '../../../main/integrations/tests/install-rig.js'
import type { Rig } from '../../../main/integrations/tests/install-rig.js'
import { listedFrom } from '../../../main/preinstalled/tests/site-fixture.js'
import { startPreinstalls } from '../../../main/preinstalled/start.js'
import { BITCOIN_DECLARATION_ID, BTC_PRICE_CODE, ETH_PRICE_CODE, NODES_APP_ID, NODES_DECLARATIONS, NODES_NAME, NODES_SUMMARY, PRICES_DECLARATION_ID } from '../integration/declaration.js'
import { NODES_PACKET } from '../main/index.js'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const PAIRED: PairedNames = (name, origin) => name === NODES_APP_ID && origin === ORIGIN

let files: Record<string, string | Uint8Array>
beforeAll(async () => {
  const [built] = await builtPackets(ROOT, { packets: [NODES_PACKET], sites: [] }) as [BuiltPacket]
  files = Object.fromEntries([...built.files].filter(([path]) => path !== MANIFEST_PATH).map(([path, content]) => [path.slice(1), content]))
}, 120_000)

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })
const rig = (site?: Parameters<typeof createRig>[0]['site']): Rig => {
  const made = createRig({ ...(site === undefined ? {} : { site }), paired: PAIRED })
  rigs.push(made)
  return made
}
const served = () => ({ integrations: NODES_DECLARATIONS, files, manifest: { id: NODES_APP_ID, name: NODES_NAME, package: { summary: NODES_SUMMARY } } })
/** The install as a build with a node host runs it: the page of each node refuses what is invalid, which is all the install asks of it here (the packet's own tests run its page). */
const depsOf = (made: Rig): Rig['deps'] => ({ ...made.deps, nodes: refusingNodes, invokeFor: conformanceStandIn(made.registry.view) })
const add = async (made: Rig): Promise<unknown> => await createInstallRunner(depsOf(made)).install({ hintedUrl: `${ORIGIN}/` })
const rowsOf = (made: Rig) => made.integrations.entries().filter((entry) => !entry.builtIn)
const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''

describe('the nodes packet, added at the first start from the files the build carries', () => {
  it('is added with no question as the rows an Add of the same files writes: one row for the Bitcoin node and one for each price, off in a private window', async () => {
    const network = rig(served())
    expect(await add(network)).toMatchObject({ outcome: 'installed' })
    const listed = await listedFrom(network, [BITCOIN_DECLARATION_ID, PRICES_DECLARATION_ID])
    const made = rig()
    expect(await startPreinstalls({ install: depsOf(made), turns: createTurns(), userData: made.userData, privateSession: false, sites: [listed] })).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(made.asked).toEqual([])

    expect(rowsOf(made).map((row) => `${row.id} ${row.key}`)).toEqual([
      `${ORIGIN}#${BITCOIN_DECLARATION_ID} BTC_NET_0_1`,
      `${ORIGIN}#${PRICES_DECLARATION_ID} ${ETH_PRICE_CODE}`,
      `${ORIGIN}#${PRICES_DECLARATION_ID} ${BTC_PRICE_CODE}`
    ])
    const stripped = (target: Rig) => rowsOf(target).map(({ installedAt: _at, ...rest }) => rest)
    expect(stripped(made)).toEqual(stripped(network))
    for (const row of rowsOf(made)) expect(allowedInPrivateWindows(row), row.id).toBe(false)
    expect(rowsOf(made).map((row) => row.privateWindows)).toEqual(rowsOf(network).map((row) => row.privateWindows))
    expect(made.packageNames.of(ORIGIN)).toMatchObject({ name: NODES_APP_ID, title: NODES_NAME })
    expect(made.packageNames.of(ORIGIN)).toEqual(network.packageNames.of(ORIGIN))
  })

  it('records for each node the answer an Add records, so every server it names is switched on and the node can reach it after the first start', async () => {
    const network = rig(served())
    expect(await add(network)).toMatchObject({ outcome: 'installed' })
    const listed = await listedFrom(network, [BITCOIN_DECLARATION_ID, PRICES_DECLARATION_ID])
    const made = rig()
    await startPreinstalls({ install: depsOf(made), turns: createTurns(), userData: made.userData, privateSession: false, sites: [listed] })

    const strip = ({ grantedAt: _granted, conformance, publisher: _publisher, ...rest }: NonNullable<ReturnType<Rig['integrations']['grants']['get']>>) => ({ ...rest, conformance: conformance === undefined ? undefined : { ...conformance, at: 0 } })
    for (const id of [BITCOIN_DECLARATION_ID, PRICES_DECLARATION_ID]) {
      const pre = made.integrations.grants.get(principalOf(id))
      const net = network.integrations.grants.get(principalOf(id))
      expect(pre, id).toBeDefined()
      expect(strip(pre!)).toEqual(strip(net!))
      expect(pre?.bundleHash).toBe(listed.site.bundleHash)
      expect(pre?.publisher).toEqual(listed.site.publisher)
      expect(made.ledger.granted(principalOf(id))).toEqual(network.ledger.granted(principalOf(id)))
    }
    // The Bitcoin node names two explorers and every grant the answer left on is on, whatever it is called.
    const bitcoin = made.integrations.grants.get(principalOf(BITCOIN_DECLARATION_ID))
    expect(bitcoin?.grants.filter((grant) => grant.id.startsWith('net')).length).toBeGreaterThan(0)
    expect(bitcoin?.grants.filter((grant) => !grant.optional || grant.id.startsWith('net')).every((grant) => grant.on)).toBe(true)
    expect(JSON.stringify(bitcoin?.grants)).toBe(JSON.stringify(network.integrations.grants.get(principalOf(BITCOIN_DECLARATION_ID))?.grants))
  })

  it('adds nothing in a private session, where a person has allowed nothing', async () => {
    const network = rig(served())
    const listed = await listedFrom(network, [BITCOIN_DECLARATION_ID, PRICES_DECLARATION_ID])
    const made = createRig({ privateSession: true, paired: PAIRED })
    rigs.push(made)
    expect(await startPreinstalls({ install: depsOf(made), turns: createTurns(), userData: made.userData, privateSession: true, sites: [listed] })).toEqual([])
    expect(rowsOf(made)).toEqual([])
  })
})
