// Warnings and Security from several Web3 Score providers. A warning from any provider shows, named by the provider that gave it:
// a red line under the glance of the site info header, a Warnings list on the Web3 Score page, the shield's tooltip, a red "!" on
// the Web3 mark, and a red line among the facts of the question a site asks with `orivon.use`. A warning never changes the level
// the shield shows, whichever provider gives it. The Security level is the lowest any provider gave, named. The providers are two installed
// integrations of the registry, served over TLS from loopback (Chromium is told to trust their key); the pages are loopback origins in developer mode, whose served DDOC
// tree gives them an identifier (src/main/dev/local-ddoc.ts). The profile seed names no provider, so the official one is off.
// The first provider also draws its verdicts in its own marks: whatever it draws, the warning sign stays Orivon's red "!".
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-score-warnings.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, navigateToFixture, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, readQuestion, waitQuestion } from '../support/question-support.js'
import { visit } from '../support/qa-helpers.js'
import { selfSigned } from '../support/self-signed.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { MARKS_FILE, readBarMarks, readScore, startSite } from '../web3/score-provider-support.js'
import { seedProviders, startProvider } from './score-providers-support.js'
import type { PageScore } from './score-providers-support.js'
import { askUseTracked, closeSiteInfo, openSiteInfo, registerBareSite, startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'

const WARNED = 'sha256:' + '8b'.repeat(32)
const LATER = 'sha256:' + '9c'.repeat(32)
const CLEAN = 'sha256:' + 'ad'.repeat(32)
const ASKING = 'sha256:' + 'be'.repeat(32)
const ASKING_CLEAN = 'sha256:' + 'cf'.repeat(32)
const MARKED = 'sha256:' + 'd0'.repeat(32)
const FIRST_NAME = 'First provider'
const SECOND_NAME = 'Second provider'
const LAUNCHES = 1
const TEST_TIMEOUT_MS = LAUNCHES * (ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS + 90_000)

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The key popover's header: the glance, and the red line under it with the colour it is drawn in. The popover is closed again. */
async function readHeader (app: ElectronApplication, chrome: Page): Promise<{ glance: string, warning: string[], red: boolean }> {
  const popup = await openSiteInfo(app, chrome)
  await waitFor(async () => (await popup.locator('#main-page .connection-glance').textContent())?.startsWith('Web3 Score · Website') === true)
  const read = await popup.evaluate(() => {
    const lines = Array.from(document.querySelectorAll<HTMLElement>('#main-page .connection-warning'))
    const [red, green, blue] = (lines[0] === undefined ? '' : getComputedStyle(lines[0]).color).match(/\d+/g)?.map(Number) ?? [0, 0, 0]
    return {
      glance: document.querySelector('#main-page .connection-glance')?.textContent ?? '',
      warning: lines.map((el) => el.textContent ?? ''),
      red: (red ?? 0) > (green ?? 0) + 60 && (red ?? 0) > (blue ?? 0) + 60
    }
  })
  await closeSiteInfo(app, popup)
  // Past the popover's reopen debounce, so the next click reads as a fresh open.
  await chrome.waitForTimeout(400)
  return read
}

/** The Web3 mark at the right of the address pill: whether it carries the warning sign, and what that sign is drawn as. */
async function readMark (chrome: Page): Promise<{ warned: boolean, text: string, sign: string, signColour: string }> {
  return await chrome.evaluate(() => {
    const mark = document.querySelector<HTMLElement>('#web3-mark')
    if (mark === null) return { warned: false, text: '', sign: '', signColour: '' }
    const after = getComputedStyle(mark, '::after')
    return { warned: mark.hasAttribute('data-warned'), text: mark.textContent ?? '', sign: after.content, signColour: after.backgroundColor }
  })
}

/** The text of the Web3 Score page with its runs of white space made single spaces, so a row reads on one line. */
const flat = (text: string): string => text.replace(/\s+/g, ' ')

/** A registered Web3site whose served DDOC tree gives it `hash`; it asks for a code and the question that follows is read and put away. */
async function askedAbout (app: ElectronApplication, servers: AppServer[], id: string, hash: string): Promise<{ facts: string[], badge: string, redFact: boolean, warnedFacts: number }> {
  const tree = JSON.stringify({ bundleHash: hash, leaves: { '/index.html': 'sha256:' + 'c'.repeat(64) } })
  const site = await startAppServer({ '/.well-known/orivon-ddoc.json': { type: 'application/json', body: tree } })
  servers.push(site)
  await registerBareSite(app, site.origin, id)
  const view = await visit(app, findChrome(app), `${site.origin}/`)
  const asked = askUseTracked(site, view, ['WEB3_SCORE_0_1'])
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')
  const said = await readQuestion(panel)
  const red = await panel.evaluate(() => {
    const lines = Array.from(document.querySelectorAll<HTMLElement>('.q .q-fact-warning'))
    const [r, g, b] = (lines[0] === undefined ? '' : getComputedStyle(lines[0]).color).match(/\d+/g)?.map(Number) ?? [0, 0, 0]
    return { count: lines.length, red: (r ?? 0) > (g ?? 0) + 60 && (r ?? 0) > (b ?? 0) + 60 }
  })
  await answerQuestion(app, 'Not now')
  await asked.outcome
  return { facts: said.facts, badge: said.badge, redFact: red.red, warnedFacts: red.count }
}

it('shows each provider\'s warning, named, beside a level it does not change, and the lowest Security level', async () => {
  await runPhase('score-warnings', async (check) => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-score-warnings-'))
    const tls = selfSigned(dir, ['127.0.0.1'])
    const first = await startProvider(tls, FIRST_NAME, {
      [WARNED]: { level: 4, warnings: [{ kind: 'phishing', note: 'Copies a wallet login page.' }], security: { level: 4 } },
      [LATER]: 4,
      [CLEAN]: { level: 4, security: { level: 4 } },
      [ASKING]: 4,
      [ASKING_CLEAN]: 4,
      [MARKED]: { level: 4, mark: 'audited', warnings: [{ kind: 'phishing' }] }
    } satisfies Record<string, number | PageScore>, { 'marks.json': MARKS_FILE })
    const second = await startProvider(tls, SECOND_NAME, {
      [WARNED]: { level: 4, warnings: [{ kind: 'drainer' }], security: { level: 2, note: 'Unaudited admin key.' } },
      [LATER]: { level: 4, warnings: [{ kind: 'malware' }] },
      [CLEAN]: { level: 4, security: { level: 4 } },
      [ASKING]: { level: 4, warnings: [{ kind: 'drainer' }] },
      [ASKING_CLEAN]: 4
    } satisfies Record<string, number | PageScore>)
    const marked = await startSite('marked fixture', MARKED)
    const warned = await startSite('warned fixture', WARNED)
    const later = await startSite('later fixture', LATER)
    const clean = await startSite('clean fixture', CLEAN)
    const servers: AppServer[] = []
    const urlOf = (site: { port: number }): string => `http://127.0.0.1:${String(site.port)}/`

    let app: ElectronApplication | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [`--ignore-certificate-errors-spki-list=${tls.spki}`],
        env: { ORIVON_DEV_ORIGINS: '1', ORIVON_TEST_SCORE_MARKS_DELAY_MS: '0' },
        seedProfile: async (profile: string) => {
          await mkdir(profile, { recursive: true })
          await writeFile(join(profile, 'settings.json'), JSON.stringify({ version: 1, values: {} }))
          seedProviders(profile, [first, second], [FIRST_NAME, SECOND_NAME])
        }
      })

      await navigateToFixture(app, urlOf(warned), 'warned fixture')
      const shown = await readScore(app, '4')
      check(`two warnings from two providers leave the shield at the first provider's Level 4 (${shown.level})`, shown.level === '4')
      check(`the label names each warning with its provider, after the judge (${shown.label})`,
        shown.label.includes(`judged by ${FIRST_NAME} (developer mode) · Warning: phishing (${FIRST_NAME}), wallet drainer (${SECOND_NAME})`))
      check(`the Web3 Score page lists the warnings, each named, with the note a provider gave (${flat(shown.text)})`,
        shown.headings.includes('Warnings') && flat(shown.text).includes(`Warning from ${FIRST_NAME}: phishing Copies a wallet login page. Warning from ${SECOND_NAME}: wallet drainer`))
      check(`the page names the lowest Security level and who gave it, with its note (${flat(shown.text)})`,
        flat(shown.text).includes(`Security: Level 2 (lowest, from ${SECOND_NAME}) Unaudited admin key.`))
      const mark = await readMark(findChrome(app))
      check(`the Web3 mark carries a red "!" and still reads Web3 (${JSON.stringify(mark)})`, mark.warned && mark.text === 'Web3' && mark.sign === '"!"' && mark.signColour === 'rgb(220, 38, 38)')
      const header = await readHeader(app, findChrome(app))
      check(`the site info header has a red line naming the first warning and counting the other (${JSON.stringify(header)})`,
        header.warning.join() === `Warning from ${FIRST_NAME}: phishing (+1 more)` && header.red)
      check(`the glance keeps saying the level the first provider judged, and that the other agrees (${header.glance})`, header.glance.includes(`Website L4 · ${FIRST_NAME} (+1 agrees)`))

      await navigateToFixture(app, urlOf(later), 'later fixture')
      const lateOnly = await readScore(app, '4')
      check(`a warning only the second provider gives still shows, named, though the first provider's level is shown (${lateOnly.label})`,
        lateOnly.label.includes(`judged by ${FIRST_NAME} (developer mode) · Warning: malware (${SECOND_NAME})`) && flat(lateOnly.text).includes(`Warning from ${SECOND_NAME}: malware`))
      const laterHeader = await readHeader(app, findChrome(app))
      check(`its header line names the second provider (${laterHeader.warning.join()})`, laterHeader.warning.join() === `Warning from ${SECOND_NAME}: malware`)
      check(`no Security level is named when no provider gives one (${flat(lateOnly.text)})`, !flat(lateOnly.text).includes('Security:'))

      await navigateToFixture(app, urlOf(clean), 'clean fixture')
      const calm = await readScore(app, '4')
      const calmMark = await readMark(findChrome(app))
      const calmHeader = await readHeader(app, findChrome(app))
      check(`a page no provider warns about shows no warning anywhere (${calm.label}; ${JSON.stringify(calmMark)}; ${calmHeader.warning.join()})`,
        !calm.label.includes('Warning') && !calm.headings.includes('Warnings') && !flat(calm.text).includes('Warning from') && !calmMark.warned && calmHeader.warning.length === 0)
      check(`Security is the lowest of those given, and says so (${flat(calm.text)})`, flat(calm.text).includes(`Security: Level 4 (lowest, from ${FIRST_NAME})`))

      await navigateToFixture(app, urlOf(marked), 'marked fixture')
      const drawn = await readScore(app, '4')
      const drawnBar = await readBarMarks(app, true)
      const drawnMark = await readMark(findChrome(app))
      check(`a warned page whose provider draws it in its own marks keeps Orivon's red "!" and the Web3 word (${JSON.stringify(drawnMark)}; ${JSON.stringify(drawnBar)})`,
        drawnMark.warned && drawnMark.sign === '"!"' && drawnMark.signColour === 'rgb(220, 38, 38)' && drawnBar.graded.look === 'web3' && drawnBar.added.look === 'audited')
      check(`the shield's label still names the warning with the provider that gave it (${drawn.label})`,
        drawn.label.includes(`judged by ${FIRST_NAME}`) && drawn.label.includes(`Warning: phishing (${FIRST_NAME})`))

      const warnedQuestion = await askedAbout(app, servers, 'warnings-warned', ASKING)
      check(`the question a warned site asks leads its facts with a red line naming the provider and the kind (${JSON.stringify(warnedQuestion)})`,
        warnedQuestion.facts[0] === `Warning from ${SECOND_NAME}: wallet drainer` && warnedQuestion.warnedFacts === 1 && warnedQuestion.redFact)
      check(`the asker's score beside its origin is still the first provider's Level 4 (${warnedQuestion.badge})`, warnedQuestion.badge === `L4 · ${FIRST_NAME}`)
      const calmQuestion = await askedAbout(app, servers, 'warnings-clean', ASKING_CLEAN)
      check(`the question of a site no provider warns about has no such line (${JSON.stringify(calmQuestion)})`,
        calmQuestion.warnedFacts === 0 && !calmQuestion.facts.some((fact) => fact.startsWith('Warning from')) && calmQuestion.badge === `L4 · ${FIRST_NAME}`)
      expect([shown.level, lateOnly.level, calm.level]).toEqual(['4', '4', '4'])
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      for (const { server } of [first, second, marked, warned, later, clean]) await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
      await Promise.all(servers.map(async (server) => { await server.close() }))
      rmSync(dir, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)
