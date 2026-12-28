// A network node a site offers as a page, added from a real site at an IPFS address in the real shell: the browser starts the node's
// own host over the files it pinned, runs the tests of its code through that host before it asks, tells the person what passed and
// the integration level of the content, and adds nothing when the node fails a test. An added node is a row among the providers of its
// code and answers a site's call once it is first in the person's order. The install is the real one, driven through the test hook,
// and the question is answered in the panel. The sites are the fixtures of test/apps/integrations/node-pages/eth/ and
// test/apps/integrations/node-pages/bad-eth/. A node of Ethereum offered from a `.eth` name is turned away before anyone is asked: its
// page could not load before a node had read its name.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-third-party-node.test.ts
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { codeGrantStorageFor } from '../../src/broker/grants/node-code-grant-storage.js'
import { TEST_HOST_MARK, integrationPrincipal } from '../../src/broker/policy/principal.js'
import { formatOriginForDisplay } from '../../src/main/consent/grant-prompt-origin.js'
import { hostPartition, partitionOfKind } from '../../src/main/integration-host/host-partition.js'
import { claimIpfsAndSwarm, releaseSchemes } from '../../src/protocols/tests/package-schemes.test-helpers.js'
import { isVerifiedImplementation } from '../../src/integrations/grant-record.js'
import { readStoredGrants } from '../../src/main/integrations/grant-store.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { openSite, runCode } from './code-support.js'
import { bundleDirectory, outcome, rowIds, seam, siteGrants, startInstall } from './install-seam-support.js'
import { NODE_ADDRESSES, ethNodePageSiteFiles } from '../apps/integrations/node-pages/eth-site.mjs'
import { badEthNodePageSiteFiles } from '../apps/integrations/node-pages/bad-eth-site.mjs'

const CYCLE = 'cyclenode.eth'
const CYCLE_ORIGIN = `https://${CYCLE}`
const READONLY = 'ETH_NET_0_1_READONLY'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 3 + 300_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const principalOf = (origin: string): string => integrationPrincipal(origin, 'node') ?? ''

/**
 * Whether any file under `directory` holds `marker`: the data a page wrote that its partition still has. On Windows a file the running
 * browser holds open without sharing (its cookie database, a store's `LOCK`) cannot be read by anyone else and fails with EBUSY;
 * such a file is not read and its path goes into `locked`, so the caller can tell which files went unread.
 */
function holdsMarker (directory: string, marker: string, locked: string[]): boolean {
  if (!existsSync(directory)) return false
  return readdirSync(directory).some((name) => {
    const path = join(directory, name)
    if (statSync(path).isDirectory()) return holdsMarker(path, marker, locked)
    try {
      return readFileSync(path).includes(marker)
    } catch (error) {
      if (process.platform === 'win32' && ['EBUSY', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) {
        locked.push(path)
        return false
      }
      throw error
    }
  })
}
/** Whether a file left unread, as a path below the partition, could have held what the page wrote to its stores: any but a store's empty `LOCK`. */
const unreadStore = (path: string): boolean => /^(Local Storage|IndexedDB)[\\/]/.test(path) && basename(path) !== 'LOCK'
/** The folder a persistent session named `partition` keeps its files in; a name that is no partition is an error, since `Partitions` itself always exists. */
function partitionFolder (userData: string, partition: string | null): string {
  if (partition === null) throw new Error('no session is named for this host')
  return join(userData, 'Partitions', partition.replace(/^persist:/, ''))
}
/** The folder the host of the installed integration `id` of `origin` keeps its storage in. */
const installedFolder = (userData: string, origin: string, id: string): string => partitionFolder(userData, hostPartition(origin, id))
/** The folder the host that tests an install of `id` of `origin` keeps its storage in: the session the product names for an install check, by the declaration's id and the mark no declaration holds. */
const checkFolder = (userData: string, origin: string, id: string): string => partitionFolder(userData, partitionOfKind('install-check', origin, `${id}${TEST_HOST_MARK}`))
const codesHeld = (userData: string, origin: string): number => (codeGrantStorageFor(userData, false).read(principalOf(origin)) ?? []).length

it('a file of a store that the browser holds open counts as unread, except the store\'s empty lock', () => {
  const local = join('Local Storage', 'leveldb')
  const indexed = join('IndexedDB', 'https_example.indexeddb.leveldb')
  expect([join(local, 'LOCK'), join(indexed, 'LOCK')].filter(unreadStore)).toEqual([])
  const held = [join(local, '000003.log'), join(local, 'LOG'), join(indexed, '000005.ldb'), join(indexed, 'MANIFEST-000001')]
  expect(held.filter(unreadStore)).toEqual(held)
  expect(unreadStore(join('Network', 'Cookies'))).toBe(false)
})

it('[app:integration-node-tested-at-install] [app:integration-refusal-ends-the-walk-as-invalid] a node a site offers as a page is tested through its own host before the person is asked, added among the providers of its code, and turned away when it fails', async () => {
  await runPhase('third-party-node', async (check) => {
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({ good: await withDeclaredTree(ethNodePageSiteFiles({ uses: [] })), bad: await withDeclaredTree(badEthNodePageSiteFiles()), cycle: await withDeclaredTree(ethNodePageSiteFiles({ appId: 'cycle.node.example', uses: [] })) }, {})
      const GOOD_ORIGIN = `https://${rig.gateway.roots['good']!}.ipfs.orivon`
      // The question names a site's origin as the browser shows it, `ipfs://<cid>`, which the IPFS package's claim makes; this process words the same origin with that claim in its table.
      claimIpfsAndSwarm()
      const BAD_ORIGIN = `https://${rig.gateway.roots['bad']!}.ipfs.orivon`
      app = await launchPhase(rig, { names: { [CYCLE]: 'cycle' } })
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      // The tests run before the question, and the question says what they found and the integration level of the content.
      await startInstall(app, GOOD_ORIGIN)
      const page = await waitQuestion(app, 90_000)
      await page.waitForSelector('.q:not(.arming)')
      const asked = await readQuestion(page)
      check(`the question names the node and where it comes from (${asked.title})`, asked.title === 'Add Chain node to your browser?' && asked.message.includes(formatOriginForDisplay(GOOD_ORIGIN)))
      check(`it says how many tests passed (${JSON.stringify(asked.facts)})`, asked.facts.includes('Checked: 5 tests passed'))
      check(`and that nobody rated the content it runs from (${JSON.stringify(asked.facts)})`, asked.facts.includes('Integration: Not rated'))
      check(`the node is not added while the question is open (${JSON.stringify(rowIds(userData))})`, rowIds(userData).length === 0 && siteGrants(userData, GOOD_ORIGIN).length === 0)
      check('the host that ran the tests is gone', (await seam<unknown[]>(app, 'hosts')).length === 0)
      await answerQuestion(app, 'Add to browser')
      const added = await outcome(app, 1)
      check(`it is added (${JSON.stringify(added)})`, added.outcome === 'installed' && added.ids?.length === 1)

      // What passed is kept in its record: passing refusals alone is tested, and is not the badge.
      const record = readStoredGrants(userData).find((candidate) => candidate.declarationId === 'node')
      check(`the record holds the tests that passed (${JSON.stringify(record?.conformance)})`, record?.conformance !== undefined && record.conformance.passed === 5 && record.conformance.ran === 5 && record.conformance.failed.length === 0)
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
        // A node that declines a call on purpose ends the walk as `invalid`; one that throws invalid in its own words is only one that could not answer, and the walk goes on.
        const declined = await runCode(reader.site, reader.view, 'ETH_NET_0_1', [{ fn: 'getBalance', args: [NODE_ADDRESSES.refuse] }, { fn: 'getBalance', args: [NODE_ADDRESSES.decline] }], { groups: ['read'] })
        check(`a call the node declined reads invalid, and one it could not answer reads unavailable (${JSON.stringify(declined)})`, declined.steps[0]?.ok === false && declined.steps[0].code === 'unavailable' && declined.steps[1]?.ok === false && declined.steps[1].code === 'invalid')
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
      check(`the words name the code and how many failed (${reason?.words})`, reason?.words === `Chain node did not pass the tests for ${READONLY}: 2 of 5 failed.`)
      check('nobody was asked', await questionGone(app))
      check(`no row, record or code grant was written (${JSON.stringify(rowIds(userData))})`, JSON.stringify(rowIds(userData)) === JSON.stringify(before.rows) && readStoredGrants(userData).length === before.records && codesHeld(userData, BAD_ORIGIN) === 0)
      check('none of its files were kept', !existsSync(join(bundleDirectory(userData, BAD_ORIGIN), 'pin.json')) && !existsSync(join(bundleDirectory(userData, BAD_ORIGIN), 'staging')))
      check('no host of it is left: only the node that passed has one', !(await seam<string[]>(app, 'live')).includes(principalOf(BAD_ORIGIN)) && (await seam<unknown[]>(app, 'hosts')).length === 1)
      check('the node that passed is as it was', existsSync(join(bundleDirectory(userData, GOOD_ORIGIN), 'pin.json')) && rowIds(userData).includes(`${GOOD_ORIGIN}#node`))
      // The page wrote its marker to local storage and IndexedDB: a file of either that went unread would leave this check saying nothing.
      // Its tests ran in the session of the install check, so that is the folder the host kept its storage in; the installed integration's own folder is never made for a node that was turned away.
      const folder = checkFolder(userData, BAD_ORIGIN, 'node')
      const locked: string[] = []
      const holds = holdsMarker(folder, 'bad-node-left-this-behind', locked)
      const unreadStores = locked.map((path) => relative(folder, path)).filter(unreadStore)
      check(`and the storage its host kept is gone (${locked.length} files the browser holds open were not read)`, existsSync(folder) && !holds && unreadStores.length === 0, JSON.stringify(unreadStores))
      check('and nothing was ever kept under the session the installed node would have had', !existsSync(installedFolder(userData, BAD_ORIGIN, 'node')))

      // A node of Ethereum offered from a `.eth` name is turned away for what it is, before its tests and before anyone is asked.
      const kept = { rows: rowIds(userData), records: readStoredGrants(userData).length }
      await startInstall(app, CYCLE_ORIGIN)
      const cyclic = await outcome(app, 3)
      const cause = cyclic.refusals?.[0]
      check(`it is refused as a cycle (${JSON.stringify(cyclic)})`, cyclic.outcome === 'refused' && cause?.code === 'cycle')
      check(`the words name the node and the name its page is served from (${cause?.words})`, cause?.words === `Chain node answers what Orivon's ENS resolver needs to read ${CYCLE}, the name its page is served from, so it could not start before it had answered for that name.`)
      check('nobody was asked', await questionGone(app))
      check(`nothing was written (${JSON.stringify(rowIds(userData))})`, JSON.stringify(rowIds(userData)) === JSON.stringify(kept.rows) && readStoredGrants(userData).length === kept.records && codesHeld(userData, CYCLE_ORIGIN) === 0)
      check('no host was started for it', !(await seam<string[]>(app, 'live')).includes(principalOf(CYCLE_ORIGIN)) && (await seam<unknown[]>(app, 'hosts')).length === 1)
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      releaseSchemes()
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)
