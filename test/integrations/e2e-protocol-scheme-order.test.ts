// The person orders the schemes that share an identity, in the real shell. The IPFS package serves `ipfs://`, `ipns://` and `ipfskept://`, which name the same kind of content (the identity `ipfs`), and a second
// protocol installed from a site serves `fixcid://` under that identity. The first of them in the person's order is the one a `cid:` mark's content is read through: a page granted `trust.score` asks
// for the mark of a content id, and the content store the browser reads is asked for the id's manifest while the browser's own scheme is first, and not once the person has put the installed one first.
// The Protocols page lists them where two or more share an identity and moves a scheme by the keyboard; the order is the same after a restart. The sites are the fixtures of
// test/apps/integrations/fixture-protocol/, the content store the web3 update rig's.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-protocol-scheme-order.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { appManifest, grantApp, pageCall, startAppServer } from '../app-behaviours/app-behaviour-support.js'
import { shoot } from '../support/auth-support.js'
import { APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { openFromIndex, openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { visit } from '../support/qa-helpers.js'
import { answerQuestion, waitQuestion } from '../support/question-support.js'
import { ABSENCE_SETTLE_MS, delay, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { startInstall } from './install-seam-support.js'
import { installedOutcomes } from './protocol-support.js'

const TEST_TIMEOUT_MS = 600_000
const SITE = 'fixcid.eth'
const NAME = 'Second reader'
const SCHEME = 'fixcid'
const PAGE_SITE = (title: string): string => `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>`
const CONTENT = ['one', 'two', 'three', 'four']

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The names the Protocols page draws in the list of schemes that share an identity, in order, each as `name scheme://`. */
async function listed (page: Page): Promise<string[]> {
  return await page.locator('section.scheme-order ul .scheme-order-row .row-nameline').allInnerTexts().then((lines) => lines.map((line) => line.replace(/\s+/g, ' ').replace('· ', '').trim()))
}

/** Whether the page's call came back with an answer: a refused or thrown call is `{ threw }`, which would read the same as no read at all in the checks that count the content store's reads. */
const answered = (value: unknown): boolean => !(typeof value === 'object' && value !== null && 'threw' in value)

it('the schemes that share an identity are one list the person orders: the first is the one a cid mark\'s content is read through, an installed one joins after the browser\'s own, and the order survives a restart', async () => {
  await runPhase('protocol-scheme-order', async (check) => {
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    const server = await startAppServer()
    try {
      rig = await startRig({
        fixcid: await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.cid.example', protocolName: NAME, schemes: [SCHEME], identity: 'ipfs' })),
        ...Object.fromEntries(CONTENT.map((title) => [title, PAGE_SITE(title)]))
      }, Object.fromEntries(CONTENT.map((title) => [title, 3])))
      const running = rig
      const reads = (title: string): number => running.gateway.requests.filter((request) => request.includes(running.gateway.roots[title] as string)).length
      const names = { [SITE]: 'fixcid' }
      const manifest = appManifest('scheme-order', { trust: { score: true } })
      app = await launchPhase(rig, { names, owners: ownedByPublisher(SITE) })
      let chrome = findChrome(app) as Page
      await grantApp(app, server.origin, manifest, [{ capability: 'trust.score', patterns: [] }])
      let view = await visit(app, chrome, `${server.origin}/`)
      /** Asks the page's mark of the content id of `title`: the browser reads that content's manifest from the origin of the first scheme that reads the id as its own. */
      const markOf = async (title: string): Promise<unknown> => await pageCall(server, view, async (subject: string) => {
        try {
          return await (window as unknown as { orivon: { trust: { mark: (of: string) => Promise<unknown> } } }).orivon.trust.mark(subject)
        } catch (error) {
          return { threw: (error as { code?: string }).code ?? 'threw' }
        }
      }, `cid:${running.gateway.roots[title] as string}`)

      // ---- 1. with only the browser's own schemes, the content store is read for a cid mark's manifest ----
      await markOf('one')
      check(`the content store is asked for the manifest of the first content id (${String(reads('one'))} reads)`, await waitFor(() => reads('one') > 0, 30_000))

      // ---- 2. a protocol that declares the same identity joins after the browser's own, and the browser's own are still read first ----
      await startInstall(app, `https://${SITE}`)
      const adding = await waitQuestion(app, 90_000)
      await adding.waitForSelector('.q:not(.arming)')
      await answerQuestion(app, 'Add to browser')
      check('the install of the second protocol finished', await waitFor(async () => (await installedOutcomes(app as ElectronApplication)).some((each) => each.outcome === 'installed'), 90_000))
      await markOf('two')
      check(`the content store is asked for the second content id too (${String(reads('two'))} reads)`, await waitFor(() => reads('two') > 0, 30_000))

      const page = await openIntegrations(app, chrome)
      await openFromIndex(page, 'Protocols')
      await page.waitForSelector('section.scheme-order .scheme-order-row')
      const before = await listed(page)
      const own = before.slice(0, -1)
      check(`the page lists the schemes of the IPFS package, then the installed one last (${before.join(' | ')})`, own.length >= 2 && before[own.length] === `${NAME} ${SCHEME}://` && own.every((line) => /(ipfs|ipns|ipfskept):\/\/$/.test(line)))
      check('and says the first is the one taken at its word', (await page.locator('section.scheme-order').innerText()).includes('taken at its word'))
      const title = (await page.locator('section.scheme-order h4.group-head').first().textContent())?.trim()
      check(`the group is titled by the name of its record type (${String(title)})`, title === 'IPFS content')
      await shoot(app, chrome, page, 'protocol-scheme-order-before')

      // ---- 3. the person puts the installed one first, by the keyboard on its grip ----
      const grip = page.locator('section.scheme-order .scheme-order-row', { hasText: `${SCHEME}://` }).locator('.drag-grip')
      for (let step = 0; step < own.length; step += 1) {
        await grip.focus()
        await page.keyboard.press('Alt+ArrowUp')
        check(`the list moves the installed scheme up one place (${String(step + 1)})`, await waitFor(async () => (await listed(page)).findIndex((line) => line.endsWith(`${SCHEME}://`)) === own.length - 1 - step, 20_000))
      }
      check(`the installed scheme is first (${(await listed(page)).join(' | ')})`, (await listed(page))[0] === `${NAME} ${SCHEME}://`)
      await shoot(app, chrome, page, 'protocol-scheme-order-after')

      // ---- 4. a cid mark's manifest is now asked of the installed scheme, and the content store is not asked for it ----
      const third = await markOf('three')
      check(`the mark of the third content id was answered (${JSON.stringify(third)})`, answered(third))
      await delay(ABSENCE_SETTLE_MS * 2)
      check(`the content store is not asked for the manifest of a new content id (${String(reads('three'))} reads)`, reads('three') === 0)

      // ---- 5. after a restart the order is the same, and the content store is still not asked ----
      const userData = profileOf(app)
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })
      app = await launchPhase(rig, { names, owners: ownedByPublisher(SITE), reuse: userData })
      chrome = findChrome(app) as Page
      await grantApp(app, server.origin, manifest, [{ capability: 'trust.score', patterns: [] }])
      view = await visit(app, chrome, `${server.origin}/`)
      const again = await openIntegrations(app, chrome)
      await openFromIndex(again, 'Protocols')
      await again.waitForSelector('section.scheme-order .scheme-order-row')
      check(`the order is kept: the installed scheme is still first (${(await listed(again)).join(' | ')})`, (await listed(again))[0] === `${NAME} ${SCHEME}://`)
      const fourth = await markOf('four')
      check(`the mark of the fourth content id was answered after the restart (${JSON.stringify(fourth)})`, answered(fourth))
      await delay(ABSENCE_SETTLE_MS * 2)
      check(`and the content store is not asked for the manifest of another content id (${String(reads('four'))} reads)`, reads('four') === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await server.close()
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)
