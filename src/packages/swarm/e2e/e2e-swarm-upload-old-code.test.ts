// The two older Swarm codes take no IPFS content id: a site that calls `upload(cid)` on SWARM_0_2 or SWARM_0_3 is told in words to hand the files over through SWARM_0_4 (the failure of a function that writes, `timeout`),
// text that is no content id is refused as invalid, no question is raised, and the stand-in node hears nothing. The keep group of SWARM_0_4 says in words that the node keeps no files.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/swarm/e2e/e2e-swarm-upload-old-code.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, questionGone, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { openSite, runCode, useAnswers, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer, StepOutcome } from '../../../../test/integrations/code-support.js'
import { startPageWorld } from '../../../../test/integrations/swarm-publish-support.js'
import type { World } from '../../../../test/integrations/swarm-publish-support.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const GRANTED = [
  { code: 'SWARM_0_2', groups: ['read', 'publish'] },
  { code: 'SWARM_0_3', groups: ['read', 'publish'] },
  { code: 'SWARM_0_4', groups: ['read', 'publish', 'keep'] }
]

let app: ElectronApplication
let chrome: Page
let world: World
let site: AppServer
let view: Page

beforeAll(async () => {
  world = await startPageWorld()
  const launched = await launchShell({ env: world.env })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)
  const opened = await openSite(app, chrome, 'swarm-old-code', GRANTED)
  site = opened.site
  view = opened.view
  // The Swarm package's page starts with the browser: a code it answers is asked again until it does.
  for (const { code, groups } of GRANTED) expect(await useAnswers(site, view, code, groups, 60_000), code).toBe(true)
}, 180_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await site?.close()
  await world.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const call = async (code: string, fn: string, args: unknown[]): Promise<StepOutcome> => (await runCode(site, view, code, [{ fn, args }], { words: true })).steps[0] as StepOutcome

it('[app:swarm-code-upload-old-code-says-where-to-go] answers upload(cid) of SWARM_0_2 and SWARM_0_3 in words that name SWARM_0_4, refuses text that is no content id, asks nothing and sends the node nothing', async () => {
  for (const code of ['SWARM_0_2', 'SWARM_0_3']) {
    const told = await call(code, 'upload', [CID])
    // The page answers `unavailable` of a function that writes, which the router tells the site as `timeout` as it does any write that fails, with the page's words.
    expect(told, code).toMatchObject({ ok: false, code: 'timeout', message: expect.stringMatching(/SWARM_0_4 uploadBegin, uploadChunk, upload/) })
    expect(await call(code, 'upload', ['not a content id']), code).toMatchObject({ ok: false, code: 'invalid' })
  }
  expect(await questionGone(app)).toBe(true)
  expect(world.node.seen.filter((each) => each.method === 'POST')).toEqual([])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('says in words that the node keeps no files: pin fails in those words, unpin finds nothing and pins is empty, and a reference that is no reference is refused', async () => {
  const reference = 'ab'.repeat(32)
  // A keep that fails reads `timeout` to the site, as the router tells any call that may have gone out, with the page's own words.
  expect(await call('SWARM_0_4', 'pin', [reference])).toMatchObject({ ok: false, code: 'timeout', message: expect.stringMatching(/keeps no files/) })
  expect(await call('SWARM_0_4', 'pin', ['not a reference'])).toMatchObject({ ok: false, code: 'invalid' })
  expect(await call('SWARM_0_4', 'unpin', [reference])).toEqual({ ok: true, value: false })
  expect(await call('SWARM_0_4', 'pins', [])).toEqual({ ok: true, value: [] })
  expect(world.node.seen.filter((each) => each.method === 'POST')).toEqual([])
}, QA_TEST_TIMEOUT_MS)
