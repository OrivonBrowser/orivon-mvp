// A logic component, installed from a site and run in its host's Worker. The site (test/apps/integrations/component-logic/)
// defines CALC_0_1@component-logic.eth and offers a crypto integration that provides it from a WebAssembly component: the host
// starts with no tab of the site open, the Worker starts at the first call and not before, every function answers from the node
// tables it is handed with the failure kind the component returned, a call that will not yield is stopped at its deadline and
// the next call is served by a fresh Worker, and a component's own call of a code is awaited and answered. A site whose glue was
// edited by hand to name sockets is refused at install and leaves nothing behind. The functions are exercised by the test build's
// seam in the host document's own world; a page of the site asks for CALC_0_1 with `orivon.use`, over the router and the host's channel, and a host that was stopped is started by the next ask. The component's own call of a code the integration declares lands on a real provider and the component fails an answer that is not a text; a component of a type that holds no keys is answered with a text by a page of its own site and returns that text.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-component-integration.test.ts
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, answeringWith } from '../support/question-support.js'
import { findChrome } from '../support/smoke-helpers.mjs'
import { eventually, launchPhase, profileOf, runsAsApp, startRig } from '../web3/app-update-support.js'
import { pageLog, watchPages, withDeclaredTree } from '../web3/first-visit-support.js'
import { componentLogicFiles, componentLogicIntegrations, componentLogicSiteFiles } from '../apps/integrations/component-logic/site.mjs'
import { askFromPage, seam } from './component-page-support.js'

const SITE = 'component-logic.eth'
const EDITED_SITE = 'component-edited.eth'
const ORIGIN = `https://${SITE}`
const EDITED_ORIGIN = `https://${EDITED_SITE}`
const PRINCIPAL = integrationPrincipal(ORIGIN, 'calc') ?? ''
const CODE = 'CALC_0_1@component-logic.eth'
/** The same component declared as a network node, which holds no keys and so may ask for a code of its own site; the page `echo` of that site answers it. */
const RELAY_PRINCIPAL = integrationPrincipal(ORIGIN, 'relay') ?? ''
const ECHO_PRINCIPAL = integrationPrincipal(ORIGIN, 'echo') ?? ''
const RELAY_CODE = 'RELAY_0_1@component-logic.eth'
/** A code the integration declares, answered by a recording provider in the browser. */
const SCORE = 'WEB3_SCORE_0_1'
/** A code of the site whose page answers a text with a text. The crypto integration does not declare it, so the component's call of it is refused; the relay integration does. */
const ECHO = 'ECHO_0_1@component-logic.eth'
const GLUE = 'logic/component-logic.p2/component-logic.js'
const COMPONENT_DOCUMENT = `${ORIGIN}/.orivon-integration/component.html`
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 600_000
/** A call that will not yield is stopped after this long, and the next call must be served well before it would have been again. */
const SPIN_DEADLINE_MS = 1_500
const SPIN_TOLERANCE_MS = 6_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface Facts { readonly url: string, readonly pid: number, readonly type: string, readonly storagePath: string | null }
interface Started { readonly ok: boolean, readonly reason?: string, readonly detail?: string }
interface Installed { readonly outcome: string, readonly ids?: string[], readonly refusals?: Array<{ code: string, words: string }> }
type Answer = { ok: true, value: unknown } | { ok: false, code: unknown, message: string }

const installedIds = (userData: string): string[] => [...new Set(readInstalledEntries(userData).map((entry) => entry.id))].sort()
const bundleDirectory = (userData: string, origin: string): string => join(userData, 'integrations', 'bundles', originHash(origin))
/** Every file kept for an origin's bundle, pin and staging included; an empty folder is not a file. */
const filesKept = (userData: string, origin: string): string[] => {
  const folder = bundleDirectory(userData, origin)
  return existsSync(folder) ? readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((name) => statSync(join(folder, name)).isFile()) : []
}
const calc = async (app: ElectronApplication, fn: string, args: unknown[] = [], deadlineMs = 5_000, answers?: Record<string, Record<string, unknown>>): Promise<Answer> =>
  await seam<Answer>(app, 'callProvided', PRINCIPAL, CODE, fn, args, deadlineMs, answers)
const relay = async (app: ElectronApplication, text: string): Promise<Answer> =>
  await seam<Answer>(app, 'callProvided', RELAY_PRINCIPAL, RELAY_CODE, 'relay', [ECHO, 'echo', text], 5_000)

/** The component's site with its glue edited by hand to name a socket, and only the integration that runs it. */
function editedSite (): Record<string, string | Uint8Array> {
  const integration = componentLogicIntegrations().find((declaration) => (declaration as { type: string }).type === 'crypto')
  const files = componentLogicSiteFiles({ appId: 'component.edited.example', integrations: [integration as object] })
  const glue = new TextDecoder().decode(componentLogicFiles()[GLUE])
  return { ...files, [GLUE]: `${glue}\nconst reach = imports['wasi:sockets/tcp']` }
}

it('a logic component runs in its host\'s Worker, one call at a time, and a site whose glue names sockets is refused at install', async () => {
  await runPhase('component-integration', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[component-integration] ${pass ? 'ok' : 'FAILED'}: ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    const folder = mkdtempSync(join(tmpdir(), 'orivon-component-e2e-'))
    let rig: Awaited<ReturnType<typeof startRig>> | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({ v1: await withDeclaredTree(componentLogicSiteFiles({ uses: [SCORE], echo: true })), edited: await withDeclaredTree(editedSite()) }, {})
      app = await launchPhase(rig, { names: { [SITE]: 'v1', [EDITED_SITE]: 'edited' } })
      const running = app
      const userData = profileOf(app)

      // A network node may use only a code whose definition the browser holds, so the site's standards go in before its integrations.
      const standards = await seam<Installed>(app, 'install', `${ORIGIN}/`, ['calc-standard', 'echo-standard', 'relay-standard'])
      const installed = await seam<Installed>(app, 'install', `${ORIGIN}/`, ['calc', 'echo', 'relay'])
      if (standards.outcome !== 'installed' || installed.outcome !== 'installed') throw new Error(`the site was not installed: ${JSON.stringify([standards, installed])}`)
      const rows = installedIds(userData)
      check(`the component is installed (${JSON.stringify(rows)})`, rows.includes(`${ORIGIN}#calc`))

      const started = await seam<Started>(app, 'start', PRINCIPAL)
      if (!started.ok) throw new Error(`the host did not start: ${JSON.stringify(started)}`)
      const [host, ...others] = await seam<Facts[]>(app, 'hosts')
      check(`one host is alive, a view that is no window, at the document of its own and in a session of its own (${JSON.stringify(host)})`,
        others.length === 0 && host?.type === 'offscreen' && host.url === COMPONENT_DOCUMENT && host.storagePath !== null)
      const surface = await seam<{ type: string, keys: string[] }>(app, 'surface', PRINCIPAL)
      check(`the document of a component is handed no surface to a page (${JSON.stringify(surface)})`, surface.type === 'undefined')
      check('no Worker has been started: the first call starts it', await seam<number>(app, 'componentWorkers', PRINCIPAL) === 0)

      const first = Date.now()
      const added = await calc(app, 'add', [2, 40])
      const firstMs = Date.now() - first
      check(`the committed reactor instantiates in the Worker and answers one call (${JSON.stringify(added)})`, added.ok && added.value === 42)
      check('exactly one Worker has been started', await seam<number>(app, 'componentWorkers', PRINCIPAL) === 1)
      const second = Date.now()
      await calc(app, 'add', [1, 1])
      console.log(JSON.stringify({ latency: { firstCallWithWorkerStartMs: firstMs, nextCallMs: Date.now() - second } }))

      const results = {
        multiply: await calc(app, 'multiply', [6, 7]),
        divide: await calc(app, 'divide', [1, 4]),
        sum: await calc(app, 'sum', [[1, 2, 3, 4]]),
        describe: await calc(app, 'describe', ['héllo']),
        reverse: await calc(app, 'reverse', [new Uint8Array([1, 2, 3])])
      }
      check(`each function answers from the node table it was handed (${JSON.stringify(results)})`,
        results.multiply.ok && results.multiply.value === 42 && results.divide.ok && results.divide.value === 0.25 && results.sum.ok && results.sum.value === 10 &&
        results.describe.ok && JSON.stringify(results.describe.value) === JSON.stringify({ text: 'héllo', length: 5 }) &&
        results.reverse.ok && Object.values(results.reverse.value as object).join() === '3,2,1')

      const failures = {
        zero: await calc(app, 'divide', [1, 0]),
        overflow: await calc(app, 'multiply', [2 ** 52, 2 ** 52]),
        wrongType: await calc(app, 'add', ['x', 1]),
        unknown: await calc(app, 'nothing', [])
      }
      check(`the failure kind the component returned reaches the host intact (${JSON.stringify(failures)})`,
        !failures.zero.ok && failures.zero.code === 'invalid' && !failures.overflow.ok && failures.overflow.code === 'limit' && !failures.wrongType.ok && failures.wrongType.code === 'invalid')
      check('a function the code does not have is refused before the component is asked', !failures.unknown.ok)

      await seam(app, 'recordScores', true)
      const relayed = await calc(app, 'relay', [SCORE, 'websiteScore', 'example.test'])
      const scored = await seam<Array<{ fn: string, address?: unknown, caller?: string, depth: number }>>(app, 'scoreCalls')
      check(`a call that suspends in a call of its own to a code it declares lands on the provider as the integration (${JSON.stringify([relayed, scored])})`,
        scored.length === 1 && scored[0]?.fn === 'websiteScore' && scored[0].address === 'example.test' && scored[0].caller === PRINCIPAL)
      // The component answers a text and nothing else, and the provider's answer is a record: the component reads it and fails.
      check('and the component fails the call as unavailable, the way it does for an answer that is not a text', !relayed.ok && relayed.code === 'unavailable')
      // The entry declares no `uses` of this code, so the browser refuses it as one the integration does not declare.
      const unanswered = await calc(app, 'relay', [ECHO, 'echo', 'hi'])
      check(`the browser's refusal reaches the component, which returns it as a failure (${JSON.stringify(unanswered)})`, !unanswered.ok && unanswered.code === 'denied')

      // The component that holds no keys may ask a code of its site's own, which a crypto integration never may: a page of the site answers a text, and the component hands that text back.
      const relayStarted = await seam<Started>(app, 'start', RELAY_PRINCIPAL)
      if (!relayStarted.ok) throw new Error(`the relay's host did not start: ${JSON.stringify(relayStarted)}`)
      const echoed = { plain: await relay(app, 'hi'), accented: await relay(app, 'héllo') }
      check(`the component returns the text the page of its site answered, whatever it was handed (${JSON.stringify(echoed)})`,
        echoed.plain.ok && echoed.plain.value === 'echo:hi' && echoed.accented.ok && echoed.accented.value === 'echo:héllo')
      const refusedByPage = await relay(app, 'refuse')
      check(`and a call the page fails reaches the component as unavailable, the one failure an asker reads (${JSON.stringify(refusedByPage)})`, !refusedByPage.ok && refusedByPage.code === 'unavailable')
      const alive = await seam<Facts[]>(app, 'hosts')
      check(`the calls ran in a host for each of the three: the calculator's, the relay's component and the echo page (${String(alive.length)} views)`, alive.length === 3)
      // The checks below count the calculator's host alone.
      await seam(app, 'end', RELAY_PRINCIPAL)
      await seam(app, 'end', ECHO_PRINCIPAL)

      // A page of the site asks for the code with `orivon.use`: the router, the host's channel, the preload's provide and the Worker.
      await watchPages(app)
      await clickAddressBarRetrying(findChrome(app), SITE)
      // The first visit asks for the groups of the code the site expects to use; Grant all remembers them.
      await answerQuestion(app, 'Grant all')
      const pageUrl = `${ORIGIN}/`
      // The first visit's page is an ordinary website until it is allowed; the call is attributed once it has reloaded as the app.
      check('the site\'s page runs as an app', await eventually(async () => await runsAsApp(running, pageUrl), 60_000))
      const ask = async (fn: string, args: unknown[]): Promise<{ value?: unknown, error?: string, message?: string } | undefined> => await askFromPage(running, pageUrl, CODE, fn, args)
      const fromPage = await answeringWith(running, 'Allow on this site', ask('add', [2, 40]))
      check(`the page's orivon.use(${CODE}).add(2, 40) is answered by the component (${JSON.stringify(fromPage)}${fromPage?.value === 42 ? '' : ` ${JSON.stringify((await pageLog(running)).slice(-8))}`})`, fromPage?.value === 42)
      const failedForPage = await ask('divide', [1, 0])
      check(`and a call the component fails is seen by the page as unavailable (${JSON.stringify(failedForPage)})`, failedForPage?.error === 'unavailable')

      const spun = Date.now()
      const spinning = await calc(app, 'spin', [], SPIN_DEADLINE_MS)
      const spunMs = Date.now() - spun
      check(`a call that never yields is stopped at its deadline and fails as timed out (${JSON.stringify(spinning)} after ${String(spunMs)} ms)`, !spinning.ok && spinning.code === 'timeout' && spunMs < SPIN_DEADLINE_MS + SPIN_TOLERANCE_MS)
      const after = await calc(app, 'add', [20, 22])
      check(`the next call is served by a fresh Worker (${JSON.stringify(after)})`, after.ok && after.value === 42 && await seam<number>(running, 'componentWorkers', PRINCIPAL) === 2)

      // A host that was stopped is started by the next ask, at the first call, and the page is answered as before.
      await seam(app, 'end', PRINCIPAL)
      check('a stopped host holds no view', (await seam<Facts[]>(app, 'hosts')).length === 0)
      const restarted = await ask('add', [20, 22])
      check(`the page's next ask starts the host again and is answered (${JSON.stringify(restarted)})`, restarted?.value === 42 && (await seam<Facts[]>(app, 'hosts')).length === 1)

      const refused = await seam<Installed>(app, 'install', `${EDITED_ORIGIN}/`)
      check(`a site whose glue names a socket is refused at install, naming it (${JSON.stringify(refused.refusals)})`,
        refused.outcome === 'refused' && refused.refusals?.[0]?.code === 'glue-refused' && /wasi:sockets\/tcp/.test(refused.refusals[0].words))
      const kept = filesKept(userData, EDITED_ORIGIN)
      check(`the refusal left no row, no record and no file of the edited site (${JSON.stringify({ rows: installedIds(userData), kept })})`, installedIds(userData).join() === rows.join() && kept.length === 0)

      await seam(app, 'end', PRINCIPAL)
      check('ending the host removes its view', (await seam<Facts[]>(app, 'hosts')).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
      rmSync(folder, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)
