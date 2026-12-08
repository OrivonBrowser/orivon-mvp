// What a page gets from SWARM_0_1 through orivon.use, from a real page in the real shell, against a fixture Swarm node at the port the package's
// declaration lists: it reads a file of content by reference and path with every chunk checked against the reference, and is refused a file whose chunks
// differ from it, a file over 4 MiB and a path that leaves the content. The handle holds the one function the read group offers. The fixture is one node, as the
// computer has one: a chunk it sends against its address benches it for a while, so the read of a file that differs is the last of the spec.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/swarm/e2e/e2e-use-swarm.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { listSwarmNode, startSwarmNode } from '../../../../test/support/swarm-fixture.js'
import { RELAY_CODE, RELAY_SITE, swarmRelaySiteBundle } from '../../../../test/apps/integrations/swarm-relay-site/site.mjs'
import { closeElectron, assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { findChrome } from '../../../../test/support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, startRig } from '../../../../test/web3/app-update-support.js'
import { withDeclaredTree } from '../../../../test/web3/first-visit-support.js'
import { openSite, runCode, textOf, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer } from '../../../../test/integrations/code-support.js'
import { seam } from '../../../../test/integrations/install-seam-support.js'

const CODE = 'SWARM_0_1'
const NOTE = 'a note read from Swarm'
const INNER = 'a file in a folder'
const ALTERED = 'bytes the node will change'
const OVER_THE_LIMIT = 4 * 1024 * 1024 + 1

let app: ElectronApplication
let chrome: Page
let node: Awaited<ReturnType<typeof startSwarmNode>>
let listing: Awaited<ReturnType<typeof listSwarmNode>>
let site: string
let broken: string
let tampered: string
const servers: AppServer[] = []

beforeAll(async () => {
  node = await startSwarmNode()
  listing = await listSwarmNode()
  site = node.addSite({
    'index.html': '<!doctype html><title>swarm</title><body>swarm</body>',
    'note.txt': NOTE,
    'deep/inner.txt': INNER,
    'big.bin': new Uint8Array(OVER_THE_LIMIT).fill(7)
  })
  // The same node serves a second reference whose one chunk that carries the file has a byte flipped: the manifest reads as it should and the file is the only thing that differs.
  broken = node.addSite({ 'note.txt': ALTERED })
  const carrying = [...node.store].find(([, chunk]) => Buffer.from(chunk).includes(ALTERED))
  if (carrying === undefined) throw new Error('no chunk of the fixture site carries its file')
  tampered = carrying[0]
  node.tamper(tampered)
  const launched = await launchShell({
    env: {
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
      ...listing.env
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
  listing.dispose()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:swarm-code-get] reads a file of Swarm content by reference and path, checks every chunk against the reference, and refuses a file over 4 MiB and a path that leaves the content', async () => {
  const opened = await openSite(app, chrome, 'swarm-get', [{ code: CODE, groups: ['read'] }])
  servers.push(opened.site)
  const run = await runCode(opened.site, opened.view, CODE, [
    { fn: 'get', args: [site, 'note.txt'] },
    { fn: 'get', args: [site, '/deep/inner.txt'] },
    { fn: 'get', args: [site, 'big.bin'] },
    { fn: 'get', args: [site, 'missing.txt'] },
    { fn: 'get', args: [site, '../note.txt'] },
    { fn: 'get', args: ['not a reference'] },
    { fn: 'add', args: [site] }
  ])

  expect(run.functions).toEqual(['get'])
  const [note, inner, big, missing, leaving, malformed, add] = run.steps
  expect(note?.ok && textOf(note.value)).toBe(NOTE)
  expect(inner?.ok && textOf(inner.value)).toBe(INNER)
  expect(big).toEqual({ ok: false, code: 'limit' })
  expect(missing).toEqual({ ok: false, code: 'unavailable' })
  expect(leaving).toEqual({ ok: false, code: 'invalid' })
  expect(malformed).toEqual({ ok: false, code: 'invalid' })
  expect(add).toEqual({ ok: false, code: 'absent' })
  expect(node.requests.some((request) => request.startsWith('/chunks/'))).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:integration-call-carries-the-site-space-it-serves] keeps what a site read apart from every other site: the second site\'s read of the same file asks the node again', async () => {
  // A site is opened when its reads are about to be made: the address bar navigates the one tab, so a page opened earlier is the next site's page by the time it is used.
  const first = await openSite(app, chrome, 'swarm-space-a', [{ code: CODE, groups: ['read'] }])
  servers.push(first.site)
  const chunks = (): number => node.requests.filter((request) => request.startsWith('/chunks/')).length
  const one = await runCode(first.site, first.view, CODE, [{ fn: 'get', args: [site, 'note.txt'] }, { fn: 'get', args: [site, 'note.txt'] }])
  expect(one.steps.map((step) => step.ok && textOf(step.value))).toEqual([NOTE, NOTE])
  const afterFirst = chunks()
  // One site's own repeat of a read is answered from the space kept for it, so the node was asked once for what the site read twice.
  const again = await runCode(first.site, first.view, CODE, [{ fn: 'get', args: [site, 'note.txt'] }])
  expect(again.steps[0]?.ok && textOf(again.steps[0].value)).toBe(NOTE)
  expect(chunks()).toBe(afterFirst)
  // Another site reads the same file in a space of its own: nothing the first site read answers it, so the node is asked again.
  const second = await openSite(app, chrome, 'swarm-space-b', [{ code: CODE, groups: ['read'] }])
  servers.push(second.site)
  const other = await runCode(second.site, second.view, CODE, [{ fn: 'get', args: [site, 'note.txt'] }])
  expect(other.steps[0]?.ok && textOf(other.steps[0].value)).toBe(NOTE)
  expect(chunks()).toBeGreaterThan(afterFirst)
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:integration-call-carries-the-site-space-it-serves] keeps what an integration read inside a site\'s call in a space of its own for that site and that integration, and what it read for itself in its own: no other call is served from it', async () => {
  const origin = `https://${RELAY_SITE}`
  const relay = integrationPrincipal(origin, 'relay') ?? ''
  const rig = await startRig({ v1: await withDeclaredTree(swarmRelaySiteBundle()) }, {})
  const shell = await launchPhase(rig, { names: { [RELAY_SITE]: 'v1' }, owners: ownedByPublisher(RELAY_SITE), env: { ...listing.env } })
  const opened: AppServer[] = []
  try {
    await stubNativeDialogs(shell)
    const standard = await seam<{ outcome: string }>(shell, 'install', `${origin}/`, ['relay-standard'])
    const hosted = await seam<{ outcome: string }>(shell, 'install', `${origin}/`, ['relay'])
    if (standard.outcome !== 'installed' || hosted.outcome !== 'installed') throw new Error(`the relay was not installed: ${JSON.stringify([standard, hosted])}`)
    const started = await seam<{ ok: boolean }>(shell, 'start', relay)
    expect(started.ok).toBe(true)
    const chunks = (): number => node.requests.filter((request) => request.startsWith('/chunks/')).length
    const grants = [{ code: RELAY_CODE, groups: ['ask'] }, { code: CODE, groups: ['read'] }]
    // Each site is opened when its calls are about to be made: the address bar navigates the one tab, so a page opened earlier is the next site's page by the time it is used.
    const first = await openSite(shell, findChrome(shell), 'swarm-pair-a', grants)
    opened.push(first.site)
    const throughRelay = async (from: typeof first): Promise<unknown> => {
      const run = await runCode(from.site, from.view, RELAY_CODE, [{ fn: 'relay', args: [site, 'note.txt'] }])
      return run.steps[0]?.ok === true ? run.steps[0].value : run.steps[0]
    }
    const byTheSite = async (from: typeof first): Promise<unknown> => {
      const run = await runCode(from.site, from.view, CODE, [{ fn: 'get', args: [site, 'note.txt'] }])
      return run.steps[0]?.ok === true ? textOf(run.steps[0].value) : run.steps[0]
    }
    const onItsOwn = async (): Promise<unknown> => await seam(shell, 'call', relay, 'relayOwn', { reference: site, path: 'note.txt' })

    // The integration reads inside the first site's call: the node is asked, and the repeat is answered from the space kept for that site and that integration.
    const before = chunks()
    expect(await throughRelay(first)).toBe(NOTE)
    const pair = chunks()
    expect(pair).toBeGreaterThan(before)
    expect(await throughRelay(first)).toBe(NOTE)
    expect(chunks()).toBe(pair)
    // The site's own read of the same file is not answered from the pair's space: the site's own space is another.
    expect(await byTheSite(first)).toBe(NOTE)
    const own = chunks()
    expect(own).toBeGreaterThan(pair)
    // What the integration reads for itself is kept in its own space, which is neither the site's nor the pair's, and its repeat is answered from it.
    expect(await onItsOwn()).toBe(NOTE)
    const itself = chunks()
    expect(itself).toBeGreaterThan(own)
    expect(await onItsOwn()).toBe(NOTE)
    expect(chunks()).toBe(itself)
    // The same integration inside another site's call is another pair: nothing the first site's pair holds answers it.
    const second = await openSite(shell, findChrome(shell), 'swarm-pair-b', grants)
    opened.push(second.site)
    expect(await throughRelay(second)).toBe(NOTE)
    expect(chunks()).toBeGreaterThan(itself)
    expect(await noNativeDialogs(shell)).toEqual([])
  } finally {
    await closeElectron(shell)
    await Promise.all(opened.map(async (server) => { await server.close() }))
    await rig.close()
  }
}, QA_TEST_TIMEOUT_MS * 3)

it('[app:swarm-code-get] never hands the page a chunk whose bytes are not the ones its address names: the node is asked for it, its answer refused and the read ends unavailable', async () => {
  const opened = await openSite(app, chrome, 'swarm-tampered', [{ code: CODE, groups: ['read'] }])
  servers.push(opened.site)
  const run = await runCode(opened.site, opened.view, CODE, [{ fn: 'get', args: [broken, 'note.txt'] }])
  expect(run.steps).toEqual([{ ok: false, code: 'unavailable' }])
  expect(node.requests).toContain(`/chunks/${tampered}`)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
