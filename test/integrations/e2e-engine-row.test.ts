// The Chromium row of the name-resolution groups on orivon://settings/integrations/type/name-resolution: the browser's own engine is a row of
// every group, tagged "Built in engine", and "Every other name" is always listed. A resolver for a name the internet does not use lands above
// the engine row; one for a delegated top-level domain (`.com`) or for every other name lands below it, and moving it above asks first, in words
// that say the integration will answer those names instead of the internet's DNS. Cancel moves nothing; the confirmation moves it and the
// profile keeps that the person placed it there.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-engine-row.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { namesUnder, openIntegrations } from '../support/integrations-page-support.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'

const ENGINE = 'Chromium'
const ENS = "Orivon's ENS resolver"
const TEST_TIMEOUT_MS = DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 2 + 360_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Hook {
  readonly outcomes: Array<{ outcome: string, refusals?: ReadonlyArray<{ code: string, words: string }> }>
}

async function installOutcomes (app: ElectronApplication): Promise<Hook['outcomes']> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return [...hook.outcomes]
  })
}

/**
 * Installs the resolver offered at `site` the way a person adds it from a site. A namespace the launch map lacks asks for a restart, answered Later; a
 * name the internet answers (`.com`, `*`) asks none, since no restart opens it.
 */
async function install (app: ElectronApplication, site: string, count: number, asksRestart: boolean): Promise<void> {
  await app.evaluate((_, url) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
  }, `https://${site}/`)
  const asking = await waitQuestion(app, 90_000).catch(async (error: unknown) => { throw new Error(`no install question for ${site}: ${JSON.stringify(await installOutcomes(app))} (${String(error)})`) })
  await asking.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Add to browser')
  if (asksRestart) {
    const restart = await waitQuestion(app, 90_000)
    await restart.waitForSelector('.q:not(.arming)')
    await answerQuestion(app, 'Later')
  }
  expect(await waitFor(async () => (await installOutcomes(app)).length === count, 90_000)).toBe(true)
}

const group = (page: Page, heading: string): Locator => page.locator('section.group', { has: page.locator('h3.group-head', { hasText: heading }) })
const rowOf = (page: Page, heading: string, name: string): Locator => group(page, heading).locator('.irow', { hasText: name })

/** Nudges the row `name` of `heading` one place up or down from its grip, the keys a person without a mouse uses. */
async function nudge (page: Page, heading: string, name: string, key: 'Alt+ArrowUp' | 'Alt+ArrowDown'): Promise<void> {
  await rowOf(page, heading, name).locator('.drag-grip').focus()
  await page.keyboard.press(key)
}

const sheet = (page: Page): Locator => page.locator('.engine-sheet')
/** What the page says when main refused a change: the red notice above the list. */
const refusedWith = async (page: Page): Promise<string> => (await page.locator('.banner.error:not(.blocked)').textContent()) ?? ''

/** The `enginePlaced` mark of the installed resolver of `key` that the profile keeps: a row the person placed above the engine row stays there at the next start. */
const placedOf = (userData: string, key: string): boolean | undefined => readInstalledEntries(userData).find((entry) => entry.type === 'name-resolution' && entry.key === key)?.enginePlaced

it('[app:integration-engine-row] every group of name resolvers shows Chromium, the built-in engine, as a row with the tag Built in engine and no page of its own, and Every other name is always listed with its engine row kept on', async () => {
  await runPhase('engine-row-listed', async (check) => {
    const rig = await startRig({}, {})
    try {
      const app = await launchPhase(rig, { names: {} })
      await stubNativeDialogs(app)
      const chrome = findChrome(app)
      const page = await openIntegrations(app, chrome, '/type/name-resolution')

      check('the .eth names list Orivon\'s ENS resolver first, with a grip, and Chromium after it', await waitFor(async () => JSON.stringify(await namesUnder(page, 'Names ending .eth')) === JSON.stringify([ENS, ENGINE])))
      check('no row pins the ENS resolver: it has a grip and no pin', await rowOf(page, 'Names ending .eth', ENS).locator('.drag-grip').count() === 1 && await page.locator('.pin-mark').count() === 0)
      const engine = rowOf(page, 'Names ending .eth', ENGINE)
      check('the Chromium row is tagged Built in engine, and its name is not a link to a page', (await engine.locator('.row-origin').textContent()) === 'Built in engine' && await engine.locator('a.row-name').count() === 0)

      check('Every other name is listed with Chromium alone', await waitFor(async () => JSON.stringify(await namesUnder(page, 'Every other name')) === JSON.stringify([ENGINE])))
      const other = rowOf(page, 'Every other name', ENGINE).locator('.switch input')
      check('its Chromium switch is on and cannot be switched off while no integration row above it is on', await other.isChecked() && await other.isDisabled())
      expect(await noNativeDialogs(app)).toEqual([])
      await closeElectronApp(app, APP_CLOSE_RACE_MS)
    } finally {
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('[app:integration-engine-move-confirmation] a resolver for .com or for every other name lands below Chromium and moves above it only after a confirmation that says it will answer those names instead of the internet\'s DNS; one for a name the internet does not use lands above Chromium and moves freely', async () => {
  await runPhase('engine-row-confirmation', async (check) => {
    const com = await withDeclaredTree(fixturensResolverFiles({ title: 'Com names', namespaces: ['.com'] }))
    const star = await withDeclaredTree(fixturensResolverFiles({ title: 'Star names', namespaces: ['*'] }))
    const own = await withDeclaredTree(fixturensResolverFiles({ title: 'Own names' }))
    const rig = await startRig({ com, star, own }, {})
    try {
      const app = await launchPhase(rig, { names: { 'fixturens-com.eth': 'com', 'fixturens-star.eth': 'star', 'fixturens-own.eth': 'own' } })
      await stubNativeDialogs(app)
      const profile = profileOf(app)
      await install(app, 'fixturens-com.eth', 1, false)
      await install(app, 'fixturens-star.eth', 2, false)
      await install(app, 'fixturens-own.eth', 3, true)
      expect(await noNativeDialogs(app)).toEqual([])
      const chrome = findChrome(app)
      const page = await openIntegrations(app, chrome, '/type/name-resolution')

      check('a name the internet does not use lands above Chromium', await waitFor(async () => JSON.stringify(await namesUnder(page, 'Names ending .fixturens')) === JSON.stringify(['Own names', ENGINE])))
      check('.com lands below Chromium', await waitFor(async () => JSON.stringify(await namesUnder(page, 'Names ending .com')) === JSON.stringify([ENGINE, 'Com names'])))
      check('every other name lands below Chromium', await waitFor(async () => JSON.stringify(await namesUnder(page, 'Every other name')) === JSON.stringify([ENGINE, 'Star names'])))

      // Free where the internet does not answer the name: no sheet either way.
      await nudge(page, 'Names ending .fixturens', 'Own names', 'Alt+ArrowDown')
      check('the resolver of a name the internet does not use moves below Chromium with no question', await waitFor(async () => JSON.stringify(await namesUnder(page, 'Names ending .fixturens')) === JSON.stringify([ENGINE, 'Own names'])) && await sheet(page).count() === 0)
      await nudge(page, 'Names ending .fixturens', 'Own names', 'Alt+ArrowUp')
      check('and above it again with none', await waitFor(async () => JSON.stringify(await namesUnder(page, 'Names ending .fixturens')) === JSON.stringify(['Own names', ENGINE])) && await sheet(page).count() === 0)

      // .com: the sheet, Cancel, then the confirmation.
      await nudge(page, 'Names ending .com', 'Com names', 'Alt+ArrowUp')
      await sheet(page).waitFor({ state: 'visible' })
      check('the sheet names the resolver and says it will answer names ending .com instead of the internet\'s DNS', (await sheet(page).locator('.engine-sheet-words').textContent()) === 'Com names will answer names ending .com instead of the internet\'s DNS.')
      await sheet(page).getByRole('button', { name: 'Cancel' }).click()
      await sheet(page).waitFor({ state: 'detached' })
      check('Cancel moves nothing', JSON.stringify(await namesUnder(page, 'Names ending .com')) === JSON.stringify([ENGINE, 'Com names']) && placedOf(profile, '.com') === undefined)

      await nudge(page, 'Names ending .com', 'Com names', 'Alt+ArrowUp')
      await sheet(page).waitFor({ state: 'visible' })
      await sheet(page).getByRole('button', { name: 'Move above Chromium' }).click()
      check('the confirmation moves the resolver above Chromium', await waitFor(async () => JSON.stringify(await namesUnder(page, 'Names ending .com')) === JSON.stringify(['Com names', ENGINE])))
      check('and the profile keeps that the person placed it there', await waitFor(() => placedOf(profile, '.com') === true))

      // Every other name: the same words for every name, and Chromium may be switched off once something above it answers.
      await nudge(page, 'Every other name', 'Star names', 'Alt+ArrowUp')
      await sheet(page).waitFor({ state: 'visible' })
      check('for every other name the sheet says it will answer every name no other resolver covers', (await sheet(page).locator('.engine-sheet-words').textContent()) === 'Star names will answer every name no other resolver covers, instead of the internet\'s DNS.')
      await sheet(page).getByRole('button', { name: 'Move above Chromium' }).click()
      check('the resolver of every other name moves above Chromium', await waitFor(async () => JSON.stringify(await namesUnder(page, 'Every other name')) === JSON.stringify(['Star names', ENGINE])))
      const engineSwitch = rowOf(page, 'Every other name', ENGINE).locator('.switch input')
      check('Chromium of every other name can be switched off once a resolver above it is on', await waitFor(async () => await engineSwitch.isEnabled()))
      await rowOf(page, 'Every other name', ENGINE).locator('.switch').click()
      check('and it is then off', await waitFor(async () => await rowOf(page, 'Every other name', ENGINE).evaluate((row) => row.classList.contains('off'))))
      await rowOf(page, 'Every other name', 'Star names').locator('.switch').click()
      check(`the page says why the resolver above it stays on (${await refusedWith(page)})`, await waitFor(async () => (await refusedWith(page)).includes('Chromium answers every name no other resolver covers')))
      check('the resolver above it stays on: Chromium is off and nothing else would answer', await waitFor(async () => await rowOf(page, 'Every other name', 'Star names').locator('.switch input').isChecked()))
      expect(await noNativeDialogs(app)).toEqual([])
      await closeElectronApp(app, APP_CLOSE_RACE_MS)
    } finally {
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
