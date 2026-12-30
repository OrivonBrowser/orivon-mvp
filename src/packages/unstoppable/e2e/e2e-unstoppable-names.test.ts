// The Unstoppable Domains package's resolver in the real shell, on a fresh profile: a name on Polygon and one on Solana open from their content at their own origin and their page
// information says the name is not proven; a server that says something else is outvoted; a name nobody holds shows "Nothing here". The servers are loopback stand-ins under the
// certificate of the real ones' names (`chain-servers.test-helpers.ts`), and the site is served by the fixture gateway. No Ethereum node is set.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/unstoppable/e2e/e2e-unstoppable-names.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { readInstalledEntries } from '../../../main/integrations/registry-store.js'
import { ENDINGS } from '../integration/endings.js'
import { SERVERS } from '../integration/servers.js'
import { startChainServers } from './chain-servers.test-helpers.js'
import type { ChainServers } from './chain-servers.test-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { evaluateRetrying, findChrome, findViewShowing, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { clickAddressBarRetrying, navigateToFixture, waitForAddressBarStable } from '../../../../test/support/e2e-helpers.js'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { launchPhase, profileOf, rigsEnv, startRig } from '../../../../test/web3/app-update-support.js'
import type { Rig } from '../../../../test/web3/app-update-support.js'
import { readNameLines } from '../../../../test/integrations/ens-through-node-support.js'

const ORIGIN = 'https://unstoppable.orivon.eth'
/** Labels that name no site: one held on Polygon, one on Solana, one a server lies about, and one nobody holds. */
const HELD = 'quietlantern.crypto'
const ON_SOLANA = 'quietlantern.wif'
const LIED_ABOUT = 'steadylantern.x'
const VACANT = 'vacantlantern.bald'
/** A name Polygon does not hold: only Ethereum could say whether anyone does. */
const UNKNOWN = 'vacantlantern.wallet'
const site = (title: string): Record<string, string> => ({ 'index.html': `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>` })

let app: ElectronApplication | undefined
let rig: Rig | undefined
let servers: ChainServers | undefined

afterAll(async () => {
  if (app !== undefined) await closeElectron(app)
  servers?.close()
  await rig?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:name-on-a-chain-the-browser-does-not-read] a name on Polygon or Solana opens from its content, shown as not proven, a lying server is outvoted, and a name nobody holds shows nothing', async () => {
  rig = await startRig({ site: site('lantern site'), forged: site('forged site') }, {})
  const root = rig.gateway.roots['site'] as string
  const forged = rig.gateway.roots['forged'] as string
  const [first] = SERVERS.polygon
  servers = await startChainServers(
    { [HELD]: { 'ipfs.html.value': root }, [ON_SOLANA]: { 'dweb.ipfs.hash': root }, [LIED_ABOUT]: { 'ipfs.html.value': root } },
    { [first as string]: { [LIED_ABOUT]: { 'ipfs.html.value': forged } } }
  )
  app = await launchPhase(rig, { names: {}, env: servers.identity.env(servers.ports, rigsEnv(rig)) })
  const running = app

  // On a fresh profile every ending has the resolver's row above the engine's.
  const rows = (): string[] => readInstalledEntries(profileOf(running)).filter((entry) => entry.id === `${ORIGIN}#unstoppable`).map((entry) => entry.key).sort()
  expect(await waitFor(() => rows().length > 0, 60_000)).toBe(true)
  expect(rows()).toEqual(ENDINGS.map((ending) => `.${ending}`).sort())

  const chrome = findChrome(running)
  await waitForAddressBarStable(chrome)

  // Typed as a person types it, with no scheme.
  await clickAddressBarRetrying(chrome, HELD)
  const opened = await waitForTab(chrome, { title: 'lantern site' }, 60_000)
  expect(opened.ok, JSON.stringify(opened.info)).toBe(true)
  const page = findViewShowing(running, chrome, `https://${HELD}/`)
  expect(page, 'a view shows the name').toBeDefined()
  expect(await evaluateRetrying(page!, () => location.origin)).toBe(`https://${HELD}`)
  const lines = (await readNameLines(running, chrome)).text.replace(/\s+/g, ' ')
  expect(lines).toContain('As Unstoppable Domains said, not proven')
  expect(lines).not.toMatch(/said, proven|Proven by|Name verified/)

  // Two servers hear of the name and no other does, with nothing that says who asks.
  const about = servers.asked.filter((each) => each.name === HELD)
  expect([...new Set(about.map((each) => each.host))].sort()).toEqual([...SERVERS.polygon.slice(0, 2)].sort())
  expect(servers.asked.filter((each) => each.cookie || each.referrer)).toEqual([])

  await navigateToFixture(running, `https://${ON_SOLANA}/`, 'lantern site')
  expect(servers.asked.some((each) => each.method === 'getMultipleAccounts')).toBe(true)

  await navigateToFixture(running, `https://${LIED_ABOUT}/`, 'lantern site')

  await clickAddressBarRetrying(chrome, `https://${VACANT}/`)
  const refused = await waitForTab(chrome, { title: 'Nothing here' }, 60_000)
  expect(refused.ok, JSON.stringify(refused.info)).toBe(true)

  // No Ethereum node is set, so a name Polygon does not hold cannot be said to be nobody's.
  await clickAddressBarRetrying(chrome, `https://${UNKNOWN}/`)
  const unchecked = await waitForTab(chrome, { title: 'Cannot check this site right now' }, 60_000)
  expect(unchecked.ok, JSON.stringify(unchecked.info)).toBe(true)
}, QA_TEST_TIMEOUT_MS * 3)
