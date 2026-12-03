// Adding integrations from a private window. Every way in is closed with the same words: the Add from a site... command and the
// install the browser runs for a site answer that integrations are added in a normal window, and the site info popover lists
// what a site brings but offers no Add to browser, and answers the same words when a document presses it anyway. Nothing is
// asked, read from the site, or written. The process is launched as the command launches a private window (`--orivon-private`).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-private-window-integrations.test.ts
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import type { InstallFromReply } from '../../src/main/integrations/install-entry-points.js'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { noNativeDialogs, questionGone, stubNativeDialogs } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { closeSiteInfo, NAMED_HOST_RULES, openSiteInfo, registerBareSite, startAppServer, underName } from './use-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const PRIVATE_WORDS = 'Integrations cannot be added in a private window. Add them in a normal window.'

interface Hook {
  readonly outcomes: Array<{ outcome: string, refusals?: ReadonlyArray<{ code: string, words: string }> }>
  readonly replies: InstallFromReply[]
}

async function hookState (app: ElectronApplication): Promise<Hook> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return { outcomes: [...hook.outcomes], replies: [...hook.replies] } as Hook
  })
}

async function call (app: ElectronApplication, method: 'install' | 'installFrom', argument: string): Promise<void> {
  await app.evaluate((_, [name, value]) => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall: Record<string, (value: string) => void> }).__orivonDevIntegrationInstall
    hook[name as string]!(value as string)
  }, [method, argument] as const)
}

it('[app:integration-install-asks-once] refuses every way to add an integration in a private window with the private words, and asks and writes nothing', async () => {
  await runPhase('private-window-integrations', async (check) => {
    const served = await startAppServer()
    const { app, chrome } = await launchShell({ args: ['--orivon-private', NAMED_HOST_RULES] })
    try {
      await stubNativeDialogs(app)
      const userData = await app.evaluate(({ app: electron }) => electron.getPath('userData'))

      // The command behind Add from a site... and the install the browser runs for a site.
      await call(app, 'installFrom', 'scoresite.eth')
      await call(app, 'install', 'https://scoresite.eth/')
      check('both answered', await waitFor(async () => { const state = await hookState(app); return state.replies.length === 1 && state.outcomes.length === 1 }, 30_000))
      const state = await hookState(app)
      check(`Add from a site... is refused with the private words (${JSON.stringify(state.replies[0])})`, JSON.stringify(state.replies[0]) === JSON.stringify({ ok: false, reason: 'private-session', detail: PRIVATE_WORDS }))
      check(`an install is refused with the private-window refusal (${JSON.stringify(state.outcomes[0])})`, state.outcomes[0]?.outcome === 'refused' && state.outcomes[0].refusals?.[0]?.code === 'private-window' && state.outcomes[0].refusals[0].words === PRIVATE_WORDS)
      check('no question was asked', await questionGone(app))

      // The popover lists what the site brings, and cannot add it.
      const site = underName(served)
      await registerBareSite(app, site.origin, 'private-brings', [{ type: 'web3-score', id: 'score', name: 'Atlas score', address: 'atlas.eth' }])
      await visit(app, chrome, `${site.origin}/`)
      const popup = await openSiteInfo(app, chrome)
      check('the main page says what the site brings', await popup.locator('#uses-summary').textContent() === 'Brings 1 integration of its own')
      await popup.click('#uses-summary')
      await popup.waitForSelector('#brings-list')
      const row = popup.locator('#brings-list .brings-row')
      check('the integration is listed with its type in words', await row.count() === 1 && await row.locator('.brings-name').textContent() === 'Atlas score' && await row.locator('.brings-type').textContent() === ' · Web3 Score')
      check('it has no Add to browser button and says why', await row.locator('.brings-add').count() === 0 && await row.locator('.brings-private').textContent() === 'Not available in a private window')

      // A document that presses it anyway is answered with the same words.
      const pressed = await popup.evaluate(async () => await (window as unknown as { orivonSiteInfo: { addIntegration: (id: string) => Promise<{ outcome: string, words?: string } | null> } }).orivonSiteInfo.addIntegration('score'))
      check(`pressing it anyway is refused with the private words (${JSON.stringify(pressed)})`, pressed?.outcome === 'refused' && pressed.words === PRIVATE_WORDS)
      check('and nothing was asked', await questionGone(app))
      await closeSiteInfo(app, popup)

      check('nothing was written to the private session\'s registry', !existsSync(join(userData, 'integrations', 'installed.json')) && !existsSync(join(userData, 'integrations', 'bundles')))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      await closeElectron(app)
      await served.close()
    }
  })
}, QA_TEST_TIMEOUT_MS * 2)
