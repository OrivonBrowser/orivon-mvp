// The first-visit question of a published Web3site that declares several versions of one standard (`Manifest.standards`): a
// group the versions word and answer alike is one switch, its tag the first code and how many more it covers and its detail
// naming every code and each distinct line of what they learn, and an answer to that switch is an answer to each of them.
// Grant all grants every group of every version; Close with only the merged switch on grants that group of each version and
// nothing else. The site-info popup then lists what was granted the same way, one row for the group, and its switch takes back
// every group of it, and gives them back. Driven through the test seam's gateway, as e2e-first-visit-codes.test.ts is.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-first-visit-merged-codes.test.ts
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, shellWindowCount, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS, launchElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, switchRow, waitQuestion } from '../support/question-support.js'
import { findChrome, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { watchPages, withDeclaredTree } from '../web3/first-visit-support.js'
import { closeSiteInfo, openSiteInfo, readRows, readUses } from './use-support.js'

const STANDARDS = ['IPFS_0_1', 'IPFS_0_2', 'IPFS_0_3']

const files = (name: string, id: string): Record<string, string> => ({
  'index.html': `<!doctype html><meta charset="utf-8"><title>${name}</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>${name}<script src="app.js"></script></body>`,
  'app.js': "document.body.dataset.app = 'ran'",
  '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id, name, version: '1.0.0', entry: 'index.html', assets: ['app.js'], capabilities: {}, standards: STANDARDS })
})

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 10 + APP_CLOSE_RACE_MS + 240_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The code grants saved for `origin`: `<code>/<group>` of each. */
function savedCodeGrants (userData: string, origin: string): string[] {
  const file = join(userData, 'grants', originHash(origin), 'codes.json')
  if (!existsSync(file)) return []
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as { grants?: Array<{ code: string, group: string }> }
  return (parsed.grants ?? []).map((grant) => `${grant.code}/${grant.group}`).sort()
}

type Running = Awaited<ReturnType<typeof launchElectron>>

it('[app:first-visit-merged-codes] draws one switch for a group several declared versions say alike, and answers every version with it', async () => {
  await runPhase('first-visit-merged-codes', async (check) => {
    const gateway = await startNamedGateway({
      some: await withDeclaredTree(files('Some app', 'first.visit.merged.some')),
      all: await withDeclaredTree(files('All app', 'first.visit.merged.all'))
    })
    let app: Running | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: { ORIVON_TEST_ETH_FIXTURES: '{}', ...ipfsGatewayEnv(gateway), ORIVON_TEST_BACKGROUND_PIN_DELAY_MS: '600000' }
      })
      const running = app
      await stubNativeDialogs(running)
      await watchPages(running)
      const listening = await waitFor(async () => await running.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 30_000)
      if (!listening) throw new Error('the verifier host never reported listening')
      const userData = await running.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(running)
      await waitForAddressBarStable(chrome)

      // 1. Close with only the merged row on: that group of every version is granted, and nothing else.
      const someRoot = gateway.roots['some']!
      const someOrigin = `https://${someRoot}.ipfs.orivon`
      await clickAddressBarRetrying(chrome, `ipfs://${someRoot}`)
      const panel = await waitQuestion(running, 60_000)
      await panel.waitForSelector('.q:not(.arming)')
      const rows = await readRows(panel)
      const merged = rows.filter((row) => /^IPFS_0_1 \+\d+$/.test(row.tag))
      check(`some rows cover every version, and say so in their tag and their detail (${JSON.stringify(merged.map((row) => [row.id, row.words, row.tag]))})`, merged.length > 0 && merged.every((row) => row.detail.startsWith('Covers IPFS_0_1, IPFS_0_2, IPFS_0_3\n')))
      const read = merged.find((row) => row.words === 'Read files from IPFS')
      check(`the group the versions word alike is one row, not three (${JSON.stringify(rows.filter((row) => row.words === 'Read files from IPFS').map((row) => row.tag))})`, read !== undefined && rows.filter((row) => row.words === 'Read files from IPFS').length === 1)
      const learned = (read?.detail ?? '').split('\n').filter((line) => line.startsWith('What it learns: '))
      check(`the row tells each distinct line of what the versions learn once, so the third version's IPNS lookup is not hidden (${JSON.stringify(learned)})`, learned.length === 2 && learned.some((line) => line.includes('IPNS names')) && learned.some((line) => !line.includes('IPNS names')))
      check('every row says different words or a different answerer from every other, so no two switches look the same', new Set(rows.map((row) => `${row.words}\n${row.detail.split('\n').filter((line) => !line.startsWith('Covers ') && !line.startsWith('What it learns: ')).join('\n')}`)).size === rows.length)
      check('every switch starts off', rows.every((row) => !row.on))
      await switchRow(panel, read?.id ?? 'missing')
      check('switching the row grants nothing by itself', savedCodeGrants(userData, someOrigin).length === 0)
      await answerQuestion(running, 'Close')
      const entered = await waitForTab(chrome, { address: `ipfs://${someRoot}/`, title: 'Some app' }, 60_000)
      check(`the app opened (${JSON.stringify(entered.info)})`, entered.ok)
      const everyRead = JSON.stringify(['IPFS_0_1/read', 'IPFS_0_2/read', 'IPFS_0_3/read'])
      check(`that group of each version is granted and nothing else (${JSON.stringify(savedCodeGrants(userData, someOrigin))})`, await waitFor(() => JSON.stringify(savedCodeGrants(userData, someOrigin)) === everyRead, 20_000))

      // 2. The popup lists what was granted as one row, and its switch moves every group the row covers.
      const popup = await openSiteInfo(running, chrome)
      await popup.click('#uses-summary')
      await popup.waitForSelector('#uses-list')
      const held = await readUses(popup)
      check(`the popup lists the three granted groups as one row (${JSON.stringify(held)})`, held.length === 1 && held[0]?.code === 'IPFS_0_1' && held[0].group === 'read' && held[0].tag === 'IPFS_0_1 +2' && held[0].on)
      const tip = (await popup.locator('#uses-list .use-row').first().getAttribute('title')) ?? ''
      check(`its detail names every code and tells each distinct line of what they learn (${JSON.stringify(tip)})`, tip.startsWith('Covers IPFS_0_1, IPFS_0_2, IPFS_0_3\n') && tip.split('\n').filter((line) => line.startsWith('What it learns: ')).length === 2)
      const heldRow = '#uses-list .use-row[data-code="IPFS_0_1"][data-group="read"]'
      await popup.click(`${heldRow} .switch`)
      await popup.waitForSelector(`${heldRow}.off`)
      check(`switching it off takes back every group it covers (${JSON.stringify(savedCodeGrants(userData, someOrigin))})`, await waitFor(() => savedCodeGrants(userData, someOrigin).length === 0, 20_000))
      check('the row stays listed, off, so the switch can be put back', (await readUses(popup)).map((row) => `${row.tag} ${row.on ? 'on' : 'off'}`).join('|') === 'IPFS_0_1 +2 off')
      await popup.click(`${heldRow} .switch`)
      await popup.waitForSelector(`${heldRow}:not(.off)`)
      check(`switching it on again gives back every group (${JSON.stringify(savedCodeGrants(userData, someOrigin))})`, await waitFor(() => JSON.stringify(savedCodeGrants(userData, someOrigin)) === everyRead, 20_000))
      await closeSiteInfo(running, popup)

      // 3. Grant all: every group of every version, though fewer rows were drawn than groups.
      const allRoot = gateway.roots['all']!
      const allOrigin = `https://${allRoot}.ipfs.orivon`
      await clickAddressBarRetrying(chrome, `ipfs://${allRoot}`)
      const second = await waitQuestion(running, 60_000)
      await second.waitForSelector('.q:not(.arming)')
      const secondRows = await readRows(second)
      check('the second site is asked the same rows', secondRows.length === rows.length)
      await answerQuestion(running, 'Grant all')
      const allEntered = await waitForTab(chrome, { address: `ipfs://${allRoot}/`, title: 'All app' }, 60_000)
      check(`Grant all lets the app in (${JSON.stringify(allEntered.info)})`, allEntered.ok)
      check(`every group of both versions is granted, more groups than rows (${JSON.stringify(savedCodeGrants(userData, allOrigin))})`, await waitFor(() => {
        const saved = savedCodeGrants(userData, allOrigin)
        return saved.length > secondRows.length && ['read', 'store'].every((group) => STANDARDS.every((code) => saved.includes(`${code}/${group}`)))
      }, 20_000))

      expect(await noNativeDialogs(running)).toEqual([])
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await gateway.close()
    }
  })
}, TEST_TIMEOUT_MS)
