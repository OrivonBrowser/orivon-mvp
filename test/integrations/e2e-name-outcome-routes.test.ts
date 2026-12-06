// The fronts ask the verifier host for a name's outcome on the route they travel. A resolver installed from a fixture site claims .fixturens, and a
// second one, which declares that it uses other codes, claims .reachns; each site's name has an owner, so the install records who publishes it and neither row is stopped. No session is pointed at a front yet, so the spec is the client: it sends a
// CONNECT to the name front, and to the front of a tunnel profile (a website whose entry is Nym, over the Nym stand-in), as Chromium would, and reads what each
// front did and what the host answered it. (a) The name front asks on the host's own road and takes a name its resolver answered to the verifier.
// (b) The Nym profile's front asks on Nym's route for the same name, and for a name no resolver knows, which the chain sends on to the engine: a name under
// a namespace a resolver claims is never opened by the engine, so each front hands it to the verifier, which says that no resolver serves it, and the tunnel's
// own sockets, which the stand-in records, are never asked to dial it; a name the tunnel's resolver knows whose stream cannot be opened is a failure to reach it, a `502` of
// the tunnel that records nothing, never the verifier's "Nothing here". (c) A resolver that uses another code and opens no connection of its own is carried by the
// tunnel as any other: it answers the name on that route, never the engine, and the same name is answered by it on the host's own road too. A page-hosted resolver makes no request
// of its own, so what shows that its lookup leaves by Nym's route is the route the host walked and, in `e2e-tunnel-name-reads`, the read it makes inside its answer.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-name-outcome-routes.test.ts
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import type { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import type { FrontEndpoint, FrontEndpointsSeam } from '../../src/main/route/front-endpoints-test-seam.js'
import { EMPTY_WASM, FAKE_NYM_MODULE } from '../app-behaviours/nym-stand-in.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { answerQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'

const PLAIN_SITE = 'fixturens-resolver.eth'
const REACHING_SITE = 'reaching-resolver.eth'
/** A name the plain resolver answers, one it does not know (so the chain goes on to the engine), and a name the reaching resolver answers. */
const ANSWERED = 'site.fixturens'
const UNKNOWN = 'missing.fixturens'
/** A name the tunnel's resolver does answer, whose server the tunnel cannot open a stream to: a name that may exist, not one that does not. */
const DOWN = 'down.fixturens'
const REACHING = 'site.reachns'
/** A website whose entry is Nym: the front that carries it is the Nym profile's. */
const NYM_ORIGIN = 'https://through-nym.test'
const PAGE = { 'index.html': '<!doctype html><meta charset="utf-8"><title>name outcome routes fixture</title><body>opened from a resolver\'s answer</body>' }
const TEST_TIMEOUT_MS = DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS + 360_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Hook {
  readonly outcomes: Array<{ outcome: string }>
}

async function installed (app: ElectronApplication): Promise<number> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return hook.outcomes.filter((outcome) => outcome.outcome === 'installed').length
  })
}

/** Adds the resolver offered at `site` the way a person adds it from a site: the install's one question, and nothing after it, since the names are decided while the browser runs. */
async function install (app: ElectronApplication, site: string, count: number): Promise<void> {
  await app.evaluate((_, url) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
  }, `https://${site}/`)
  const asking = await waitQuestion(app, 90_000)
  await asking.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Add to browser')
  expect(await waitFor(async () => await installed(app) >= count, 90_000), `${site} was installed`).toBe(true)
}

const seam = async <K extends keyof FrontEndpointsSeam>(app: ElectronApplication, method: K, ...args: Parameters<FrontEndpointsSeam[K]>): Promise<Awaited<ReturnType<FrontEndpointsSeam[K]>>> =>
  await app.evaluate(async (_electron, [name, params]) => {
    const found = (globalThis as unknown as { __orivonDevFrontEndpoints?: Record<string, (...rest: unknown[]) => unknown> }).__orivonDevFrontEndpoints
    if (found === undefined) throw new Error('the front endpoints seam is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    return await found[name as string]!(...(params as unknown[]))
  }, [method, args] as const) as Awaited<ReturnType<FrontEndpointsSeam[K]>>

/** What a front answers a `CONNECT` with: the status line's code, and the open connection (which carries the bytes after a 200). */
async function connectVia (endpoint: FrontEndpoint, target: string): Promise<{ readonly status: number, readonly socket: Socket }> {
  const socket = connect(endpoint.port, '127.0.0.1')
  await new Promise<void>((resolve, reject) => { socket.once('connect', resolve); socket.once('error', reject) })
  const proof = Buffer.from(`${endpoint.username}:${endpoint.secret}`).toString('base64')
  socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\nProxy-Authorization: Basic ${proof}\r\n\r\n`)
  const status = await new Promise<number>((resolve, reject) => {
    let head = ''
    const onData = (chunk: Buffer): void => {
      head += chunk.toString('latin1')
      if (!head.includes('\r\n\r\n')) return
      socket.off('data', onData)
      resolve(Number(head.split(' ')[1]))
    }
    socket.on('data', onData)
    socket.once('error', reject)
    socket.once('close', () => { resolve(0) })
  })
  return { status, socket }
}

it('[name-outcome-routes] each front asks the verifier host on its own route: the name front on the host\'s road, the Nym profile\'s on Nym\'s, a resolver the tunnel may not carry ends in a stop there and never in the engine', async () => {
  await runPhase('name-outcome-routes', async (check) => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-name-outcome-routes-'))
    const moduleDir = join(dir, 'module')
    mkdirSync(moduleDir)
    writeFileSync(join(moduleDir, 'smolmix_wasm.js'), FAKE_NYM_MODULE)
    writeFileSync(join(moduleDir, 'smolmix_wasm_bg.wasm'), EMPTY_WASM)
    const nymLog = join(dir, 'fake.log')
    writeFileSync(nymLog, '')
    const nymConfig = join(dir, 'fake.json')
    writeFileSync(nymConfig, JSON.stringify({ log: nymLog, targets: {}, missingNames: [UNKNOWN] }))
    const nymLines = (): string[] => readFileSync(nymLog, 'utf8').split('\n').filter((line) => line !== '')
    const dialledByNym = (name: string): boolean => nymLines().some((line) => line.startsWith('tcp ') && line.endsWith(`${name}:443`))

    const probe = await startFixtureGateway({ page: PAGE }, {})
    const cid = probe.roots['page']!
    await probe.close()
    const content = `ipfs://${cid}`
    const plain = await withDeclaredTree(fixturensResolverFiles({ names: { [ANSWERED]: { ownerDefault: { type: 'ipfs', value: content } } } }))
    const reaching = await withDeclaredTree(fixturensResolverFiles({
      appId: 'fixturens.reaching.example',
      namespaces: ['.reachns'],
      title: 'Reaching names',
      uses: [{ code: 'CLOCK_0_1', optional: true, why: 'tells the time' }],
      names: { [REACHING]: { ownerDefault: { type: 'ipfs', value: content } } }
    }))
    const rig = await startRig({ plain, reaching, page: PAGE }, {})
    let app: ElectronApplication | undefined
    try {
      const live = await launchPhase(rig, {
        names: { [PLAIN_SITE]: 'plain', [REACHING_SITE]: 'reaching' },
        owners: ownedByPublisher(PLAIN_SITE, REACHING_SITE),
        env: { ORIVON_TEST_NYM_MODULE: moduleDir, ORIVON_TEST_NYM_FAKE: nymConfig },
        seed: (profile) => {
          // The website's entry is Nym, as a person's pick is saved: its traffic goes by the Nym profile, whose front the seam names.
          writeFileSync(join(profile, 'routes.json'), JSON.stringify({ version: 1, profiles: 1, kinds: 1, origins: [NYM_ORIGIN], via: { [NYM_ORIGIN]: 'nym' }, off: [], apart: [], apartProxy: [], apartDirect: [], apartIntegration: [] }))
        }
      })
      app = live
      await stubNativeDialogs(live)
      await install(live, PLAIN_SITE, 1)
      await install(live, REACHING_SITE, 2)

      const name = await seam(live, 'name')
      const nym = await seam(live, 'tunnel', NYM_ORIGIN)
      check('the name front listens and the Nym profile has a front of its own', name !== undefined && nym !== undefined && name.port !== nym.port)
      if (name === undefined || nym === undefined) return
      const reading = async (label: string): Promise<{ content: number, engine: number, refused: number }> => {
        const found = (await seam(live, 'readings')).find((front) => front.label === label)
        return { content: found?.content ?? 0, engine: found?.engine ?? 0, refused: found?.refused ?? 0 }
      }
      const answers = async (host: string): Promise<string[]> => (await seam(live, 'outcomes')).filter((asked) => asked.host === host).map((asked) => `${asked.route ?? 'own'}:${asked.kind}${asked.reason === undefined ? '' : `(${asked.reason})`}`)

      // (a) The name front.
      const nameBefore = await reading('name')
      const answered = await connectVia(name, `${ANSWERED}:443`)
      answered.socket.destroy()
      check(`the name front opens a name its resolver answered (status ${String(answered.status)})`, answered.status === 200)
      check(`and asked the host on its own road, which answered content (${(await answers(ANSWERED)).join(',')})`, (await answers(ANSWERED)).join(',') === 'own:content')
      check('it counted the name as carried to the verifier', (await reading('name')).content === nameBefore.content + 1)

      // (b) The Nym profile's front: the same resolver, asked on Nym's route; a name no resolver knows goes on to the engine, which the tunnel's far side resolves: it finds no such name, so the verifier is handed it.
      const nymBefore = await reading('tunnel')
      const throughNym = await connectVia(nym, `${ANSWERED}:443`)
      throughNym.socket.destroy()
      check(`the Nym front opens the same name (status ${String(throughNym.status)})`, throughNym.status === 200)
      check(`and asked the host on Nym's route (${(await answers(ANSWERED)).join(',')})`, (await answers(ANSWERED)).join(',') === 'own:content,nym:content')
      const unknown = await connectVia(nym, `${UNKNOWN}:443`)
      unknown.socket.destroy()
      check(`a name no resolver knows is answered the engine on Nym's route (${(await answers(UNKNOWN)).join(',')})`, (await answers(UNKNOWN)).join(',') === 'nym:engine')
      const nymAfter = await reading('tunnel')
      check(`and handed to the verifier by the Nym front (status ${String(unknown.status)}), counted as content: neither refused nor dialled (${JSON.stringify(nymAfter)})`, unknown.status === 200 && nymAfter.content === nymBefore.content + 2 && nymAfter.refused === nymBefore.refused && nymAfter.engine === nymBefore.engine)
      check(`no connection to the name was opened through the tunnel: its far side found none to open, and the verifier was handed the name (${nymLines().join('|')})`, !dialledByNym(UNKNOWN))
      const direct = await connectVia(name, `${UNKNOWN}:443`)
      direct.socket.destroy()
      check(`the name front asks on the host's own road for it, and hands it to the verifier too (${(await answers(UNKNOWN)).join(',')}, status ${String(direct.status)})`, (await answers(UNKNOWN)).join(',') === 'nym:engine,own:engine' && direct.status === 200 && (await reading('name')).content === nameBefore.content + 2)

      // A name that exists but whose stream the tunnel cannot open (its resolver answered an address, the far side found nothing to connect to) is a failure to reach it: the verifier is not handed it.
      const downBefore = await reading('tunnel')
      const unopened = await connectVia(nym, `${DOWN}:443`)
      unopened.socket.destroy()
      const downAfter = await reading('tunnel')
      check(`a name whose stream the tunnel cannot open was asked on Nym's route and answered the engine (${(await answers(DOWN)).join(',')})`, (await answers(DOWN)).join(',') === 'nym:engine')
      check(`and is a 502 of the tunnel (status ${String(unopened.status)}): refused, never carried to the verifier as "Nothing here" and never recorded (${JSON.stringify(downAfter)})`, unopened.status === 502 && downAfter.refused === downBefore.refused + 1 && downAfter.content === downBefore.content && downAfter.engine === downBefore.engine)

      // (c) A resolver that uses another code and opens no connection of its own is carried by a tunnel: on Nym's route it answers the name, and the engine is never asked.
      const engineBefore = (await reading('tunnel')).engine
      const reached = await connectVia(nym, `${REACHING}:443`)
      reached.socket.destroy()
      const onNym = (await answers(REACHING)).filter((answer) => answer.startsWith('nym:'))
      check(`on Nym's route the resolver that uses another code answers the name (${(await answers(REACHING)).join(',')}, status ${String(reached.status)})`, onNym.length === 1 && onNym[0] === 'nym:content' && reached.status === 200)
      check('never in the engine, and the tunnel was never asked to dial it', (await reading('tunnel')).engine === engineBefore && !dialledByNym(REACHING))
      const own = await connectVia(name, `${REACHING}:443`)
      own.socket.destroy()
      check(`and the host's own road lets that resolver answer the same name (${(await answers(REACHING)).join(',')})`, (await answers(REACHING)).includes('own:content'))
    } finally {
      if (app !== undefined) await closeElectronApp(app).catch(() => {})
      await rig.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)
