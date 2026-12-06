// A network node that is a WebAssembly component, installed from a site and run in its host's Worker with the browser's sockets. The
// site (test/apps/integrations/echo-net-component/) defines ECHO_NET_0_1@echo-net-component.eth and offers two nodes that provide it
// from one component. Its wasi:sockets connect reaches a loopback echo through broker sockets filed under the integration, with the
// whole browser on a SOCKS5 tunnel that sees the integration's own user name and nothing of the site's. The declaration holds one
// `tcp.connect` pattern, the public address the tunnel maps to the echo, so the local network, the loopback echo itself (which no
// pattern names), a listener and a datagram socket are refused; the component's files are its declaration's alone; a grant taken back under an open
// socket ends the component, and the Worker that replaces it has no sockets. The same component declared as a logic integration is
// refused at install and leaves nothing behind. Calls are made by the test build's seam, standing in for the browser's channel.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-component-egress.test.ts
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import type { AddressInfo, Server } from 'node:net'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import type { IntegrationHostSeam } from '../../src/main/dev/dev-integration-install.js'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { integrationIdentityKey, integrationOf } from '../../src/main/route/integration-identity.js'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, runPhase, signInOf } from '../support/e2e-helpers.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { ECHO_NET_CODE, ECHO_LOGIC_SITE, ECHO_NET_SITE, echoNetSiteFiles } from '../apps/integrations/echo-net-component/site.mjs'

const ORIGIN = `https://${ECHO_NET_SITE}`
const NODE = integrationPrincipal(ORIGIN, 'echo') ?? ''
const SECOND = integrationPrincipal(ORIGIN, 'echo2') ?? ''
/** Reached only through the tunnel, where the fixture maps it to the loopback echo: nothing answers there. */
const PUBLIC_ADDRESS = '93.184.216.34'
/** The loopback address the echo listens on, which no pattern of the declaration names. */
const LOOPBACK = '127.0.0.1'
const LAN_TARGETS = ['10.0.0.1', '169.254.169.254', '192.168.1.1']
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 600_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

async function seam<T> (app: ElectronApplication, method: keyof IntegrationHostSeam, ...args: unknown[]): Promise<T> {
  return await app.evaluate(async (_electron, [name, params]) => {
    const found = (globalThis as unknown as { __orivonDevIntegrationHosting?: Record<string, (...rest: unknown[]) => unknown> }).__orivonDevIntegrationHosting
    if (found === undefined) throw new Error('the integration hosting seam is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    return await found[name as string]!(...(params as unknown[]))
  }, [method, args] as const) as T
}

type Answer = { ok: true, value: unknown } | { ok: false, code: unknown, message: string }
interface Installed { readonly outcome: string, readonly ids?: string[], readonly refusals?: Array<{ code: string, words: string }> }
interface Facts { readonly url: string, readonly pid: number, readonly type: string, readonly storagePath: string | null }

const call = async (app: ElectronApplication, principal: string, fn: string, args: unknown[] = [], deadlineMs = 15_000): Promise<Answer> =>
  await seam<Answer>(app, 'callProvided', principal, ECHO_NET_CODE, fn, args, deadlineMs)

/** A TCP server that sends back what it is sent, and the connections it has seen. */
async function startEcho (): Promise<{ port: number, connections: () => number, close: () => Promise<void> }> {
  let seen = 0
  const server: Server = createServer((socket) => { seen += 1; socket.on('error', () => undefined); socket.pipe(socket) })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return {
    port: (server.address() as AddressInfo).port,
    connections: () => seen,
    close: async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }) }) }
  }
}

/** Adds `values` to the settings of a profile no browser is running on. */
function setSettings (profile: string, values: Record<string, unknown>): void {
  const file = join(profile, 'settings.json')
  const held = JSON.parse(readFileSync(file, 'utf8')) as { version: number, values: Record<string, unknown> }
  writeFileSync(file, JSON.stringify({ ...held, values: { ...held.values, ...values } }))
}

/** The key the tunnel's sign-in of an integration is made from. */
const identityOf = (principal: string): string => {
  const parsed = integrationOf(principal)
  if (parsed === undefined) throw new Error(`not an integration principal: ${principal}`)
  return integrationIdentityKey(parsed)
}
const bundleFolder = (userData: string, origin: string): string => join(userData, 'integrations', 'bundles', originHash(origin))
/** Every file kept for an origin's bundle; an empty folder is not a file. */
const filesKept = (userData: string, origin: string): string[] => {
  const folder = bundleFolder(userData, origin)
  return existsSync(folder) ? readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((name) => statSync(join(folder, name)).isFile()) : []
}

it('[component-egress] a component node\'s sockets are the integration\'s own broker sockets, and a grant taken back stops it', async () => {
  await runPhase('component-egress', async (check) => {
    const echo = await startEcho()
    const socks = await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true, names: { [`${PUBLIC_ADDRESS}:${String(echo.port)}`]: { host: '127.0.0.1', port: echo.port } } })
    // The one network the nodes declare: a plain connection to the public address, on the echo's port, which the tunnel maps to the echo.
    const capabilities = { net: { tcp: { connect: [`${PUBLIC_ADDRESS}:${String(echo.port)}`] } } }
    const rig = await startRig({ node: await withDeclaredTree(echoNetSiteFiles({ capabilities })), logic: await withDeclaredTree(echoNetSiteFiles({ variant: 'logic' })) }, {})
    try {
      let app = await launchPhase(rig, { names: { [ECHO_NET_SITE]: 'node', [ECHO_LOGIC_SITE]: 'logic' }, owners: ownedByPublisher(ECHO_NET_SITE, ECHO_LOGIC_SITE) })
      const refused = await seam<Installed>(app, 'install', `https://${ECHO_LOGIC_SITE}/`)
      check(`the same component declared as a logic integration is refused at install, naming its sockets (${JSON.stringify(refused.refusals)})`,
        refused.outcome === 'refused' && refused.refusals?.[0]?.code === 'glue-refused' && /wasi:sockets\/tcp/.test(refused.refusals[0].words))
      const installed = await seam<Installed>(app, 'install', `${ORIGIN}/`, ['echo-standard', 'echo', 'echo2'])
      if (installed.outcome !== 'installed') throw new Error(`the node was not installed: ${JSON.stringify(installed)}`)
      check(`the node is installed with its network, twice, as two integrations of one site (${JSON.stringify(installed)})`, installed.outcome === 'installed')
      const profile = profileOf(app)
      check('and the refused site left no file behind', filesKept(profile, `https://${ECHO_LOGIC_SITE}`).length === 0)
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      setSettings(profile, { 'network.route.kind': 'socks5', 'network.route.proxy': `127.0.0.1:${String(socks.port)}`, 'network.tunnel.everywhere': true })
      app = await launchPhase(rig, { names: { [ECHO_NET_SITE]: 'node' }, owners: ownedByPublisher(ECHO_NET_SITE), reuse: profile })
      const started = await seam<{ ok: boolean }>(app, 'start', NODE)
      const sibling = await seam<{ ok: boolean }>(app, 'start', SECOND)
      const hosts = await seam<Facts[]>(app, 'hosts')
      check(`both hosts start, each in a session of its own (${JSON.stringify(hosts.map((host) => host.storagePath))})`,
        started.ok && sibling.ok && hosts.length === 2 && new Set(hosts.map((host) => host.storagePath)).size === 2 && hosts.every((host) => host.storagePath !== null))
      check('no Worker has been started: the first call starts it', await seam<number>(app, 'componentWorkers', NODE) === 0)

      const echoed = await call(app, NODE, 'echo', [PUBLIC_ADDRESS, echo.port, new Uint8Array([1, 2, 3, 4, 5])])
      check(`wasi:sockets connects from inside the Worker and the echo comes back (${JSON.stringify(echoed)})`, echoed.ok && Object.values(echoed.value as object).join() === '1,2,3,4,5')
      const own = signInOf(app, identityOf(NODE)).userId
      const reached = socks.requests.filter((request) => request.destination === PUBLIC_ADDRESS && request.port === echo.port)
      check(`the tunnel was asked for it, signed in as the integration and as nothing else (${JSON.stringify(reached.map((request) => request.userId))})`,
        reached.length > 0 && reached.every((request) => request.userId === own))
      check('which is neither the name of the site\'s own tabs nor of its second node', own !== signInOf(app, ORIGIN).userId && own !== signInOf(app, identityOf(SECOND)).userId && socks.requests.every((request) => request.userId !== signInOf(app, ORIGIN).userId))
      check('and the echo server saw one connection', echo.connections() === 1)

      const lan = await Promise.all(LAN_TARGETS.map(async (host) => [host, await call(app, NODE, 'probe', [host, 80])] as const))
      check(`the local network is refused by the broker (${JSON.stringify(lan)})`, lan.every(([, answer]) => answer.ok && answer.value === 'PermissionDenied'))
      const loopback = await call(app, NODE, 'probe', [LOOPBACK, echo.port])
      check(`so is the loopback address the echo listens on, which no pattern names, and the echo saw no second connection (${JSON.stringify(loopback)})`, loopback.ok && loopback.value === 'PermissionDenied' && echo.connections() === 1)
      check(`and nothing was asked of the tunnel for any of them (${JSON.stringify(socks.requests.map((request) => request.destination))})`,
        socks.requests.every((request) => request.destination === PUBLIC_ADDRESS || !LAN_TARGETS.includes(request.destination) && request.destination !== LOOPBACK))
      const bound = await call(app, NODE, 'bind')
      const datagram = await call(app, NODE, 'datagram')
      check(`a listener is refused on every interface and on loopback, and a datagram socket is not supported (${JSON.stringify([bound, datagram])})`,
        bound.ok && bound.value === 'any:PermissionDenied,loopback:PermissionDenied' && datagram.ok && datagram.value === 'Unsupported')

      await call(app, NODE, 'put', ['the first node wrote this'])
      const kept = await call(app, NODE, 'get')
      const other = await call(app, SECOND, 'get')
      check(`the second node of the same site reads nothing the first one stored (${JSON.stringify([kept, other])})`, kept.ok && kept.value === 'the first node wrote this' && other.ok && other.value === null)

      const workers = await seam<number>(app, 'componentWorkers', NODE)
      const connectionsBefore = echo.connections()
      const holding = call(app, NODE, 'hold', [PUBLIC_ADDRESS, echo.port], 30_000)
      for (let wait = 0; echo.connections() === connectionsBefore && wait < 100; wait += 1) await new Promise<void>((resolve) => { setTimeout(resolve, 100) })
      await seam(app, 'takeBackNetwork', NODE)
      const ended = await holding
      check(`taking the network grant back under an open socket stops the component, which does not retry (${JSON.stringify(ended)})`, !ended.ok && ended.code === 'unavailable')
      const requestsAfter = socks.requests.length
      const afterTakeBack = await call(app, NODE, 'echo', [PUBLIC_ADDRESS, echo.port, new Uint8Array([1])])
      const workersAfter = await seam<number>(app, 'componentWorkers', NODE)
      check(`the next Worker is built without sockets and its component is refused (${JSON.stringify({ afterTakeBack, workers, workersAfter, asked: socks.requests.length - requestsAfter })})`,
        !afterTakeBack.ok && workersAfter === workers + 1 && socks.requests.length === requestsAfter)
      const siblingStill = await call(app, SECOND, 'echo', [PUBLIC_ADDRESS, echo.port, new Uint8Array([7])])
      check(`while the second node, which still holds its network, goes on (${JSON.stringify(siblingStill)})`, siblingStill.ok)
    } finally {
      await rig.close()
      await socks.close()
      await echo.close()
    }
  })
}, TEST_TIMEOUT_MS)
