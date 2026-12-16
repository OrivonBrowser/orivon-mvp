// The EthFS Web3site, driven as a person drives it, from a real page in the real shell: it lists real mainnet files and opens one by pointer
// or name, sandboxed and held against its address; it uploads a folder through the browser's one confirmation for the whole series and then
// shows the tree of that upload, read back from the chain with every node checked; it refuses a name another file already holds and sends
// nothing when the person rejects; and it shows a page kept on chain as its source, sending the frame nowhere, with the hidden characters
// of a name spelled out. The chain is a small one on loopback that runs the factory's and the FileStore's calls, and holds the bytes
// of three real mainnet files (test/support/ethfs-chain-fixture.ts); the Account holds the published BIP-39 test phrase.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ethfs/e2e/e2e-ethfs-site.test.ts
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { PHRASE } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { MAINNET_FILES } from '../../../protocols/ethfs/tests/vectors.test-helpers.js'
import { FILE_STORE_ADDRESS, SINGLETON_FACTORY } from '../../../protocols/ethfs/file-store.js'
import { DECLARATION, ethfsRoutes } from '../../../../test/apps/integrations/ethfs-site/site.mjs'
import { confirmGone, pressConfirm, pressReject, readConfirm, waitConfirm } from '../../../../test/support/confirm-support.js'
import { startEthfsChain } from '../../../../test/support/ethfs-chain-fixture.js'
import type { RunningEthfsChain } from '../../../../test/support/ethfs-chain-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { grantCode, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer } from '../../../../test/integrations/code-support.js'
import { rowsOf } from '../../../../test/integrations/ethfs-support.js'
import { registerBareSite, startAppServer } from '../../../../test/integrations/use-support.js'

const CODE = 'ETHFS_0_1'
const SNAKE = MAINNET_FILES.find((file) => file.filename === 'snake.svg')
const ZIPPED = MAINNET_FILES.find((file) => file.filename === 'absence-0.0.1.js.gz')

let app: ElectronApplication
let chrome: Page
let ethfs: RunningEthfsChain
let server: AppServer
let view: Page
let folder: string
let probe: Probe

interface Probe {
  readonly origin: string
  readonly requests: string[]
  readonly connections: () => number
  readonly close: () => Promise<void>
}

/** A loopback server that notes every connection and request made to it: what a page that sends a visitor elsewhere would reach. */
async function startProbe (): Promise<Probe> {
  const requests: string[] = []
  let connections = 0
  const server = createServer((request, response) => {
    requests.push(request.url ?? '')
    response.writeHead(200, { 'content-type': 'text/plain' }).end('reached')
  })
  server.on('connection', () => { connections += 1 })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return {
    origin: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    requests,
    connections: () => connections,
    close: async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) }
  }
}

beforeAll(async () => {
  if (SNAKE === undefined || ZIPPED === undefined) throw new Error('the vectors lack a file the site lists')
  ethfs = await startEthfsChain()
  for (const file of MAINNET_FILES) {
    ethfs.chain.codes.set(file.pointer, file.fileCode)
    ethfs.chain.files.set(file.filename, file.pointer)
    for (const [pointer, code] of file.sliceCodes) ethfs.chain.codes.set(pointer, code)
  }
  folder = await mkdtemp(join(tmpdir(), 'ethfs-site-'))
  await mkdir(join(folder, 'mysite', 'css'), { recursive: true })
  await writeFile(join(folder, 'mysite', 'index.html'), '<!doctype html><h1>kept on Ethereum</h1>')
  await writeFile(join(folder, 'mysite', 'css', 'app.css'), 'body { margin: 0 }')
  await writeFile(join(folder, 'taken.txt'), 'bytes that are not the snake')
  await writeFile(join(folder, 'rejected.txt'), 'never stored')
  await writeFile(join(folder, 'stopped\u202egpj.exe'), 'stopped after its first transaction')
  probe = await startProbe()
  await mkdir(join(folder, 'odd'), { recursive: true })
  await writeFile(join(folder, 'odd', 'refresh.html'), `<!doctype html><meta http-equiv="refresh" content="0;url=${probe.origin}/refresh"><link rel="preconnect" href="${probe.origin}"><a href="${probe.origin}/click">go</a><p>kept on Ethereum</p>`)
  await writeFile(join(folder, 'odd', 'photo\u202egpj.exe'), 'not a picture')

  const launched = await launchShell({ env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: ethfs.url } })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)

  server = await startAppServer(ethfsRoutes())
  await registerBareSite(app, server.origin, 'ethfs-site', [DECLARATION as unknown as Integration])
  expect(await grantCode(app, server.origin, CODE, ['read', 'write'])).toHaveLength(2)
  view = await visit(app, chrome, `${server.origin}/`)
  await view.waitForSelector('#nav a')
}, 120_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await server?.close()
  await ethfs?.close()
  await probe?.close()
  if (folder !== undefined) await rm(folder, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function go (hash: string): Promise<void> {
  await view.evaluate((target) => { location.hash = target }, hash)
}

const textOf = async (selector: string): Promise<string> => (await view.locator(selector).first().textContent({ timeout: 20_000 })) ?? ''

/** The facts of the file page by label: `Address`, `Size`, `Kind`, `Checked`. */
async function facts (): Promise<Record<string, string>> {
  await view.waitForSelector('.file-body dl.facts-list', { timeout: 30_000 })
  return await view.evaluate(() => Object.fromEntries(Array.from(document.querySelectorAll('.file-body dl.facts-list dt')).map((dt) => [dt.textContent ?? '', dt.nextElementSibling?.textContent ?? ''])))
}

it('lists real mainnet files, opens one by pointer or by name held against its address, and shows it in a sandbox that runs nothing', async () => {
  expect(await view.locator('#env').getAttribute('data-state')).toBe('orivon')
  expect(await textOf('#env')).toContain('Ethereum node')

  await view.click('#nav a[href="#/explore"]')
  await view.waitForSelector('li.card')
  expect(await view.locator('li.card').count()).toBe(18)
  expect(await view.locator('li.card[data-example="582e9098"] h3').textContent()).toBe('snake.svg')
  await view.fill('input.search', 'woff2')
  expect(await view.locator('li.card').count()).toBe(4)
  await view.fill('input.search', '')

  // An example opens by its pointer: read through ETHFS_0_1, unwrapped, drawn as a picture in a frame with no script, no form and no popup.
  await view.click('li.card[data-example="582e9098"] a.btn')
  const snake = await facts()
  expect(snake['Address']).toBe(`eth://${SNAKE?.pointer}`)
  expect(snake['Kind']).toContain('image/svg+xml')
  expect(snake['Kind']).toContain('base64, undone')
  expect(snake['Checked']).toContain('against this address')
  const frame = view.locator('iframe.frame')
  expect(await frame.getAttribute('sandbox')).toBe('')
  expect(await frame.getAttribute('data-kind')).toBe('svg')
  const srcdoc = (await frame.getAttribute('srcdoc')) ?? ''
  expect(srcdoc).toContain("default-src 'none'")
  expect(srcdoc).toContain('src="data:image/svg+xml;base64,')
  expect(await view.locator('.file-body a.btn.primary').getAttribute('href')).toBe(`eth://${SNAKE?.pointer}`)

  // A script kept gzipped is unpacked and shown as text; nothing of it runs.
  await go(`#/f/${ZIPPED?.pointer}`)
  await view.waitForFunction((expected) => document.querySelector('.file-body dl.facts-list dd')?.textContent === expected, `eth://${ZIPPED?.pointer}`, { timeout: 30_000 })
  expect((await facts())['Kind']).toContain('base64, then gzip, undone')

  // The Open page takes a name as well, and says what it does not take.
  await view.click('#nav a[href="#/open"]')
  await view.fill('#open-target', 'eth://0x12')
  await view.press('#open-target', 'Enter')
  expect(await textOf('.open-form .problem')).toContain('40 hexadecimal digits')
  await view.fill('#open-target', 'snake.svg')
  await view.press('#open-target', 'Enter')
  const byName = await facts()
  expect(byName['Address']).toBe(`eth://${SNAKE?.pointer}`)
  expect(byName['Checked']).toContain('your Ethereum node says this name holds')

  // A pointer nothing is at is refused with a reason and a way to try again.
  await go('#/f/0x00000000000000000000000000000000000000aa')
  await view.waitForSelector('.file-body .problem', { timeout: 30_000 })
  expect((await textOf('.file-body .problem')).length).toBeGreaterThan(10)
  expect(await view.locator('.file-body button', { hasText: 'Try again' }).count()).toBe(1)
  expect(await confirmGone(app)).toBe(true)
  expect(ethfs.sent).toEqual([])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('plans a folder before anything is asked, stores it after one confirmation, and shows the tree of the upload read back from the chain with every node checked', async () => {
  await view.click('#nav a[href="#/"]')
  await view.waitForSelector('#pick-folder', { state: 'attached' })
  await view.setInputFiles('#pick-folder', join(folder, 'mysite'))
  await view.waitForSelector('#plan-transactions', { timeout: 30_000 })
  expect(await view.locator('#upload-name').inputValue()).toBe('mysite')
  expect(await textOf('#plan-files')).toContain('2 files and 2 folder manifests')
  const planned = /^(\d+) at most \((\d+) for data, 4 to create files\)$/.exec(await textOf('#plan-transactions'))
  expect(planned, 'the plan names its transactions').not.toBeNull()
  const total = Number(planned?.[1])
  expect(await view.locator('table.addresses tbody tr').count()).toBe(4)
  expect(ethfs.sent).toEqual([])

  const before = ethfs.sent.length
  await view.click('#upload-send')
  const sheet = await waitConfirm(app)
  const read = await readConfirm(sheet)
  expect(read.headline).toBe(`Store 4 files on EthFS with ${String(total)} transactions`)
  const rows = rowsOf(read)
  expect(rows['Files']).toContain('mysite/index.html')
  expect(rows['Transactions']).toBe(`${String(total)} (${String(total - 4)} data, 4 files)`)
  await pressConfirm(sheet)
  expect(await waitFor(async () => await confirmGone(app), 20_000)).toBe(true)

  await view.waitForSelector('#upload-state[data-state="done"]', { timeout: 60_000 })
  expect(ethfs.sent.length - before).toBe(total)
  expect(new Set(ethfs.sent.slice(before).map((tx) => tx.to.toLowerCase()))).toEqual(new Set([SINGLETON_FACTORY, FILE_STORE_ADDRESS]))
  expect(ethfs.reverted.size).toBe(0)
  const stored = await view.evaluate(() => Array.from(document.querySelectorAll('.progress table tbody tr')).map((row) => ({
    name: row.querySelector('td')?.textContent ?? '', title: row.querySelector('a')?.getAttribute('title') ?? ''
  })))
  expect(stored.map((file) => file.name)).toEqual(['mysite/index.html', 'mysite/css/app.css', 'mysite/css/.ethfs-folder.json', 'mysite/.ethfs-folder.json'])
  expect(stored.every((file) => /^eth:\/\/0x[0-9a-f]{40}$/.test(file.title))).toBe(true)

  // The tree is read back from the chain: the manifests list the children, and each node is asked whether its name holds that file.
  await view.click('.progress a[href="#/uploads"]')
  await view.waitForSelector('section.upload .tree', { timeout: 30_000 })
  expect(await waitFor(async () => await view.locator('section.upload .badge[data-status="on-chain"]').count() === 4, 30_000), 'every node is on chain').toBe(true)
  expect(await view.locator('section.upload .badge:not([data-status="on-chain"])').count()).toBe(0)
  const names = await view.locator('section.upload .node-name').allTextContents()
  expect(names).toEqual(['mysite/', 'css/', 'app.css', 'index.html'])
  const index = stored[0]
  const shown = await view.locator('section.upload li.file', { hasText: 'index.html' }).locator('a.node-address').getAttribute('title')
  expect(shown).toBe(index?.title)

  // What this browser remembers only says where to start: with its record gone, the same folder opens from its manifest, by name, as a tree of addresses.
  await view.evaluate(() => { localStorage.clear() })
  await go('#/open')
  await view.waitForSelector('#open-target')
  await go('#/uploads')
  await view.waitForSelector('.empty')
  expect(await textOf('.empty')).toContain('Nothing uploaded from this browser yet')
  await go(`#/f/${encodeURIComponent('mysite/.ethfs-folder.json')}`)
  await view.waitForSelector('[data-manifest] .tree', { timeout: 30_000 })
  expect(await view.locator('[data-manifest] .node-name').allTextContents()).toEqual(['css/', 'app.css', 'index.html'])
  expect(await view.locator('[data-manifest] a.node-address').count()).toBe(3)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('sends nothing when the person rejects, and does not offer a name another file already holds', async () => {
  await go('#/')
  await view.waitForSelector('#pick-files', { state: 'attached' })
  const before = ethfs.sent.length

  await view.setInputFiles('#pick-files', join(folder, 'rejected.txt'))
  await view.waitForSelector('#plan-transactions', { timeout: 30_000 })
  expect(await view.locator('#upload-name').inputValue()).toBe('rejected.txt')
  await view.click('#upload-send')
  const sheet = await waitConfirm(app)
  expect((await readConfirm(sheet)).headline).toBe('Store 1 file on EthFS with 2 transactions')
  await pressReject(sheet)
  expect(await waitFor(async () => await confirmGone(app), 20_000)).toBe(true)
  await view.waitForSelector('.progress .problem', { timeout: 20_000 })
  // Rejecting refuses the call, in the words of the integration that was asked: nothing was signed, and no upload exists to follow.
  expect(await textOf('.progress .problem')).toMatch(/^Storing did not start: .*you did not confirm it, so nothing was signed or sent\.$/)
  expect(await view.locator('#upload-state').count()).toBe(0)
  expect(ethfs.sent.length).toBe(before)

  // The name snake.svg is the mainnet file's for good: a page offering other bytes under it says so and asks the browser for no sheet.
  await view.setInputFiles('#pick-files', join(folder, 'taken.txt'))
  await view.fill('#upload-name', 'snake.svg')
  await view.waitForFunction(() => document.querySelector('#upload-send') instanceof HTMLButtonElement && !(document.querySelector('#upload-send') as HTMLButtonElement).disabled, undefined, { timeout: 30_000 })
  await view.click('#upload-send')
  await view.waitForSelector('.progress .problem', { timeout: 30_000 })
  expect(await textOf('.progress .problem')).toContain('snake.svg is already kept by another file')
  expect(await confirmGone(app)).toBe(true)
  expect(ethfs.sent.length).toBe(before)

  // An upload the person turned down is on the chain nowhere: Your uploads does not list it as one that was stored.
  await go('#/uploads')
  await view.waitForSelector('.empty')
  expect(await textOf('.empty')).toContain('Nothing uploaded from this browser yet')
  expect(await view.locator('section.upload').count()).toBe(0)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('shows a page kept on chain as its source and sends the frame nowhere, and spells out the hidden characters of a name', async () => {
  await go('#/')
  await view.waitForSelector('#pick-folder', { state: 'attached' })
  await view.setInputFiles('#pick-folder', join(folder, 'odd'))
  // The view still shows the plan of the file picked before, so the plan of this folder is waited for by what it lists.
  await view.waitForFunction(() => Array.from(document.querySelectorAll('table.addresses tbody td')).some((cell) => (cell.textContent ?? '').startsWith('odd/')), undefined, { timeout: 30_000 })
  // The names the person picked are spelled out too, in the pick and in the plan, before anything is signed.
  expect(await view.locator('.picked td').allTextContents()).toContain('photo\\u{202e}gpj.exe')
  expect(await view.locator('table.addresses tbody td').allTextContents()).toContain('odd/photo\\u{202e}gpj.exe')
  expect(await view.locator('.picked, table.addresses').evaluateAll((nodes) => nodes.map((node) => node.textContent ?? '').join(''))).not.toContain('\u202e')
  await view.click('#upload-send')
  const sheet = await waitConfirm(app)
  await pressConfirm(sheet)
  expect(await waitFor(async () => await confirmGone(app), 20_000)).toBe(true)
  await view.waitForSelector('#upload-state[data-state="done"]', { timeout: 60_000 })
  const page = await view.evaluate(() => Array.from(document.querySelectorAll('.progress table tbody tr'))
    .map((row) => ({ name: row.querySelector('td')?.textContent ?? '', title: row.querySelector('a')?.getAttribute('title') ?? '' }))
    .find((file) => file.name === 'odd/refresh.html')?.title ?? '')
  expect(page).toMatch(/^eth:\/\/0x[0-9a-f]{40}$/)
  expect(await view.locator('.progress table tbody td').allTextContents()).toContain('odd/photo\\u{202e}gpj.exe')

  // The page holds a redirect, a preconnect and a link, all to the probe. The frame shows its text and nothing else: it holds nothing a
  // click could follow, stays on its own document, and the probe is never reached. (A policy inside a frame does not stop a click on
  // a link from taking the frame to a network address.)
  await go(`#/f/${page.slice('eth://'.length)}`)
  await view.waitForSelector('iframe.frame', { timeout: 30_000 })
  const frame = view.locator('iframe.frame')
  expect(await frame.getAttribute('data-kind')).toBe('html')
  const inner = await (await frame.elementHandle())?.contentFrame()
  expect(inner, 'the preview frame').toBeDefined()
  await view.waitForTimeout(3000)
  const inside = await inner?.evaluate(() => ({
    href: location.href,
    text: document.querySelector('pre')?.textContent ?? null,
    followable: document.querySelectorAll('a, area, form, iframe, link:not([rel="stylesheet"]), base, meta[http-equiv="refresh" i]').length
  }))
  expect(inside?.followable, 'the frame holds a link, a redirect or a preconnect the file supplied').toBe(0)
  expect(inside?.href, `the frame stayed on its own document (Playwright says ${inner?.url() ?? '?'})`).toBe('about:srcdoc')
  expect(inside?.text).toContain('<a href="')
  expect(inside?.text).toContain('http-equiv="refresh"')
  expect(((await frame.getAttribute('srcdoc')) ?? '')).toContain('&lt;meta http-equiv=&quot;refresh&quot;')
  expect(await textOf('.file-body .preview .muted')).toContain('source')
  expect(probe.requests).toEqual([])
  expect(probe.connections()).toBe(0)

  // A name the manifest lists is shown with its hidden characters spelled out, so it cannot read as another.
  await go('#/uploads')
  await view.waitForSelector('section.upload .tree', { timeout: 30_000 })
  // The upload the person turned down earlier in this file is not among them: the one stored is the only entry.
  expect(await view.locator('section.upload').count()).toBe(1)
  expect(await textOf('section.upload h2')).toBe('odd/')
  const names = await view.locator('section.upload .node-name').allTextContents()
  expect(names).toContain('photo\\u{202e}gpj.exe')
  expect(names.join('')).not.toContain('\u202e')

  // A name that arrives by a link or the Open box is spelled out in the title of its page, as it is anywhere else.
  await go('#/f/invoice%E2%80%AEfdp.exe')
  await view.waitForFunction(() => (document.querySelector('.page-head h1')?.textContent ?? '').startsWith('invoice'), undefined, { timeout: 30_000 })
  expect(await textOf('.page-head h1')).toBe('invoice\\u{202e}fdp.exe')
  expect(await view.locator('.page-head').evaluate((node) => node.textContent ?? '')).not.toContain('\u202e')
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('says a stopped upload is stopping while its sent transaction is still to be mined, keeps Upload off until it is, and lists it as one that was stored', async () => {
  await go('#/')
  await view.waitForSelector('#pick-files', { state: 'attached' })
  await view.setInputFiles('#pick-files', join(folder, 'stopped\u202egpj.exe'))
  await view.waitForFunction(() => Array.from(document.querySelectorAll('table.addresses tbody td')).some((cell) => (cell.textContent ?? '').startsWith('stopped')), undefined, { timeout: 30_000 })
  const before = ethfs.sent.length
  ethfs.hold = true
  try {
    await view.click('#upload-send')
    const sheet = await waitConfirm(app)
    await pressConfirm(sheet)
    expect(await waitFor(async () => await confirmGone(app), 20_000)).toBe(true)
    expect(await waitFor(async () => ethfs.sent.length === before + 1, 30_000), 'the first transaction is sent and not mined').toBe(true)
    await view.waitForSelector('#upload-cancel', { timeout: 30_000 })
    await view.click('#upload-cancel')
    await view.waitForSelector('#upload-state[data-state="stopping"]', { timeout: 30_000 })
    expect(await textOf('#upload-state')).toMatch(/^Stopping: 0 of \d+ transactions mined$/)
    expect(await textOf('#upload-stopping')).toContain('may still be mined')
    expect(await view.locator('#upload-cancel').count(), 'there is nothing left to cancel').toBe(0)
    expect(await view.locator('#upload-send').isDisabled(), 'Upload stays off while the account is held').toBe(true)
    expect(ethfs.sent.length).toBe(before + 1)
  } finally {
    ethfs.hold = false
  }

  // Once the transaction is mined the account is free again, and the page that followed it says so.
  await view.waitForSelector('#upload-state[data-state="cancelled"]', { timeout: 60_000 })
  expect(await textOf('#upload-state')).toMatch(/^Cancelled: 1 of \d+ transactions mined$/)
  expect(await view.locator('#upload-stopping').count()).toBe(0)
  await view.waitForFunction(() => document.querySelector('#upload-send') instanceof HTMLButtonElement && !(document.querySelector('#upload-send') as HTMLButtonElement).disabled, undefined, { timeout: 30_000 })

  // The upload was signed and sent, so it is listed, under its name spelled out.
  await go('#/uploads')
  await view.waitForSelector('section.upload .tree', { timeout: 30_000 })
  expect(await view.locator('section.upload').count()).toBe(2)
  expect(await textOf('section.upload:first-child h2')).toBe('stopped\\u{202e}gpj.exe')
  expect(await confirmGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('keeps Upload off while the progress of a series cannot be read, and on again once it can', async () => {
  await go('#/')
  await view.waitForSelector('#pick-files', { state: 'attached' })
  // The real view over a handle that starts a series and then cannot say how it goes, as a node that stops answering would.
  // A string, so the shell test build leaves the dynamic import for the page to resolve.
  await view.evaluate(`(async () => {
    const { uploadView } = await import('/views/upload-view.js')
    const pointer = '0x00000000000000000000000000000000000000b1'
    const stub = {
      readable: false,
      pointerOf: async () => null,
      uploadFile: async () => ({ id: 'stub-1', chainId: 1, state: 'sending', steps: [], files: [{ filename: 'stub.txt', pointer }] }),
      uploadStatus: async (id) => {
        if (!stub.readable) throw new Error('the node did not answer')
        return { id, state: 'done', steps: [], files: [{ filename: 'stub.txt', pointer }] }
      }
    }
    const host = document.createElement('div')
    document.body.append(host)
    uploadView(host, { ethfs: { handle: async () => stub }, inOrivon: true, storage: null, pollMs: 5 })
    window.stubUpload = { stub, host }
    const input = host.querySelector('#pick-files')
    const transfer = new DataTransfer()
    transfer.items.add(new File(['hello'], 'stub.txt', { type: 'text/plain' }))
    input.files = transfer.files
    input.dispatchEvent(new Event('change'))
  })()`)
  const inView = (selector: string) => `window.stubUpload.host.querySelector(${JSON.stringify(selector)})`
  await view.waitForFunction(`${inView('#plan-transactions')} !== null`, undefined, { timeout: 30_000 })
  await view.waitForFunction(`${inView('#upload-send')}.disabled === false`, undefined, { timeout: 30_000 })
  await view.evaluate(`${inView('#upload-send')}.click()`)
  await view.waitForFunction(`${inView('#upload-unread')} !== null`, undefined, { timeout: 30_000 })
  expect(await view.evaluate(`${inView('#upload-send')}.disabled`), 'Upload stays off while the series may still be sending').toBe(true)

  await view.evaluate('window.stubUpload.stub.readable = true')
  await view.evaluate(`${inView('#upload-recheck')}.click()`)
  await view.waitForFunction(`${inView('#upload-state')}?.dataset.state === 'done'`, undefined, { timeout: 30_000 })
  expect(await view.evaluate(`${inView('#upload-unread')}`)).toBeNull()
  await view.waitForFunction(`${inView('#upload-send')}.disabled === false`, undefined, { timeout: 30_000 })
  await view.evaluate('window.stubUpload.host.remove()')
}, QA_TEST_TIMEOUT_MS)

it('says why storing did not start when the account is busy with another upload, and not that too many calls were made', async () => {
  await go('#/')
  await view.waitForSelector('#pick-files', { state: 'attached' })
  // The real view over a handle the browser refuses with `limit`, as it does an account that has an upload awaiting, sending or stopping.
  await view.evaluate(`(async () => {
    const { uploadView } = await import('/views/upload-view.js')
    const stub = {
      pointerOf: async () => null,
      uploadFile: async () => { throw Object.assign(new Error('too many calls'), { code: 'limit' }) },
      uploadStatus: async () => { throw new Error('no upload was made') }
    }
    const host = document.createElement('div')
    document.body.append(host)
    uploadView(host, { ethfs: { handle: async () => stub }, inOrivon: true, storage: null, pollMs: 5 })
    window.busyUpload = { host }
    const input = host.querySelector('#pick-files')
    const transfer = new DataTransfer()
    transfer.items.add(new File(['hello'], 'busy.txt', { type: 'text/plain' }))
    input.files = transfer.files
    input.dispatchEvent(new Event('change'))
  })()`)
  const inView = (selector: string) => `window.busyUpload.host.querySelector(${JSON.stringify(selector)})`
  await view.waitForFunction(`${inView('#plan-transactions')} !== null`, undefined, { timeout: 30_000 })
  await view.waitForFunction(`${inView('#upload-send')}.disabled === false`, undefined, { timeout: 30_000 })
  await view.evaluate(`${inView('#upload-send')}.click()`)
  await view.waitForFunction(`${inView('.progress .problem')} !== null`, undefined, { timeout: 30_000 })
  const said = await view.evaluate<string>(`${inView('.progress .problem')}.textContent`)
  expect(said).toContain('busy with another upload')
  expect(said).toContain('stopped')
  expect(said).not.toContain('too many calls')
  await view.waitForFunction(`${inView('#upload-send')}.disabled === false`, undefined, { timeout: 30_000 })
  await view.evaluate('window.busyUpload.host.remove()')
}, QA_TEST_TIMEOUT_MS)
