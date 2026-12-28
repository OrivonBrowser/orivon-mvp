// Several Web3 Score providers on at once: the level the shield shows is the first provider's in the person's order, named, and a
// later provider's takes its place only when the first has no score for the page or cannot be read; with mixing off only the first
// provider is asked, so a second one learns nothing. When the providers judge different levels the site info header says how many
// do in amber, the shield's tooltip names the one that differs, and the Web3 Score page lists every provider; the switch at the
// top of Scores in Integrations turns the mix off. The providers are two installed integrations of the registry, served over TLS
// from loopback (Chromium is told to trust their key); the pages are loopback origins in developer mode, whose served DDOC tree
// gives them an identifier (src/main/dev/local-ddoc.ts). The profile seed names no provider, so the official one is off and
// nothing is asked of the network.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-score-mixing.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, navigateToFixture, runPhase } from '../support/e2e-helpers.js'
import { selfSigned } from '../support/self-signed.js'
import { delay, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { bucketOf, readScore, startSite } from '../web3/score-provider-support.js'
import { seedProviders, startProvider } from './score-providers-support.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { visit } from '../support/qa-helpers.js'
import { closeSiteInfo, openSiteInfo } from './use-support.js'

const BOTH = 'sha256:' + '4d'.repeat(32)
const ONLY_SECOND = 'sha256:' + '5e'.repeat(32)
const AFTER_SWITCH = 'sha256:' + '6f'.repeat(32)
const FIRST_NAME = 'First provider'
const SECOND_NAME = 'Second provider'
/** How long a request that must not happen is given to happen. */
const ABSENCE_SETTLE_MS = 1_500
const LAUNCHES = 3
const TEST_TIMEOUT_MS = LAUNCHES * (ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 8 + APP_CLOSE_RACE_MS + 60_000)

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The key popover's line under the connection row, and the words in it that are amber. The popover is closed again. */
async function readHeader (app: ElectronApplication, chrome: Page): Promise<{ glance: string, amber: string[] }> {
  const popup = await openSiteInfo(app, chrome)
  const read = await popup.evaluate(() => ({
    glance: document.querySelector('#main-page .connection-glance')?.textContent ?? '',
    amber: Array.from(document.querySelectorAll('#main-page .mix-differs'), (el) => el.textContent ?? '')
  }))
  await closeSiteInfo(app, popup)
  // Past the popover's reopen debounce, so the next click reads as a fresh open.
  await chrome.waitForTimeout(400)
  return read
}

/** The text of the Web3 Score page with its runs of white space made single spaces, so a row reads on one line. */
const flat = (text: string): string => text.replace(/\s+/g, ' ')

it('shows the first provider\'s level and names it, falls to the next when the first cannot judge, and asks only the first with mixing off', async () => {
  await runPhase('score-mixing', async (check) => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-score-mixing-'))
    const tls = selfSigned(dir, ['127.0.0.1'])
    const first = await startProvider(tls, FIRST_NAME, { [BOTH]: 3 })
    const second = await startProvider(tls, SECOND_NAME, { [BOTH]: 4, [ONLY_SECOND]: 4, [AFTER_SWITCH]: 4 })
    const both = await startSite('both fixture', BOTH)
    const onlySecond = await startSite('only second fixture', ONLY_SECOND)
    const afterSwitch = await startSite('after switch fixture', AFTER_SWITCH)
    const urlOf = (site: { port: number }): string => `http://127.0.0.1:${String(site.port)}/`

    const launch = async (values: Record<string, unknown>): Promise<ElectronApplication> => await launchElectron({
      appPath: '.',
      args: [`--ignore-certificate-errors-spki-list=${tls.spki}`],
      env: { ORIVON_DEV_ORIGINS: '1' },
      seedProfile: async (profile: string) => {
        await mkdir(profile, { recursive: true })
        await writeFile(join(profile, 'settings.json'), JSON.stringify({ version: 1, values }))
        seedProviders(profile, [first, second], [FIRST_NAME, SECOND_NAME])
      }
    })

    let app: ElectronApplication | undefined
    try {
      app = await launch({})
      await navigateToFixture(app, urlOf(both), 'both fixture')
      const shown = await readScore(app, '3')
      check(`the shield paints the first provider's Level 3 though the second rates the page 4 (${shown.level})`, shown.level === '3')
      check(`its label names the first provider as the judge and the second as the one that says Level 4 (${shown.label})`, shown.label.includes(`judged by ${FIRST_NAME}; ${SECOND_NAME} says L4`))
      check('the Web3 Score page names the first provider as the judge', shown.text.includes(`judged by ${FIRST_NAME} (${first.address})`))
      check(`the Web3 Score page lists every provider, the first marked, with the level each judged (${flat(shown.text)})`,
        shown.headings.includes('Every provider') && flat(shown.text).includes(`${FIRST_NAME} first Level 3 ${SECOND_NAME} Level 4`))
      const header = await readHeader(app, findChrome(app))
      check(`the site info header says in amber that one of the two says Level 4 (${header.glance})`, header.glance.includes('Website L3 · 1 of 2 says L4 · Delivery') && header.amber.join() === '1 of 2 says L4')
      check('both providers were asked for the page\'s bucket', first.asked.includes(`/score/website/${bucketOf(BOTH)}.json`) && second.asked.includes(`/score/website/${bucketOf(BOTH)}.json`))

      await navigateToFixture(app, urlOf(onlySecond), 'only second fixture')
      const fallen = await readScore(app, '4')
      check(`a page the first provider has no score for shows the second's Level 4 (${fallen.level})`, fallen.level === '4')
      check(`its label names the second provider alone (${fallen.label})`, fallen.label.includes(`judged by ${SECOND_NAME}`) && !fallen.label.includes(FIRST_NAME) && !fallen.label.includes(' says L'))
      check(`the Web3 Score page lists the first provider as not judging it (${flat(fallen.text)})`, flat(fallen.text).includes(`${FIRST_NAME} first not judged ${SECOND_NAME} Level 4`))
      const alone = await readHeader(app, findChrome(app))
      check(`the header names the one provider that judged it and shows no amber (${alone.glance})`, alone.glance.includes(`Website L4 (judged by ${SECOND_NAME})`) && alone.amber.length === 0)

      const leaked = [...first.asked, ...second.asked].filter((path) => [BOTH, ONLY_SECOND].some((id) => path.includes(id.slice(7))))
      check(`neither provider was asked for anything but its description and buckets (${[...first.asked, ...second.asked].join(', ')})`, leaked.length === 0 && [...first.asked, ...second.asked].every((path) => /^\/score\/(provider\.json|website\/[0-9a-f]{2}\.json)$/.test(path)))

      const scores = await openIntegrations(app, findChrome(app), '/type/web3-score')
      await scores.waitForSelector('.scores-header')
      const mixSwitch = scores.locator('.scores-header input')
      check('Scores leads with the switch "Mix several providers", on, and says what it does', await scores.locator('.scores-header-title').textContent() === 'Mix several providers' && await mixSwitch.isChecked() &&
        (await scores.locator('.scores-header-detail').textContent())?.startsWith('The first provider that answers sets the level you see.') === true)
      second.asked.length = 0
      await scores.locator('.scores-header .switch').click()
      check('pressing it turns mixing off and the words change to say only the first provider is asked', await waitFor(async () => !(await mixSwitch.isChecked()) &&
        (await scores.locator('.scores-header-detail').textContent())?.startsWith('Only the first provider is asked') === true))
      await visit(app, findChrome(app), urlOf(afterSwitch))
      const switched = await readScore(app, '2')
      check(`a page only the second provider rates then keeps its observed Level 2 (${switched.level})`, switched.level === '2')
      await delay(ABSENCE_SETTLE_MS)
      check(`the second provider was not asked about it (${second.asked.join(', ')})`, !second.asked.includes(`/score/website/${bucketOf(AFTER_SWITCH)}.json`))
      await closeElectronApp(app)
      app = undefined

      first.asked.length = 0
      second.asked.length = 0
      app = await launch({ 'web3.scoreMix': false })
      await navigateToFixture(app, urlOf(onlySecond), 'only second fixture')
      const unmixed = await readScore(app, '2')
      check(`with mixing off the same page keeps its observed Level 2 (${unmixed.level})`, unmixed.level === '2')
      check('the page says the first provider has no score for it', unmixed.text.includes(`${FIRST_NAME} has no score for this page`) && !unmixed.headings.includes('Every provider'))
      await delay(ABSENCE_SETTLE_MS)
      check(`the second provider was not asked anything (${second.asked.join(', ')})`, second.asked.length === 0)
      check('the first provider was asked for the page\'s bucket', first.asked.includes(`/score/website/${bucketOf(ONLY_SECOND)}.json`))
      await closeElectronApp(app)
      app = undefined

      first.down = true
      app = await launch({})
      await navigateToFixture(app, urlOf(both), 'both fixture')
      const unread = await readScore(app, '4')
      check(`a first provider that cannot be read leaves the second's Level 4 (${unread.level})`, unread.level === '4')
      check(`the label names the second provider (${unread.label})`, unread.label.includes(`judged by ${SECOND_NAME}`))
      check(`the Web3 Score page lists the first provider as not answering (${flat(unread.text)})`, flat(unread.text).includes(`${FIRST_NAME} first did not answer ${SECOND_NAME} Level 4`))
      expect([shown.level, fallen.level, unmixed.level, unread.level]).toEqual(['3', '4', '2', '4'])
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      for (const { server } of [first, second, both, onlySecond, afterSwitch]) await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
      rmSync(dir, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)
