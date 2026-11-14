// What the specs about a name resolver installed while the browser runs share: installing and removing the fixture resolver through the
// install test hook, and the words of the sheet over a tab.
import type { ElectronApplication } from 'playwright'
import { expect } from 'vitest'
import { answerQuestion, questionGone, readQuestion, waitQuestion } from '../support/question-support.js'
import { ABSENCE_SETTLE_MS, delay, popoverShown, waitFor } from '../support/smoke-helpers.mjs'

export const SITE = 'fixturens-resolver.eth'
export const ORIGIN = `https://${SITE}`
export const NAME = 'site.fixturens'

interface Hook {
  readonly outcomes: Array<{ outcome: string }>
  readonly removals: Array<{ ok: boolean, reason?: string }>
}

async function hookState (app: ElectronApplication): Promise<Hook> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return { outcomes: [...hook.outcomes], removals: [...hook.removals] } as Hook
  })
}

/**
 * Installs the fixture resolver from its site and adds it at the one question the install asks. Returns how the install came out. The
 * outcome is recorded only after every question of the install was answered, so a question about a restart would hold it back; the panel
 * is read once the outcome is in, after a settle, and must be empty.
 */
export async function installResolver (app: ElectronApplication): Promise<string> {
  await app.evaluate((_, url) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
  }, `${ORIGIN}/`)
  const asking = await waitQuestion(app, 90_000)
  await asking.waitForSelector('.q:not(.arming)')
  const asked = await readQuestion(asking)
  expect(`${asked.title} ${asked.message} ${asked.detail}`, 'the one question is the install\'s own').not.toMatch(/restart/i)
  await answerQuestion(app, 'Add to browser')
  let outcome = ''
  const done = await waitFor(async () => {
    const outcomes = (await hookState(app)).outcomes
    if (outcomes.length === 0) return false
    outcome = outcomes[0]!.outcome
    return true
  }, 90_000)
  if (!done) return 'no outcome'
  await delay(ABSENCE_SETTLE_MS)
  expect(await questionGone(app), 'no question follows the install').toBe(true)
  return outcome
}

/** Removes the fixture resolver. */
export async function removeResolver (app: ElectronApplication, expectedRemovals: number): Promise<void> {
  await app.evaluate((_, id) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { remove: (id: string) => void } }).__orivonDevIntegrationInstall.remove(id as string)
  }, `${ORIGIN}#fixturens`)
  expect(await waitFor(async () => (await hookState(app)).removals.length === expectedRemovals, 30_000)).toBe(true)
  expect((await hookState(app)).removals[expectedRemovals - 1]?.ok).toBe(true)
}

/** The words on the sheet over the tab, or empty while there is none. */
export async function sheetWords (app: ElectronApplication): Promise<string> {
  const overlay = app.windows().find((w) => w.url().includes('overlay=load-error') && !w.isClosed())
  return (await overlay?.locator('.load-error').innerText().catch(() => '')) ?? ''
}

/** Whether the sheet over the tab shows the words of a failed load, and once it does, what it says. */
export async function sheetOnceShown (app: ElectronApplication, timeoutMs = 60_000, until: (text: string) => boolean = () => true): Promise<string> {
  let text = ''
  expect(await waitFor(async () => {
    if (!(await popoverShown(app, 'overlay=load-error'))) return false
    text = await sheetWords(app)
    return text !== '' && until(text)
  }, timeoutMs), `the sheet over the tab never said what was wanted (last read: ${text})`).toBe(true)
  return text
}
