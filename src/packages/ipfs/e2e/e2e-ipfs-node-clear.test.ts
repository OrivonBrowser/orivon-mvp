// What the person's Clear of cached files leaves of the IPFS node's store. A file a site kept through the node (its blocks and its pin) is in the node's block store whether or not the node's page
// listed the site's space, so a Clear deletes the store itself, and only the file that holds the lasting addresses' keys stays. The browser on one profile, three times:
//   1. the node adds and pins a file, and the keys file a node that publishes keeps beside its store is written;
//   2. read before the node runs (a node starts at its first connection): the block is on disk, in the store, and the keys file beside it; the node then lists the pin and serves the block; Settings > Privacy
//      clears Cached files, and the page of the node says it has deleted the store (the browser stops owing it the clear);
//   3. read before the node runs: no file of the page's storage holds the file, the keys file is as it was; the node then lists no pin and serves no block.
// Every name but loopback is blackholed, so a block that is gone from the store is found nowhere else. Needs the e2e build and the node's files in resources/ipfs-node.
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { fileLedger } from '../../../main/integration-host/forget-ledger.js'
import { PARTITION_HEADER } from '../../../protocols/ipfs-node/protocol.js'
import { APP_CLOSE_RACE_MS, closeElectronApp } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../../../../test/support/launch-env.mjs'
import { stubNativeDialogs } from '../../../../test/support/question-support.js'
import { launchShell } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab } from '../../../../test/support/web3site-data-support.js'
import { profileOf } from '../../../../test/web3/app-update-support.js'
import { NODE_API, NODE_PRINCIPAL, askNodePage, nodeIsReady, nodePageRuns } from '../../../../test/web3/ipfs-node-page-support.js'

const fetched = existsSync(resolve('resources', 'ipfs-node', 'ipfs-node.js')) && existsSync(resolve('resources', 'ipfs-node', 'ipfs-node.json'))
const READY_BY_MS = 60_000
const CLEARED_BY_MS = 90_000
const TEST_TIMEOUT_MS = 900_000
/** The space the file is kept in: the stamp a site's reads and keeps are made under. */
const SPACE = { [PARTITION_HEADER]: 'S'.repeat(43) }
/** Words no other file holds, in the file the node keeps: where they are found on disk, the file is. */
const MARKER = `clear-spec-${randomBytes(12).toString('hex')}`
/** The keys file of a node that publishes, and what this run writes into it. */
const KEYS_FILE = 'keys.db'
const KEYS_TEXT = 'the sealed keys of a node that publishes'

/** Every file of the page's storage, which is the node's directory: its path, its size, whether the marker is in it, and what the keys file says. It is read while the node does not run, so no handle of the node's holds a file. */
const READ_STORE = `(async () => {
  const marker = ${JSON.stringify(MARKER)}
  const found = []
  const walk = async (directory, prefix) => {
    for await (const [name, handle] of directory.entries()) {
      if (handle.kind === 'directory') { await walk(handle, prefix + name + '/'); continue }
      const text = new TextDecoder('latin1').decode(await (await handle.getFile()).arrayBuffer())
      found.push({ path: prefix + name, size: text.length, marker: text.includes(marker), text: prefix + name === ${JSON.stringify(KEYS_FILE)} ? text.slice(0, 200) : '' })
    }
  }
  await walk(await navigator.storage.getDirectory(), '')
  return found
})()`

/** Writes the keys file beside the node's store, unless the node made one. */
const WRITE_KEYS = `(async () => {
  const root = await navigator.storage.getDirectory()
  try { await root.getFileHandle(${JSON.stringify(KEYS_FILE)}); return 'existing' } catch { /* none yet */ }
  const writable = await (await root.getFileHandle(${JSON.stringify(KEYS_FILE)}, { create: true })).createWritable()
  await writable.write(${JSON.stringify(KEYS_TEXT)})
  await writable.close()
  return 'written'
})()`

interface StoredFile { readonly path: string, readonly size: number, readonly marker: boolean, readonly text: string }

describe.skipIf(!fetched)('the IPFS node\'s store at a Clear of cached files', () => {
  let app: ElectronApplication | undefined
  let chrome: Page | undefined

  afterAll(async () => {
    if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  /** The browser on a fresh profile, or on the kept `reuse`; the page of the node runs and holds the API port, and the node itself does not run until something connects. */
  async function launch (reuse?: string): Promise<{ readonly app: ElectronApplication, readonly chrome: Page }> {
    const launched = await launchShell({ env: REAL_IPFS_NODE, ...(reuse === undefined ? {} : { reuseProfile: reuse }) })
    app = launched.app
    chrome = launched.chrome
    await stubNativeDialogs(launched.app)
    expect(await nodePageRuns(launched.app), 'the node\'s page runs').toBe(true)
    return launched
  }

  /** Ends the browser and keeps its profile, then starts a new one on it. */
  async function restart (): Promise<{ readonly app: ElectronApplication, readonly chrome: Page }> {
    const kept = profileOf(app as ElectronApplication)
    await closeElectronApp(app as ElectronApplication, APP_CLOSE_RACE_MS, { keepProfile: true })
    app = undefined
    return await launch(kept)
  }

  const storeOf = async (running: ElectronApplication): Promise<StoredFile[]> => await askNodePage<StoredFile[]>(running, READ_STORE)

  /** Settings > Privacy with only Cached files ticked, pressed twice as the Clear button asks, until it says it cleared. */
  async function clearCachedFiles (running: ElectronApplication, shell: Page): Promise<void> {
    await shell.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('siteSettings.open') })
    expect(await waitFor(() => running.windows().some((window) => window.url().startsWith('orivon://settings') && !window.isClosed()))).toBe(true)
    const settings = running.windows().find((window) => window.url().startsWith('orivon://settings') && !window.isClosed()) as Page
    const settingsTab = await activeTabId(shell)
    await settings.click('a.nav-item:has-text("Privacy")')
    await settings.locator('.clear-option', { hasText: 'Cached files' }).waitFor()
    await settings.locator('.clear-history input').uncheck()
    await settings.locator('.clear-option', { hasText: 'Cached files' }).locator('input').check()
    await settings.click('.clear-actions .btn.danger')
    await settings.click('.clear-actions .btn.danger.armed')
    await settings.waitForFunction(() => /^Cleared\./.test(document.querySelector('.clear-actions p')?.textContent ?? ''), undefined, { timeout: CLEARED_BY_MS })
    await closeSiteTab(running, shell, settingsTab, 'orivon://settings')
  }

  const pinsOf = async (): Promise<string[]> => {
    const response = await fetch(`${NODE_API}/orivon/pins`, { headers: SPACE, signal: AbortSignal.timeout(20_000) })
    expect(response.status, 'the node lists the space\'s pins').toBe(200)
    return ((await response.json()) as { pins: Array<{ cid: string }> }).pins.map((entry) => entry.cid)
  }

  /** What the node answers for the block: its status, or `timeout` when it found nothing in time. */
  const blockOf = async (cid: string): Promise<{ readonly status: number | 'timeout', readonly bytes: Buffer }> => {
    try {
      const response = await fetch(`${NODE_API}/ipfs/${cid}?format=raw`, { headers: { accept: 'application/vnd.ipld.raw', ...SPACE }, signal: AbortSignal.timeout(25_000) })
      return { status: response.status, bytes: Buffer.from(await response.arrayBuffer()) }
    } catch {
      return { status: 'timeout', bytes: Buffer.alloc(0) }
    }
  }

  it('deletes the pin, the block and everything the node kept under any space, restarts empty, and leaves the keys file', async () => {
    // Run 1: the node keeps a file, and the keys file is beside its store.
    const first = await launch()
    expect(await nodeIsReady(READY_BY_MS), 'the node answers /health once the first connection started it').toBe(true)
    const profile = profileOf(first.app)
    const added = await fetch(`${NODE_API}/orivon/add`, { method: 'POST', headers: SPACE, body: Buffer.concat([Buffer.from(`${MARKER}\n`), randomBytes(4096)]), signal: AbortSignal.timeout(30_000) })
    expect(added.status, 'the node adds the file').toBe(200)
    const { cid } = await added.json() as { cid: string }
    const pinned = await fetch(`${NODE_API}/orivon/pin/${cid}`, { method: 'POST', headers: SPACE, signal: AbortSignal.timeout(30_000) })
    expect(pinned.status, 'the node pins it').toBe(200)
    expect(await askNodePage<string>(first.app, WRITE_KEYS)).toBe('written')

    // Run 2: it is all on disk before the node runs, and the node serves it; then the person clears cached files.
    const second = await restart()
    const before = await storeOf(second.app)
    expect(before.filter((file) => file.marker).map((file) => file.path), 'the file the node kept is on the page\'s disk before the clear').not.toEqual([])
    const keysBefore = before.find((file) => file.path === KEYS_FILE)
    expect(keysBefore?.text, 'the keys file is beside the store').toBe(KEYS_TEXT)
    expect(await nodeIsReady(READY_BY_MS), 'the node answers /health after the browser started again').toBe(true)
    expect(await pinsOf(), 'the pin survived the restart').toEqual([cid])
    const served = await blockOf(cid)
    expect(served.status, 'the block is served from the store').toBe(200)
    expect(served.bytes.includes(MARKER), 'and it is the file that was added').toBe(true)

    await clearCachedFiles(second.app, second.chrome)
    const settled = await waitFor(() => !(fileLedger(join(profile, 'handed-spaces.json')).load().owedAll ?? []).includes(NODE_PRINCIPAL), CLEARED_BY_MS)
    expect(settled, 'the browser stops owing the clear to the node\'s page: the page has deleted the store').toBe(true)

    // Run 3: nothing of it is on disk before the node runs, and the node lists no pin and serves no block.
    const third = await restart()
    const after = await storeOf(third.app)
    expect(after.filter((file) => file.marker).map((file) => file.path), 'no file of the page\'s storage holds what the node kept').toEqual([])
    expect(after.find((file) => file.path === KEYS_FILE), 'the keys file is as it was').toMatchObject({ size: keysBefore?.size, text: KEYS_TEXT })
    expect(await nodeIsReady(READY_BY_MS), 'the node answers /health on the emptied store').toBe(true)
    expect(await pinsOf(), 'the pin is gone').toEqual([])
    const gone = await blockOf(cid)
    expect(gone.status, 'the block is not served: no store holds it and no network has it').not.toBe(200)
    expect(gone.bytes.includes(MARKER)).toBe(false)
  }, TEST_TIMEOUT_MS)
})
