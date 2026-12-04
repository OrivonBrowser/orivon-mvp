// A page host that listens or binds a datagram socket, measured. The page of a Bitcoin node site (test/apps/integrations/node-pages/btc/)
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
import { launchPhase, startRig } from '../web3/app-update-support.js'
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
    const rig = await startRig({ v1: await withDeclaredTree(btcNodeSiteFiles({ esplora: 'http://127.0.0.1:9' })) }, {})
    try {
      const app = await launchPhase(rig, { names: { [SITE]: 'v1' } })
      try {
        await devGrant(app, grantRequest(ORIGIN, manifestOf('app.orivon.integrations.listen', 'Bitcoin node site')))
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

// Needs the install to write a principal's socket grants (extraction step P1c), which nothing writes yet: a host holding `tcp.listen.local`
// for a port range listens inside it and is refused outside it, an accepted connection and a datagram reach its main frame alone, and a
// component's `wasi:sockets` bind and listen are served by the same grant.
it.todo('[host-listen-and-udp-served-with-a-grant] a page host and a component listen and bind inside the ports of the grants their integration holds, and are refused outside them')
it.todo('[host-listen-port-closed-to-pages] a page, a site\'s or an app\'s, cannot reach the port a page host listens on under the grant its integration holds, by any spelling of 127.0.0.1, while a listener of a site\'s own stays reachable')
