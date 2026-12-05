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
import type { Rig, Site } from '../../../main/integrations/tests/install-rig.js'
import { listedFrom } from '../../../main/preinstalled/tests/site-fixture.js'
import { startPreinstalls } from '../../../main/preinstalled/start.js'
import { BROWSER_CALLS_GRANT_ID } from '../../../standards/risk-table.js'
import { THORCHAIN_APP_ID, THORCHAIN_APP_NAME, THORCHAIN_PACKAGE_INFO, THORNODE_CODE, THORNODE_DECLARATION, THORNODE_DECLARATION_ID, THORNODE_SERVERS } from '../integration/declaration.js'
import { THORCHAIN_PACKET } from '../main/index.js'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const PAIRED: PairedNames = (name, origin) => name === THORCHAIN_APP_ID && origin === ORIGIN

let files: Record<string, string | Uint8Array>
beforeAll(async () => {
  const [built] = await builtPackets(ROOT, { packets: [THORCHAIN_PACKET], sites: [] }) as [BuiltPacket]
  files = Object.fromEntries([...built.files].filter(([path]) => path !== MANIFEST_PATH).map(([path, content]) => [path.slice(1), content]))
}, 120_000)

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })
const rig = (site?: Partial<Site>): Rig => {
  const made = createRig({ ...(site === undefined ? {} : { site }), paired: PAIRED })
  rigs.push(made)
  return made
}
const served = () => ({ integrations: [THORNODE_DECLARATION], files, manifest: { id: THORCHAIN_APP_ID, name: THORCHAIN_APP_NAME, package: THORCHAIN_PACKAGE_INFO } })
/** The install as a build with a node host runs it: the page refuses what is invalid, which is all the install asks of it here (the packet's own tests run its page). */
const depsOf = (made: Rig): Rig['deps'] => ({ ...made.deps, nodes: refusingNodes, invokeFor: conformanceStandIn(made.registry.view) })
const add = async (made: Rig): Promise<unknown> => await createInstallRunner(depsOf(made)).install({ hintedUrl: `${ORIGIN}/` })
const rowsOf = (made: Rig) => made.integrations.entries().filter((entry) => !entry.builtIn)
const principal = (): string => integrationPrincipal(ORIGIN, THORNODE_DECLARATION_ID) ?? ''
/** What the broker's ledger holds under the principal: a capability kind the install granted, over the patterns its declaration names. */
const heldKinds = async (made: Rig) => (await made.broker.app.grants(principal())).map(({ capability, patterns }) => ({ capability, patterns }))

describe('the THORChain packet, added at the first start from the files the build carries', () => {
  it('is added with no question as the row an Add of the same files writes: one row for the node, off in a private window', async () => {
    const network = rig(served())
    expect(await add(network)).toMatchObject({ outcome: 'installed' })
    const listed = await listedFrom(network, [THORNODE_DECLARATION_ID])
    const made = rig()
    expect(await startPreinstalls({ install: depsOf(made), turns: createTurns(), userData: made.userData, privateSession: false, sites: [listed] })).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
    expect(made.asked).toEqual([])

    expect(rowsOf(made).map((row) => `${row.id} ${row.key}`)).toEqual([`${ORIGIN}#${THORNODE_DECLARATION_ID} ${THORNODE_CODE}`])
    const stripped = (target: Rig) => rowsOf(target).map(({ installedAt: _at, ...rest }) => rest)
    expect(stripped(made)).toEqual(stripped(network))
    for (const row of rowsOf(made)) expect(allowedInPrivateWindows(row), row.id).toBe(false)
    expect(rowsOf(made).map((row) => row.privateWindows)).toEqual(rowsOf(network).map((row) => row.privateWindows))
    expect(made.packageNames.of(ORIGIN)).toMatchObject({ name: THORCHAIN_APP_ID, title: THORCHAIN_APP_NAME })
    expect(made.packageNames.of(ORIGIN)).toEqual(network.packageNames.of(ORIGIN))
  })

  it('records the answer an Add records: the grant of its type and the grant to answer the browser\'s own calls, all on, the capability kind its operators are patterns of in the broker\'s ledger over the two servers and no more, and no code used', async () => {
    const network = rig(served())
    expect(await add(network)).toMatchObject({ outcome: 'installed' })
    const listed = await listedFrom(network, [THORNODE_DECLARATION_ID])
    const made = rig()
    await startPreinstalls({ install: depsOf(made), turns: createTurns(), userData: made.userData, privateSession: false, sites: [listed] })

    const strip = ({ grantedAt: _granted, conformance, publisher: _publisher, ...rest }: NonNullable<ReturnType<Rig['integrations']['grants']['get']>>) => ({ ...rest, conformance: conformance === undefined ? undefined : { ...conformance, at: 0 } })
    const pre = made.integrations.grants.get(principal())
    const net = network.integrations.grants.get(principal())
    expect(pre).toBeDefined()
    expect(strip(pre!)).toEqual(strip(net!))
    expect(pre?.bundleHash).toBe(listed.site.bundleHash)
    expect(pre?.publisher).toEqual(listed.site.publisher)
    expect(made.ledger.granted(principal())).toEqual(network.ledger.granted(principal()))
    expect(pre).toMatchObject({ principal: principal(), origin: ORIGIN, declarationId: THORNODE_DECLARATION_ID, type: 'network-node', scope: 'browser', uses: [] })
    // The record keeps the rows of the integration's own grants: a capability kind is held by the broker's ledger under the principal, as a site's is.
    expect(pre?.grants.map((grant) => grant.id)).toEqual(['network-node', BROWSER_CALLS_GRANT_ID])
    expect(await heldKinds(made)).toEqual([{ capability: 'https.connect', patterns: [...THORNODE_SERVERS] }])
    expect(await heldKinds(made)).toEqual(await heldKinds(network))
    expect(pre?.grants.every((grant) => grant.on && !grant.optional)).toBe(true)
    expect(JSON.stringify(pre?.grants)).toBe(JSON.stringify(net?.grants))
  })

  it('adds nothing in a private session, where a person has allowed nothing', async () => {
    const network = rig(served())
    const listed = await listedFrom(network, [THORNODE_DECLARATION_ID])
    const made = createRig({ privateSession: true, paired: PAIRED })
    rigs.push(made)
    expect(await startPreinstalls({ install: depsOf(made), turns: createTurns(), userData: made.userData, privateSession: true, sites: [listed] })).toEqual([])
    expect(rowsOf(made)).toEqual([])
  })
})
