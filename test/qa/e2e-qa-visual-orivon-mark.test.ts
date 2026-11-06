// Visual QA of a page's <orivon-mark> elements: the marks the browser draws inside a Web3site's own page for a subject each of
// the providers' answers gives (the provider's restyled Web3 with its chip, Orivon's Web2.5 and Web2, the red "!", the gray
// Web?), and the browser's card a person's press opens under the address pill. In light and in dark, audited, compared with a
// machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { captureState, checkState, popupSized, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import { appManifest, grantApp, startAppServer } from '../app-behaviours/app-behaviour-support.js'
import { MARKS_FILE, bucketFile, bucketOf, listen } from '../web3/score-provider-support.js'
import { facesWhen } from '../web3/orivon-mark-support.js'

/** The address text of a fixture page: its port changes on every run. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }
/** The card names the placing page, whose port changes on every run. */
const CARD_ORIGIN: Rect = { x: 224, y: 140, width: 370, height: 60 }
const CARD = 'overlay=mark-card'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

const id = (hex: string): string => `sha256:${hex.repeat(32)}`
const L4 = id('a1')
const L3 = id('b2')
const L1 = id('c3')
const WARNED = id('d4')
const UNJUDGED = id('e5')

const row = (label: string, name: string, of: string, size = 'm'): string =>
  `<p><span class="label">${label}</span> <orivon-mark id="${name}" of="${of}" size="${size}"></orivon-mark></p>`

/** A page in the person's colours, with one row for each kind of answer. */
const PAGE = `<!doctype html><meta charset="utf-8"><title>Marks fixture</title>
<style>body{margin:0;padding:24px;font:15px sans-serif;background:#fff;color:#111}p{margin:14px 0}.label{display:inline-block;width:230px}
@media (prefers-color-scheme: dark){body{background:#1b1b1f;color:#eee}}</style>
<body><h1>Marked page</h1>
${row('Level 4, with a chip', 'web3', L4)}${row('Level 3', 'web25', L3)}${row('Level 1, small', 'web2', L1, 's')}
${row('A provider warns', 'warned', WARNED)}${row('Not judged by anyone', 'unjudged', UNJUDGED)}</body>`

async function press (page: Page, name: string): Promise<void> {
  const box = await page.locator(`#${name}`).boundingBox()
  if (box === null) throw new Error(`no box for #${name}`)
  await page.mouse.click(box.x + 14, box.y + box.height / 2)
}

for (const scheme of SCHEMES) {
  it(`a page's orivon-mark elements and the card a press opens are drawn by the browser (${scheme})`, async () => {
    const entries = new Map<string, string>([
      ['/score/provider.json', JSON.stringify({ standard: 'orivon-web3-score/1', name: 'Orion', bucketHexChars: 2 })],
      ['/score/marks.json', MARKS_FILE],
      [`/score/website/${bucketOf(L4)}.json`, bucketFile(L4, 4, undefined, { mark: 'audited' })],
      [`/score/website/${bucketOf(L3)}.json`, bucketFile(L3, 3)],
      [`/score/website/${bucketOf(L1)}.json`, bucketFile(L1, 1)],
      [`/score/website/${bucketOf(WARNED)}.json`, bucketFile(WARNED, 3, undefined, { warnings: [{ kind: 'phishing' }] })]
    ])
    const provider = await listen((req, res) => {
      const body = entries.get(req.url ?? '')
      if (body === undefined) res.writeHead(404).end()
      else res.writeHead(200, { 'content-type': 'application/json' }).end(body)
    })
    const site = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: PAGE } })
    const manifest = appManifest('orivon-mark-visual', { secrets: {}, trust: { score: true } })
    try {
      const { app, chrome } = await launchShell({
        scheme,
        env: { ORIVON_DEV_ORIGINS: '1', ORIVON_TEST_SCORE_MARKS_DELAY_MS: '0' },
        seedProfile: async (dir: string) => {
          await mkdir(dir, { recursive: true })
          await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.scoreProvider': `http://127.0.0.1:${String(provider.port)}/score` } }))
        }
      })
      try {
        await runPhase('visual states of a page that places marks', async (check) => {
          await grantApp(app, site.origin, manifest, [{ capability: 'trust.score', patterns: [] }])
          const view = await visit(app, chrome, `${site.origin}/`)
          const faces = await facesWhen(view, (found) => found.length === 5 && found.every((face) => face.drawn) && found.find((face) => face.id === 'web3')?.mark === 'Web3')
          check(`the five elements are drawn from the provider (${JSON.stringify(faces.map((face) => [face.id, face.mark, face.warned]))})`,
            faces.map((face) => face.mark).join() === 'Web3,Web2.5,Web2,Web2.5,Web?' && faces.find((face) => face.id === 'warned')?.warned === true)
          await chrome.mouse.move(1, 1)
          await state(check, app, `orivon-mark-page-${scheme}`, {
            expected: 'A page headed "Marked page" with five rows, each a plain label and the browser\'s mark to its right: "Level 4, with a chip" shows a violet Web3 mark and a smaller blue chip reading Audited; "Level 3" a yellow Web2.5 mark; "Level 1, small" a smaller orange Web2 mark; "A provider warns" a Web2.5 mark followed by a red "!"; "Not judged by anyone" a gray Web?. Every mark is whole, on one line with its label and the same height as its neighbours (the small one smaller), and none overlaps the label or is cut off.',
            action: 'Visited a Web3site holding the trust.score grant whose providers judge four subjects, warn about one and have judged none for the last.',
            ignore: [FIXTURE_ADDRESS]
          })

          await press(view, 'web3')
          check('a press opens the card sized to its content', await waitFor(async () => await popupSized(app, CARD), 10_000))
          await state(check, app, `orivon-mark-card-${scheme}`, {
            expected: 'A card under the address pill titled "Web3 mark": the violet Web3 mark with its blue Audited chip, a line "Orion judged this Level 4.", then Subject (the sha256 identifier as written) and Placed by (the page\'s origin), and two buttons at the foot, "Choose a score provider" and "How scores work". Nothing overflows or is cut off.',
            action: 'Pressed the Level 4 mark with the pointer.',
            ignore: [FIXTURE_ADDRESS, CARD_ORIGIN]
          })
          const card = app.windows().find((page) => page.url().includes(CARD))
          await card?.keyboard.press('Escape').catch(() => undefined)
          check('Escape closes the card', await waitFor(async () => !await popoverShown(app, CARD), 5_000))

          await press(view, 'warned')
          check('a press on the warned mark opens the card', await waitFor(async () => await popupSized(app, CARD), 10_000))
          await state(check, app, `orivon-mark-card-warned-${scheme}`, {
            expected: 'The same card for the warned subject: a Web2.5 mark with a red "!", the line "Orion judged this Level 3.", and under the Subject and Placed by lines a list with one item naming the warning, "Orion warns: phishing" or the same in the card\'s words. Nothing overflows or is cut off.',
            action: 'Pressed the mark a provider warns about.',
            ignore: [FIXTURE_ADDRESS, CARD_ORIGIN]
          })
          await app.windows().find((page) => page.url().includes(CARD))?.keyboard.press('Escape').catch(() => undefined)
        })
      } finally {
        await closeElectron(app)
      }
    } finally {
      await new Promise<void>((resolve) => { provider.server.close(() => { resolve() }) })
      await site.close()
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
