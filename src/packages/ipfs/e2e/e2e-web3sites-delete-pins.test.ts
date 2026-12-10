// Deleting a Web3site lets go of the pins it kept on the IPFS node: the shared partition's and each profile's, and no other site's. The browser names
// the site's partitions anew and tells the node's page, which lets go of every pin in the spaces retired in the background, so the spec waits for the node
// to hold none. The node is the fixture gateway standing in for the IPFS node; the verifier's record of the sites that asked it to keep something
// follows the delete too.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-web3sites-delete-pins.test.ts
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { afterAll, expect, it } from 'vitest'
import { appManifest, grantApp, startAppServer } from '../../../../test/app-behaviours/app-behaviour-support.js'
import { startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { PROFILES } from '../../../main/route/site-partition.js'
import { codePartition } from '../../../main/verifier/verifier-requests.js'
import { partitionStoreKey } from '../../../protocols/verifier-host/partition-key.js'
import { closeElectronApp, runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, mainOutput } from '../../../../test/support/launch-electron.mjs'
import { launchShell } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { deleteButton } from '../../../../test/support/web3site-data-support.js'
import { openWeb3site } from '../../../../test/support/web3sites-support.js'
import { gatewayEnv, openSettings, startVerifierHost } from '../../../../test/support/web3sites-kept-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const TEST_TIMEOUT_MS = 300_000
const ARMED = 'Click again to delete'

/** The CID of a raw block holding `text`: a pin the fixture node can be told it holds. */
async function pinnableCid (text: string): Promise<string> {
  return CID.createV1(0x55, await sha256.digest(new TextEncoder().encode(text))).toString()
}

it('lets go of the pins a site kept in the shared partition and in each profile\'s, and of no other site\'s', async () => {
  await runPhase('web3sites-delete-pins-in-profiles', async (check) => {
    const first = await startAppServer()
    const second = await startAppServer()
    const node = await startNamedGateway({}, { features: 'add,pin' })
    const salt = 'cd'.repeat(32)
    const profiles = [undefined, ...PROFILES]
    const keyOf = (origin: string, profile: (typeof profiles)[number]): string => partitionStoreKey(salt, codePartition(origin, 0, profile))
    let app: ElectronApplication | undefined
    try {
      // The pins an earlier run left, as the browser would have recorded them: the node holds them under the key of each partition, and the verifier's record names both sites as having asked it to keep something.
      for (const profile of profiles) {
        node.holdPins(keyOf(first.origin, profile), [await pinnableCid(`first ${String(profile)} a`), await pinnableCid(`first ${String(profile)} b`)])
        node.holdPins(keyOf(second.origin, profile), [await pinnableCid(`second ${String(profile)}`)])
      }
      const started = await launchShell({
        env: { ...gatewayEnv(node.url), ORIVON_TEST_IPFS_NODE: node.url },
        seedProfile: (userDataDir) => {
          const dir = join(userDataDir, 'verifier')
          mkdirSync(dir, { recursive: true })
          writeFileSync(join(dir, 'ipfs-node-partition-salt.json'), JSON.stringify({ salt }))
          writeFileSync(join(dir, 'code-partitions.json'), JSON.stringify({ generations: {}, kept: [first.origin, second.origin] }))
        }
      })
      app = started.app
      const { chrome } = started
      const userData = await startVerifierHost(app)
      const manifest = (id: string) => appManifest(id, { fs: { quotaBytes: 1_048_576 } })
      await grantApp(app, first.origin, manifest('delete-pins-first'), [{ capability: 'fs', patterns: [] }])
      await grantApp(app, second.origin, manifest('delete-pins-second'), [{ capability: 'fs', patterns: [] }])
      const held = (origin: string): number => profiles.reduce((count, profile) => count + node.pinsOf(keyOf(origin, profile)).length, 0)
      check('the node holds the seeded pins: two in each partition for one site and one for the other', held(first.origin) === 2 * profiles.length && held(second.origin) === profiles.length, `${String(held(first.origin))} ${String(held(second.origin))}`)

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
      // The page lets go in the background, after the delete answered: it lists each retired space and unpins what the node lists there.
      const letGo = await waitFor(async () => held(first.origin) === 0, 60_000)
      check('the node\'s page lets go of every pin of the site, in the background after the delete answered', letGo, String(held(first.origin)))
      for (const profile of profiles) check(`the node holds no pin of the site in ${profile === undefined ? 'the shared partition' : `the ${profile} profile's partition`}`, node.pinsOf(keyOf(first.origin, profile)).length === 0, JSON.stringify(node.pinsOf(keyOf(first.origin, profile))))
      for (const profile of profiles) check(`the other site's pin in ${profile === undefined ? 'the shared partition' : `the ${profile} profile's partition`} is still held`, node.pinsOf(keyOf(second.origin, profile)).length === 1)
      const recorded = JSON.parse(readFileSync(join(userData, 'verifier', 'code-partitions.json'), 'utf8')) as { kept?: string[] }
      check('the verifier no longer records the deleted site as keeping anything, and still records the other', JSON.stringify(recorded.kept) === JSON.stringify([second.origin]), JSON.stringify(recorded.kept))
      check('the shell logged no uncaught exception', !mainOutput(app).includes('uncaught exception'))
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await node.close()
      await first.close()
      await second.close()
    }
  })
}, TEST_TIMEOUT_MS)
