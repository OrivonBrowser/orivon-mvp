// An integration that reaches the network, measured. The page node of a Bitcoin node site (test/apps/integrations/node-pages/btc/)
// answers BTC_NET_0_1 from a block explorer with its own `fetch`, which the browser carries over broker sockets filed under the
// integration. The explorer is on loopback and is named only inside the SOCKS5 fixture, so a request that reached it was sent to the
// tunnel, as the integration, and by nothing else. The site's resolver beside it is installed in the same prompt and holds no network.
// Two launches on one profile: the install fetches the site without a tunnel; the run has the whole browser on the fixture's tunnel.
// A second case gives the node a `net` list and an https explorer that answers for the declared name through the integration test seam
// (test/support/integration-servers.ts): the node reaches that server and, though another name maps to the same fixture, nothing else.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-egress-integration.test.ts
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { SHARED_ORIGIN } from '../../src/main/route/route-hub.js'
import { integrationIdentityKey, integrationOf } from '../../src/main/route/integration-identity.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, runPhase, signInOf } from '../support/e2e-helpers.js'
import { KNOWN_ADDRESS, TIP_HEIGHT, startEsploraFixture } from '../support/esplora-fixture.js'
import { serverIdentity } from '../support/integration-servers.js'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { btcNodeSiteFiles } from '../apps/integrations/node-pages/btc-site.mjs'
import { seam } from './channel-support.js'

const SITE = 'btcnode.eth'
const ORIGIN = `https://${SITE}`
const NODE = integrationPrincipal(ORIGIN, 'node') ?? ''
const RESOLVER = integrationPrincipal(ORIGIN, 'resolver') ?? ''
const EXPLORER = 'esplora.node.test'
const BTC = 'BTC_NET_0_1'
/** The key the tunnel's sign-in of an integration is made from. */
const identityOf = (principal: string): string => {
  const parsed = integrationOf(principal)
  if (parsed === undefined) throw new Error(`not an integration principal: ${principal}`)
  return integrationIdentityKey(parsed)
}
/** Reached by no one in CI: the broker refuses each before it dials, whatever answers there. */
const LAN_TARGETS = ['10.0.0.1', '169.254.169.254', '[::ffff:192.168.1.1]']
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 600_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface Surface { readonly keys: string[], readonly netKeys: string[], readonly nativeFetch: boolean }
interface Attempt { readonly ok: boolean, readonly code?: string }
interface Fetched { readonly ok: boolean, readonly status?: number, readonly text?: string, readonly error?: string }

const hostCall = async <T>(app: ElectronApplication, principal: string, name: string, argument?: unknown): Promise<T> => await seam<T>(app, 'call', principal, name, argument)

/** Adds `values` to the settings of a profile no browser is running on. */
function setSettings (profile: string, values: Record<string, unknown>): void {
  const file = join(profile, 'settings.json')
  const held = JSON.parse(readFileSync(file, 'utf8')) as { version: number, values: Record<string, unknown> }
  writeFileSync(file, JSON.stringify({ ...held, values: { ...held.values, ...values } }))
}

it('[egress-integration] a node page\'s fetch goes over broker sockets to the tunnel under the integration\'s own name, its sibling holds no network, and the local network is refused by the broker', async () => {
  await runPhase('egress-integration', async (check) => {
    const explorer = await startEsploraFixture()
    const socks = await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true, names: { [`${EXPLORER}:${String(explorer.port)}`]: { host: '127.0.0.1', port: explorer.port } } })
    const explorerUrl = `http://${EXPLORER}:${String(explorer.port)}`
    const rig = await startRig({ v1: await withDeclaredTree(btcNodeSiteFiles({ esplora: explorerUrl })) }, {})
    try {
      // The install reads the site from the fixture gateway, which a tunnel with no mapping for it would refuse.
      let app = await launchPhase(rig, { names: { [SITE]: 'v1' } })
      await devGrant(app, grantRequest(ORIGIN, manifestOf('app.orivon.integrations.egress', 'Bitcoin node site')))
      const installed = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['node', 'resolver'])
      if (installed.outcome !== 'installed') throw new Error(`the node and the resolver were not installed: ${JSON.stringify(installed)}`)
      check(`the node and the resolver are installed in one prompt (${JSON.stringify(installed)})`, true)
      const profile = profileOf(app)
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      setSettings(profile, { 'network.route.kind': 'socks5', 'network.route.proxy': `127.0.0.1:${String(socks.port)}`, 'network.tunnel.everywhere': true })
      app = await launchPhase(rig, { names: { [SITE]: 'v1' }, reuse: profile, env: { ORIVON_TEST_INTEGRATION_LOOPBACK: '1' } })
      const started = await seam<{ ok: boolean }>(app, 'start', NODE)
      const sibling = await seam<{ ok: boolean }>(app, 'start', RESOLVER)
      if (!started.ok || !sibling.ok) throw new Error(`a host did not start: ${JSON.stringify([started, sibling])}`)
      check(`both hosts start (${JSON.stringify([started, sibling])})`, true)

      const nodeSurface = await hostCall<Surface>(app, NODE, 'probeSurface')
      const siblingSurface = await hostCall<Surface>(app, RESOLVER, 'probeSurface')
      check(`only the node is handed net, and its fetch is the routed one (${JSON.stringify([nodeSurface, siblingSurface])})`,
        nodeSurface.keys.join() === 'condition,net,provide,refusal,secrets,unavailable,use,version' && nodeSurface.netKeys.join() === 'connect,connectSecure,listen,listenSecure,lookup,udpBind' && !nodeSurface.nativeFetch &&
        siblingSurface.keys.join() === 'condition,provide,refusal,secrets,unavailable,use,version' && siblingSurface.netKeys.length === 0 && siblingSurface.nativeFetch)
      const asked = await hostCall<Attempt>(app, RESOLVER, 'probeNet', { kind: 'connect', host: EXPLORER, port: explorer.port })
      check(`the sibling has no way to ask for a socket (${JSON.stringify(asked)})`, !asked.ok)

      const utxos = await seam<{ ok: boolean, value?: unknown }>(app, 'routed', { code: BTC, fn: 'getUTXOs', args: [KNOWN_ADDRESS], provider: NODE, timeoutMs: 20_000 })
      check(`getUTXOs is answered from the explorer (${JSON.stringify(utxos)})`, utxos.ok && JSON.stringify(utxos.value) === JSON.stringify([
        { txid: 'a'.repeat(64), index: 0, sats: 12_345, height: 849_990 },
        { txid: 'c'.repeat(64), index: 1, sats: 777, height: null }
      ]))
      const height = await seam<{ ok: boolean, value?: unknown }>(app, 'routed', { code: BTC, fn: 'getBlockHeight', args: [], provider: NODE, timeoutMs: 20_000 })
      check(`and so is the tip (${JSON.stringify(height)})`, height.ok && height.value === TIP_HEIGHT)
      check(`the explorer was asked under the name the node used (${JSON.stringify(explorer.requests)})`,
        explorer.requests.some((request) => request.url === `/address/${KNOWN_ADDRESS}/utxo` && request.host === `${EXPLORER}:${String(explorer.port)}`))

      const own = signInOf(app, identityOf(NODE)).userId
      const reached = socks.requests.filter((request) => request.destination === EXPLORER && request.port === explorer.port)
      check(`the tunnel was asked for the explorer by name, unresolved (${JSON.stringify(reached.slice(0, 2))})`, reached.length > 0 && reached.every((request) => request.addressType === 'domain'))
      check('every one of those requests signed in as the node, and as nothing else', reached.length > 0 && reached.every((request) => request.userId === own))
      check('which is not the name of the site\'s own tabs, of a Web3site\'s tabs under the whole-browser tunnel, nor of its resolver',
        own !== signInOf(app, ORIGIN).userId && own !== signInOf(app, SHARED_ORIGIN).userId && own !== signInOf(app, identityOf(RESOLVER)).userId &&
        socks.requests.every((request) => request.userId !== signInOf(app, ORIGIN).userId) && reached.every((request) => request.userId !== signInOf(app, SHARED_ORIGIN).userId))

      const viaFetch = await hostCall<Fetched>(app, NODE, 'probeFetch', `${explorerUrl}/blocks/tip/height`)
      check(`the page's own fetch reaches the explorer the same way (${JSON.stringify(viaFetch)})`, viaFetch.ok && viaFetch.status === 200 && viaFetch.text === String(TIP_HEIGHT))
      check('and signs in as the node too', socks.requests.filter((request) => request.destination === EXPLORER).every((request) => request.userId === own))

      const lan: Array<readonly [string, Attempt]> = []
      for (const host of LAN_TARGETS) lan.push([host, await hostCall<Attempt>(app, NODE, 'probeNet', { kind: 'connect', host, port: 80 })])
      lan.push(['secure 10.0.0.1', await hostCall<Attempt>(app, NODE, 'probeNet', { kind: 'connectSecure', host: '10.0.0.1', port: 443 })])
      check(`the local network is refused by the broker with the loopback seam on (${JSON.stringify(lan)})`, lan.every(([, attempt]) => !attempt.ok && attempt.code === 'denied'))
      const fetched = await hostCall<Fetched>(app, NODE, 'probeFetch', 'http://10.0.0.1:81/')
      check(`a fetch of it fails: the denied dial is not made natively either (${JSON.stringify(fetched)})`, !fetched.ok)
      check(`and nothing was asked of the tunnel for it (${JSON.stringify(socks.requests.map((request) => request.destination))})`,
        socks.requests.every((request) => request.destination === EXPLORER || !request.destination.startsWith('10.') && !request.destination.startsWith('169.254.') && !request.destination.includes('192.168')))

      await hostCall(app, NODE, 'probeStore', 'the node wrote this')
      check('the sibling of the same site reads nothing the node stored', await hostCall<string | null>(app, RESOLVER, 'probeStore') === null && await hostCall<string | null>(app, NODE, 'probeStore') === 'the node wrote this')

      const fresh = await seam<{ ok: boolean, value?: unknown }>(app, 'routed', { code: BTC, fn: 'getUTXOs', args: ['bc1qnothingatall0000000000000000000000000'], provider: NODE, timeoutMs: 20_000 })
      check(`an address the chain does not know is an empty list (${JSON.stringify(fresh)})`, fresh.ok && JSON.stringify(fresh.value) === '[]')
    } finally {
      await rig.close()
      await socks.close()
      await explorer.close()
    }
  })
}, TEST_TIMEOUT_MS)

const DECLARED = 'esplora.declared.test'
const MAPPED_ONLY = 'esplora.undeclared.test'
const DECLARED_NET = [{ server: `${DECLARED}:443`, why: 'Reads the chain from its block explorer.' }]

it('[app:egress-integration-names-the-servers-it-reaches] a node that lists `net` reaches the servers it names and no other, whether another is mapped to a fixture or not', async () => {
  await runPhase('egress-integration-net', async (check) => {
    const identity = serverIdentity([DECLARED, MAPPED_ONLY])
    const explorer = await startEsploraFixture({ tls: identity })
    const rig = await startRig({ v1: await withDeclaredTree(btcNodeSiteFiles({ esplora: `https://${DECLARED}`, net: DECLARED_NET })) }, {})
    try {
      let app = await launchPhase(rig, { names: { [SITE]: 'v1' } })
      await devGrant(app, grantRequest(ORIGIN, manifestOf('app.orivon.integrations.egress', 'Bitcoin node site')))
      const installed = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['node', 'resolver'])
      if (installed.outcome !== 'installed') throw new Error(`the node and the resolver were not installed: ${JSON.stringify(installed)}`)
      const profile = profileOf(app)
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      // Both names answer from the fixture, so a refusal of the second is the broker's and never the network's.
      app = await launchPhase(rig, { names: { [SITE]: 'v1' }, reuse: profile, env: identity.env({ [`${DECLARED}:443`]: explorer.port, [`${MAPPED_ONLY}:443`]: explorer.port }) })
      const started = await seam<{ ok: boolean }>(app, 'start', NODE)
      if (!started.ok) throw new Error(`the node did not start: ${JSON.stringify(started)}`)
      const surface = await hostCall<Surface>(app, NODE, 'probeSurface')
      check(`the node is handed net with the servers it holds (${JSON.stringify(surface)})`, surface.netKeys.join() === 'connect,connectSecure,listen,listenSecure,lookup,servers,udpBind')

      const utxos = await seam<{ ok: boolean, value?: unknown }>(app, 'routed', { code: BTC, fn: 'getUTXOs', args: [KNOWN_ADDRESS], provider: NODE, timeoutMs: 20_000 })
      check(`the server it names answers it, over https, under its own name (${JSON.stringify([utxos, explorer.requests])})`,
        utxos.ok && Array.isArray(utxos.value) && utxos.value.length === 2 && explorer.requests.some((request) => request.url === `/address/${KNOWN_ADDRESS}/utxo` && request.host === DECLARED))
      const viaFetch = await hostCall<Fetched>(app, NODE, 'probeFetch', `https://${DECLARED}/blocks/tip/height`)
      check(`the page's own fetch reaches it the same way (${JSON.stringify(viaFetch)})`, viaFetch.ok && viaFetch.status === 200 && viaFetch.text === String(TIP_HEIGHT))
      const secure = await hostCall<Attempt>(app, NODE, 'probeNet', { kind: 'connectSecure', host: DECLARED, port: 443 })
      check(`and so is a secure connection to it (${JSON.stringify(secure)})`, secure.ok)

      const reached = explorer.requests.length
      const refused: Array<readonly [string, Attempt]> = [
        ['a server mapped to the same fixture but not named', await hostCall<Attempt>(app, NODE, 'probeNet', { kind: 'connectSecure', host: MAPPED_ONLY, port: 443 })],
        ['the named server on another port', await hostCall<Attempt>(app, NODE, 'probeNet', { kind: 'connectSecure', host: DECLARED, port: 8443 })],
        ['a plain connection to the named server', await hostCall<Attempt>(app, NODE, 'probeNet', { kind: 'connect', host: DECLARED, port: 443 })],
        ['a lookup of the named server', await hostCall<Attempt>(app, NODE, 'probeNet', { kind: 'lookup', hostname: DECLARED })],
        ['a public server nobody mapped', await hostCall<Attempt>(app, NODE, 'probeNet', { kind: 'connectSecure', host: 'example.org', port: 443 })]
      ]
      check(`everything else is refused by the broker (${JSON.stringify(refused)})`, refused.every(([, attempt]) => !attempt.ok && attempt.code === 'denied'))
      const outside = await hostCall<Fetched>(app, NODE, 'probeFetch', `https://${MAPPED_ONLY}/blocks/tip/height`)
      check(`a fetch of the mapped server it did not name fails (${JSON.stringify(outside)})`, !outside.ok)
      check(`and nothing was asked of the fixture by the refused ones (${JSON.stringify(explorer.requests.slice(reached))})`, explorer.requests.length === reached)
    } finally {
      await rig.close()
      await explorer.close()
      identity.close()
    }
  })
}, TEST_TIMEOUT_MS)
