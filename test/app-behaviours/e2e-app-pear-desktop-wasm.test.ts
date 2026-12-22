// A Pear desktop app whose worker is WebAssembly, in a real tab: the site the SDK builds from its `pear-desktop` template is
// served as an installed app with the grants its manifest asks, its page asks its main process (run by the shim) for the Bare
// worker, the worker joins a Hyperswarm topic on a HyperDHT testnet of this machine, and it talks with the same worker under
// native Bare (pear-desktop-wasm/peer.mjs). Closing the tab ends the worker.
//
// OPT-IN: the app is built outside this repository. Skipped unless both variables name its folders:
//   ORIVON_PEAR_DESKTOP_APP      the built site (`orivon-sdk build` writes it as `dist-orivon/`)
//   ORIVON_PEAR_DESKTOP_MODULES  the project's installed dependencies (`node_modules/`), which the native peer loads
//
//   ORIVON_PEAR_DESKTOP_APP=<app>/dist-orivon ORIVON_PEAR_DESKTOP_MODULES=<app>/node_modules \
//     node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-pear-desktop-wasm.test.ts
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import type { Page } from 'playwright'
import { afterAll, describe, expect, it } from 'vitest'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { closeElectronApp, killChild, navigateToFixture } from '../support/e2e-helpers.js'
import { launchShell } from '../support/qa-helpers.js'
import { tabIds, waitFor } from '../support/smoke-helpers.mjs'
import { serveApp, type ExtraGrant } from '../node-runtime/pinned-app.js'
import type { Manifest } from '../../src/contracts/index.js'

const APP = process.env['ORIVON_PEAR_DESKTOP_APP']
const MODULES = process.env['ORIVON_PEAR_DESKTOP_MODULES']
const HERE = APP !== undefined && MODULES !== undefined && existsSync(join(APP, 'index.html')) && existsSync(MODULES)
if (!HERE) console.log('e2e-app-pear-desktop-wasm: skipped, set ORIVON_PEAR_DESKTOP_APP (the built site) and ORIVON_PEAR_DESKTOP_MODULES (the project\'s node_modules)')

const ORIGIN = 'https://pear-desktop-wasm-e2e.orivon.test'
/** How long the DHT on this machine has to bring two peers together, and to notice one is gone. */
const NETWORK_MS = 90_000

afterAll(async () => {
  if (HERE) expect(await assertNoElectronSurvivors()).toEqual([])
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

interface PeerEvent { type: string, bootstrap?: string, id?: string, joined?: boolean, peers?: number, from?: string, text?: string }

interface NativePeer {
  readonly events: PeerEvent[]
  readonly child: ChildProcess
  send: (command: Record<string, string>) => void
  next: (matches: (event: PeerEvent) => boolean, ms?: number) => Promise<PeerEvent | undefined>
}

function startPeer (project: string): NativePeer {
  const script = fileURLToPath(new URL('./pear-desktop-wasm/peer.mjs', import.meta.url))
  const child = spawn('node', [script, project, String(NETWORK_MS * 5)], { stdio: ['pipe', 'pipe', 'pipe'] })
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

describe.skipIf(!HERE)('a Pear desktop app with a WebAssembly worker in a tab', () => {
  it('starts its worker, exchanges lines with the same worker under native Bare on a local DHT, and closing the tab ends it', async () => {
    const app_ = APP as string
    const manifest = JSON.parse(readFileSync(join(app_, '.well-known', 'orivon.json'), 'utf8')) as Manifest
    const net = manifest.capabilities?.net?.udp
    // The template asks for `*:*`, which reaches public addresses only. The DHT of this test is on loopback, which a
    // grant reaches only by naming it, so the served copy of the manifest names it too.
    const send = [...(net?.send ?? []), '127.0.0.1:*']
    const served = { ...manifest, capabilities: { ...manifest.capabilities, net: { ...manifest.capabilities?.net, udp: { ...net, send } } } } as Manifest
    const grants: ExtraGrant[] = [
      { capability: 'udp.bind.network', patterns: net?.bind?.network ?? [] },
      { capability: 'udp.send', patterns: send }
    ]
    const peer = startPeer(dirname(MODULES as string))
    const { app, chrome } = await launchShell()
    const said: string[] = []
    let page: Page | undefined
    try {
      const testnet = await peer.next((event) => event.type === 'testnet', 30_000)
      expect(testnet?.bootstrap, JSON.stringify(peer.events)).toMatch(/^127\.0\.0\.1:/)
      const topic = `orivon-e2e-${String(process.pid)}-${String(Date.now())}`
      peer.send({ type: 'join', topic })
      const there = await peer.next((event) => event.type === 'ready')
      expect(there, JSON.stringify(peer.events)).toBeDefined()

      expect(await serveApp(app, ORIGIN, served, 'fs', siteFiles(app_), [], grants)).toEqual({ granted: true, registered: true })
      const from = Date.now()
      page = await navigateToFixture(app, `${ORIGIN}/index.html?topic=${topic}&bootstrap=${testnet?.bootstrap ?? ''}`, manifest.name)
      page.on('console', (message) => { said.push(message.text()) })
      page.on('pageerror', (error) => { said.push(error.message) })

      const ready = await waitShown(page, (now) => now.status.startsWith('Ready as '))
      const announced = /^Ready as ([0-9a-f]{8}), on the topic/.exec(ready.now.status)
      expect(announced, `the page is not ready: ${JSON.stringify(ready.now)}`).not.toBeNull()
      console.log(`page ready ${String(Date.now() - from)} ms after the address was typed`)
      const counted = await waitShown(page, (now) => now.count === `1 peer (${there?.id ?? '-'} joined)`)
      expect(counted.found, `the page shows no peer: ${JSON.stringify(counted.now)} ${JSON.stringify(peer.events)}`).toBe(true)
      const seen = await peer.next((event) => event.type === 'peer' && event.joined === true)
      expect(seen?.id).toBe(announced?.[1])
      console.log(`peers met ${String(Date.now() - from)} ms after the address was typed`)

      let sent = Date.now()
      await page.fill('#text', 'from the page')
      await page.click('#form button[type=submit]')
      const arrived = await peer.next((event) => event.type === 'message' && event.from !== 'you')
      expect(arrived).toMatchObject({ text: 'from the page', from: announced?.[1] })
      console.log(`page to native ${String(Date.now() - sent)} ms`)
      sent = Date.now()
      peer.send({ type: 'send', text: 'from the native peer' })
      const answered = await waitShown(page, (now) => now.peers.includes(`${there?.id ?? '-'}: from the native peer`))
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
      expect(await waitFor(() => !app.windows().includes(page as Page), 30_000)).toBe(true)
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
})
