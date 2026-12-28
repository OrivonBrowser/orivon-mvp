// What the specs of the floors of an AI agent share: the fixture agent that acts through its host, the card the browser draws for its plan, and a
// step that must be answered with no question at all.
import type { ElectronApplication, Page } from 'playwright'
import type { IntegrationHostSeam } from '../../src/main/dev/dev-integration-install.js'
import { delay } from '../support/smoke-helpers.mjs'
import { readQuestion, waitQuestion } from '../support/question-support.js'

/** The longest a step that must not ask anything is waited for. */
export const NO_QUESTION_MS = 20_000

export interface ActReport {
  readonly members: string[]
  readonly plan: string | null
  readonly calls: Array<{ ok: true, value: unknown } | { ok: false, code: string }>
  /** With `readMode`: the members of `agent` (null where the page has none), and the mode the page read at the start, when it called `mode` with an argument that would set one, again after that, and after its plan. */
  readonly agentMembers?: string[] | null
  readonly modeAtStart?: string
  readonly modeWithArgument?: string
  readonly modeAfterArgument?: string
  readonly modeAfterPlan?: string
}
export interface Job {
  readonly plan?: ReadonlyArray<{ code: string, fn: string, why: string }>
  readonly calls?: ReadonlyArray<{ code: string, fn: string, args?: readonly unknown[] }>
  /** Reads `agent.mode()` as the report above says. */
  readonly readMode?: boolean
}

/** A call of the integration hosting seam of the test build, which exists only in a build made with the developer grant. */
export async function hosting<T> (app: ElectronApplication, method: keyof IntegrationHostSeam, ...args: unknown[]): Promise<T> {
  return await app.evaluate(async (_electron, [name, params]) => {
    const found = (globalThis as unknown as { __orivonDevIntegrationHosting?: Record<string, (...rest: unknown[]) => unknown> }).__orivonDevIntegrationHosting
    if (found === undefined) throw new Error('the integration hosting seam is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    return await found[name as string]!(...(params as unknown[]))
  }, [method, args] as const) as T
}

/** The agent's page acts: declares the plan when it has one and makes each call, reporting how each ended. It returns when all have, which is after the person has answered. */
export const actAs = async (app: ElectronApplication, principal: string, job: Job): Promise<ActReport> => await hosting<ActReport>(app, 'call', principal, 'act', job)

/** The agent's reason on the sheet, and the caption over it. */
export async function agentBox (sheet: Page): Promise<{ caption: string, words: string }> {
  return await sheet.evaluate(() => ({
    caption: (document.querySelector('.cs-agent .cs-payload-caption, .cs-agent > :first-child')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
    words: (document.querySelector('.cs-agent-words')?.textContent ?? '').replace(/\s+/g, ' ').trim()
  }))
}

/** Waits for the plan card and says what it showed; the caller presses. */
export async function planCard (app: ElectronApplication): Promise<{ page: Page, title: string, detail: string, buttons: string[], message: string, facts: string[] }> {
  const page = await waitQuestion(app)
  await page.waitForSelector('.q:not(.arming)')
  const said = await readQuestion(page)
  return { page, title: said.title, detail: said.detail, buttons: said.buttons, message: said.message, facts: said.facts }
}

/** A step that must be answered with no question at all: it resolves, and nothing was left on screen. */
export async function unasked<T> (work: Promise<T>): Promise<{ done: boolean, value: T | undefined }> {
  const settled = await Promise.race([work.then((value) => ({ done: true as const, value })), delay(NO_QUESTION_MS).then(() => ({ done: false as const, value: undefined }))])
  return { done: settled.done, value: settled.value as T | undefined }
}
