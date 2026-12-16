// A two-file folder stored through ETHFS_0_1 on a real Ethereum node: anvil in Docker, with the FileStore and the Safe Singleton Factory at the
// addresses every EthFS chain has them, running the bytecode they have on mainnet. One sheet covers the whole series; once the person
// confirms, the chunks and the files are signed, sent and mined in order, and the FileStore itself answers what was stored (its own
// `readFile`), which the page reads back through the code and sees verified against the address that names it. Opt-in and skipped,
// with the reason printed, unless ORIVON_DEVNETS=1 is set and Docker answers (test/support/devnets/README.md).
//
//   node scripts/build/build-e2e.mjs && ORIVON_DEVNETS=1 node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ethfs/e2e/e2e-ethfs-anvil.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PHRASE } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { confirmGone } from '../../../../test/support/confirm-support.js'
import { skipReason, startAnvil } from '../../../../test/support/devnets/anvil.js'
import type { RunningAnvil } from '../../../../test/support/devnets/anvil.js'
import { fund, installEthfs, storedText } from '../../../../test/support/devnets/ethfs.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { launchShell } from '../../../../test/support/qa-helpers.js'
import { bytesOf, hexOf, runCode, textOf, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer } from '../../../../test/integrations/code-support.js'
import { ETHFS, ethfsSite, rowsOf, uploadEnded, uploadWithSheet, valueOf, WALLET_ADDRESS } from '../../../../test/integrations/ethfs-support.js'

const SKIP = skipReason()
if (SKIP !== undefined) console.log(`[devnets] e2e-ethfs-anvil is skipped: ${SKIP}`)

const ONE_ETHER = 10n ** 18n

let anvil: RunningAnvil | undefined
let app: ElectronApplication | undefined
let chrome: Page
const servers: AppServer[] = []

beforeAll(async () => {
  if (SKIP !== undefined) return
  // Chain id 1: the FileStore is on the chains `ETHFS_CHAIN_IDS` names, so a node of any other id is refused before anything is signed.
  anvil = await startAnvil({ chainId: 1 })
  await installEthfs(anvil.url)
  await fund(anvil.url, WALLET_ADDRESS, 10n * ONE_ETHER)
  const launched = await launchShell({ env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE, ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: anvil.url } })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)
}, 600_000)

afterAll(async () => {
  if (app !== undefined) await closeElectron(app).catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await anvil?.close()
  if (SKIP === undefined) expect(await assertNoElectronSurvivors()).toEqual([])
})

it.skipIf(SKIP !== undefined)('stores a two-file folder with one confirmation, in the real FileStore, and reads it back verified', async () => {
  const live = app as ElectronApplication
  const node = anvil as RunningAnvil
  const where = await ethfsSite(live, chrome, 'ethfs-anvil', ['read', 'write'])
  servers.push(where.server)
  const page = '<!doctype html><title>on Ethereum</title><link rel="stylesheet" href="css/app.css"><h1>stored on Ethereum</h1>'
  const style = 'body { margin: 0; font-family: sans-serif }'

  expect(await runCode(where.server, where.view, ETHFS, [{ fn: 'fileExists', args: ['demo/index.html'] }], { groups: where.groups })).toMatchObject({ steps: [{ ok: true, value: false }] })

  const { run, read } = await uploadWithSheet(live, where, [{
    fn: 'uploadFolder',
    args: ['demo', [{ path: 'index.html', bytes: bytesOf(page), type: 'text/html' }, { path: 'css/app.css', bytes: bytesOf(style), type: 'text/css' }]]
  }], 'confirm')
  const progress = valueOf(run, 0)
  // The call answers once the person confirmed the series, with the wallet already sending it.
  expect(['sending', 'done']).toContain(progress.state)
  expect(progress.files.map((file: { filename: string }) => file.filename)).toEqual(['demo/index.html', 'demo/css/app.css', 'demo/css/.ethfs-folder.json', 'demo/.ethfs-folder.json'])
  expect(read.headline).toBe(`Store 4 files on EthFS with ${String(progress.steps.length)} transactions`)
  expect(read.confirm).toContain('Sign and send')
  expect(rowsOf(read)['From']).toBe(WALLET_ADDRESS)

  const done = await uploadEnded(where, progress.id, 180_000)
  expect(done.state).toBe('done')
  expect(done.steps.every((step: { state: string }) => step.state === 'mined')).toBe(true)
  expect(await confirmGone(live)).toBe(true)

  // What the real FileStore holds: its own readFile answers the base64 text of each file, and the folder's manifests are files of the store too.
  expect(Buffer.from(await storedText(node.url, 'demo/index.html'), 'base64').toString('utf8')).toBe(page)
  expect(Buffer.from(await storedText(node.url, 'demo/css/app.css'), 'base64').toString('utf8')).toBe(style)

  // What a page reads through the code is the same bytes, the stored text and the uploader's decode of it both held against the pointer.
  const back = await runCode(where.server, where.view, ETHFS, [
    { fn: 'fileExists', args: ['demo/index.html'] },
    { fn: 'pointerOf', args: ['demo/index.html'] },
    { fn: 'readFile', args: ['demo/index.html'] },
    { fn: 'readFile', args: ['demo/css/app.css'] },
    { fn: 'readFile', args: ['demo/.ethfs-folder.json'] }
  ], { groups: where.groups })
  expect(valueOf(back, 0)).toBe(true)
  expect(valueOf(back, 1)).toBe(progress.files[0].pointer)
  expect(textOf(valueOf(back, 2))).toBe(page)
  expect(textOf(valueOf(back, 3))).toBe(style)
  const manifest = JSON.parse(textOf(valueOf(back, 4))) as { format: string, entries: Array<{ name: string, type: string }> }
  expect(manifest.entries.map((entry) => `${entry.name}:${entry.type}`)).toEqual(['css:folder', 'index.html:file'])
  expect(hexOf(valueOf(back, 2))).toBe(Buffer.from(page).toString('hex'))

  // The same folder again is on the chain already: nothing to sign, so no sheet.
  const again = await runCode(where.server, where.view, ETHFS, [{ fn: 'uploadFolder', args: ['demo', [{ path: 'index.html', bytes: bytesOf(page), type: 'text/html' }, { path: 'css/app.css', bytes: bytesOf(style), type: 'text/css' }]] }], { groups: where.groups })
  expect(valueOf(again, 0)).toMatchObject({ state: 'nothing-to-send', steps: [] })
  expect(await confirmGone(live)).toBe(true)
  expect(await noNativeDialogs(live)).toEqual([])
}, 600_000)
