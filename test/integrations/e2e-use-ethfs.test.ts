// What a page gets from ETHFS_0_1 through orivon.use, from a real page in the real shell: files read from the FileStore of the Ethereum node
// the person has (the bytes of three real mainnet files, held against the addresses that name them), and a folder stored with one confirmation
// for the whole series. The chain is a small one on loopback that runs the factory's and the FileStore's calls (test/support/ethfs-chain-fixture.ts);
// the Account holds the published BIP-39 test phrase, so the address that signs is one a wallet vector knows. The real FileStore bytecode on a
// real node is e2e-ethfs-anvil.test.ts, which is opt-in.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-ethfs.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PHRASE } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { MAINNET_FILES } from '../../src/protocols/ethfs/tests/vectors.test-helpers.js'
import { FILE_STORE_ADDRESS, SINGLETON_FACTORY } from '../../src/protocols/ethfs/file-store.js'
import { confirmGone } from '../support/confirm-support.js'
import { startEthfsChain, FIRST_NONCE } from '../support/ethfs-chain-fixture.js'
import type { RunningEthfsChain } from '../support/ethfs-chain-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { bytesOf, hexOf, runCode, textOf, verifierListening } from './code-support.js'
import type { AppServer, CodeRun } from './code-support.js'
import { ETHFS as CODE, ethfsSite, rowsOf, sha256, uploadEnded, uploadWithSheet, valueOf, WALLET_ADDRESS } from './ethfs-support.js'
import type { Where } from './ethfs-support.js'

let app: ElectronApplication
let chrome: Page
let ethfs: RunningEthfsChain
const servers: AppServer[] = []

beforeAll(async () => {
  ethfs = await startEthfsChain()
  for (const file of MAINNET_FILES) {
    ethfs.chain.codes.set(file.pointer, file.fileCode)
    ethfs.chain.files.set(file.filename, file.pointer)
    for (const [pointer, code] of file.sliceCodes) ethfs.chain.codes.set(pointer, code)
  }
  const launched = await launchShell({ env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: ethfs.url } })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)
}, 120_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await ethfs.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const site = async (id: string, groups: readonly string[], code?: string): Promise<Where> => {
  const where = await ethfsSite(app, chrome, id, groups, code)
  servers.push(where.server)
  return where
}

const steps = (run: CodeRun): Array<{ ok: boolean, value?: unknown, code?: string }> => run.steps as Array<{ ok: boolean, value?: unknown, code?: string }>
const encode = (text: string): { $hex: string } => bytesOf(text)

it('[app:ethfs-0-1-reads-a-file-held-against-its-address] reads a file by name, by pointer or by eth:// address from the person\'s Ethereum node, undoing the uploader\'s wrapping, and refuses a name no file holds', async () => {
  const where = await site('ethfs-read', ['read'])
  const snake = MAINNET_FILES.find((file) => file.filename === 'snake.svg')
  const zipped = MAINNET_FILES.find((file) => file.filename === 'duraris-zero.js.gz')
  if (snake === undefined || zipped === undefined) throw new Error('the vectors lack a file')
  const run = await runCode(where.server, where.view, CODE, [
    { fn: 'fileExists', args: ['snake.svg'] },
    { fn: 'fileExists', args: ['no-such-file-anywhere.example'] },
    { fn: 'pointerOf', args: ['snake.svg'] },
    { fn: 'pointerOf', args: ['no-such-file-anywhere.example'] },
    { fn: 'readFile', args: ['snake.svg', 'stored'] },
    { fn: 'readFile', args: ['snake.svg'] },
    { fn: 'readFile', args: [snake.pointer] },
    { fn: 'readFile', args: [`eth://${snake.pointer}`, 'base64'] },
    { fn: 'readFile', args: ['duraris-zero.js.gz'] },
    { fn: 'readFile', args: ['duraris-zero.js.gz', 'stored'] },
    { fn: 'readFile', args: ['no-such-file-anywhere.example'] },
    { fn: 'readFile', args: ['eth://0x1234'] }
  ], { groups: where.groups })
  expect(run.functions).toEqual(['fileExists', 'pointerOf', 'readFile'])
  expect(steps(run).slice(0, 4).map((step) => step.value)).toEqual([true, false, snake.pointer, null])
  const stored = hexOf(valueOf(run, 4))
  expect(sha256(stored)).toBe(snake.readFileSha256)
  const decoded = Buffer.from(stored, 'hex').toString('latin1')
  const expected = Buffer.from(decoded, 'base64')
  expect(hexOf(valueOf(run, 5))).toBe(expected.toString('hex'))
  expect(textOf(valueOf(run, 5))).toContain('<svg')
  expect(hexOf(valueOf(run, 6))).toBe(stored)
  expect(hexOf(valueOf(run, 7))).toBe(expected.toString('hex'))
  // A name that ends in .gz is gunzipped after its base64 is undone: the page gets the script, not the gzip.
  expect(sha256(hexOf(valueOf(run, 9)))).toBe(zipped.readFileSha256)
  expect(hexOf(valueOf(run, 9)).length).toBe(zipped.size * 2)
  expect(hexOf(valueOf(run, 8)).startsWith('1f8b')).toBe(false)
  expect(hexOf(valueOf(run, 8)).length).toBeGreaterThan(0)
  expect(steps(run)[10]).toEqual({ ok: false, code: 'invalid' })
  expect(steps(run)[11]).toEqual({ ok: false, code: 'invalid' })
  expect(await confirmGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ethfs-0-1-write-needs-its-group] holds the upload functions only for a site given the write group', async () => {
  const reading = await site('ethfs-read-only', ['read'])
  const run = await runCode(reading.server, reading.view, CODE, [{ fn: 'uploadFile', args: ['a.txt', encode('a')] }, { fn: 'uploadStatus', args: ['x'] }], { groups: reading.groups })
  expect(run.functions).toEqual(['fileExists', 'pointerOf', 'readFile'])
  expect(run.steps).toEqual([{ ok: false, code: 'absent' }, { ok: false, code: 'absent' }])

  const writing = await site('ethfs-writing', ['read', 'write'])
  const both = await runCode(writing.server, writing.view, CODE, [], { groups: writing.groups })
  expect(both.functions).toEqual(['fileExists', 'pointerOf', 'readFile', 'uploadFile', 'uploadFolder', 'uploadStatus', 'uploadCancel'])
  expect(await confirmGone(app)).toBe(true)
  expect(ethfs.sent).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:eth-0-1-series-signing-is-not-offered-to-a-page] [app:eth-0-1-series-group-is-answered-by-the-browser] gives no page the signing of a series, whichever groups of ETH_0_1 it holds, and answers the series group it can be given', async () => {
  const wallet = await site('ethfs-wallet', ['addresses', 'sign', 'series'], 'ETH_0_1')
  const handle = await runCode(wallet.server, wallet.view, 'ETH_0_1', [
    { fn: 'signTransactions', args: [[]] },
    { fn: 'sendSeries', args: [{ chainId: 1, steps: [] }] },
    { fn: 'seriesStatus', args: ['0'] },
    { fn: 'seriesCancel', args: ['0'] }
  ], { groups: wallet.groups })
  expect(handle.functions).toContain('signMessage')
  expect(handle.functions).toEqual(expect.arrayContaining(['sendSeries', 'seriesStatus', 'seriesCancel']))
  expect(handle.functions).not.toContain('signTransactions')
  expect(steps(handle).map((step) => step.ok ? step.value : step.code)).toEqual(['absent', 'invalid', null, false])
  expect(await confirmGone(app)).toBe(true)
  expect(ethfs.sent).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ethfs-0-1-uploads-a-folder-after-one-confirmation] shows the whole series on one sheet, signs exactly its transactions in order on Confirm, sends them as it is mined, and the folder reads back with a manifest for each folder', async () => {
  const where = await site('ethfs-folder', ['read', 'write'])
  const files = [
    { path: 'index.html', bytes: encode('<h1>stored on Ethereum</h1>'), type: 'text/html' },
    { path: 'css/app.css', bytes: encode('body { margin: 0 }'), type: 'text/css' }
  ]
  const before = ethfs.sent.length
  const { run, read } = await uploadWithSheet(app, where, [{ fn: 'uploadFolder', args: ['site', files] }], 'confirm')
  const progress = valueOf(run, 0)
  expect(steps(run)[0]).toMatchObject({ ok: true })
  // The call answered once the series was planned; the sheet was asked by the record it made.
  expect(progress.state).toBe('awaiting-confirmation')
  expect(progress.files.map((file: { filename: string }) => file.filename)).toEqual(['site/index.html', 'site/css/app.css', 'site/css/.ethfs-folder.json', 'site/.ethfs-folder.json'])
  const total = progress.steps.length

  // One sheet for the series, with its totals read from the transactions to be signed.
  expect(read.headline).toBe(`Store 4 files on EthFS with ${String(total)} transactions`)
  expect(read.confirm).toContain('Sign all')
  const rows = rowsOf(read)
  expect(rows['Files']).toContain('site/index.html')
  expect(rows['Transactions']).toBe(`${String(total)} (${String(total - 4)} data, 4 files)`)
  expect(rows['Gas']).toMatch(/^up to [\d,]+ in all$/)
  expect(rows['Fee']).toMatch(/in all$/)
  expect(rows['Nonces']).toBe(`${String(FIRST_NONCE)} to ${String(FIRST_NONCE + total - 1)}`)
  expect(rows['From']).toBe(WALLET_ADDRESS)
  expect(rows['Kept']).toContain('cannot be removed')

  const done = await uploadEnded(where, progress.id)
  expect(done.state).toBe('done')
  expect(done.steps.map((step: { state: string }) => step.state)).toEqual(Array.from({ length: total }, () => 'mined'))
  expect(await confirmGone(app)).toBe(true)

  // What was signed is what the sheet said: this account's transactions, nonces in order, to the two contracts, the data the plan made.
  const sent = ethfs.sent.slice(before)
  expect(sent).toHaveLength(total)
  expect(sent.map((tx) => tx.nonce)).toEqual(Array.from({ length: total }, (_, i) => FIRST_NONCE + i))
  expect(new Set(sent.map((tx) => tx.from))).toEqual(new Set([WALLET_ADDRESS]))
  expect(new Set(sent.map((tx) => tx.to.toLowerCase()))).toEqual(new Set([SINGLETON_FACTORY, FILE_STORE_ADDRESS]))
  expect(new Set(sent.map((tx) => tx.chainId))).toEqual(new Set([1]))
  expect(sent.filter((tx) => tx.to.toLowerCase() === FILE_STORE_ADDRESS)).toHaveLength(4)
  expect(ethfs.reverted.size).toBe(0)

  const back = await runCode(where.server, where.view, CODE, [
    { fn: 'readFile', args: ['site/index.html'] },
    { fn: 'readFile', args: ['site/css/app.css'] },
    { fn: 'readFile', args: ['site/.ethfs-folder.json'] },
    { fn: 'readFile', args: ['site/css/.ethfs-folder.json'] }
  ], { groups: where.groups })
  expect(textOf(valueOf(back, 0))).toBe('<h1>stored on Ethereum</h1>')
  expect(textOf(valueOf(back, 1))).toBe('body { margin: 0 }')
  const root = JSON.parse(textOf(valueOf(back, 2))) as { format: string, entries: Array<{ name: string, type: string, pointer: string }> }
  expect(root.format).toBe('ethfs-folder/1')
  expect(root.entries.map((entry) => `${entry.name}:${entry.type}`)).toEqual(['css:folder', 'index.html:file'])
  expect(root.entries[0]?.pointer).toBe(progress.files[2].pointer)
  expect(root.entries[1]?.pointer).toBe(progress.files[0].pointer)
  const css = JSON.parse(textOf(valueOf(back, 3))) as { entries: Array<{ name: string, pointer: string }> }
  expect(css.entries).toEqual([{ name: 'app.css', type: 'file', pointer: progress.files[1].pointer }])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ethfs-0-1-stores-nothing-the-person-did-not-confirm] sends nothing when the person rejects, asks nothing for what the chain already holds, refuses a second upload from the account while one is sent, and stops sending what is cancelled', async () => {
  const where = await site('ethfs-refusal', ['read', 'write'])
  const before = ethfs.sent.length
  const rejected = await uploadWithSheet(app, where, [{ fn: 'uploadFile', args: ['rejected/a.txt', encode('never stored')] }, { fn: 'pointerOf', args: ['rejected/a.txt'] }], 'reject')
  expect(steps(rejected.run)[0]).toMatchObject({ ok: true })
  expect(steps(rejected.run)[1]).toMatchObject({ ok: true, value: null })
  expect(rejected.read.headline).toMatch(/^Store 1 file on EthFS with 2 transactions$/)
  const declined = await uploadEnded(where, valueOf(rejected.run, 0).id)
  expect(declined.state).toBe('cancelled')
  expect(declined.steps.map((step: { state: string }) => step.state)).toEqual(['skipped', 'skipped'])
  expect(ethfs.sent.length).toBe(before)

  // A file the chain already holds (the bytes of a mainnet file under its own name) is nothing to sign: no sheet.
  const snake = MAINNET_FILES.find((file) => file.filename === 'snake.svg')
  if (snake === undefined) throw new Error('the vectors lack snake.svg')
  const svg = Buffer.from(Buffer.from([...snake.sliceCodes.values()][0]?.subarray(1) ?? []).toString('latin1'), 'base64')
  const again = await runCode(where.server, where.view, CODE, [{ fn: 'uploadFile', args: ['snake.svg', bytesOf(svg), { type: 'image/svg+xml' }] }], { groups: where.groups })
  expect(valueOf(again, 0)).toMatchObject({ state: 'nothing-to-send', steps: [], files: [{ filename: 'snake.svg', pointer: snake.pointer, published: 'already' }] })
  expect(await confirmGone(app)).toBe(true)
  expect(ethfs.sent.length).toBe(before)

  // A name ending in .gz is read back as gzip, so it is stored only through the gzip option: the page is refused before anything is planned or asked.
  const zipped = await runCode(where.server, where.view, CODE, [{ fn: 'uploadFile', args: ['backup.tar.gz', encode('plain')] }, { fn: 'uploadFolder', args: ['pack', [{ path: 'a.js.gz', bytes: encode('x') }]] }], { groups: where.groups })
  expect(steps(zipped).map((step) => step.code)).toEqual(['invalid', 'invalid'])
  expect(await confirmGone(app)).toBe(true)

  // A transaction that is sent and not mined holds the rest of the series back; cancelling leaves it where it is and sends no more.
  ethfs.hold = true
  const slow = await uploadWithSheet(app, where, [{ fn: 'uploadFile', args: ['slow/b.txt', encode('slow')] }], 'confirm')
  const id = valueOf(slow.run, 0).id as string
  expect(await waitFor(async () => ethfs.sent.length === before + 1, 20_000)).toBe(true)
  // A second upload from the same account would sign the nonces the first still holds: it is refused, with no sheet, while the first is sent.
  const second = await runCode(where.server, where.view, CODE, [{ fn: 'uploadFile', args: ['slow/c.txt', encode('second')] }], { groups: where.groups })
  expect(steps(second)[0]).toEqual({ ok: false, code: 'limit' })
  expect(await confirmGone(app)).toBe(true)
  expect(ethfs.sent.length).toBe(before + 1)
  const cancelled = await runCode(where.server, where.view, CODE, [{ fn: 'uploadCancel', args: [id] }, { fn: 'uploadStatus', args: [id] }, { fn: 'uploadCancel', args: [id] }], { groups: where.groups })
  expect(steps(cancelled).map((step) => step.value === undefined ? step.code : typeof step.value === 'object' ? 'status' : step.value)).toEqual([true, 'status', false])
  // Stopped, it still has a transaction on its way: it says so, and the account stays held, where no upload is left to cancel.
  const status = valueOf(cancelled, 1)
  expect(status.state).toBe('stopping')
  expect(status.steps.map((step: { state: string }) => step.state)).toEqual(['sent', 'skipped'])
  const stillHeld = await runCode(where.server, where.view, CODE, [{ fn: 'uploadFile', args: ['slow/d.txt', encode('third')] }], { groups: where.groups })
  expect(steps(stillHeld)[0]).toEqual({ ok: false, code: 'limit' })
  expect(await confirmGone(app)).toBe(true)
  ethfs.hold = false
  const ended = await uploadEnded(where, id)
  expect(ended.state).toBe('cancelled')
  expect(ended.steps.map((step: { state: string }) => step.state)).toEqual(['mined', 'skipped'])
  expect(ethfs.sent.length).toBe(before + 1)
  expect(await confirmGone(app)).toBe(true)
}, QA_TEST_TIMEOUT_MS)
