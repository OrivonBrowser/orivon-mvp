// A network node a site offers as a page, added from a real site at an IPFS address in the real shell: the browser starts the node's
// own host over the files it pinned, runs the tests of its code through that host before it asks, tells the person what passed and
// how well connected the content is, and adds nothing when the node fails a test. An added node is a row among the providers of its
// code and answers a site's call once it is first in the person's order. The install is the real one, driven through the test hook,
// and the question is answered in the panel. The sites are the fixtures of test/apps/integrations/eth-node-page/ and
// test/apps/integrations/bad-eth-node-page/. A node of Ethereum offered from a `.eth` name is turned away before anyone is asked: its
// page could not load before a node had read its name.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-third-party-node.test.ts
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { codeGrantStorageFor } from '../../src/broker/grants/node-code-grant-storage.js'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { formatOriginForDisplay } from '../../src/main/consent/grant-prompt-origin.js'
import { hostKey } from '../../src/main/integration-host/host-partition.js'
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
import { NODE_ADDRESSES, ethNodePageSiteFiles } from '../apps/integrations/eth-node-page/site.mjs'
import { badEthNodePageSiteFiles } from '../apps/integrations/bad-eth-node-page/site.mjs'

const CYCLE = 'cyclenode.eth'
const CYCLE_ORIGIN = `https://${CYCLE}`
const READONLY = 'ETH_NET_0_1_READONLY'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 3 + 300_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const principalOf = (origin: string): string => integrationPrincipal(origin, 'node') ?? ''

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
/** Whether any file under `directory` holds `marker`: the data a page wrote that its partition still has. */
function holdsMarker (directory: string, marker: string): boolean {
  if (!existsSync(directory)) return false
  return readdirSync(directory).some((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? holdsMarker(path, marker) : readFileSync(path).includes(marker)
  })
}
const partitionDirectory = (userData: string, origin: string): string => join(userData, 'Partitions', `integration-${hostKey(origin, 'node') ?? ''}`)
const codesHeld = (userData: string, origin: string): number => (codeGrantStorageFor(userData, false).read(principalOf(origin)) ?? []).length

it('[app:integration-node-tested-at-install] a node a site offers as a page is tested through its own host before the person is asked, added among the providers of its code, and turned away when it fails', async () => {
  await runPhase('third-party-node', async (check) => {
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({ good: await withDeclaredTree(ethNodePageSiteFiles({ uses: [] })), bad: await withDeclaredTree(badEthNodePageSiteFiles()), cycle: await withDeclaredTree(ethNodePageSiteFiles({ uses: [] })) }, {})
      const GOOD_ORIGIN = `https://${rig.gateway.roots['good']!}.ipfs.orivon`
      const BAD_ORIGIN = `https://${rig.gateway.roots['bad']!}.ipfs.orivon`
      app = await launchPhase(rig, { names: { [CYCLE]: 'cycle' } })
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      // The tests run before the question, and the question says what they found and how well connected the content is.
      await startInstall(app, GOOD_ORIGIN)
      const page = await waitQuestion(app, 90_000)
      await page.waitForSelector('.q:not(.arming)')
      const asked = await readQuestion(page)
      check(`the question names the node and where it comes from (${asked.title})`, asked.title === 'Add Chain node to your browser?' && asked.message.includes(formatOriginForDisplay(GOOD_ORIGIN)))
      check(`it says how many tests passed (${JSON.stringify(asked.facts)})`, asked.facts.includes('Checked: 2 tests passed'))
      check(`and that nobody rated the content it runs from (${JSON.stringify(asked.facts)})`, asked.facts.includes('Connection: Not rated'))
      check(`the node is not added while the question is open (${JSON.stringify(rowIds(userData))})`, rowIds(userData).length === 0 && readStoredGrants(userData).length === 0)
      check('the host that ran the tests is gone', (await seam<unknown[]>(app, 'hosts')).length === 0)
      await answerQuestion(app, 'Add to browser')
      const added = await outcome(app, 1)
      check(`it is added (${JSON.stringify(added)})`, added.outcome === 'installed' && added.ids?.length === 1)

      // What passed is kept in its record: passing refusals alone is tested, and is not the badge.
      const record = readStoredGrants(userData).find((candidate) => candidate.declarationId === 'node')
      check(`the record holds the tests that passed (${JSON.stringify(record?.conformance)})`, record?.conformance !== undefined && record.conformance.passed === 2 && record.conformance.ran === 2 && record.conformance.failed.length === 0)
      check('and a run that only saw refusals earns no badge', record?.conformance !== undefined && !isVerifiedImplementation(record.conformance))
      check('the files it runs from are pinned for it', existsSync(join(bundleDirectory(userData, GOOD_ORIGIN), 'pin.json')) && record?.bundleHash === added.bundleHash)
      check('no host runs for it yet', !(await seam<string[]>(app, 'live')).includes(principalOf(GOOD_ORIGIN)))

      // Placed first among the providers of its code, a call a site makes; its host starts when it is first asked.
      const row = readInstalledEntries(userData).find((entry) => entry.id === `${GOOD_ORIGIN}#node`)
      check(`its row is in the registry (${JSON.stringify(row)})`, row !== undefined)
      const placed = await seam<{ ok: boolean, reason?: string }>(app, 'place', `${GOOD_ORIGIN}#node`, row?.key ?? '', 0)
      check(`it is moved to the first place (${JSON.stringify(placed)})`, placed.ok)
      // A site holding the read group of the code asks through orivon.use; the node answers it.
      const reader = await openSite(app, findChrome(app), 'node-reader', [{ code: 'ETH_NET_0_1', groups: ['read'] }])
      try {
        const run = await runCode(reader.site, reader.view, 'ETH_NET_0_1', [{ fn: 'getBalance', args: [NODE_ADDRESSES.known] }], { groups: ['read'] })
        const answered = run.steps[0]
        check(`a site's call for a balance is answered by the node (${JSON.stringify(run)})`, answered?.ok === true && answered.value === '0x2a')
      } finally {
        await reader.site.close()
      }
      check('and its host is the one that is running', (await seam<string[]>(app, 'live')).includes(principalOf(GOOD_ORIGIN)))

      // A node that answers where the standard has it refuse is turned away before anyone is asked, and leaves nothing.
      const before = { rows: rowIds(userData), records: readStoredGrants(userData).length }
      await startInstall(app, BAD_ORIGIN)
      const refused = await outcome(app, 2)
      const reason = refused.refusals?.[0]
      check(`it is refused for failing its tests (${JSON.stringify(refused)})`, refused.outcome === 'refused' && reason?.code === 'conformance-failed')
      check(`the words name the code and how many failed (${reason?.words})`, reason?.words === `Chain node did not pass the tests for ${READONLY}: 2 of 2 failed.`)
      check('nobody was asked', await questionGone(app))
      check(`no row, record or code grant was written (${JSON.stringify(rowIds(userData))})`, JSON.stringify(rowIds(userData)) === JSON.stringify(before.rows) && readStoredGrants(userData).length === before.records && codesHeld(userData, BAD_ORIGIN) === 0)
      check('none of its files were kept', !existsSync(join(bundleDirectory(userData, BAD_ORIGIN), 'pin.json')) && !existsSync(join(bundleDirectory(userData, BAD_ORIGIN), 'staging')))
      check('no host of it is left: only the node that passed has one', !(await seam<string[]>(app, 'live')).includes(principalOf(BAD_ORIGIN)) && (await seam<unknown[]>(app, 'hosts')).length === 1)
      check('the node that passed is as it was', existsSync(join(bundleDirectory(userData, GOOD_ORIGIN), 'pin.json')) && rowIds(userData).includes(`${GOOD_ORIGIN}#node`))
      check('and the storage its host kept is gone', !holdsMarker(partitionDirectory(userData, BAD_ORIGIN), 'bad-node-left-this-behind'))

      // A node of Ethereum offered from a `.eth` name is turned away for what it is, before its tests and before anyone is asked.
      const kept = { rows: rowIds(userData), records: readStoredGrants(userData).length }
      await startInstall(app, CYCLE_ORIGIN)
      const cyclic = await outcome(app, 3)
      const cause = cyclic.refusals?.[0]
      check(`it is refused as a cycle (${JSON.stringify(cyclic)})`, cyclic.outcome === 'refused' && cause?.code === 'cycle')
      check(`the words name the node and the name its page is served from (${cause?.words})`, cause?.words === `Chain node answers Ethereum reads, and its page is served from ${CYCLE}, a name that is read through an Ethereum node, so it could not start before a node had answered for it.`)
      check('nobody was asked', await questionGone(app))
      check(`nothing was written (${JSON.stringify(rowIds(userData))})`, JSON.stringify(rowIds(userData)) === JSON.stringify(kept.rows) && readStoredGrants(userData).length === kept.records && codesHeld(userData, CYCLE_ORIGIN) === 0)
      check('no host was started for it', !(await seam<string[]>(app, 'live')).includes(principalOf(CYCLE_ORIGIN)) && (await seam<unknown[]>(app, 'hosts')).length === 1)
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)
