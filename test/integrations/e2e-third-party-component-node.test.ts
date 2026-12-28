// A network node a site offers as a WebAssembly component, added from a real site at a `.eth` name in the real shell: the browser
// pins the site's files, starts the component's own host over them with no network, runs the tests of its code through that host
// before it asks, tells the person what passed, and adds nothing when the component answers other than the standard says. The
// standard the site defines in the same install is the one the node is tested against. An added node is a row among the providers
// of its code and answers a site's call through the router. The sites are the fixtures of test/apps/integrations/component-node/.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-third-party-component-node.test.ts
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { isVerifiedImplementation } from '../../src/integrations/grant-record.js'
import { readStoredGrants } from '../../src/main/integrations/grant-store.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { openSite, runCode } from './code-support.js'
import { bundleDirectory, outcome, outcomes, rowIds, seam, siteGrants, startInstall } from './install-seam-support.js'
import { COMPONENT_NODE_CODE, COMPONENT_NODE_SITE, componentNodeSiteFiles } from '../apps/integrations/component-node/site.mjs'

const ORIGIN = `https://${COMPONENT_NODE_SITE}`
/** The question's origin line: an optional scheme, then exactly the site's name, so a longer or a prefixed name does not pass. */
const ORIGIN_LINE = new RegExp(`^(?:[a-z][a-z0-9+.-]*://)?${COMPONENT_NODE_SITE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
const CODE = COMPONENT_NODE_CODE
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 3 + 300_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const NODE = integrationPrincipal(ORIGIN, 'calc-net') ?? ''


/** A browser of its own over the site with `files`, closed with its rig whatever `run` does. */
async function withSite (files: Record<string, string | Uint8Array>, run: (app: ElectronApplication, userData: string) => Promise<void>): Promise<void> {
  let rig: Rig | undefined
  let app: ElectronApplication | undefined
  try {
    rig = await startRig({ site: await withDeclaredTree(files) }, {})
    app = await launchPhase(rig, { names: { [COMPONENT_NODE_SITE]: 'site' }, owners: ownedByPublisher(COMPONENT_NODE_SITE) })
    await stubNativeDialogs(app)
    await run(app, profileOf(app))
  } finally {
    if (app !== undefined) await closeElectron(app)
    await rig?.close()
  }
}

it('[app:integration-component-node-tested-at-install] a node a site offers as a component is tested through its own host before the person is asked, answers a call from a site once added, and is turned away when it fails', async () => {
  await runPhase('third-party-component-node', async (check) => {
    // The tests run before the question, and the question says what they found.
    await withSite(componentNodeSiteFiles(), async (app, userData) => {
      await startInstall(app, ORIGIN)
      const page = await waitQuestion(app, 90_000).catch(async (error: unknown) => {
        throw new Error(`no question was asked; the installs so far ended with ${JSON.stringify(await outcomes(app))} (${String(error)})`)
      })
      await page.waitForSelector('.q:not(.arming)')
      const asked = await readQuestion(page)
      check(`the question offers the standard and the node together (${asked.title})`, ORIGIN_LINE.test(asked.origin) && asked.title === `Add 2 integrations from ${asked.origin} to your browser?`)
      check(`it says how many tests passed (${JSON.stringify(asked.facts)})`, asked.facts.includes('Checked: 3 tests passed'))
      check(`and that nobody rated the content it runs from (${JSON.stringify(asked.facts)})`, asked.facts.includes('Integration: Calculator node Not rated'))
      check(`nothing is added while the question is open (${JSON.stringify(rowIds(userData))})`, rowIds(userData).length === 0 && siteGrants(userData, ORIGIN).length === 0)
      check('the host that ran the tests is gone', (await seam<unknown[]>(app, 'hosts')).length === 0)
      await answerQuestion(app, 'Add to browser')
      const added = await outcome(app, 1)
      check(`it is added (${JSON.stringify(added)})`, added.outcome === 'installed' && added.ids?.length === 2)

      // What passed is kept in its record, two of the three on a value, so the node earns the badge.
      const record = readStoredGrants(userData).find((candidate) => candidate.declarationId === 'calc-net')
      check(`the record holds the tests that passed (${JSON.stringify(record?.conformance)})`, record?.conformance !== undefined && record.conformance.passed === 3 && record.conformance.ran === 3 && record.conformance.answered === 2 && record.conformance.failed.length === 0)
      check('and they are enough for the badge', isVerifiedImplementation(record?.conformance))
      check('the files it runs from are pinned for it', existsSync(join(bundleDirectory(userData, ORIGIN), 'pin.json')) && record?.bundleHash === added.bundleHash)
      check(`its row is in the registry (${JSON.stringify(rowIds(userData))})`, rowIds(userData).includes(`${ORIGIN}#calc-net`))
      check('no host runs for it yet', !(await seam<string[]>(app, 'live')).includes(NODE))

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
      check('and its host is the one that is running', (await seam<string[]>(app, 'live')).includes(NODE))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    })

    // A component that answers other than its site's standard says is turned away before anyone is asked, and leaves nothing.
    await withSite(componentNodeSiteFiles({ wrong: true }), async (app, userData) => {
      await startInstall(app, ORIGIN)
      const refused = await outcome(app, 1)
      const reason = refused.refusals?.[0]
      check(`it is refused for failing its tests (${JSON.stringify(refused)})`, refused.outcome === 'refused' && reason?.code === 'conformance-failed')
      check(`the words name the code and how many failed (${reason?.words})`, reason?.words === `Calculator node did not pass the tests for ${CODE}: 2 of 3 failed.`)
      check('nobody was asked', await questionGone(app))
      check(`no row, record or standard was written (${JSON.stringify(rowIds(userData))})`, rowIds(userData).length === 0 && siteGrants(userData, ORIGIN).length === 0)
      check('none of its files were kept', !existsSync(join(bundleDirectory(userData, ORIGIN), 'pin.json')) && !existsSync(join(bundleDirectory(userData, ORIGIN), 'staging')))
      check('no host of it is left', !(await seam<string[]>(app, 'live')).includes(NODE) && (await seam<unknown[]>(app, 'hosts')).length === 0)
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    })
  })
}, TEST_TIMEOUT_MS)
