// A Pear desktop app whose worker is WebAssembly, in a real tab: the site the SDK builds from its `pear-desktop` template is
// served as an installed app with the grants its manifest asks, its page asks its main process (run by the shim) for the Bare
// worker, the worker joins a Hyperswarm topic on a HyperDHT testnet of this machine, and it talks with the same worker under
// native Bare (pear-desktop-wasm/peer.mjs). Closing the tab ends the worker.
//
// The second case reads a Corestore of 2,000 blocks of 4 KiB from the native peer, and says what the page felt meanwhile.
// It takes the same template built with pear-desktop-wasm/replicate-worker.js as its workers/main.js.
//
// OPT-IN: the app is built outside this repository. Skipped unless both variables name its folders:
//   ORIVON_PEAR_DESKTOP_APP      the built site (`orivon-sdk build` writes it as `dist-orivon/`)
//   ORIVON_PEAR_DESKTOP_MODULES  the project's installed dependencies (`node_modules/`), which the native peer loads
// and for the second and third cases the same two of that other build, ORIVON_PEAR_REPLICATE_APP and ORIVON_PEAR_REPLICATE_MODULES.
//
// By default the DHT and the native peer are on this machine, over loopback. A run over a real network names them:
//   ORIVON_PEAR_DHT                `host:port,host:port` of a HyperDHT of your own that already runs (never the public one)
//   ORIVON_PEAR_PEER               the command that runs pear-desktop-wasm/peer.mjs elsewhere, words split at spaces, for example
//                                  `ssh <host> docker exec -i <container> node /peer/peer.mjs`; needs ORIVON_PEAR_DHT
//   ORIVON_PEAR_PEER_APP           the app project's folder where that command runs, for the first case
//   ORIVON_PEAR_PEER_REPLICATE     the same for the replication cases
//
//   ORIVON_PEAR_DESKTOP_APP=<app>/dist-orivon ORIVON_PEAR_DESKTOP_MODULES=<app>/node_modules \
//     node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-pear-desktop-wasm.test.ts
import { spawn } from 'node:child_process'
import { networkInterfaces, tmpdir } from 'node:os'
import type { ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, describe, expect, it } from 'vitest'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { closeElectronApp, killChild, navigateToFixture } from '../support/e2e-helpers.js'
import { launchShell } from '../support/qa-helpers.js'
import { tabIds, waitFor } from '../support/smoke-helpers.mjs'
import { serveApp, type ExtraGrant } from '../node-runtime/pinned-app.js'
import type { Manifest } from '../../src/contracts/index.js'

const APP = process.env['ORIVON_PEAR_DESKTOP_APP']
const MODULES = process.env['ORIVON_PEAR_DESKTOP_MODULES']
const built = (app: string | undefined, modules: string | undefined): boolean => app !== undefined && modules !== undefined && existsSync(join(app, 'index.html')) && existsSync(modules)
const HERE = built(APP, MODULES)
if (!HERE) console.log('e2e-app-pear-desktop-wasm: skipped, set ORIVON_PEAR_DESKTOP_APP (the built site) and ORIVON_PEAR_DESKTOP_MODULES (the project\'s node_modules)')
const REPLICATE_APP = process.env['ORIVON_PEAR_REPLICATE_APP']
const REPLICATE_MODULES = process.env['ORIVON_PEAR_REPLICATE_MODULES']
const REPLICATE = built(REPLICATE_APP, REPLICATE_MODULES)
if (!REPLICATE) console.log('e2e-app-pear-desktop-wasm: the replication case is skipped, set ORIVON_PEAR_REPLICATE_APP and ORIVON_PEAR_REPLICATE_MODULES')

const DHT = process.env['ORIVON_PEAR_DHT']
const FAR = process.env['ORIVON_PEAR_PEER']?.split(' ').filter((word) => word !== '')
const ORIGIN = 'https://pear-desktop-wasm-e2e.orivon.test'
/** How long the DHT on this machine has to bring two peers together, and to notice one is gone. */
const NETWORK_MS = 90_000

afterAll(async () => {
  if (HERE || REPLICATE) expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The built folder as `serveApp` takes it: every file but the manifest, which it writes itself. */
function siteFiles (root: string): Record<string, Uint8Array> {
  const files: Record<string, Uint8Array> = {}
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const file = join(entry.parentPath, entry.name)
    const path = `/${relative(root, file).split(sep).join('/')}`
    if (path !== '/.well-known/orivon.json') files[path] = readFileSync(file)
  }
  return files
}

interface PeerEvent { type: string, bootstrap?: string, topic?: string, id?: string, joined?: boolean, peers?: number, from?: string, text?: string }

interface NativePeer {
  readonly events: PeerEvent[]
  readonly child: ChildProcess
  send: (command: Record<string, unknown>) => void
  next: (matches: (event: PeerEvent) => boolean, ms?: number) => Promise<PeerEvent | undefined>
}

function startPeer (project: string, farProject: string | undefined): NativePeer {
  const script = fileURLToPath(new URL('./pear-desktop-wasm/peer.mjs', import.meta.url))
  const [command = 'node', ...words] = FAR ?? ['node', script]
  const args = [...words, FAR === undefined ? resolve(project) : (farProject as string), String(NETWORK_MS * 5), ...(DHT === undefined ? [] : [DHT])]
  // A folder of its own: the worker keeps its store in the one it runs in.
  const cwd = mkdtempSync(join(tmpdir(), 'orivon-peer-'))
  const child = spawn(command, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] })
  child.once('exit', () => { rmSync(cwd, { recursive: true, force: true }) })
  const events: PeerEvent[] = []
  createInterface({ input: child.stdout }).on('line', (line) => { events.push(JSON.parse(line) as PeerEvent) })
  createInterface({ input: child.stderr }).on('line', (line) => { events.push({ type: 'stderr', text: line }) })
  return {
    events,
    child,
    send: (command) => { child.stdin.write(`${JSON.stringify(command)}\n`) },
    next: async (matches, ms = NETWORK_MS) => {
      await waitFor(() => events.some(matches), ms)
      return events.find(matches)
    }
  }
}

interface Shown { status: string, count: string, peers: string[], mine: string[] }

async function shown (page: Page): Promise<Shown> {
  return await page.evaluate(() => ({
    status: document.getElementById('status')?.textContent ?? '',
    count: document.getElementById('peers')?.textContent ?? '',
    peers: [...document.querySelectorAll('#messages li.peer')].map((item) => item.textContent ?? ''),
    mine: [...document.querySelectorAll('#messages li.you')].map((item) => item.textContent ?? '')
  }))
}

async function waitShown (page: Page, matches: (now: Shown) => boolean, ms = NETWORK_MS): Promise<{ found: boolean, now: Shown }> {
  const found = await waitFor(async () => matches(await shown(page)), ms)
  return { found, now: await shown(page) }
}

/** Serves the built site `root` as an installed app holding what its manifest asks, and answers the manifest's name. */
async function serveSite (app: ElectronApplication, origin: string, root: string): Promise<string> {
  const manifest = JSON.parse(readFileSync(join(root, '.well-known', 'orivon.json'), 'utf8')) as Manifest
  const net = manifest.capabilities?.net?.udp
  // The template asks for `*:*`, which reaches public addresses only. The DHT and the native peer of this test are on this
  // machine, which a grant reaches only by naming it: loopback, and the addresses of its own network cards, which two peers
  // behind one address try first. So the served copy of the manifest names them too.
  const own = Object.values(networkInterfaces()).flatMap((list) => list ?? []).filter((one) => one.family === 'IPv4').map((one) => `${one.address}:*`)
  const send = [...(net?.send ?? []), ...own]
  const served = { ...manifest, capabilities: { ...manifest.capabilities, net: { ...manifest.capabilities?.net, udp: { ...net, send } } } } as Manifest
  const grants: ExtraGrant[] = [
    { capability: 'udp.bind.network', patterns: net?.bind?.network ?? [] },
    { capability: 'udp.send', patterns: send }
  ]
  expect(await serveApp(app, origin, served, 'fs', siteFiles(root), [], grants)).toEqual({ granted: true, registered: true })
  return manifest.name
}

describe.skipIf(!HERE && !REPLICATE)('a Pear desktop app with a WebAssembly worker in a tab', () => {
  it.skipIf(!HERE)('starts its worker, exchanges lines with the same worker under native Bare on a local DHT, and closing the tab ends it', async () => {
    const peer = startPeer(dirname(MODULES as string), process.env['ORIVON_PEAR_PEER_APP'])
    const { app, chrome } = await launchShell()
    const said: string[] = []
    let page: Page | undefined
    try {
      const testnet = await peer.next((event) => event.type === 'testnet', 30_000)
      expect(testnet?.bootstrap, JSON.stringify(peer.events)).toMatch(DHT === undefined ? /^127\.0\.0\.1:/ : /^[\d.]+:\d+/)
      const topic = `orivon-e2e-${String(process.pid)}-${String(Date.now())}`
      peer.send({ type: 'join', topic })
      const there = await peer.next((event) => event.type === 'ready')
      expect(there, JSON.stringify(peer.events)).toBeDefined()

      const title = await serveSite(app, ORIGIN, APP as string)
      const from = Date.now()
      const tab: Page = await navigateToFixture(app, `${ORIGIN}/index.html?topic=${topic}&bootstrap=${testnet?.bootstrap ?? ''}`, title)
      page = tab
      tab.on('console', (message) => { said.push(message.text()) })
      tab.on('pageerror', (error) => { said.push(error.message) })

      const ready = await waitShown(tab, (now) => now.status.startsWith('Ready as '))
      const announced = /^Ready as ([0-9a-f]{8}), on the topic/.exec(ready.now.status)
      expect(announced, `the page is not ready: ${JSON.stringify(ready.now)}`).not.toBeNull()
      console.log(`page ready ${String(Date.now() - from)} ms after the address was typed`)
      const counted = await waitShown(tab, (now) => now.count === `1 peer (${there?.id ?? '-'} joined)`)
      expect(counted.found, `the page shows no peer: ${JSON.stringify(counted.now)} ${JSON.stringify(peer.events)}`).toBe(true)
      const seen = await peer.next((event) => event.type === 'peer' && event.joined === true)
      expect(seen?.id).toBe(announced?.[1])
      console.log(`peers met ${String(Date.now() - from)} ms after the address was typed`)

      let sent = Date.now()
      await tab.fill('#text', 'from the page')
      await tab.click('#form button[type=submit]')
      const arrived = await peer.next((event) => event.type === 'message' && event.from !== 'you')
      expect(arrived).toMatchObject({ text: 'from the page', from: announced?.[1] })
      console.log(`page to native ${String(Date.now() - sent)} ms`)
      sent = Date.now()
      peer.send({ type: 'send', text: 'from the native peer' })
      const answered = await waitShown(tab, (now) => now.peers.includes(`${there?.id ?? '-'}: from the native peer`))
      expect(answered.found, JSON.stringify(answered.now)).toBe(true)
      expect(answered.now.mine).toContain('you: from the page')
      console.log(`native to page ${String(Date.now() - sent)} ms`)

      const [appTab] = await tabIds(chrome)
      await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('tab.new') })
      const closed = Date.now()
      await chrome.click(`[data-id="${appTab as string}"] .close`)
      const left = await peer.next((event) => event.type === 'peer' && event.joined === false)
      expect(left, JSON.stringify(peer.events)).toMatchObject({ id: announced?.[1], peers: 0 })
      console.log(`the native peer saw it leave ${String(Date.now() - closed)} ms after the tab closed`)
      expect(await waitFor(() => !app.windows().includes(tab), 30_000)).toBe(true)
    } catch (error) {
      console.log(`page console:\n${said.slice(-40).join('\n')}`)
      console.log(`native peer:\n${JSON.stringify(peer.events)}`)
      console.log(`main process:\n${mainOutput(app).split('\n').slice(-30).join('\n')}`)
      if (page !== undefined && !page.isClosed()) console.log(`page text: ${await page.evaluate(() => document.body.innerText).catch(() => '?')}`)
      throw error
    } finally {
      await closeElectronApp(app)
      peer.child.stdin?.end()
      await waitFor(() => peer.child.exitCode !== null, 10_000)
      await killChild(peer.child)
    }
  }, NETWORK_MS * 6)

  it.skipIf(!REPLICATE)('reads a Corestore of 2,000 blocks from the native peer', async () => {
    const folder = FAR === undefined ? mkdtempSync(join(tmpdir(), 'orivon-replicate-')) : `/tmp/orivon-replicate-${String(process.pid)}-${String(Date.now())}`
    const peer = startPeer(dirname(REPLICATE_MODULES as string), process.env['ORIVON_PEAR_PEER_REPLICATE'])
    const { app } = await launchShell()
    let page: Page | undefined
    try {
      const testnet = await peer.next((event) => event.type === 'testnet', 30_000)
      const topic = `orivon-replicate-${String(process.pid)}-${String(Date.now())}`
      peer.send({ type: 'join', topic, args: ['writer', folder] })
      const written = await peer.next((event) => event.type === 'ready')
      expect(written, JSON.stringify(peer.events)).toBeDefined()

      const title = await serveSite(app, ORIGIN, REPLICATE_APP as string)
      const tab: Page = await navigateToFixture(app, `${ORIGIN}/index.html?topic=${topic}:${written?.topic ?? ''}&bootstrap=${testnet?.bootstrap ?? ''}`, title)
      page = tab
      expect((await waitShown(tab, (now) => now.status.startsWith('Ready as '))).found).toBe(true)
      // What the page feels from here: the longest wait between two tasks, and the frames that came late.
      await tab.evaluate(() => {
        const felt = { gap: 0, frames: 0, late: 0, worst: 0 }
        let last = performance.now()
        let frame = last
        const tick = (): void => { const now = performance.now(); felt.gap = Math.max(felt.gap, now - last); last = now; setTimeout(tick, 0) }
        const paint = (): void => {
          const now = performance.now()
          felt.frames += 1
          felt.worst = Math.max(felt.worst, now - frame)
          if (now - frame > 25) felt.late += Math.round((now - frame) / 16.7) - 1
          frame = now
          requestAnimationFrame(paint)
        }
        setTimeout(tick, 0)
        requestAnimationFrame(paint)
        Object.assign(globalThis, { felt })
      })
      const from = Date.now()
      await tab.fill('#text', 'go')
      await tab.click('#form button[type=submit]')
      const done = await waitShown(tab, (now) => now.mine.some((line) => line.startsWith('you: read ')) || now.status.startsWith('The worker'), 240_000)
      const line = done.now.mine.find((item) => item.startsWith('you: read ')) ?? ''
      expect(line, JSON.stringify({ now: done.now, peer: peer.events })).toContain(`read ${written?.text ?? '-'} in `)
      const felt = await tab.evaluate(() => (globalThis as unknown as { felt: { gap: number, frames: number, late: number, worst: number } }).felt)
      console.log(`${line.slice(line.indexOf(' in ') + 4)} of download for 2,000 blocks of 4 KiB, ${String(Date.now() - from)} ms from the line sent`)
      console.log(`the page meanwhile: longest task gap ${felt.gap.toFixed(0)} ms, ${String(felt.frames)} frames, ${String(felt.late)} late, worst frame ${felt.worst.toFixed(0)} ms`)
    } catch (error) {
      console.log(`native peer:\n${JSON.stringify(peer.events)}`)
      console.log(`main process:\n${mainOutput(app).split('\n').slice(-20).join('\n')}`)
      if (page !== undefined && !page.isClosed()) console.log(`page text: ${await page.evaluate(() => document.body.innerText).catch(() => '?')}`)
      throw error
    } finally {
      await closeElectronApp(app)
      peer.child.stdin?.end()
      await waitFor(() => peer.child.exitCode !== null, 10_000)
      await killChild(peer.child)
      if (FAR === undefined) rmSync(folder, { recursive: true, force: true })
    }
  }, NETWORK_MS * 6)

  it.skipIf(!REPLICATE)('writes a Corestore of 2,000 blocks that the native peer reads', async () => {
    const peer = startPeer(dirname(REPLICATE_MODULES as string), process.env['ORIVON_PEAR_PEER_REPLICATE'])
    const { app } = await launchShell()
    let page: Page | undefined
    try {
      const testnet = await peer.next((event) => event.type === 'testnet', 30_000)
      const name = `orivon-written-${String(process.pid)}-${String(Date.now())}`
      const title = await serveSite(app, ORIGIN, REPLICATE_APP as string)
      const shownPage: Page = await navigateToFixture(app, `${ORIGIN}/index.html?topic=${name}:write&bootstrap=${testnet?.bootstrap ?? ''}`, title)
      page = shownPage
      expect((await waitShown(page, (now) => now.status.startsWith('Ready as '))).found).toBe(true)
      await page.fill('#text', 'go')
      await page.click('#form button[type=submit]')
      const wrote = await waitShown(page, (now) => now.mine.some((line) => line.startsWith('you: wrote ')), 240_000)
      const [, , key = '', hash = '', , ms = ''] = (wrote.now.mine.find((item) => item.startsWith('you: wrote ')) ?? '').split(' ')
      expect(hash, JSON.stringify(wrote.now)).not.toBe('')
      console.log(`the tab wrote 2,000 blocks of 4 KiB and announced them in ${ms} ms`)

      const from = Date.now()
      peer.send({ type: 'join', topic: `${name}:${key}` })
      expect(await peer.next((event) => event.type === 'ready'), JSON.stringify(peer.events)).toBeDefined()
      peer.send({ type: 'send', text: 'go' })
      const read = await peer.next((event) => (event.type === 'message' && event.text?.startsWith('read ') === true) || event.type === 'error' || event.type === 'exit', 240_000)
      expect(read?.text, JSON.stringify(peer.events)).toContain(`read ${hash} in `)
      console.log(`the native peer: ${read?.text?.slice((read.text.indexOf(' in ') + 4)) ?? ''} of download, ${String(Date.now() - from)} ms from its start`)
    } catch (error) {
      console.log(`native peer:\n${JSON.stringify(peer.events)}`)
      console.log(`main process:\n${mainOutput(app).split('\n').slice(-20).join('\n')}`)
      if (page !== undefined && !page.isClosed()) console.log(`page text: ${await page.evaluate(() => document.body.innerText).catch(() => '?')}`)
      throw error
    } finally {
      await closeElectronApp(app)
      peer.child.stdin?.end()
      await waitFor(() => peer.child.exitCode !== null, 10_000)
      await killChild(peer.child)
    }
  }, NETWORK_MS * 6)
})
