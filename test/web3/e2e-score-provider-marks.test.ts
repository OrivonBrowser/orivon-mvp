// A Web3 Score provider that publishes `marks.json` draws its own verdicts: the graded mark in its restyle, and the mark its
// evaluation names as a chip beside it. The address bar's mark, the Web3 Score card and the site info show both and name the
// provider; a page it judged at a grade it has no restyle for, a page it did not judge and a page the evaluation names no mark
// for keep Orivon's own marks. What a provider draws never changes the level the shield shows. The provider is a plain static
// server, as a static build of web3-score-manager is (docs/architecture/web3-score-provider.md); the pages are loopback origins
// in developer mode, whose served DDOC tree gives them an identifier (src/main/dev/local-ddoc.ts).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-score-provider-marks.test.ts
import { afterAll, expect, it } from 'vitest'
import type { Server } from 'node:http'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, navigateToFixture, runPhase } from '../support/e2e-helpers.js'
import { MARKS_FILE, bucketFile, bucketOf, listen, namesNoPage, readBarMarks, readCardMarks, readInfoMarks, readScore, shippedSourceBuckets, startSite } from './score-provider-support.js'

const NAMED = 'sha256:' + '4d'.repeat(32)
const HALF_NAMED = 'sha256:' + '5e'.repeat(32)
const HALF = 'sha256:' + '6f'.repeat(32)
const UNSCORED = 'sha256:' + '7a'.repeat(32)
const PROVIDER_NAME = 'Marking provider'
/** What the provider's restyle of Web3 says: its own word for the grade, which is not the grade's. */
const RESTYLE_WORD = 'Proven'

const marksFile = ((): string => {
  const held = JSON.parse(MARKS_FILE) as { marks: Array<Record<string, unknown>> }
  return JSON.stringify({ ...held, marks: held.marks.map((entry) => (entry['restyles'] === 'web3' ? { ...entry, label: RESTYLE_WORD } : entry)) })
})()

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 10 + APP_CLOSE_RACE_MS + 90_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function startProvider (asked: string[]): Promise<{ server: Server, port: number }> {
  const files = new Map<string, string>([
    ['/score/provider.json', JSON.stringify({ standard: 'orivon-web3-score/1', name: PROVIDER_NAME, bucketHexChars: 2 })],
    ['/score/marks.json', marksFile],
    [`/score/website/${bucketOf(NAMED)}.json`, bucketFile(NAMED, 4, undefined, { mark: 'audited' })],
    [`/score/website/${bucketOf(HALF_NAMED)}.json`, bucketFile(HALF_NAMED, 3, undefined, { mark: 'audited' })],
    [`/score/website/${bucketOf(HALF)}.json`, bucketFile(HALF, 3)]
  ])
  return await listen((req, res) => {
    asked.push(req.url ?? '')
    const body = files.get(req.url ?? '')
    if (body === undefined) res.writeHead(404).end()
    else res.writeHead(200, { 'content-type': 'application/json' }).end(body)
  })
}

it('[app:provider-restyle-names-its-grade-freely] a provider\'s marks dress the verdicts it gave, in its own word for the grade, beside Orivon\'s own where it gave none, and are named wherever they show', async () => {
  await runPhase('score-provider-marks', async (check) => {
    const asked: string[] = []
    const provider = await startProvider(asked)
    const named = await startSite('named fixture', NAMED)
    const halfNamed = await startSite('half named fixture', HALF_NAMED)
    const half = await startSite('half fixture', HALF)
    const unscored = await startSite('unscored fixture', UNSCORED)
    const address = `http://127.0.0.1:${String(provider.port)}/score`
    let app: ElectronApplication | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        env: { ORIVON_DEV_ORIGINS: '1', ORIVON_TEST_SCORE_MARKS_DELAY_MS: '0' },
        seedProfile: async (dir: string) => {
          await mkdir(dir, { recursive: true })
          await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.scoreProvider': address } }))
        }
      })

      await navigateToFixture(app, `http://127.0.0.1:${String(named.port)}/`, 'named fixture')
      const judged = await readScore(app, '4')
      const bar = await readBarMarks(app, true)
      check(`the shield stays at the judged Level 4 and wears the provider's word for it (${judged.level}/${judged.mark})`, judged.level === '4' && judged.mark === RESTYLE_WORD)
      check(`the address bar's mark wears the provider's restyle, in the provider's own word for the grade (${JSON.stringify(bar.graded)})`,
        bar.graded.look === 'web3' && bar.graded.tone === '#7c3aed' && bar.graded.inkLight === '#4c1d95' && bar.graded.inkDark === '#ddd6fe' && bar.graded.text === RESTYLE_WORD && bar.graded.iconDrawn)
      check(`the mark's tooltip and accessible name are the shield's words, which name the provider (${bar.graded.title})`,
        bar.graded.title.includes(`judged by ${PROVIDER_NAME}`) && bar.graded.name === bar.graded.title)
      check(`the mark the evaluation names sits beside it as a chip (${JSON.stringify(bar.added)})`,
        bar.added.shown && bar.added.look === 'audited' && bar.added.text === 'Audited' && bar.added.tone === '#0369a1' && bar.added.name === `Audited, a mark from ${PROVIDER_NAME}: A third party read the code.`)
      check(`the shield's label keeps the browser's own grade word, names the provider with the word it gave the grade, and the mark it added (${judged.label})`,
        judged.label.startsWith('Website level 4 (Web3)') && judged.label.includes(`judged by ${PROVIDER_NAME} (its mark: ${RESTYLE_WORD}), marked Audited`))

      const card = await readCardMarks(app)
      check(`the card marks Level 4 as this site, with the provider's restyle on its row (${JSON.stringify(card)})`,
        card.row === 'Level 4' && card.graded?.look === 'web3' && card.graded.tone === '#7c3aed' && card.graded.text === RESTYLE_WORD && card.graded.title.startsWith(`${RESTYLE_WORD} (Web3), a mark from ${PROVIDER_NAME}`) && card.graded.name === card.graded.title && card.closed)
      check(`and the chip beside it, named after the provider (${JSON.stringify(card.added)})`, card.added?.shown === true && card.added.text === 'Audited' && card.added.name.includes(PROVIDER_NAME))

      const info = await readInfoMarks(app)
      check(`the site info shows the same two marks (${JSON.stringify(info)})`, info.length === 2 && info[0]?.look === 'web3' && info[0].text === RESTYLE_WORD && info[0].title.startsWith(`${RESTYLE_WORD} (Web3), a mark from ${PROVIDER_NAME}`) && info[0].name === info[0].title && info[1]?.look === 'audited' && info[1].shown)

      await navigateToFixture(app, `http://127.0.0.1:${String(halfNamed.port)}/`, 'half named fixture')
      const halfJudged = await readScore(app, '3')
      const halfBar = await readBarMarks(app, true)
      check(`a Level 3 page, for which the provider has no restyle, keeps Orivon's Web2.5 and gets the chip beside it (${JSON.stringify(halfBar)})`,
        halfJudged.mark === 'Web2.5' && halfBar.graded.look === null && halfBar.graded.text === 'Web2.5' && halfBar.graded.tone === '' && halfBar.added.shown && halfBar.added.text === 'Audited')

      await navigateToFixture(app, `http://127.0.0.1:${String(half.port)}/`, 'half fixture')
      const halfPlain = await readScore(app, '3')
      const plainBar = await readBarMarks(app)
      check(`a Level 3 page whose evaluation names no mark wears Orivon's own and no chip (${JSON.stringify(plainBar)})`,
        halfPlain.mark === 'Web2.5' && plainBar.graded.look === null && !plainBar.added.shown && plainBar.added.text === '')

      await navigateToFixture(app, `http://127.0.0.1:${String(unscored.port)}/`, 'unscored fixture')
      const unjudged = await readScore(app, '2')
      const unjudgedBar = await readBarMarks(app)
      check(`a page the provider did not judge keeps Orivon's gray "Web?" and no chip (${unjudged.mark}; ${JSON.stringify(unjudgedBar)})`,
        unjudged.mark === 'Web?' && unjudgedBar.graded.look === null && !unjudgedBar.added.shown)
      const unjudgedInfo = await readInfoMarks(app)
      check(`and the site info draws none of the provider's marks (${unjudgedInfo.length})`, unjudgedInfo.length === 0)

      const marksAsks = asked.filter((url) => url === '/score/marks.json')
      const sourceBuckets = await shippedSourceBuckets()
      check(`the provider was asked once for its marks, and for nothing that names a page (${asked.join(', ')})`,
        marksAsks.length === 1 && asked.every((url) => namesNoPage(url, sourceBuckets, ['/score/marks.json'])))
      expect([judged.level, halfJudged.level, halfPlain.level, unjudged.level]).toEqual(['4', '3', '3', '2'])
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      for (const { server } of [provider, named, halfNamed, half, unscored]) await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    }
  })
}, TEST_TIMEOUT_MS)
