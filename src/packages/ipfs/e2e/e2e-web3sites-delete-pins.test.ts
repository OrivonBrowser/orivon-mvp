// Deleting a Web3site lets go of the pins it kept on the IPFS node: the shared partition's and each profile's, and no other site's. The browser names the site's spaces anew and tells the
// node's page (the page it handed those spaces to), which lets go of every pin the node holds in them in the background after the Delete answered, so the spec waits for the node to hold
// none. The node is the real one, run by the package's page; the pins an earlier run left are made through its API under the stamp each partition goes by, and the browser's record of
// the spaces it handed the node's page (`handed-spaces.json`) names them, as an earlier run would have left it. The verifier's record of the sites that asked to keep something follows the delete too.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-web3sites-delete-pins.test.ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { appManifest, grantApp, startAppServer } from '../../../../test/app-behaviours/app-behaviour-support.js'
import { fileLedger } from '../../../main/integration-host/forget-ledger.js'
import { PROFILES } from '../../../main/route/site-partition.js'
import { codePartition } from '../../../main/verifier/verifier-requests.js'
import { PARTITION_HEADER } from '../../../protocols/ipfs-node/protocol.js'
import { partitionStoreKey } from '../../../protocols/verifier-host/partition-key.js'
import { closeElectronApp, runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, mainOutput } from '../../../../test/support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../../../../test/support/launch-env.mjs'
import { launchShell } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { deleteButton } from '../../../../test/support/web3site-data-support.js'
import { openWeb3site } from '../../../../test/support/web3sites-support.js'
import { openSettings } from '../../../../test/support/web3sites-kept-support.js'
import { NODE_API, NODE_PRINCIPAL, nodeIsReady, nodePageRuns } from '../../../../test/web3/ipfs-node-page-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const fetched = existsSync(resolve('resources', 'ipfs-node', 'ipfs-node.js')) && existsSync(resolve('resources', 'ipfs-node', 'ipfs-node.json'))
const TEST_TIMEOUT_MS = 600_000
const READY_BY_MS = 60_000
const LET_GO_BY_MS = 90_000
const ARMED = 'Click again to delete'

// A privacy promise is never skipped for a node that was not fetched: it fails and says how to get the node.
it('lets go of the pins a site kept in the shared partition and in each profile\'s, and of no other site\'s', async () => {
  expect(fetched, 'the IPFS node files are missing from resources/ipfs-node: run `node scripts/build/fetch-local-nodes.mjs --required`').toBe(true)
  await runPhase('web3sites-delete-pins-in-profiles', async (check) => {
    const first = await startAppServer()
    const second = await startAppServer()
    const salt = 'cd'.repeat(32)
    const profiles = [undefined, ...PROFILES]
    /** The stamp the node's page is handed for a partition of `origin`, which the node keeps its pins under. */
    const stampOf = (origin: string, profile: (typeof profiles)[number]): string => partitionStoreKey(salt, codePartition(origin, 0, profile))
    const stampsOf = (origin: string): string[] => profiles.map((profile) => stampOf(origin, profile))
    const asked = (stamp: string): Record<string, string> => ({ [PARTITION_HEADER]: stamp })
    /** One file made and pinned in the node under `stamp`, as an earlier run of a site that kept it would have. */
    async function pinFile (stamp: string, text: string): Promise<void> {
      const added = await fetch(`${NODE_API}/orivon/add`, { method: 'POST', headers: asked(stamp), body: Buffer.from(text), signal: AbortSignal.timeout(30_000) })
      expect(added.status, 'the node adds the file').toBe(200)
      const { cid } = await added.json() as { cid: string }
      const pinned = await fetch(`${NODE_API}/orivon/pin/${cid}`, { method: 'POST', headers: asked(stamp), signal: AbortSignal.timeout(30_000) })
      expect(pinned.status, 'the node pins it').toBe(200)
    }
    const pinsOf = async (stamp: string): Promise<string[]> => {
      const response = await fetch(`${NODE_API}/orivon/pins`, { headers: asked(stamp), signal: AbortSignal.timeout(20_000) })
      expect(response.status, 'the node lists the space\'s pins').toBe(200)
      return ((await response.json()) as { pins: Array<{ cid: string }> }).pins.map((entry) => entry.cid)
    }
    let app: ElectronApplication | undefined
    try {
      const started = await launchShell({
        env: REAL_IPFS_NODE,
        seedProfile: (userDataDir) => {
          const dir = join(userDataDir, 'verifier')
          mkdirSync(dir, { recursive: true })
          writeFileSync(join(dir, 'ipfs-node-partition-salt.json'), JSON.stringify({ salt }))
          writeFileSync(join(dir, 'code-partitions.json'), JSON.stringify({ generations: {}, kept: [first.origin, second.origin] }))
          // What an earlier run left of the spaces it handed the node's page: both sites' partitions, each one the page may hold data under.
          const handed = [...stampsOf(first.origin), ...stampsOf(second.origin)]
          fileLedger(join(userDataDir, 'handed-spaces.json')).save({ handed: { [NODE_PRINCIPAL]: handed }, kept: { [NODE_PRINCIPAL]: handed }, owed: {} })
        }
      })
      app = started.app
      const { chrome } = started
      expect(await nodePageRuns(app), 'the node\'s page runs').toBe(true)
      expect(await nodeIsReady(READY_BY_MS), 'the node answers once the first connection started it').toBe(true)
      const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
      // The pins an earlier run left: two in each partition for one site and one for the other.
      for (const profile of profiles) {
        await pinFile(stampOf(first.origin, profile), `first ${String(profile)} a`)
        await pinFile(stampOf(first.origin, profile), `first ${String(profile)} b`)
        await pinFile(stampOf(second.origin, profile), `second ${String(profile)}`)
      }
      const manifest = (id: string) => appManifest(id, { fs: { quotaBytes: 1_048_576 } })
      await grantApp(app, first.origin, manifest('delete-pins-first'), [{ capability: 'fs', patterns: [] }])
      await grantApp(app, second.origin, manifest('delete-pins-second'), [{ capability: 'fs', patterns: [] }])
      const held = async (origin: string): Promise<number> => (await Promise.all(stampsOf(origin).map(pinsOf))).reduce((count, pins) => count + pins.length, 0)
      check('the node holds the seeded pins: two in each partition for one site and one for the other', await held(first.origin) === 2 * profiles.length && await held(second.origin) === profiles.length, `${String(await held(first.origin))} ${String(await held(second.origin))}`)

      const page = await openSettings(app, chrome, '/apps')
      const row = await openWeb3site(page, 'Behaviour delete-pins-first')
      await row.locator('.w3s-actions').waitFor()
      await deleteButton(row).click()
      await waitFor(async () => (await deleteButton(row).textContent()) === ARMED)
      await deleteButton(row).click()
      const left = await waitFor(async () => await page.locator('li.w3s-site', { hasText: 'Behaviour delete-pins-first' }).count() === 0, 30_000)
      check('the second press deletes: the row leaves the list', left)
      const notice = page.locator('.w3s-list[data-list="permissions"] .w3s-status')
      check('the list says what was deleted, with no step failing', (await notice.textContent())?.startsWith(`Deleted ${first.origin}: its files, browser storage, permissions and offline copy.`) === true, String(await notice.textContent()))
      // The page lets go in the background, after the Delete answered: it lists each retired space and unpins what the node lists there.
      const letGo = await waitFor(async () => await held(first.origin) === 0, LET_GO_BY_MS)
      check('the node\'s page lets go of every pin of the site, in the background after the delete answered', letGo, String(await held(first.origin)))
      for (const profile of profiles) check(`the node holds no pin of the site in ${profile === undefined ? 'the shared partition' : `the ${profile} profile's partition`}`, (await pinsOf(stampOf(first.origin, profile))).length === 0, JSON.stringify(await pinsOf(stampOf(first.origin, profile))))
      for (const profile of profiles) check(`the other site's pin in ${profile === undefined ? 'the shared partition' : `the ${profile} profile's partition`} is still held`, (await pinsOf(stampOf(second.origin, profile))).length === 1)
      const recorded = JSON.parse(readFileSync(join(userData, 'verifier', 'code-partitions.json'), 'utf8')) as { kept?: string[] }
      check('the verifier no longer records the deleted site as keeping anything, and still records the other', JSON.stringify(recorded.kept) === JSON.stringify([second.origin]), JSON.stringify(recorded.kept))
      check('the shell logged no uncaught exception', !mainOutput(app).includes('uncaught exception'))
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await first.close()
      await second.close()
    }
  })
}, TEST_TIMEOUT_MS)
