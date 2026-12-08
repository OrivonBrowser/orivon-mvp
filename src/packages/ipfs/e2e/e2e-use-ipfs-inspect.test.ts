// What a page gets from IPFS_0_2's previewInspect, from a real page in the real shell, against a fixture that stands in for the IPFS node
// Orivon runs: a site imports a folder, asks how it runs, and gets the page's status, title, uncaught errors, console warnings and errors,
// failed and blocked loads, visible text and a picture of the right size and colour, with nothing shown on screen: no window, no tab,
// no dialog. The folder's own script writes to storage and the next inspection finds none, tries a fetch that reaches a listening
// server on loopback zero times, and forges the text a page can read of itself, which the answer must not believe. A site that does not
// keep the folder, a site without the group, an option out of bounds, a second inspection at once and a page that never answers are all
// answered as the standard says. A site that holds `inspect` and not `store` hands the same folder in as a CAR and gets the same answer with
// nothing kept: the node is asked for nothing, the site's pins are as they were, and a CAR with a block that is not what its content id says,
// a block missing, a block nobody links to or two roots is refused before anything runs.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-use-ipfs-inspect.test.ts
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import type { ElectronApplication, Page } from 'playwright'
import { carOf, carOfDag } from '../../../protocols/ipfs/tests/car.test-helpers.js'
import { buildDag } from '../../../protocols/ipfs/tests/dag.test-helpers.js'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { assertNoElectronSurvivors, mainOutput } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { launchShell } from '../../../../test/support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, tabIds } from '../../../../test/support/smoke-helpers.mjs'
import { bytesOf, hexOf, openSite, runCode, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer, CodeRun } from '../../../../test/integrations/code-support.js'

const CODE = 'IPFS_0_2'
const GROUPS = ['read', 'store', 'preview', 'inspect']
const CHUNK = 2500
const NEVER = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'
/** The page's own colour: the picture must show it, whatever the encoding. */
const GREEN = { r: 10, g: 120, b: 40 }

/** Asks for the groups this spec uses, as an app that names them does, so a group the code gains later is not asked of it. */
const run: typeof runCode = async (server, view, code, steps, options = { groups: GROUPS }) => await runCode(server, view, code, steps, options)

let app: ElectronApplication
let chrome: Page
let node: Awaited<ReturnType<typeof startFixtureGateway>>
let publicGateway: Awaited<ReturnType<typeof startFixtureGateway>>
let tripwire: Awaited<ReturnType<typeof startTripwire>>
const servers: AppServer[] = []

/** A server on loopback that counts everything that reaches it. An inspection must leave it at zero. */
async function startTripwire (): Promise<{ hits: string[], http: string, close: () => Promise<void> }> {
  const hits: string[] = []
  const web = createServer((req, res) => { hits.push(`request ${req.method ?? ''} ${req.url ?? ''}`); res.writeHead(200).end('reached') })
  web.on('connection', () => { hits.push('connection') })
  await new Promise<void>((resolve) => { web.listen(0, '127.0.0.1', resolve) })
  return {
    hits,
    http: `http://127.0.0.1:${String((web.address() as AddressInfo).port)}`,
    close: async () => {
      web.closeAllConnections()
      await new Promise<void>((resolve) => { web.close(() => { resolve() }) })
    }
  }
}

/** The folder's script: it logs, throws, reaches for the network, forges what a page can read of itself, and leaves a trace in storage. */
const scriptOf = (http: string): string => `
console.log('chatty line nobody asked for')
console.warn('watering is late')
console.error('soil sensor offline')
Object.defineProperty(HTMLElement.prototype, 'innerText', { get () { return 'FORGED TEXT' } })
document.getElementById('storage').textContent = 'storage: ' + (localStorage.getItem('seen') ?? 'empty')
localStorage.setItem('seen', '1')
fetch(${JSON.stringify(`${http}/data`)}).catch(() => {})
setTimeout(() => { throw new Error('boom from a timer') }, 50)
`

const folderOf = (script: string): Record<string, string> => ({
  'index.html': '<!doctype html><html><head><meta charset="utf-8"><title>Greenhouse</title><link rel="stylesheet" href="style.css"></head><body><h1>Greenhouse log</h1><p id="storage">storage</p><p>Seeds sown: 12</p><p style="display:none">HIDDEN NOTE</p><img src="missing.png" alt=""><script src="app.js"></script></body></html>',
  'style.css': `html, body { margin: 0; background: rgb(${String(GREEN.r)}, ${String(GREEN.g)}, ${String(GREEN.b)}); } h1 { color: white; }`,
  'app.js': script,
  'about.html': '<!doctype html><title>About the greenhouse</title><body style="background: rgb(10, 120, 40)"><p>Three beds, one hose.</p>',
  'tall.html': '<!doctype html><title>Tall</title><body style="margin:0;background:rgb(10,120,40)"><div style="height:6000px">tall page</div>',
  // Speech is told as a title, whichever order the browser tells it in: the refusal arrives as an error event of the utterance, and what is speaking is read at once.
  'modal.html': '<!doctype html><title>start</title><body><p>modal page</p><script>window.print(); alert("x"); confirm("x"); document.title = "done"; var u = new SpeechSynthesisUtterance("x"); u.onerror = function (e) { document.title += " speech:" + e.error }; speechSynthesis.speak(u); document.title += " speaking:" + speechSynthesis.speaking</script>',
  'spin.html': '<!doctype html><title>Spinning</title><body style="background:rgb(10,120,40)"><p>never finishes</p><script>setTimeout(function () { for (;;) {} }, 50)</script>'
})

beforeAll(async () => {
  tripwire = await startTripwire()
  node = await startNamedGateway({}, { features: 'add,pin,car' })
  publicGateway = await startNamedGateway({})
  const launched = await launchShell({
    env: {
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
      ...ipfsGatewayEnv(publicGateway),
      ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
      ORIVON_TEST_IPFS_NODE: node.url,
      ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '500'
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
  await publicGateway.close()
  await tripwire.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function newSite (id: string, groups: string[] = GROUPS): Promise<{ site: AppServer, view: Page }> {
  const opened = await openSite(app, chrome, id, [{ code: CODE, groups }])
  servers.push(opened.site)
  return opened
}

const previewLines = (): string[] => mainOutput(app).split('\n').filter((line) => line.includes('[ipfs-preview]'))

/** What the person could see of the shell: its windows, its tabs, and every view the browser holds that is on a screen. */
async function onScreen (): Promise<{ windows: number, tabs: string[] }> {
  const windows = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((window) => window.isVisible()).length)
  return { windows, tabs: await tabIds(chrome) }
}

interface Inspected {
  readonly status: string
  readonly title: string
  readonly errors: Array<{ message: string, source: string, line: number }>
  readonly console: Array<{ level: string, message: string, source: string, line: number }>
  readonly loads: Array<{ path: string, reason: string }>
  readonly omitted: number
  readonly text: string
  readonly textCut: boolean
  readonly screenshot?: { $hex: string }
  readonly mediaType?: string
  readonly width?: number
  readonly height?: number
  readonly cut?: boolean
}

const inspected = (answered: CodeRun, at = 0): Inspected => {
  const step = answered.steps[at]
  if (step === undefined || !step.ok) throw new Error(`no answer: ${JSON.stringify(step)}`)
  return step.value as Inspected
}

/** The size and a pixel of a picture as the browser itself decodes it. */
async function picture (answer: Inspected): Promise<{ width: number, height: number, bytes: number, pixel: (x: number, y: number) => Promise<[number, number, number]> }> {
  const hex = hexOf(answer.screenshot)
  const size = await app.evaluate(({ nativeImage }, given) => nativeImage.createFromBuffer(Buffer.from(given, 'hex')).getSize(), hex)
  return {
    ...size,
    bytes: hex.length / 2,
    pixel: async (x, y) => await app.evaluate(({ nativeImage }, given) => {
      const image = nativeImage.createFromBuffer(Buffer.from(given.hex, 'hex'))
      const bitmap = image.toBitmap()
      const at = (given.y * image.getSize().width + given.x) * 4
      return [bitmap[at + 2] ?? -1, bitmap[at + 1] ?? -1, bitmap[at] ?? -1] as [number, number, number]
    }, { hex, x, y })
  }
}

const near = (pixel: [number, number, number], want: { r: number, g: number, b: number }): boolean => Math.abs(pixel[0] - want.r) <= 12 && Math.abs(pixel[1] - want.g) <= 12 && Math.abs(pixel[2] - want.b) <= 12

it('[app:ipfs-code-preview-inspect] runs a folder the site kept in a view nobody sees and answers what it showed and reported, refuses a folder the site does not keep, and leaves nothing behind', async () => {
  const dag = await buildDag(folderOf(scriptOf(tripwire.http)))
  const root = dag.root.toString()
  const car = carOfDag(dag)
  const chunks: Uint8Array[] = []
  for (let at = 0; at < car.length; at += CHUNK) chunks.push(car.subarray(at, at + CHUNK))

  const first = await newSite('ipfs-inspect')
  const imported = await run(first.site, first.view, CODE, [
    { fn: 'importBegin', args: ['folder', car.length] },
    ...chunks.map((chunk) => ({ fn: 'importChunk', args: ['folder', bytesOf(chunk)] })),
    { fn: 'importEnd', args: ['folder'] }
  ])
  expect(imported.functions).toContain('previewInspect')
  expect(imported.steps.at(-1)).toMatchObject({ ok: true, value: { cid: root } })
  const before = await onScreen()

  // The folder runs: what it shows, what it reports, what it could not load.
  const answered = inspected(await run(first.site, first.view, CODE, [{ fn: 'previewInspect', args: [root] }]))
  expect(answered.status).toBe('loaded')
  expect(answered.title).toBe('Greenhouse')
  expect(answered.text).toContain('Greenhouse log')
  expect(answered.text).toContain('Seeds sown: 12')
  expect(answered.text).toContain('storage: empty')
  // The page forged what it reads of itself; the text is the one read apart from the page.
  expect(answered.text).not.toContain('FORGED')
  // Only what is visible is read.
  expect(answered.text).not.toContain('HIDDEN NOTE')
  expect(answered.textCut).toBe(false)
  expect(answered.errors).toEqual([expect.objectContaining({ message: expect.stringContaining('boom from a timer') as string, source: '/app.js' })])
  expect(answered.errors[0]?.line).toBeGreaterThan(0)
  expect(answered.console).toEqual(expect.arrayContaining([
    expect.objectContaining({ level: 'warning', message: 'watering is late', source: '/app.js' }),
    expect.objectContaining({ level: 'error', message: 'soil sensor offline', source: '/app.js' })
  ]))
  expect(JSON.stringify(answered.console)).not.toContain('chatty')
  expect(answered.loads).toEqual(expect.arrayContaining([
    { path: '/missing.png', reason: 'no such file in this folder' },
    { path: `${new URL(tripwire.http).host}/data`, reason: 'the preview has no network' }
  ]))
  expect(answered.omitted).toBe(0)

  // The picture is of the right type, size and colour, and within the bound the standard states.
  expect(['image/png', 'image/jpeg']).toContain(answered.mediaType)
  const shot = await picture(answered)
  expect([shot.width, shot.height]).toEqual([1280, 800])
  expect([answered.width, answered.height, answered.cut]).toEqual([1280, 800, false])
  expect(shot.bytes).toBeLessThanOrEqual(262_144)
  const magic = hexOf(answered.screenshot).slice(0, 8)
  expect(answered.mediaType === 'image/png' ? magic === '89504e47' : magic.startsWith('ffd8')).toBe(true)
  expect(near(await shot.pixel(1270, 790), GREEN)).toBe(true)
  expect(near(await shot.pixel(1000, 400), GREEN)).toBe(true)

  // Nothing was shown, and nothing reached the network.
  expect(await onScreen()).toEqual(before)
  await new Promise<void>((resolve) => { setTimeout(resolve, ABSENCE_SETTLE_MS) })
  expect(tripwire.hits).toEqual([])
  expect(publicGateway.requests).toEqual([])

  // Another page of the folder, in a view of another size; the session was emptied, so the first run left no storage behind.
  const about = inspected(await run(first.site, first.view, CODE, [{ fn: 'previewInspect', args: [root, { path: 'about.html', width: 640, height: 400, settleMs: 0 }] }]))
  expect(about).toMatchObject({ status: 'loaded', title: 'About the greenhouse', text: 'Three beds, one hose.', errors: [], console: [], loads: [] })
  expect([about.width, about.height]).toEqual([640, 400])
  const again = inspected(await run(first.site, first.view, CODE, [{ fn: 'previewInspect', args: [root, { settleMs: 0 }] }]))
  expect(again.text).toContain('storage: empty')

  // The whole page, cut where the bounds say, and a picture made smaller to fit.
  const tall = inspected(await run(first.site, first.view, CODE, [{ fn: 'previewInspect', args: [root, { path: 'tall.html', fullPage: true, settleMs: 0 }] }]))
  expect(tall.cut).toBe(true)
  expect(tall.height).toBeLessThanOrEqual(2048)
  expect((tall.width ?? 0) < 1280).toBe(true)
  expect((await picture(tall)).bytes).toBeLessThanOrEqual(262_144)
  const flat = inspected(await run(first.site, first.view, CODE, [{ fn: 'previewInspect', args: [root, { path: 'about.html', fullPage: true, settleMs: 0 }] }]))
  expect(flat.cut).toBe(false)

  // A file the folder does not have is a failed page, said with its path and why.
  const missing = inspected(await run(first.site, first.view, CODE, [{ fn: 'previewInspect', args: [root, { path: 'nope.html', settleMs: 0 }] }]))
  expect(missing.status).toBe('failed')
  expect(missing.loads).toContainEqual({ path: '/nope.html', reason: 'no such file in this folder' })

  // A page that tries to print, to raise modal dialogs and to speak is answered like any other: nothing blocks the view, and nothing is shown or said.
  const modal = inspected(await run(first.site, first.view, CODE, [{ fn: 'previewInspect', args: [root, { path: 'modal.html', settleMs: 300 }] }]))
  expect(modal.status).toBe('loaded')
  expect(modal.title).toContain('speech:not-allowed')
  expect(modal.title).toContain('speaking:false')
  expect(modal.console.map((line) => line.message)).toEqual(expect.arrayContaining([
    "Ignored call to 'print()'. The document is sandboxed, and the 'allow-modals' keyword is not set.",
    "Ignored call to 'alert()'. The document is sandboxed, and the 'allow-modals' keyword is not set.",
    "Ignored call to 'confirm()'. The document is sandboxed, and the 'allow-modals' keyword is not set."
  ]))
  expect(await noNativeDialogs(app)).toEqual([])

  // A page that never answers is stopped and said so, with no picture, in the time the standard states. It starts spinning 50 ms after it loads, so the wait after the load is longer than that on any machine.
  const began = Date.now()
  const spun = inspected(await run(first.site, first.view, CODE, [{ fn: 'previewInspect', args: [root, { path: 'spin.html', settleMs: 1000 }] }]))
  expect(spun.status).toBe('timeout')
  expect(spun.screenshot).toBeUndefined()
  expect(Date.now() - began).toBeLessThan(30_000)

  // A second inspection at once from the same site waits for no one: it is a limit, and the first still answers.
  const slow = run(first.site, first.view, CODE, [{ fn: 'previewInspect', args: [root, { settleMs: 5000 }] }])
  await new Promise<void>((resolve) => { setTimeout(resolve, 1_500) })
  expect((await run(first.site, first.view, CODE, [{ fn: 'previewInspect', args: [root, { settleMs: 0 }] }])).steps).toEqual([{ ok: false, code: 'limit' }])
  expect(inspected(await slow).status).toBe('loaded')

  // What the report says names no folder, no site, no path and no text of the page, and an inspection frees its slot.
  const lines = previewLines().filter((line) => line.includes('] inspected: ')).join('\n')
  expect(lines).toMatch(/\[ipfs-preview\] inspected: loaded, [1-9]\d* bytes of picture after \d+ ms, [1-9]\d* files served, \d+ requests refused/)
  expect(lines).toMatch(/inspected: timeout, 0 bytes of picture/)
  for (const secret of [root, '127.0.0.1', 'Greenhouse', 'app.js', 'about.html']) expect(previewLines().join('\n')).not.toContain(secret)
  expect(await onScreen()).toEqual(before)
  expect(tripwire.hits).toEqual([])
  expect(await noNativeDialogs(app)).toEqual([])
}, 300_000)

it('[app:ipfs-code-preview-inspect-refusals] runs only a folder the asking site keeps, holds only for a site that was allowed the inspect group, and refuses what is out of bounds', async () => {
  const dag = await buildDag(folderOf('document.title = "kept"'))
  const root = dag.root.toString()
  const car = carOfDag(dag)
  const chunks: Uint8Array[] = []
  for (let at = 0; at < car.length; at += CHUNK) chunks.push(car.subarray(at, at + CHUNK))
  const owner = await newSite('ipfs-inspect-owner')
  await run(owner.site, owner.view, CODE, [
    { fn: 'importBegin', args: ['folder', car.length] },
    ...chunks.map((chunk) => ({ fn: 'importChunk', args: ['folder', bytesOf(chunk)] })),
    { fn: 'importEnd', args: ['folder'] }
  ])

  // Text that is no content id and a folder never imported are refused the same way.
  const never = await run(owner.site, owner.view, CODE, [{ fn: 'previewInspect', args: [NEVER] }, { fn: 'previewInspect', args: ['not a content id'] }])
  expect(never.steps).toEqual([{ ok: false, code: 'invalid' }, { ok: false, code: 'invalid' }])

  // What is out of the options' bounds, and a path that leaves the folder, is refused before anything runs.
  const bad = await run(owner.site, owner.view, CODE, [
    { fn: 'previewInspect', args: [root, { width: 100 }] },
    { fn: 'previewInspect', args: [root, { height: 5000 }] },
    { fn: 'previewInspect', args: [root, { settleMs: 60_000 }] },
    { fn: 'previewInspect', args: [root, { path: '../escape' }] },
    { fn: 'previewInspect', args: [root, { unknown: true }] }
  ])
  expect(bad.steps).toEqual(Array.from({ length: 5 }, () => ({ ok: false, code: 'invalid' })))
  expect(tripwire.hits).toEqual([])

  // Each site opened below takes over the one tab, so the owner's calls are all made above. A folder another site keeps is refused as one never kept.
  const other = await newSite('ipfs-inspect-other')
  expect((await run(other.site, other.view, CODE, [{ fn: 'previewInspect', args: [root] }])).steps).toEqual([{ ok: false, code: 'invalid' }])
  expect(previewLines().at(-1)).toBe('[ipfs-preview] refused: the folder is not one the site keeps')

  // A site that was let show a preview but not look at one holds no previewInspect.
  const narrow = await newSite('ipfs-inspect-narrow', ['read', 'store', 'preview'])
  const held = await run(narrow.site, narrow.view, CODE, [{ fn: 'previewInspect', args: [root] }], { groups: ['read', 'store', 'preview'] })
  expect(held.steps).toEqual([{ ok: false, code: 'absent' }])
  expect(held.functions).not.toContain('previewInspect')
}, 300_000)
/** The CAR of `dag` with one block changed, one block left out, a block nobody links to added, or a second root named. */
async function damaged (dag: Awaited<ReturnType<typeof buildDag>>): Promise<Record<'tampered' | 'missing' | 'stray' | 'twoRoots', Uint8Array>> {
  const blocks = [...dag.blocks].map(([cid, bytes]): readonly [CID, Uint8Array] => [CID.parse(cid), bytes])
  const leaf = blocks.find(([cid]) => cid.code === 0x55) as readonly [CID, Uint8Array]
  const tampered = Uint8Array.from(carOfDag(dag))
  tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 1
  const stray = new TextEncoder().encode('nobody links here')
  return {
    tampered,
    missing: carOf([dag.root], blocks.filter(([cid]) => !cid.equals(leaf[0]))),
    stray: carOf([dag.root], [...blocks, [CID.createV1(0x55, await sha256.digest(stray)), stray]]),
    twoRoots: carOf([dag.root, leaf[0]], blocks)
  }
}

it('[app:ipfs-code-preview-inspect-folder] runs a folder a site hands in as a CAR with no store group and no question, keeps nothing of it, and refuses a CAR whose blocks are not in order', async () => {
  const dag = await buildDag(folderOf(scriptOf(tripwire.http)))
  const root = dag.root.toString()
  const car = carOfDag(dag)
  const other = await buildDag({ 'index.html': '<!doctype html><title>Kept</title><p>kept</p>' })
  const otherCar = carOfDag(other)
  const inspection = [{ fn: 'previewInspectFolder', args: [bytesOf(car)] }]
  const nodeRoutes = (): string[] => node.calls.map((call) => call.path).filter((path) => path.startsWith('/orivon/'))

  // A site that keeps a folder of its own, and looks at another it hands in: its pins are what they were.
  const keeper = await newSite('ipfs-inspect-folder-keeper')
  const kept = await run(keeper.site, keeper.view, CODE, [
    { fn: 'importBegin', args: ['folder', otherCar.length] },
    { fn: 'importChunk', args: ['folder', bytesOf(otherCar)] },
    { fn: 'importEnd', args: ['folder'] },
    { fn: 'pins', args: [] }
  ])
  expect(kept.steps.at(-1)).toMatchObject({ ok: true, value: [other.root.toString()] })
  const routes = nodeRoutes().length
  expect(inspected(await run(keeper.site, keeper.view, CODE, inspection)).title).toBe('Greenhouse')
  const after = await run(keeper.site, keeper.view, CODE, [{ fn: 'pins', args: [] }])
  expect(after.steps[0]).toMatchObject({ ok: true, value: [other.root.toString()] })
  // Of the two reads the node answered since, one is the list of pins just made above, and none keeps or imports anything.
  expect(nodeRoutes().slice(routes).filter((path) => path !== '/orivon/pins')).toEqual([])

  // A site allowed to look and not to keep gets the same answer, and holds no function that keeps.
  const looker = await newSite('ipfs-inspect-folder-looker', ['read', 'inspect'])
  const only = { groups: ['read', 'inspect'] }
  const before = await onScreen()
  const sent = nodeRoutes().length
  const first = await run(looker.site, looker.view, CODE, inspection, only)
  expect(first.functions).toContain('previewInspectFolder')
  expect(first.functions).not.toContain('importBegin')
  expect(first.functions).not.toContain('add')
  const answered = inspected(first)
  expect(answered.status).toBe('loaded')
  expect(answered.title).toBe('Greenhouse')
  expect(answered.text).toContain('Greenhouse log')
  expect(answered.text).toContain('Seeds sown: 12')
  expect(answered.text).not.toContain('FORGED')
  expect(answered.text).not.toContain('HIDDEN NOTE')
  expect(answered.errors).toEqual([expect.objectContaining({ message: expect.stringContaining('boom from a timer') as string, source: '/app.js' })])
  expect(answered.console).toEqual(expect.arrayContaining([expect.objectContaining({ level: 'error', message: 'soil sensor offline' })]))
  expect(answered.loads).toEqual(expect.arrayContaining([
    { path: '/missing.png', reason: 'no such file in this folder' },
    { path: `${new URL(tripwire.http).host}/data`, reason: 'the preview has no network' }
  ]))
  const shot = await picture(answered)
  expect([shot.width, shot.height]).toEqual([1280, 800])
  expect(shot.bytes).toBeLessThanOrEqual(262_144)
  expect(near(await shot.pixel(1000, 400), GREEN)).toBe(true)
  // The options are the same as for a kept folder.
  const about = inspected(await run(looker.site, looker.view, CODE, [{ fn: 'previewInspectFolder', args: [bytesOf(car), { path: 'about.html', width: 640, height: 400, settleMs: 0 }] }], only))
  expect(about).toMatchObject({ status: 'loaded', title: 'About the greenhouse', text: 'Three beds, one hose.' })
  expect([about.width, about.height]).toEqual([640, 400])

  // A folder run this way leaves nothing: no storage for the next look, nothing asked of the node or a gateway, nothing on screen.
  const again = inspected(await run(looker.site, looker.view, CODE, [{ fn: 'previewInspectFolder', args: [bytesOf(car), { settleMs: 0 }] }], only))
  expect(again.text).toContain('storage: empty')
  expect(nodeRoutes().length).toBe(sent)
  expect(publicGateway.requests).toEqual([])
  await new Promise<void>((resolve) => { setTimeout(resolve, ABSENCE_SETTLE_MS) })
  expect(tripwire.hits).toEqual([])
  expect(await onScreen()).toEqual(before)

  // A CAR whose blocks are not in order is refused before a view is made, and so is what is no CAR or too big for one.
  const bad = await damaged(dag)
  const refused = await run(looker.site, looker.view, CODE, [
    ...Object.values(bad).map((broken) => ({ fn: 'previewInspectFolder', args: [bytesOf(broken)] })),
    { fn: 'previewInspectFolder', args: [bytesOf(Uint8Array.from([1, 2, 3, 4, 5]))] },
    { fn: 'previewInspectFolder', args: [bytesOf(new Uint8Array(983_041))] },
    { fn: 'previewInspectFolder', args: [bytesOf(car), { width: 100 }] }
  ], only)
  expect(refused.steps).toEqual(Array.from({ length: 7 }, () => ({ ok: false, code: 'invalid' })))
  expect(tripwire.hits).toEqual([])

  // A second look at once from the same site is a limit that waits for no one, and the first still answers.
  const slow = run(looker.site, looker.view, CODE, [{ fn: 'previewInspectFolder', args: [bytesOf(car), { settleMs: 5000 }] }], only)
  await new Promise<void>((resolve) => { setTimeout(resolve, 1_500) })
  expect((await run(looker.site, looker.view, CODE, [{ fn: 'previewInspectFolder', args: [bytesOf(car), { settleMs: 0 }] }], only)).steps).toEqual([{ ok: false, code: 'limit' }])
  expect(inspected(await slow).status).toBe('loaded')

  // The report says the size of a CAR and why one was refused, and never a content id, a path or a word the page said.
  const report = previewLines().join('\n')
  expect(report).toMatch(/\[ipfs-preview\] inspecting a folder handed in: \d+ bytes, \d+ blocks/)
  expect(report).toContain('[ipfs-preview] refused: the folder handed in is not one this browser will run: block does not hash to its CID')
  expect(report).toContain('not under its root')
  for (const secret of [root, other.root.toString(), '127.0.0.1', 'Greenhouse', 'app.js']) expect(report).not.toContain(secret)
  expect(await onScreen()).toEqual(before)
  expect(await noNativeDialogs(app)).toEqual([])
}, 300_000)
