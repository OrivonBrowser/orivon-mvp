// The Claude Code package in the real shell: the browser carries it and no start adds it, since it runs a program as the person. Its page says whose terms apply, Add asks the install question naming the
// program, and the row it adds answers the model code. The record of model calls an earlier version left in the profile is gone at the first start, with nothing added. HOME is an empty folder and the
// search path is the system's own, so the person's own Claude Code is never found and never run.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-package-offered.test.ts
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { CLAUDE_CODE_APP_ID, CLAUDE_CODE_DECLARATION_ID, CLAUDE_CODE_ORIGIN } from '../../src/packages/claude-code/integration/declaration.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 20 + APP_CLOSE_RACE_MS * 2 + 240_000
const ROW_ID = `${CLAUDE_CODE_ORIGIN}#${CLAUDE_CODE_DECLARATION_ID}`

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('[app:integration-package-offered] a package that runs a program is shown and not added, says whose terms apply, and Add asks the question that names the program before its row answers the model code', async () => {
  await runPhase('package-offered', async (check) => {
    const home = mkdtempSync(join(tmpdir(), 'orivon-offered-home-'))
    const rig = await startRig({}, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, {
        names: {},
        env: { HOME: home, PATH: '/usr/bin:/bin' },
        seed: async (dir: string) => { writeFileSync(join(dir, 'model-calls.json'), '{"version":1,"entries":[{"site":"https://site.example"}]}') }
      })
      const running = app
      await stubNativeDialogs(running)
      const userData = profileOf(running)
      check('the record of model calls an earlier version kept is gone, with nothing added', !existsSync(join(userData, 'model-calls.json')))
      const rows = (): readonly string[] => readInstalledEntries(userData).map((row) => row.id)
      check(`no start adds the package (${rows().join(', ')})`, !rows().includes(ROW_ID))

      const page = await openIntegrations(running, findChrome(running), `/package/${CLAUDE_CODE_APP_ID}`)
      await page.waitForSelector('.pwo-pkg .pwo-card')
      const info = async (): Promise<string> => await page.locator('.pwo-pkg').innerText()
      check('its page says whose terms apply', await waitFor(async () => (await info()).includes('The responsibility for how you use your plan is yours.')))
      check('and that it is to add', (await info()).includes('runs a program on this computer, so Orivon never adds it by itself'))
      await page.locator('.pwo-irow button', { hasText: /^Add$/ }).click()

      const question = await waitQuestion(running, 90_000)
      await question.waitForSelector('.q:not(.arming)')
      const asked = await question.locator('.q').innerText()
      check(`the question names the program and the file (${asked})`, asked.includes('Run Claude Code, a program on this computer') && asked.includes('a file named claude'))
      check('nothing is added while the question is open', !rows().includes(ROW_ID))
      await answerQuestion(running, 'Add to browser')

      check('the row is added', await waitFor(() => rows().includes(ROW_ID), 90_000))
      const row = readInstalledEntries(userData).find((each) => each.id === ROW_ID)
      check(`it answers the model code (${JSON.stringify(row)})`, row?.key === 'LLM_0_1' && row.state === 'on')
      check('no native message box was opened', (await noNativeDialogs(running)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
      rmSync(home, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)
