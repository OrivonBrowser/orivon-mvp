// A page host that listens or binds a datagram socket, measured. The page of the node fixture site (test/apps/integrations/node-pages/btc/)
// asks `orivonIntegration.net` for a listener and for a datagram socket at both scopes. The broker answers them for the integration as it
// does for a site: with no grant of the kind held, each is `denied`, and the host's `net` carries the members a page's `orivon.net`
// has for them. Nothing here is a grant of the site: the integration's own principal is the one asked about.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-host-listen-udp.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { btcNodeSiteFiles } from '../apps/integrations/node-pages/btc-site.mjs'
import { seam } from './channel-support.js'

const SITE = 'btcnode.eth'
const ORIGIN = `https://${SITE}`
const NODE = integrationPrincipal(ORIGIN, 'node') ?? ''
const RESOLVER = integrationPrincipal(ORIGIN, 'resolver') ?? ''
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 300_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface Surface { readonly keys: string[], readonly netKeys: string[] }
interface Attempt { readonly ok: boolean, readonly code?: string, readonly localPort?: number }

const hostCall = async <T>(app: ElectronApplication, principal: string, name: string, argument?: unknown): Promise<T> => await seam<T>(app, 'call', principal, name, argument)

it('[app:integration-host-listen-and-udp-need-a-grant] a page host that holds no listen or datagram grant is refused every listener and datagram socket at both scopes, as a site is, and its sibling that holds no network cannot ask', async () => {
  await runPhase('host-listen-udp-refused', async (check) => {
    // A host is given `net` when its declaration declares a socket kind; this one declares a connection and no listener or datagram socket, so it holds neither grant.
    const capabilities = { net: { tcp: { connect: ['127.0.0.1:9'] } } }
    const rig = await startRig({ v1: await withDeclaredTree(btcNodeSiteFiles({ esplora: 'http://127.0.0.1:9', capabilities })) }, {})
    try {
      const app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: ownedByPublisher(SITE) })
      try {
        await devGrant(app, grantRequest(ORIGIN, manifestOf('app.orivon.integrations.listen', 'Node page site')))
        const installed = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['node', 'resolver'])
        if (installed.outcome !== 'installed') throw new Error(`the node and the resolver were not installed: ${JSON.stringify(installed)}`)
        const started = await seam<{ ok: boolean }>(app, 'start', NODE)
        const sibling = await seam<{ ok: boolean }>(app, 'start', RESOLVER)
        if (!started.ok || !sibling.ok) throw new Error(`a host did not start: ${JSON.stringify([started, sibling])}`)

        const surface = await hostCall<Surface>(app, NODE, 'probeSurface')
        check(`the node's net carries the listener and datagram members of a page's orivon.net (${JSON.stringify(surface)})`,
          surface.netKeys.join() === 'connect,connectSecure,listen,listenSecure,lookup,udpBind')
        const asked: Array<readonly [string, Attempt]> = []
        for (const scope of ['local', 'network']) {
          asked.push([`listen ${scope}`, await hostCall<Attempt>(app, NODE, 'probeBind', { kind: 'listen', port: 8080, scope })])
          asked.push([`udpBind ${scope}`, await hostCall<Attempt>(app, NODE, 'probeBind', { kind: 'udpBind', port: 6881, scope })])
        }
        check(`with no grant held, each is denied by the broker, as a site's would be (${JSON.stringify(asked)})`, asked.every(([, attempt]) => !attempt.ok && attempt.code === 'denied'))
        const beside = await hostCall<Attempt>(app, RESOLVER, 'probeBind', { kind: 'listen', port: 8080, scope: 'local' })
        check(`the sibling that holds no network has no way to ask (${JSON.stringify(beside)})`, !beside.ok && beside.code === 'no net')
      } finally {
        await closeElectronApp(app, APP_CLOSE_RACE_MS)
      }
    } finally {
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

// The install writes a principal's socket grants: a page host whose declaration lists `tcp.listen.local` and `udp.bind.local` for a port range
// listens and binds inside it, and is refused outside it, as a site is.
it('[host-listen-and-udp-served-with-a-grant] a page host listens and binds inside the ports of the grants its integration holds, and is refused outside them', async () => {
  await runPhase('host-listen-udp-served', async (check) => {
    const capabilities = { net: { tcp: { listen: { local: ['18080-18090'] } }, udp: { bind: { local: ['18080-18090'] } } } }
    const rig = await startRig({ v1: await withDeclaredTree(btcNodeSiteFiles({ esplora: 'http://127.0.0.1:9', capabilities })) }, {})
    try {
      const app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: ownedByPublisher(SITE) })
      try {
        await devGrant(app, grantRequest(ORIGIN, manifestOf('app.orivon.integrations.listen', 'Node page site')))
        const installed = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['node'])
        if (installed.outcome !== 'installed') throw new Error(`the node was not installed: ${JSON.stringify(installed)}`)
        const started = await seam<{ ok: boolean }>(app, 'start', NODE)
        if (!started.ok) throw new Error(`the host did not start: ${JSON.stringify(started)}`)
        const inside = [await hostCall<Attempt>(app, NODE, 'probeBind', { kind: 'listen', port: 18085, scope: 'local' }), await hostCall<Attempt>(app, NODE, 'probeBind', { kind: 'udpBind', port: 18086, scope: 'local' })]
        check(`inside the ports it holds, a listener and a datagram socket open (${JSON.stringify(inside)})`, inside.every((attempt) => attempt.ok))
        const outside = [await hostCall<Attempt>(app, NODE, 'probeBind', { kind: 'listen', port: 19000, scope: 'local' }), await hostCall<Attempt>(app, NODE, 'probeBind', { kind: 'udpBind', port: 19001, scope: 'local' }), await hostCall<Attempt>(app, NODE, 'probeBind', { kind: 'listen', port: 18085, scope: 'network' })]
        check(`outside them, or at a scope it holds nothing of, each is denied (${JSON.stringify(outside)})`, outside.every((attempt) => !attempt.ok && attempt.code === 'denied'))
      } finally {
        await closeElectronApp(app, APP_CLOSE_RACE_MS)
      }
    } finally {
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

// Two integrations of different sites may declare ranges that overlap: both install, and the first to listen on a port both declare holds it. The other is refused in the answer of a port
// something else holds, never one that names an integration, and listens on another port of its range, or on that port once the first lets it go.
it('[host-listen-ranges-may-overlap] two integrations of different sites whose declared listen ranges overlap both install, and the second to listen on an overlapped port is refused as a port in use while the first holds it', async () => {
  await runPhase('host-listen-ranges-overlap', async (check) => {
    const SECOND_SITE = 'btcnode-two.eth'
    const SECOND_ORIGIN = `https://${SECOND_SITE}`
    const SECOND = integrationPrincipal(SECOND_ORIGIN, 'node') ?? ''
    const siteOf = async (id: string, range: string): Promise<Record<string, string | Uint8Array>> => {
      const files = btcNodeSiteFiles({ esplora: 'http://127.0.0.1:9', capabilities: { net: { tcp: { listen: { local: [range] } } } } })
      return await withDeclaredTree({ ...files, '.well-known/orivon.json': JSON.stringify({ ...JSON.parse(files['.well-known/orivon.json'] ?? '{}'), id }) })
    }
    const rig = await startRig({ v1: await siteOf('btc.node.one', '18100-18110'), v2: await siteOf('btc.node.two', '18105-18115') }, {})
    try {
      const app = await launchPhase(rig, { names: { [SITE]: 'v1', [SECOND_SITE]: 'v2' }, owners: ownedByPublisher(SITE, SECOND_SITE) })
      try {
        for (const [origin, id] of [[ORIGIN, 'app.orivon.integrations.listen.one'], [SECOND_ORIGIN, 'app.orivon.integrations.listen.two']] as const) {
          await devGrant(app, grantRequest(origin, manifestOf(id, 'Node page site')))
          const installed = await seam<{ outcome: string }>(app, 'install', `${origin}/`, ['node'])
          if (installed.outcome !== 'installed') throw new Error(`the node of ${origin} was not installed: ${JSON.stringify(installed)}`)
          const started = await seam<{ ok: boolean }>(app, 'start', integrationPrincipal(origin, 'node') ?? '')
          if (!started.ok) throw new Error(`the host of ${origin} did not start: ${JSON.stringify(started)}`)
        }
        const held = await hostCall<Attempt>(app, NODE, 'probeHold', { port: 18107, scope: 'local' })
        check(`the first listens on a port both ranges hold (${JSON.stringify(held)})`, held.ok && held.localPort === 18107)
        const refused = await hostCall<Attempt>(app, SECOND, 'probeBind', { kind: 'listen', port: 18107, scope: 'local' })
        check(`the second is refused it as a port in use, as a port another program holds is (${JSON.stringify(refused)})`, !refused.ok && refused.code === 'limit')
        const beside = await hostCall<Attempt>(app, SECOND, 'probeBind', { kind: 'listen', port: 18112, scope: 'local' })
        check(`the second listens on another port of its range (${JSON.stringify(beside)})`, beside.ok)
        await hostCall<boolean>(app, NODE, 'probeRelease', 18107)
        const after = await hostCall<Attempt>(app, SECOND, 'probeBind', { kind: 'listen', port: 18107, scope: 'local' })
        check(`once the first lets the port go, the second listens on it (${JSON.stringify(after)})`, after.ok && after.localPort === 18107)
      } finally {
        await closeElectronApp(app, APP_CLOSE_RACE_MS)
      }
    } finally {
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

// A listener a page host holds is reached by the host's main frame alone, and a component's `wasi:sockets` bind and listen are served by the
// same grant: not written yet.
it.todo('[host-component-listen-served-with-a-grant] a component listens and binds inside the ports of the grants its integration holds, and is refused outside them; an accepted connection and a datagram reach its main frame alone')
it.todo('[host-listen-port-closed-to-pages] a page, a site\'s or an app\'s, cannot reach the port a page host listens on under the grant its integration holds, by any spelling of 127.0.0.1, while a listener of a site\'s own stays reachable')
