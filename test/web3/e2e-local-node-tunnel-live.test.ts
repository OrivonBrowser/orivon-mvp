// The local nodes through the real Nym tunnel, live and opt-in (ORIVON_NYM_LIVE=1; CI never sets it). Cold launches time the
// same two blocks asked of the IPFS node's own API (a small block the public network holds widely, and the directory of an
// app the project pins on its VPS) and the tab load of that app: the node through the tunnel (the whole browser on it, which the node's site follows),
// the gateways through the tunnel (the node switched off, which is what the browser did before the nodes could run through it)
// and the node directly (its site set to no tunnel). The IPFS node is the page of an installed integration, so it is not a process of its own: its sockets are opened by the
// browser's process, and the operating system's table, listed at ten-second samples for that process, shows what the node reaches. In the first, none may leave this computer, and turning the
// whole-browser tunnel off and on moves the node's connections to the right path (the broker ends its sockets at each change and the node dials again). A last
// launch opens a bzz:// site through the Swarm node, which is still a process of its own. The module files are the ones the build pins, or the directories
// ORIVON_NYM_TUNNEL_DIR and ORIVON_IPFS_NODE_DIR name. Needs the e2e build first and the network.
//
//   ORIVON_NYM_LIVE=1 node scripts/build/build-e2e.mjs && ORIVON_NYM_LIVE=1 node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-local-node-tunnel-live.test.ts
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../support/launch-env.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { launchShell } from '../support/qa-helpers.js'
import { shoot } from '../support/auth-support.js'
import { activeTabInfo, delay, evaluateRetrying, findViewShowing, waitFor } from '../support/smoke-helpers.mjs'
import { referenceCid } from '../../src/packages/swarm/library/reference.js'
import { DEFAULT_LOAD_ORDER, encodeLoadOrder } from '../../src/protocols/resolution/load-order.js'
import { IPFS_NODE_ORIGIN, NODE_API_PORT, leaving, listensOn, seedOutsideTunnel, socketsOf } from './local-node-route-support.js'
import type { Socket } from './local-node-route-support.js'
import { NODE_API, launchOnNetwork, nodeIsReady } from './ipfs-node-page-support.js'
import { withIpfsRows } from '../../src/packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'

const LIVE = process.env['ORIVON_NYM_LIVE'] === '1'
/** An app the project pins on its VPS (Kubo), about 60 KB: its Kubo advertises QUIC and WebRTC addresses only, which the node cannot dial. And a small block the public network holds widely. */
const PROJECT_CID = process.env['ORIVON_LIVE_CID'] ?? 'bafybeibf332zhpwiknyrjxsd56clbwpeyo5prhv2ajifqlggsejzlt6elq'
/** A site published with DNSLink that the public network holds widely, so the node can find it. */
const SITE = 'ipns://docs.ipfs.tech/'
const WIDE_CID = 'bafybeifx7yeb55armcsxwwitkymga5xf53dxiarykms3ygqic223w5sk3m'
/** The Swarm node's name among the browser's processes; the IPFS node has none. */
const SWARM_NODE_NAME = 'Orivon Swarm node'
/** The manifest chunk of a published Swarm site (src/packages/swarm/e2e/e2e-swarm-node-live.test.ts). */
const SWARM_CHUNK = '03b80b08353b288c08b161fcf0e904eff3001c88006bcc7087290929197eb69f'

const summary = (sockets: readonly Socket[]): string => {
  const count = (test: (entry: Socket) => boolean): number => sockets.filter(test).length
  return `${String(sockets.length)} sockets: tcp ${String(count((s) => s.proto === 'tcp'))} (listening ${String(count((s) => s.proto === 'tcp' && s.state === 'LISTEN'))}), udp ${String(count((s) => s.proto === 'udp'))}, leaving this computer ${String(leaving(sockets).length)}`
}

describe.skipIf(!LIVE)('the IPFS node through the real Nym tunnel', () => {
  let app: ElectronApplication | undefined
  let chrome: Page

  afterEach(async () => {
    await app?.close().catch(() => {})
    app = undefined
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  /**
   * The browser with `values` as its settings. `onNetwork` launches without the rule that blackholes names: a node that is not on a route asks the browser's resolver for the names it
   * dials, which a blackhole would leave nothing to answer. `nodeOutside` sets the IPFS node's site to no tunnel while the whole browser is on one, the node connecting directly.
   */
  async function launch (values: Record<string, unknown>, extraEnv: Record<string, string> = {}, options: { readonly onNetwork?: boolean, readonly nodeOutside?: boolean } = {}): Promise<void> {
    const config = {
      env: {
        ...REAL_IPFS_NODE,
        ...extraEnv,
        ...(process.env['ORIVON_NYM_TUNNEL_DIR'] === undefined ? {} : { ORIVON_NYM_TUNNEL_DIR: process.env['ORIVON_NYM_TUNNEL_DIR'] }),
        ...(process.env['ORIVON_IPFS_NODE_DIR'] === undefined ? {} : { ORIVON_IPFS_NODE_DIR: process.env['ORIVON_IPFS_NODE_DIR'] })
      },
      seedProfile: async (userDataDir: string) => {
        writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 1, values }))
        if (options.nodeOutside === true) seedOutsideTunnel(userDataDir, [IPFS_NODE_ORIGIN])
      }
    }
    const launched = options.onNetwork === true ? await launchOnNetwork(config) : await launchShell(config)
    app = launched.app
    chrome = launched.chrome
  }

  /** The browser's own process, which opens the IPFS node's sockets and holds the operating system's record of them. */
  const browserPid = (): number => (app as ElectronApplication).process().pid as number

  /** The pid of a node that is a process of its own (the Swarm node), or undefined while it is not running. */
  const nodePid = async (name: string): Promise<number | undefined> => await (app as ElectronApplication).evaluate(({ app: electronApp }, wanted) => electronApp.getAppMetrics().find((entry) => entry.name === wanted || entry.serviceName === wanted)?.pid, name)

  /** While `open` waits, lists the browser's sockets every ten seconds, so a node that holds none at the end is told from one that never did. */
  async function sampleNode (until: { done: boolean }, leavingSeen: { most: number }): Promise<void> {
    const began = Date.now()
    while (!until.done) {
      await delay(10_000)
      if (until.done) continue
      const sockets = socketsOf(browserPid())
      leavingSeen.most = Math.max(leavingSeen.most, leaving(sockets).length)
      console.log(`[live] +${String(Math.round((Date.now() - began) / 1000))} s browser ${String(browserPid())}: ${summary(sockets)}`)
    }
  }

  async function open (url: string, watch = false): Promise<number> {
    const started = Date.now()
    const until = { done: false }
    const seen = { most: 0 }
    const sampling = watch ? sampleNode(until, seen) : Promise.resolve()
    await clickAddressBarRetrying(chrome, url)
    const loaded = await waitFor(async () => {
      const info = await activeTabInfo(chrome)
      const title = info.title ?? ''
      return (info.address ?? '').startsWith(url.slice(0, 20)) && title !== '' && !/^(New Tab|Cannot .*|.*\.(ipfs|ipns)\.orivon)$/.test(title)
    }, 420_000)
    const ms = Date.now() - started
    until.done = true
    await sampling
    console.log(`[live] ${url.slice(0, 24)}... loaded=${String(loaded)} in ${String(ms)} ms, tab ${JSON.stringify(await activeTabInfo(chrome))}`)
    expect(seen.most, 'at no sample did the browser hold a socket that leaves this computer').toBe(0)
    return loaded ? ms : -1
  }

  /** Asks the IPFS node's own API for a block and says how long it took (-1: it did not arrive). */
  async function blockMs (cid: string, within = 240_000): Promise<number> {
    const started = Date.now()
    try {
      const response = await fetch(`${NODE_API}/ipfs/${cid}?format=raw`, { headers: { accept: 'application/vnd.ipld.raw' }, signal: AbortSignal.timeout(within) })
      const bytes = (await response.arrayBuffer()).byteLength
      console.log(`[live] block ${cid.slice(0, 12)}: ${String(response.status)}, ${String(bytes)} bytes in ${String(Date.now() - started)} ms`)
      return response.ok ? Date.now() - started : -1
    } catch (error) {
      console.log(`[live] block ${cid.slice(0, 12)}: no block within ${String(within / 1000)} s (${error instanceof Error ? error.name : 'error'})`)
      return -1
    }
  }

  /** What the Available networks popup says of each node, with a screenshot when ORIVON_UI_SHOTS_DIR is set. */
  async function networkCards (): Promise<unknown> {
    const shell = app as ElectronApplication
    await chrome.locator('#networks-btn').click()
    expect(await waitFor(() => shell.windows().some((w) => w.url().endsWith('/renderer/networks/index.html') && !w.isClosed()))).toBe(true)
    const popup = shell.windows().find((w) => w.url().endsWith('/renderer/networks/index.html') && !w.isClosed()) as Page
    await popup.waitForSelector('.card')
    const read = await evaluateRetrying(popup, () => Array.from(document.querySelectorAll<HTMLElement>('.card')).map((card) => ({
      name: card.querySelector('.card-name')?.textContent ?? '',
      status: card.querySelector('.card-status')?.textContent ?? '',
      note: card.querySelector('.card-note')?.textContent ?? '',
      metrics: Array.from(card.querySelectorAll('.metrics dt, .metrics dd')).map((m) => m.textContent ?? '').join(' ')
    })))
    await shoot(shell, chrome, popup, 'networks-through-nym')
    await chrome.locator('#networks-btn').click()
    return read
  }

  /** Switches the browser-wide tunnel on the Privacy page. */
  async function flipTunnel (): Promise<void> {
    const shell = app as ElectronApplication
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/privacy') })
    expect(await waitFor(() => shell.windows().some((w) => w.url().startsWith('orivon://settings')))).toBe(true)
    const settings = shell.windows().find((w) => w.url().startsWith('orivon://settings')) as Page
    await settings.waitForSelector('#row-route-everywhere input[type=checkbox]')
    await settings.locator('#row-route-everywhere input[type=checkbox]').click()
    await delay(500)
    await settings.close()
  }

  it('[tunnel on, the node] times two blocks and the tab load through the node, holds no socket that leaves this computer, and keeps every connection on the right path when the setting flips', async () => {
    await launch({ 'network.tunnel.everywhere': true })
    const started = Date.now()
    const loading = open(SITE, true)
    expect(await nodeIsReady(120_000), 'the node was started by the address').toBe(true)
    const wide = await blockMs(WIDE_CID)
    const project = await blockMs(PROJECT_CID, 60_000)
    console.log(`[live] tunnel on, node through Nym: wide block ${String(wide)} ms, project block ${String(project)} ms (after ${String(Date.now() - started)} ms from the address)`)
    const cold = await loading
    console.log(`[live] tunnel on, node through Nym: tab load ${String(cold)} ms`)
    const pid = browserPid()
    console.log(`[live] cards: ${JSON.stringify(await networkCards())}`)
    await delay(3000)
    const routed = socketsOf(pid)
    console.log(`[live] browser ${String(pid)}: ${summary(routed)}`)
    console.log(`[live] sample: ${JSON.stringify(routed.filter((entry) => entry.proto === 'tcp').slice(0, 6))}`)
    expect(listensOn(routed, NODE_API_PORT), 'the node\'s page holds its API port').toBe(true)
    expect(leaving(routed), 'no socket to anything but loopback').toEqual([])

    // The whole browser leaves the tunnel: the broker ends the node's sockets and the node dials again, now directly, still answering its API.
    await flipTunnel()
    const flippedOff = Date.now()
    expect(await nodeIsReady(240_000), 'the node answers after the tunnel was switched off').toBe(true)
    // What a direct node reaches depends on this network (a resolver or a provider that blocks peers), so it is reported, not asserted.
    await waitFor(() => leaving(socketsOf(pid)).length > 0, 90_000)
    console.log(`[live] tunnel off: the node answers ${String(Date.now() - flippedOff)} ms after the flip, browser ${String(pid)}: ${summary(socketsOf(pid))}`)

    // The tunnel is on again: the sockets the node held directly are ended by the change, and the connections it makes now go to the tunnel.
    await flipTunnel()
    const flipped = Date.now()
    expect(await nodeIsReady(240_000), 'the node answers after the tunnel was switched on again').toBe(true)
    const emptied = await waitFor(() => leaving(socketsOf(pid)).length === 0, 120_000)
    console.log(`[live] tunnel on again: no socket leaves after ${String(Date.now() - flipped)} ms, browser ${String(pid)}: ${summary(socketsOf(pid))}`)
    expect(emptied, 'once the tunnel is on again no socket leaves this computer').toBe(true)
    expect(leaving(socketsOf(pid))).toEqual([])
  }, 1_500_000)

  it('[tunnel on, the Swarm node] opens a bzz:// site through the Swarm node, or reports how far it got', async () => {
    await launch({ 'network.tunnel.everywhere': true, 'network.tunnel.nodes': true }, { ORIVON_SWARM_NODE_LOG: '1' })
    const started = Date.now()
    await clickAddressBarRetrying(chrome, `bzz://${SWARM_CHUNK}`)
    const cid = referenceCid(SWARM_CHUNK)
    let page: { title: string, words: string } | undefined
    let askedAt = Date.now()
    const loaded = await waitFor(async () => {
      const shell = app as ElectronApplication
      const view = findViewShowing(shell, chrome, `https://${cid}.bzz.orivon/`)
      if (view === undefined) return false
      const seen = await evaluateRetrying(view, () => ({ title: document.title, words: document.body.innerText.slice(0, 200) })).catch(() => ({ title: '', words: '' }))
      if (seen.title === '') return false
      page = seen
      if (!/^Cannot /.test(seen.title)) return true
      if (Date.now() - askedAt > 10_000) {
        askedAt = Date.now()
        await clickAddressBarRetrying(chrome, `bzz://${SWARM_CHUNK}`)
      }
      return false
    }, 420_000)
    const pid = await nodePid(SWARM_NODE_NAME)
    console.log(`[live] swarm node through Nym: loaded=${String(loaded)} after ${String(Date.now() - started)} ms, page ${JSON.stringify(page)}`)
    if (pid !== undefined) {
      const sockets = socketsOf(pid)
      console.log(`[live] swarm node ${String(pid)}: ${summary(sockets)}`)
      expect(leaving(sockets), 'no socket to anything but loopback').toEqual([])
    }
    const lines = mainOutput(app as ElectronApplication).split('\n').filter((line) => line.includes('[swarm-node] route ') || line.includes('[swarm-node]'))
    console.log(`[live] swarm log: ${String(lines.length)} lines; ${lines.filter((line) => line.includes(' dial ') && line.includes(' ok in ')).length} dials ok, ${lines.filter((line) => line.includes(' dial ') && line.includes('failed')).length} failed`)
    console.log(lines.slice(0, 30).join('\n'))
  }, 600_000)

  it('[tunnel on, gateways] times the same tab load from the gateways through the tunnel', async () => {
    await launch({ 'network.tunnel.everywhere': true, 'web3.loadOrder': encodeLoadOrder(withIpfsRows(DEFAULT_LOAD_ORDER, 'gateways')) })
    console.log(`[live] tunnel on, gateways: tab load ${String(await open(SITE))} ms`)
    const toNode = socketsOf(browserPid()).filter((entry) => entry.state !== 'LISTEN' && (entry.local.endsWith(`:${String(NODE_API_PORT)}`) || entry.peer.endsWith(`:${String(NODE_API_PORT)}`)))
    expect(toNode, 'no connection reached the node\'s API port, so the node never ran').toEqual([])
  }, 600_000)

  it('[tunnel on, the node direct] times the same tab load with the node\'s site set to no tunnel, and asks no gateway', async () => {
    await launch({ 'network.tunnel.everywhere': true }, {}, { onNetwork: true, nodeOutside: true })
    const loading = open(SITE)
    expect(await nodeIsReady(120_000), 'the node started although the whole browser is on the tunnel').toBe(true)
    console.log(`[live] tunnel on, node direct: wide block ${String(await blockMs(WIDE_CID))} ms, project block ${String(await blockMs(PROJECT_CID, 60_000))} ms`)
    console.log(`[live] tunnel on, node direct: tab load ${String(await loading)} ms`)
    const pid = browserPid()
    console.log(`[live] direct node beside the tunnel, browser ${String(pid)}: ${summary(socketsOf(pid))}`)
    expect(leaving(socketsOf(pid)).length, 'the node connects to its peers itself').toBeGreaterThan(0)
  }, 600_000)

  it('[tunnel on, node direct, .eth names] times The Lounge and vitalik.eth with the whole browser on Nym and the node\'s site set to no tunnel', async () => {
    await launch({ 'network.tunnel.everywhere': true }, { ORIVON_ETH_LIGHT_CLIENT: 'on' }, { onNetwork: true, nodeOutside: true })
    const openName = async (name: string): Promise<number> => {
      const started = Date.now()
      await clickAddressBarRetrying(chrome, name)
      const loaded = await waitFor(async () => {
        const info = await activeTabInfo(chrome)
        const title = info.title ?? ''
        return (info.address ?? '').includes(name) && title !== '' && !/^(New Tab|Cannot .*|.*\.(ipfs|ipns|eth)(\.orivon)?)$/.test(title)
      }, Number(process.env['ORIVON_LIVE_NAME_WAIT_MS'] ?? 420_000))
      const ms = Date.now() - started
      console.log(`[live] ${name}: loaded=${String(loaded)} in ${String(ms)} ms, tab ${JSON.stringify(await activeTabInfo(chrome))}`)
      if (!loaded) {
        const view = findViewShowing(app as ElectronApplication, chrome, `https://${name}/`)
        console.log(`[live] ${name} page: ${view === undefined ? 'no view' : (await evaluateRetrying(view, () => document.body.innerText).catch(() => 'unreadable')).slice(0, 600)}`)
      }
      return loaded ? ms : -1
    }
    const lounge = await openName('thelounge.orivonstack.eth')
    const vitalik = await openName('vitalik.eth')
    console.log(`[live] tunnel on, node direct: The Lounge ${String(lounge)} ms, vitalik.eth ${String(vitalik)} ms, browser ${String(browserPid())}: ${summary(socketsOf(browserPid()))}`)
    const log = mainOutput(app as ElectronApplication).split('\n').filter((line) => /\[verifier\]|gateway|light|helios|outside|refus/i.test(line)).slice(-40)
    console.log(log.join('\n'))
  }, 1_200_000)

  it('[tunnel off, the node] times the same blocks and tab load through the node directly', async () => {
    await launch({}, {}, { onNetwork: true })
    const loading = open(SITE)
    expect(await nodeIsReady(120_000)).toBe(true)
    console.log(`[live] tunnel off, node direct: wide block ${String(await blockMs(WIDE_CID))} ms, project block ${String(await blockMs(PROJECT_CID, 60_000))} ms`)
    console.log(`[live] tunnel off, node direct: tab load ${String(await loading)} ms`)
  }, 600_000)
})
