// What a page gets from SWARM_0_1 through orivon.use, from a real page in the real shell, against fixture Swarm nodes: it reads a
// file of content by reference and path with every chunk checked against the reference, and is refused a file whose chunks differ
// from it, a file over 4 MiB and a path that leaves the content. The handle holds the one function the read group offers.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-swarm.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSwarmFixture } from '../apps/swarm-gateway/gateway.mjs'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { openSite, runCode, textOf, verifierListening } from './code-support.js'
import type { AppServer } from './code-support.js'

const CODE = 'SWARM_0_1'
const NOTE = 'a note read from Swarm'
const INNER = 'a file in a folder'
const ALTERED = 'bytes the node will change'
const OVER_THE_LIMIT = 4 * 1024 * 1024 + 1

let app: ElectronApplication
let chrome: Page
let node: Awaited<ReturnType<typeof startSwarmFixture>>
let liar: Awaited<ReturnType<typeof startSwarmFixture>>
let site: string
let broken: string
const servers: AppServer[] = []

beforeAll(async () => {
  node = await startSwarmFixture()
  liar = await startSwarmFixture()
  site = node.addSite({
    'index.html': '<!doctype html><title>swarm</title><body>swarm</body>',
    'note.txt': NOTE,
    'deep/inner.txt': INNER,
    'big.bin': new Uint8Array(OVER_THE_LIMIT).fill(7)
  })
  // Held only by a second node, which flips a byte of the one chunk that carries the file: the manifest reads as it should and the file is the only thing that differs.
  broken = liar.addSite({ 'note.txt': ALTERED })
  const carrying = [...liar.store].find(([, chunk]) => Buffer.from(chunk).includes(ALTERED))
  if (carrying === undefined) throw new Error('no chunk of the fixture site carries its file')
  liar.tamper(carrying[0])
  const launched = await launchShell({
    env: {
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
      ORIVON_TEST_SWARM_ENDPOINTS: `${node.url},${liar.url}`
    }
  })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await node.close()
  await liar.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:swarm-code-get] reads a file of Swarm content by reference and path, checks every chunk against the reference, and refuses a file that differs, a file over 4 MiB and a path that leaves the content', async () => {
  const opened = await openSite(app, chrome, 'swarm-get', [{ code: CODE, groups: ['read'] }])
  servers.push(opened.site)
  const run = await runCode(opened.site, opened.view, CODE, [
    { fn: 'get', args: [site, 'note.txt'] },
    { fn: 'get', args: [site, '/deep/inner.txt'] },
    { fn: 'get', args: [broken, 'note.txt'] },
    { fn: 'get', args: [site, 'big.bin'] },
    { fn: 'get', args: [site, 'missing.txt'] },
    { fn: 'get', args: [site, '../note.txt'] },
    { fn: 'get', args: ['not a reference'] },
    { fn: 'add', args: [site] }
  ])

  expect(run.functions).toEqual(['get'])
  const [note, inner, tampered, big, missing, leaving, malformed, add] = run.steps
  expect(note?.ok && textOf(note.value)).toBe(NOTE)
  expect(inner?.ok && textOf(inner.value)).toBe(INNER)
  // A chunk whose bytes are not the ones its address names is never handed to the page; the node that altered it was asked, and its answer refused.
  expect(tampered).toEqual({ ok: false, code: 'unavailable' })
  expect(liar.requests.some((request) => request.startsWith('/chunks/'))).toBe(true)
  expect(big).toEqual({ ok: false, code: 'limit' })
  expect(missing).toEqual({ ok: false, code: 'unavailable' })
  expect(leaving).toEqual({ ok: false, code: 'invalid' })
  expect(malformed).toEqual({ ok: false, code: 'invalid' })
  expect(add).toEqual({ ok: false, code: 'absent' })
  expect(node.requests.some((request) => request.startsWith('/chunks/'))).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
