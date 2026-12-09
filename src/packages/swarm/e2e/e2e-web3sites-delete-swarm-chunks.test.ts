// Deleting a Web3site read through the Swarm package: the chunk files an earlier build kept in the verifier's folder are removed when
// the verifier starts, a site read through the package leaves none, and its Delete drops every kept chunk of that site's space and
// no other site's.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/swarm/e2e/e2e-web3sites-delete-swarm-chunks.test.ts
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { appManifest, grantApp } from '../../../../test/app-behaviours/app-behaviour-support.js'
import { referenceCid } from '../../../protocols/swarm/reference.js'
import { swarmChunkFile } from '../../../protocols/verifier-host/swarm-chunk-files.js'
import { clickAddressBarRetrying, closeElectronApp, runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, mainOutput } from '../../../../test/support/launch-electron.mjs'
import { launchShell } from '../../../../test/support/qa-helpers.js'
import { waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { deleteButton } from '../../../../test/support/web3site-data-support.js'
import { keptChunksBySpace, listSwarmNode, startSwarmNode } from '../../../../test/support/swarm-fixture.js'
import { openWeb3site } from '../../../../test/support/web3sites-support.js'
import { openSettings, startVerifierHost } from '../../../../test/support/web3sites-kept-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const TEST_TIMEOUT_MS = 300_000
const ARMED = 'Click again to delete'

it('removes the Swarm chunk files an earlier build kept when the verifier starts, and a Delete of a site read through the package leaves none', async () => {
  await runPhase('web3sites-delete-swarm-chunks', async (check) => {
    const node = await startSwarmNode()
    const listing = await listSwarmNode()
    const salt = 'cd'.repeat(32)
    const pad = (letter: string): string => `const pad = '${letter.repeat(60_000)}'; document.body.dataset.app = String(pad.length)`
    const page = (title: string): string => `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}<script src="app.js"></script></body>`
    const first = node.addSite({ 'index.html': page('swarm delete first'), 'app.js': pad('a') })
    const second = node.addSite({ 'index.html': page('swarm delete second'), 'app.js': pad('b') })
    const originOf = (reference: string): string => `https://${referenceCid(reference)}.bzz.orivon`
    // What an earlier build left in the profile's verifier folder for the sites it read: the database of kept chunks of one salt, and its side files.
    const database = swarmChunkFile(salt)
    const leftovers = [database, `${database}-wal`, `${database}-shm`, `${database}-journal`]
    const neighbour = 'ipfs-node-partition-salt.json'
    let app: ElectronApplication | undefined
    try {
      const started = await launchShell({
        env: { ORIVON_TEST_ETH_FIXTURES: '{}', ...listing.env },
        seedProfile: (userDataDir) => {
          const dir = join(userDataDir, 'verifier')
          mkdirSync(dir, { recursive: true })
          writeFileSync(join(dir, neighbour), JSON.stringify({ salt }))
          for (const name of leftovers) writeFileSync(join(dir, name), 'kept chunks of a site an earlier build read')
        }
      })
      app = started.app
      const { chrome } = started
      const userData = await startVerifierHost(app)
      const dir = join(userData, 'verifier')
      const chunkFiles = (): string[] => readdirSync(dir).filter((name) => name.startsWith('swarm-chunks-'))
      check('every leftover chunk file is gone once the verifier has started', await waitFor(() => chunkFiles().length === 0, 30_000), JSON.stringify(chunkFiles()))
      check('and the file beside them stays', existsSync(join(dir, neighbour)))
      const manifest = (id: string) => appManifest(id, { fs: { quotaBytes: 1_048_576 } })
      await grantApp(app, originOf(first), manifest('delete-swarm-first'), [{ capability: 'fs', patterns: [] }])
      await grantApp(app, originOf(second), manifest('delete-swarm-second'), [{ capability: 'fs', patterns: [] }])

      // What the reader's page verified is kept in its own storage under the space of the site that was read, a moment after the load: what the storage holds after each site was opened says which spaces are its.
      const keptAfterEach: Array<Record<string, number>> = []
      for (const [reference, title] of [[first, 'swarm delete first'], [second, 'swarm delete second']] as const) {
        await clickAddressBarRetrying(chrome, `bzz://${referenceCid(reference)}`)
        const opened = await waitForTab(chrome, { address: `bzz://${referenceCid(reference)}/`, title })
        check(`${title} loaded from the fixture node (${JSON.stringify(opened.info)})`, opened.ok)
        await new Promise((resolve) => setTimeout(resolve, 2_000))
        keptAfterEach.push(await keptChunksBySpace(started.app))
      }
      check('reading the two sites left no chunk file in the verifier folder', chunkFiles().length === 0, JSON.stringify(chunkFiles()))
      const keptBefore = keptAfterEach[1] ?? {}
      const firstSpaces = Object.keys(keptAfterEach[0] ?? {})
      const secondSpaces = Object.keys(keptBefore).filter((space) => !firstSpaces.includes(space))
      check(`the reader's page kept the chunks of each site under a space of its own (${JSON.stringify(keptBefore)})`, firstSpaces.length > 0 && secondSpaces.length > 0)

      // The second site is the page in front, so the first has no tab: Delete waits for none.
      const settings = await openSettings(app, chrome, '/apps')
      const row = await openWeb3site(settings, 'Behaviour delete-swarm-first')
      await row.locator('.w3s-actions').waitFor()
      await deleteButton(row).click()
      await waitFor(async () => (await deleteButton(row).textContent()) === ARMED)
      await deleteButton(row).click()
      check('the second press deletes: the row leaves the list', await waitFor(async () => await settings.locator('li.w3s-site', { hasText: 'Behaviour delete-swarm-first' }).count() === 0, 30_000))
      check('the verifier folder holds no chunk of the deleted site, or of any site', chunkFiles().length === 0, JSON.stringify(chunkFiles()))
      // The deleted site's space is retired: it has no row left in the reader's storage, and the other site's space holds every row it held.
      const goneFirst = await waitFor(async () => { const rows = await keptChunksBySpace(started.app); return firstSpaces.every((space) => rows[space] === undefined) }, 30_000)
      const keptAfter = await keptChunksBySpace(started.app)
      check(`Delete dropped every kept chunk of the deleted site's space (${JSON.stringify(keptAfter)})`, firstSpaces.length > 0 && goneFirst)
      check(`and left the other site's rows as they were (${JSON.stringify(keptAfter)} against ${JSON.stringify(keptBefore)})`, secondSpaces.length > 0 && secondSpaces.every((space) => keptAfter[space] === keptBefore[space]))
      const queued = JSON.parse(readFileSync(join(userData, 'verifier', 'code-partitions.json'), 'utf8')) as { chunks?: string[] }
      check('what Delete queued for the verifier is handed over: nothing waits', (queued.chunks ?? []).length === 0, JSON.stringify(queued.chunks))
      check('the shell logged no uncaught exception', !mainOutput(app).includes('uncaught exception'))
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await node.close()
      listing.dispose()
    }
  })
}, TEST_TIMEOUT_MS)
