// The child processes of a website in a tunnel leave by it as its page does: the child's own script, every fetch, a WebSocket
// and `orivon.net`, whether the tunnel is the tab's choice or the website's own entry. The website's name leads a direct
// request to one server and the SOCKS5 fixture sends a tunnelled one to another, so each request is counted where it went.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-tunnelled-website-children.test.ts
import { writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { bundleForApp } from '../node-runtime/pinned-app.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { delay } from '../support/smoke-helpers.mjs'
import { appManifest, grantApp } from './app-behaviour-support.js'
import { counting, giveProxy, HERE, newTab, openSite, website } from './tab-tunnel-support.js'
import type { Counting, Website } from './tab-tunnel-support.js'
import type { ChildAsk, ChildTold } from './tunnelled-children-entry.js'

const SITE = 'site.socks.test'
const THIRD = 'third.socks.test'
/** A host the website holds no grant for. */
const OTHER = 'other.socks.test'

let socks: Socks5Fixture
let directly: Website
let tunnelled: Website
let peer: Counting
let throughPeer: Counting
/** What each server was asked for: a path, `third` for the other host, `socket` for the WebSocket. */
const asked = { directly: [] as string[], tunnelled: [] as string[] }
let files: Record<string, Uint8Array>

function answering (log: string[]): (request: IncomingMessage, response: ServerResponse) => void {
  return (request, response) => {
    const path = request.headers.host?.startsWith(THIRD) === true ? 'third' : request.url ?? ''
    log.push(path)
    const file = files[path]
    if (file !== undefined) {
      response.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' })
      response.end(file)
      return
    }
    const target = path === '/moved' ? '/arrived' : path === '/away' ? `http://${OTHER}:${String(directly.port)}/` : undefined
    if (target !== undefined) {
      response.writeHead(302, { location: target, 'cache-control': 'no-store' })
      response.end()
      return
    }
    response.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store', 'access-control-allow-origin': '*' })
    if (request.method === 'POST') { request.pipe(response); return }
    response.end(path === '/' ? '<!doctype html><title>children</title><body><script src="/app.js"></script></body>' : path)
  }
}

beforeAll(async () => {
  files = {
    '/app.js': await bundleForApp(fileURLToPath(new URL('./tunnelled-children-entry.ts', import.meta.url))),
    '/child.js': await bundleForApp(fileURLToPath(new URL('./tunnelled-children-program.ts', import.meta.url)), 'esm')
  }
  directly = await website(answering(asked.directly))
  tunnelled = await website(answering(asked.tunnelled))
  for (const [one, log] of [[directly, asked.directly], [tunnelled, asked.tunnelled]] as const) one.server.on('upgrade', (_request, socket) => { log.push('socket'); socket.destroy() })
  ;[peer, throughPeer] = [await counting(), await counting()]
  socks = await startSocks5Fixture({
    preferAuth: true,
    refuseUnmapped: true,
    names: {
      [`${SITE}:${String(directly.port)}`]: { host: '127.0.0.1', port: tunnelled.port },
      [`${THIRD}:${String(directly.port)}`]: { host: '127.0.0.1', port: tunnelled.port },
      [`${String(HERE)}:${String(peer.port)}`]: { host: '127.0.0.1', port: throughPeer.port }
    }
  })
}, 120_000)

afterAll(async () => {
  for (const one of [socks, directly, tunnelled, peer, throughPeer]) await one.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const CHILD_ASKS = ['/child.js', '/from-the-child', '/moved', '/arrived', '/away', 'third', 'socket']

/** Starts a child in a tab of the website, and what each server was asked by it. */
async function childOf (how: 'entry' | 'tab' | 'beside'): Promise<{ told: ChildTold, direct: string[], proxied: string[], peers: { direct: number, proxied: number } }> {
  const url = `http://${SITE}:${String(directly.port)}/`
  const origin = new URL(url).origin
  const { app, chrome } = await launchShell({
    args: [`--host-resolver-rules=MAP ${SITE} 127.0.0.1, MAP ${THIRD} 127.0.0.1, MAP ${OTHER} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`],
    seedProfile: async (userDataDir) => {
      writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 1, values: { 'network.route.proxy': `127.0.0.1:${String(socks.port)}` } }))
      if (how === 'entry') writeFileSync(join(userDataDir, 'routes.json'), JSON.stringify({ version: 1, profiles: 1, kinds: 1, origins: [origin], via: { [origin]: 'socks5' }, off: [], apart: [], apartProxy: [], apartDirect: [] }))
    }
  })
  try {
    const connect = [`${String(HERE)}:${String(peer.port)}`, `${THIRD}:${String(directly.port)}`]
    await grantApp(app, origin, appManifest('tunnelled-children', { net: { tcp: { connect } } }), [{ capability: 'tcp.connect', patterns: connect }])
    const run = async (view: Awaited<ReturnType<typeof openSite>>): Promise<ChildTold> => {
      const ask: ChildAsk = { site: origin, host: String(HERE), port: peer.port, third: `http://${THIRD}:${String(directly.port)}/`, ungranted: `http://${OTHER}:${String(directly.port)}/` }
      return await view.evaluate(async (given) => await (window as unknown as { child: { run: (a: ChildAsk) => Promise<ChildTold> } }).child.run(given), ask)
    }
    const others = []
    if (how === 'tab') await giveProxy(app, chrome)
    if (how === 'beside') {
      // A direct tab of the website with a child of its own, whose host is there first.
      const plain = await openSite(app, chrome, url, 'children', 'child')
      await run(plain)
      others.push(plain)
      await newTab(chrome)
      await giveProxy(app, chrome)
    }
    const view = await openSite(app, chrome, url, 'children', 'child', others)
    asked.directly.length = 0
    asked.tunnelled.length = 0
    const peers = { direct: peer.connections(), proxied: throughPeer.connections() }
    const told = await run(view)
    await delay(500)
    const of = (log: string[]): string[] => CHILD_ASKS.filter((one) => log.includes(one))
    return { told, direct: of(asked.directly), proxied: of(asked.tunnelled), peers: { direct: peer.connections() - peers.direct, proxied: throughPeer.connections() - peers.proxied } }
  } finally {
    await closeElectron(app)
  }
}

async function allThroughTheTunnel (how: 'entry' | 'tab' | 'beside'): Promise<void> {
  expect(HERE, 'this computer has a LAN address for the test to reach').toBeDefined()
  const { told, direct, proxied, peers } = await childOf(how)
  expect({ direct, proxied, peers }, JSON.stringify(told)).toEqual({ direct: [], proxied: CHILD_ASKS, peers: { direct: 0, proxied: 1 } })
  expect(told).toMatchObject({ fetch: 'sent by the child', third: 'third', ungranted: expect.stringMatching(/^(403|failed)/), moved: '/arrived', away: expect.stringMatching(/^(403|failed)/), socket: 'open' })
}

it('[app:tunnelled-website-children-leave-through-the-tunnel] the child process of a website with a tunnel of its own sends everything through that tunnel, and nothing directly', async () => {
  await allThroughTheTunnel('entry')
}, QA_TEST_TIMEOUT_MS)

it('[app:tunnelled-website-children-leave-through-the-tunnel] the child process of a website in a tab set to a tunnel sends everything through that tunnel, and nothing directly', async () => {
  await allThroughTheTunnel('tab')
}, QA_TEST_TIMEOUT_MS)

it('[app:tunnelled-website-children-leave-through-the-tunnel] so does one started beside a direct tab of the same website that started a child first', async () => {
  await allThroughTheTunnel('beside')
}, QA_TEST_TIMEOUT_MS)
