// An integration that reaches the network, measured. The sockets of an integration's `orivonIntegration.net` and the `fetch` of its page run the check a
// site's `orivon.net` runs, on the patterns the person granted to the integration at install (`capabilities.net.tcp.connect`, `https.connect`): a server is
// reached when a pattern names it, a loopback or private address only when a pattern names that address (`*:*` never covers them), and an integration
// that holds no pattern of a kind is refused every socket of that kind, a name lookup included, with `denied`; one that declares no kind at all is handed no `net`.
//
// The first test is the page node of a Bitcoin node site (test/apps/integrations/node-pages/btc/) answering BTC_NET_0_1 from a block explorer with its own
// `fetch`, which the browser carries over broker sockets filed under the integration. The explorer is on loopback and is named only inside the SOCKS5
// fixture, so a request that reached it was sent to the tunnel, as the integration, and by nothing else. The site's resolver beside it is installed in the
// same prompt and holds no network. Two launches on one profile: the install fetches the site without a tunnel; the run has the whole browser on the
// fixture's tunnel and the nodes setting following it, which is what puts a node's host on the tunnel.
//
// The second test is three launches of the same node on fresh profiles, each with its own declaration:
//   - one `https.connect` pattern: the node reaches that server over https, through the integration test seam (test/support/integration-servers.ts) that
//     stands a fixture in for the name, and no other name (though another name is mapped to the same fixture), no other port, no plain connection and no
//     lookup, and no loopback or private address;
//   - `tcp.connect` patterns that name one loopback address and port, an address a made-up name maps to, and that name on another port, beside `*:*`: the
//     named address and port are served, and the same address on another port, a name that answers loopback (the rebinding answer: a name alone is never
//     evidence that an address was meant) and the private ranges are refused;
//   - no capabilities: the page is handed no `net`, so every socket and lookup answers `no net`, and the fixture, which answers for the name, is asked nothing.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-egress-integration.test.ts
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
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
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { btcNodeSiteFiles } from '../apps/integrations/node-pages/btc-site.mjs'
import { seam } from './channel-support.js'

const SITE = 'btcnode.eth'
const ORIGIN = `https://${SITE}`
/** The account the fixture name's owner record gives: the install proves who publishes the site by it, so its rows are not stopped as an unproven publisher's are. */
const PUBLISHER = `0x${'a1'.repeat(20)}`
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
const PATTERNS_TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 8 + APP_CLOSE_RACE_MS * 6 + 1_200_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface Surface { readonly keys: string[], readonly netKeys: string[], readonly nativeFetch: boolean }
interface Attempt { readonly ok: boolean, readonly code?: string }
interface Fetched { readonly ok: boolean, readonly status?: number, readonly text?: string, readonly error?: string }
/** What the node page's `net` carries when it is handed one: the members of a page's `orivon.net`. */
const NET_KEYS = 'connect,connectSecure,listen,listenSecure,lookup,udpBind'

const hostCall = async <T>(app: ElectronApplication, principal: string, name: string, argument?: unknown): Promise<T> => await seam<T>(app, 'call', principal, name, argument)
const attempt = async (app: ElectronApplication, request: { kind: string, host?: string, port?: number, hostname?: string }): Promise<Attempt> => await hostCall<Attempt>(app, NODE, 'probeNet', request)
/** Whether an attempt was refused by the broker the way a site's is: `denied`, never another answer. */
const denied = (answer: Attempt): boolean => !answer.ok && answer.code === 'denied'
/** Whether an attempt got the answer of a page that holds no `net`: it has nothing to ask with, so the broker is never asked. Exactly this answer, never any other refusal. */
const noNet = (answer: Attempt): boolean => !answer.ok && answer.code === 'no net'

/** Adds `values` to the settings of a profile no browser is running on. */
function setSettings (profile: string, values: Record<string, unknown>): void {
  const file = join(profile, 'settings.json')
  const held = JSON.parse(readFileSync(file, 'utf8')) as { version: number, values: Record<string, unknown> }
  writeFileSync(file, JSON.stringify({ ...held, values: { ...held.values, ...values } }))
}

/** Installs the node and its resolver from the site of `rig` on a fresh profile, closes the browser and hands back the profile for the launch that measures them. */
async function installOnFreshProfile (rig: Rig, appId: string): Promise<string> {
  const app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: PUBLISHER } })
  await devGrant(app, grantRequest(ORIGIN, manifestOf(appId, 'Bitcoin node site')))
  const installed = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['node', 'resolver'])
  if (installed.outcome !== 'installed') throw new Error(`the node and the resolver were not installed: ${JSON.stringify(installed)}`)
  const profile = profileOf(app)
  await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })
  return profile
}

it('[egress-integration] a node page\'s fetch goes over broker sockets to the tunnel under the integration\'s own name, its sibling holds no network, and what its patterns do not name is refused by the broker', async () => {
  await runPhase('egress-integration', async (check) => {
    const explorer = await startEsploraFixture()
    const socks = await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true, names: { [`${EXPLORER}:${String(explorer.port)}`]: { host: '127.0.0.1', port: explorer.port } } })
    const explorerUrl = `http://${EXPLORER}:${String(explorer.port)}`
    // The one pattern the node holds: the explorer by its name and port, which the tunnel resolves.
    const capabilities = { net: { tcp: { connect: [`${EXPLORER}:${String(explorer.port)}`] } } }
    const rig = await startRig({ v1: await withDeclaredTree(btcNodeSiteFiles({ esplora: explorerUrl, capabilities })) }, {})
    try {
      // The install reads the site from the fixture gateway, which a tunnel with no mapping for it would refuse.
      let app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: PUBLISHER } })
      await devGrant(app, grantRequest(ORIGIN, manifestOf('app.orivon.integrations.egress', 'Bitcoin node site')))
      const installed = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['node', 'resolver'])
      if (installed.outcome !== 'installed') throw new Error(`the node and the resolver were not installed: ${JSON.stringify(installed)}`)
      check(`the node and the resolver are installed in one prompt (${JSON.stringify(installed)})`, true)
      const profile = profileOf(app)
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      // A node's host leaves by the tunnel only while the person's nodes setting follows it: what decides its route is its declared type, never the site that offers it.
      setSettings(profile, { 'network.route.kind': 'socks5', 'network.route.proxy': `127.0.0.1:${String(socks.port)}`, 'network.tunnel.everywhere': true, 'network.tunnel.nodes': true })
      app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: PUBLISHER }, reuse: profile })
      const started = await seam<{ ok: boolean }>(app, 'start', NODE)
      const sibling = await seam<{ ok: boolean }>(app, 'start', RESOLVER)
      if (!started.ok || !sibling.ok) throw new Error(`a host did not start: ${JSON.stringify([started, sibling])}`)
      check(`both hosts start (${JSON.stringify([started, sibling])})`, true)

      const nodeSurface = await hostCall<Surface>(app, NODE, 'probeSurface')
      const siblingSurface = await hostCall<Surface>(app, RESOLVER, 'probeSurface')
      check(`only the node is handed net, and its fetch is the routed one (${JSON.stringify([nodeSurface, siblingSurface])})`,
        nodeSurface.keys.join() === 'condition,limit,net,onForget,provide,refusal,report,router,secrets,unavailable,unsent,use,version' && nodeSurface.netKeys.join() === NET_KEYS && !nodeSurface.nativeFetch &&
        siblingSurface.keys.join() === 'condition,limit,onForget,provide,refusal,report,secrets,unavailable,unsent,use,version' && siblingSurface.netKeys.length === 0 && siblingSurface.nativeFetch)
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

      const otherPort = await attempt(app, { kind: 'connect', host: EXPLORER, port: explorer.port + 1 })
      check(`the explorer on a port its pattern does not name is refused, and the tunnel is not asked (${JSON.stringify(otherPort)})`, denied(otherPort) && socks.requests.every((request) => request.port !== explorer.port + 1))

      const lan: Array<readonly [string, Attempt]> = []
      for (const host of LAN_TARGETS) lan.push([host, await attempt(app, { kind: 'connect', host, port: 80 })])
      lan.push(['secure 10.0.0.1', await attempt(app, { kind: 'connectSecure', host: '10.0.0.1', port: 443 })])
      check(`the local network, which no pattern names, is refused by the broker with the tunnel on (${JSON.stringify(lan)})`, lan.every(([, answer]) => denied(answer)))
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
/** A name only Chromium's resolver answers, mapped at launch to a loopback address; no DNS server has heard of it. macOS has no 127.0.0.2. */
const REBIND = 'rebind.node.test'
const MAPPED = process.platform === 'darwin' ? '127.0.0.1' : '127.0.0.2'

/** A server on `address` that answers every request `answered`, and the requests it saw. */
async function startAnswering (address: string): Promise<{ readonly port: number, readonly requests: string[], close: () => Promise<void> }> {
  const requests: string[] = []
  const server = createServer((request, response) => {
    requests.push(request.headers.host ?? '')
    response.writeHead(200, { 'content-type': 'text/plain' })
    response.end('answered')
  })
  await new Promise<void>((resolve) => { server.listen(0, address, resolve) })
  return { port: (server.address() as AddressInfo).port, requests, close: async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) } }
}

it('[app:egress-integration-names-the-servers-it-reaches] a node reaches the servers its granted patterns name and no other: a named name over https, a named loopback address and port, and nothing for a name or an address no pattern names, whatever else is mapped to a fixture or answers on this machine', async () => {
  // ---- 1. one https.connect pattern: that name is served, every other name, port, kind and address is refused ----
  await runPhase('egress-integration-https', async (check) => {
    const identity = serverIdentity([DECLARED, MAPPED_ONLY])
    const explorer = await startEsploraFixture({ tls: identity })
    const capabilities = { net: { https: { connect: [`${DECLARED}:443`] } } }
    const rig = await startRig({ v1: await withDeclaredTree(btcNodeSiteFiles({ esplora: `https://${DECLARED}`, capabilities })) }, {})
    try {
      const profile = await installOnFreshProfile(rig, 'app.orivon.integrations.egress.https')
      // Both names answer from the fixture, so a refusal of the second is the broker's and never the network's.
      const app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: PUBLISHER }, reuse: profile, env: identity.env({ [`${DECLARED}:443`]: explorer.port, [`${MAPPED_ONLY}:443`]: explorer.port }) })
      const started = await seam<{ ok: boolean }>(app, 'start', NODE)
      if (!started.ok) throw new Error(`the node did not start: ${JSON.stringify(started)}`)
      const surface = await hostCall<Surface>(app, NODE, 'probeSurface')
      check(`the node is handed net, with the members of a page's orivon.net and no list of servers (${JSON.stringify(surface)})`, surface.netKeys.join() === NET_KEYS)

      const utxos = await seam<{ ok: boolean, value?: unknown }>(app, 'routed', { code: BTC, fn: 'getUTXOs', args: [KNOWN_ADDRESS], provider: NODE, timeoutMs: 20_000 })
      check(`the server its pattern names answers it, over https, under its own name (${JSON.stringify([utxos, explorer.requests])})`,
        utxos.ok && Array.isArray(utxos.value) && utxos.value.length === 2 && explorer.requests.some((request) => request.url === `/address/${KNOWN_ADDRESS}/utxo` && request.host === DECLARED))
      const viaFetch = await hostCall<Fetched>(app, NODE, 'probeFetch', `https://${DECLARED}/blocks/tip/height`)
      check(`the page's own fetch reaches it the same way (${JSON.stringify(viaFetch)})`, viaFetch.ok && viaFetch.status === 200 && viaFetch.text === String(TIP_HEIGHT))
      const secure = await attempt(app, { kind: 'connectSecure', host: DECLARED, port: 443 })
      check(`and so is a secure connection to it (${JSON.stringify(secure)})`, secure.ok)

      const reached = explorer.requests.length
      const refused: Array<readonly [string, Attempt]> = [
        ['a server mapped to the same fixture but not named', await attempt(app, { kind: 'connectSecure', host: MAPPED_ONLY, port: 443 })],
        ['the named server on another port', await attempt(app, { kind: 'connectSecure', host: DECLARED, port: 8443 })],
        ['a plain connection to the named server', await attempt(app, { kind: 'connect', host: DECLARED, port: 443 })],
        ['a lookup of the named server', await attempt(app, { kind: 'lookup', hostname: DECLARED })],
        ['a public server nobody mapped', await attempt(app, { kind: 'connectSecure', host: 'example.org', port: 443 })],
        ['the loopback address the fixture listens on, which no pattern names', await attempt(app, { kind: 'connect', host: '127.0.0.1', port: explorer.port })],
        ['a private address', await attempt(app, { kind: 'connect', host: '192.168.1.1', port: 443 })],
        ['a private address over https', await attempt(app, { kind: 'connectSecure', host: '10.0.0.1', port: 443 })]
      ]
      check(`everything else is refused by the broker, as a site's would be (${JSON.stringify(refused)})`, refused.every(([, answer]) => denied(answer)))
      const outside = await hostCall<Fetched>(app, NODE, 'probeFetch', `https://${MAPPED_ONLY}/blocks/tip/height`)
      check(`a fetch of the mapped server it did not name fails (${JSON.stringify(outside)})`, !outside.ok)
      check(`and nothing was asked of the fixture by the refused ones (${JSON.stringify(explorer.requests.slice(reached))})`, explorer.requests.length === reached)
    } finally {
      await rig.close()
      await explorer.close()
      identity.close()
    }
  })

  // ---- 2. tcp.connect patterns that name loopback addresses, beside `*:*` that never covers loopback ----
  await runPhase('egress-integration-loopback', async (check) => {
    const named = await startEsploraFixture()
    const unnamed = await startEsploraFixture()
    const byAddress = await startAnswering(MAPPED)
    const byName = await startAnswering(MAPPED)
    const namedUrl = `http://127.0.0.1:${String(named.port)}`
    const capabilities = { net: { tcp: { connect: [`127.0.0.1:${String(named.port)}`, `${MAPPED}:${String(byAddress.port)}`, `${REBIND}:${String(byName.port)}`, '*:*'] } } }
    const rig = await startRig({ v1: await withDeclaredTree(btcNodeSiteFiles({ esplora: namedUrl, capabilities })) }, {})
    try {
      const profile = await installOnFreshProfile(rig, 'app.orivon.integrations.egress.loopback')
      const app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: PUBLISHER }, reuse: profile, args: [`--host-resolver-rules=MAP ${REBIND} ${MAPPED}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`] })
      const started = await seam<{ ok: boolean }>(app, 'start', NODE)
      if (!started.ok) throw new Error(`the node did not start: ${JSON.stringify(started)}`)

      const utxos = await seam<{ ok: boolean, value?: unknown }>(app, 'routed', { code: BTC, fn: 'getUTXOs', args: [KNOWN_ADDRESS], provider: NODE, timeoutMs: 20_000 })
      check(`the loopback address and port a pattern names answer the node's read (${JSON.stringify([utxos, named.requests])})`,
        utxos.ok && Array.isArray(utxos.value) && utxos.value.length === 2 && named.requests.some((request) => request.url === `/address/${KNOWN_ADDRESS}/utxo` && request.host === `127.0.0.1:${String(named.port)}`))
      const plain = await attempt(app, { kind: 'connect', host: '127.0.0.1', port: named.port })
      check(`and a plain connection to it opens (${JSON.stringify(plain)})`, plain.ok)
      const viaFetch = await hostCall<Fetched>(app, NODE, 'probeFetch', `${namedUrl}/blocks/tip/height`)
      check(`the page's own fetch reaches it too (${JSON.stringify(viaFetch)})`, viaFetch.ok && viaFetch.status === 200 && viaFetch.text === String(TIP_HEIGHT))
      const mapped = await hostCall<Fetched>(app, NODE, 'probeFetch', `http://${REBIND}:${String(byAddress.port)}/`)
      check(`a name that maps to a loopback address a pattern names is reached, by the broker, under that name (${JSON.stringify([mapped, byAddress.requests])})`,
        mapped.ok && mapped.text === 'answered' && byAddress.requests.length === 1 && byAddress.requests[0] === `${REBIND}:${String(byAddress.port)}`)

      const refused: Array<readonly [string, Attempt]> = [
        ['the same loopback address on a port no pattern names', await attempt(app, { kind: 'connect', host: '127.0.0.1', port: unnamed.port })],
        ['a name that answers loopback, which a wildcard does not cover', await attempt(app, { kind: 'connect', host: 'localhost', port: unnamed.port })],
        ['a secure connection to loopback, no https pattern being held', await attempt(app, { kind: 'connectSecure', host: '127.0.0.1', port: unnamed.port })],
        ['the local network', await attempt(app, { kind: 'connect', host: '192.168.1.1', port: 80 })],
        ['a link-local address', await attempt(app, { kind: 'connect', host: '169.254.169.254', port: 80 })],
        ['a private range', await attempt(app, { kind: 'connect', host: '10.0.0.1', port: 80 })]
      ]
      check(`a loopback address no pattern names and the private ranges are refused though \`*:*\` is held (${JSON.stringify(refused)})`, refused.every(([, answer]) => denied(answer)))
      const outside = await hostCall<Fetched>(app, NODE, 'probeFetch', `http://127.0.0.1:${String(unnamed.port)}/blocks/tip/height`)
      check(`a fetch of the loopback port no pattern names fails (${JSON.stringify(outside)})`, !outside.ok)
      check(`and nothing reached the fixture on it (${JSON.stringify(unnamed.requests)})`, unnamed.requests.length === 0)
      const rebound = await hostCall<Fetched>(app, NODE, 'probeFetch', `http://${REBIND}:${String(byName.port)}/`)
      check(`a pattern that names only a name does not reach the loopback address the name answers, and nothing is sent there (${JSON.stringify([rebound, byName.requests])})`, !rebound.ok && byName.requests.length === 0)
    } finally {
      await rig.close()
      await byName.close()
      await byAddress.close()
      await unnamed.close()
      await named.close()
    }
  })

  // ---- 3. no capabilities: the declaration lists no kind of socket, so its page is handed no `net` and nothing is reached, though a fixture answers for the name ----
  await runPhase('egress-integration-no-grant', async (check) => {
    const identity = serverIdentity([DECLARED])
    const explorer = await startEsploraFixture({ tls: identity })
    const rig = await startRig({ v1: await withDeclaredTree(btcNodeSiteFiles({ esplora: `https://${DECLARED}` })) }, {})
    try {
      const profile = await installOnFreshProfile(rig, 'app.orivon.integrations.egress.none')
      const app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: PUBLISHER }, reuse: profile, env: identity.env({ [`${DECLARED}:443`]: explorer.port }) })
      const started = await seam<{ ok: boolean }>(app, 'start', NODE)
      if (!started.ok) throw new Error(`the node did not start: ${JSON.stringify(started)}`)
      const surface = await hostCall<Surface>(app, NODE, 'probeSurface')
      check(`a node that declares no kind of socket is handed no net (${JSON.stringify(surface)})`, !surface.keys.includes('net') && surface.netKeys.length === 0)
      const refused: Array<readonly [string, Attempt]> = [
        ['a secure connection to a name the test seam maps to a fixture', await attempt(app, { kind: 'connectSecure', host: DECLARED, port: 443 })],
        ['a plain connection to the fixture on loopback', await attempt(app, { kind: 'connect', host: '127.0.0.1', port: explorer.port })],
        ['a lookup', await attempt(app, { kind: 'lookup', hostname: DECLARED })],
        ['a public address', await attempt(app, { kind: 'connect', host: '93.184.216.34', port: 80 })]
      ]
      check(`with no pattern of any kind held, the page has no net to ask with: every socket and lookup answers no net, which is not the broker's denial (${JSON.stringify(refused)})`, refused.length === 4 && refused.every(([, answer]) => noNet(answer)))
      const read = await seam<{ ok: boolean, value?: unknown }>(app, 'routed', { code: BTC, fn: 'getBlockHeight', args: [], provider: NODE, timeoutMs: 20_000 })
      check(`so the node cannot read the chain (${JSON.stringify(read)})`, !read.ok)
      check(`and the fixture was asked nothing (${JSON.stringify(explorer.requests)})`, explorer.requests.length === 0)
    } finally {
      await rig.close()
      await explorer.close()
      identity.close()
    }
  })
}, PATTERNS_TEST_TIMEOUT_MS)
