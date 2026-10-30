// A network node a site offers as a WebAssembly component, added from a real site at a `.eth` name in the real shell: the browser
// pins the site's files, starts the component's own host over them with no network, runs the tests of its code through that host
// before it asks, tells the person what passed, and adds nothing when the component answers other than the standard says. The
// standard the site defines in the same install is the one the node is tested against. An added node is a row among the providers
// of its code and answers a site's call through the router. The sites are the fixtures of test/apps/integrations/component-node/.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-third-party-component-node.test.ts
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { isVerifiedImplementation } from '../../src/integrations/grant-record.js'
import type { IntegrationHostSeam } from '../../src/main/dev/dev-integration-install.js'
import { readStoredGrants } from '../../src/main/integrations/grant-store.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { openSite, runCode } from './code-support.js'
import { COMPONENT_BAD_NODE_SITE, COMPONENT_NODE_SITE, componentNodeCode, componentNodeSiteFiles } from '../apps/integrations/component-node/site.mjs'

const GOOD_ORIGIN = `https://${COMPONENT_NODE_SITE}`
const BAD_ORIGIN = `https://${COMPONENT_BAD_NODE_SITE}`
const CODE = componentNodeCode(COMPONENT_NODE_SITE)
const BAD_CODE = componentNodeCode(COMPONENT_BAD_NODE_SITE)
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 3 + 300_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const principalOf = (origin: string): string => integrationPrincipal(origin, 'calc-net') ?? ''

interface Outcome { readonly outcome: string, readonly ids?: readonly string[], readonly bundleHash?: string, readonly refusals?: ReadonlyArray<{ code: string, words: string }> }

async function outcomes (app: ElectronApplication): Promise<Outcome[]> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: { outcomes: unknown[] } }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return [...hook.outcomes] as Outcome[]
  })
}

async function startInstall (app: ElectronApplication, origin: string): Promise<void> {
  await app.evaluate((_, url) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
  }, `${origin}/`)
}

async function outcome (app: ElectronApplication, count: number): Promise<Outcome> {
  expect(await waitFor(async () => (await outcomes(app)).length === count, 90_000)).toBe(true)
  return (await outcomes(app))[count - 1]!
}

async function seam<T> (app: ElectronApplication, method: keyof IntegrationHostSeam, ...args: unknown[]): Promise<T> {
  return await app.evaluate(async (_electron, [name, params]) => {
    const found = (globalThis as unknown as { __orivonDevIntegrationHosting?: Record<string, (...rest: unknown[]) => unknown> }).__orivonDevIntegrationHosting
    if (found === undefined) throw new Error('the integration hosting seam is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    return await found[name as string]!(...(params as unknown[]))
  }, [method, args] as const) as T
}

const bundleDirectory = (userData: string, origin: string): string => join(userData, 'integrations', 'bundles', originHash(origin))
const rowIds = (userData: string): string[] => readInstalledEntries(userData).filter((entry) => !entry.builtIn).map((entry) => entry.id).sort()

it('[app:integration-component-node-tested-at-install] a node a site offers as a component is tested through its own host before the person is asked, answers a call from a site once added, and is turned away when it fails', async () => {
  await runPhase('third-party-component-node', async (check) => {
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({
        good: await withDeclaredTree(componentNodeSiteFiles()),
        bad: await withDeclaredTree(componentNodeSiteFiles({ site: COMPONENT_BAD_NODE_SITE, wrong: true }))
      }, {})
      const launched = await launchPhase(rig, { names: { [COMPONENT_NODE_SITE]: 'good', [COMPONENT_BAD_NODE_SITE]: 'bad' } })
      app = launched
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      // The tests run before the question, and the question says what they found.
      await startInstall(app, GOOD_ORIGIN)
      const page = await waitQuestion(app, 90_000).catch(async (error: unknown) => {
        throw new Error(`no question was asked; the installs so far ended with ${JSON.stringify(await outcomes(launched))} (${String(error)})`)
      })
      await page.waitForSelector('.q:not(.arming)')
      const asked = await readQuestion(page)
      check(`the question offers the standard and the node together (${asked.title})`, asked.title === `Add 2 integrations from ${COMPONENT_NODE_SITE} to your browser?`)
      check(`it says how many tests passed (${JSON.stringify(asked.facts)})`, asked.facts.includes('Checked: 3 tests passed'))
      check(`and that nobody rated the content it runs from (${JSON.stringify(asked.facts)})`, asked.facts.includes('Connection: Not rated'))
      check(`nothing is added while the question is open (${JSON.stringify(rowIds(userData))})`, rowIds(userData).length === 0 && readStoredGrants(userData).length === 0)
      check('the host that ran the tests is gone', (await seam<unknown[]>(app, 'hosts')).length === 0)
      await answerQuestion(app, 'Add to browser')
      const added = await outcome(app, 1)
      check(`it is added (${JSON.stringify(added)})`, added.outcome === 'installed' && added.ids?.length === 2)

      // What passed is kept in its record, two of the three on a value, so the node earns the badge.
      const record = readStoredGrants(userData).find((candidate) => candidate.declarationId === 'calc-net')
      check(`the record holds the tests that passed (${JSON.stringify(record?.conformance)})`, record?.conformance !== undefined && record.conformance.passed === 3 && record.conformance.ran === 3 && record.conformance.answered === 2 && record.conformance.failed.length === 0)
      check('and they are enough for the badge', isVerifiedImplementation(record?.conformance))
      check('the files it runs from are pinned for it', existsSync(join(bundleDirectory(userData, GOOD_ORIGIN), 'pin.json')) && record?.bundleHash === added.bundleHash)
      check(`its row is in the registry (${JSON.stringify(rowIds(userData))})`, rowIds(userData).includes(`${GOOD_ORIGIN}#calc-net`))
      check('no host runs for it yet', !(await seam<string[]>(app, 'live')).includes(principalOf(GOOD_ORIGIN)))

      // A site holding the group of the code asks through orivon.use; the router reaches the component and its host starts.
      const reader = await openSite(app, findChrome(app), 'component-reader', [{ code: CODE, groups: ['compute'] }])
      try {
        const run = await runCode(reader.site, reader.view, CODE, [{ fn: 'add', args: [2, 40] }, { fn: 'multiply', args: [6, 7] }, { fn: 'divide', args: [1, 0] }], { groups: ['compute'] })
        const [sum, product, zero] = run.steps
        check(`a site's calls are answered by the component (${JSON.stringify(run)})`, sum?.ok === true && sum.value === 42 && product?.ok === true && product.value === 42)
        check('and a call the component fails is seen by the site as unavailable', zero?.ok === false && zero.code === 'unavailable')
      } finally {
        await reader.site.close()
      }
      check('and its host is the one that is running', (await seam<string[]>(app, 'live')).includes(principalOf(GOOD_ORIGIN)))

      // A component that answers other than its site's standard says is turned away before anyone is asked, and leaves nothing.
      const before = { rows: rowIds(userData), records: readStoredGrants(userData).length }
      await startInstall(app, BAD_ORIGIN)
      const refused = await outcome(app, 2)
      const reason = refused.refusals?.[0]
      check(`it is refused for failing its tests (${JSON.stringify(refused)})`, refused.outcome === 'refused' && reason?.code === 'conformance-failed')
      check(`the words name the code and how many failed (${reason?.words})`, reason?.words === `Calculator node did not pass the tests for ${BAD_CODE}: 2 of 3 failed.`)
      check('nobody was asked', await questionGone(app))
      check(`no row, record or standard was written (${JSON.stringify(rowIds(userData))})`, JSON.stringify(rowIds(userData)) === JSON.stringify(before.rows) && readStoredGrants(userData).length === before.records)
      check('none of its files were kept', !existsSync(join(bundleDirectory(userData, BAD_ORIGIN), 'pin.json')) && !existsSync(join(bundleDirectory(userData, BAD_ORIGIN), 'staging')))
      check('no host of it is left: only the node that passed has one', !(await seam<string[]>(app, 'live')).includes(principalOf(BAD_ORIGIN)) && (await seam<unknown[]>(app, 'hosts')).length === 1)
      check('the node that passed is as it was', existsSync(join(bundleDirectory(userData, GOOD_ORIGIN), 'pin.json')) && rowIds(userData).includes(`${GOOD_ORIGIN}#calc-net`))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)
