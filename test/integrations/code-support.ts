// What a spec of a standard code's own functions needs beyond use-support.ts: a grant given before the page asks, as a person's
// Allow would leave it, and one page call that asks for a code, calls its functions in turn and reports each answer as plain data.
// Bytes cross between the spec and the page as hex, since the page script is built from JSON.
import type { ElectronApplication, Page } from 'playwright'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { visit } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { registerBareSite, startAppServer } from './use-support.js'

export { askUse, askUseTracked, readRows } from './use-support.js'
export type { AppServer } from '../app-behaviours/app-behaviour-support.js'

/** Bytes in a call or an answer: `{ $hex }` in an argument becomes a `Uint8Array` in the page, and a `Uint8Array` in an answer becomes `{ $hex }`. */
export interface Bytes { readonly $hex: string }

export const bytesOf = (data: Uint8Array | string): Bytes => ({ $hex: Buffer.from(data).toString('hex') })

export function hexOf (answer: unknown): string {
  if (typeof answer !== 'object' || answer === null || typeof (answer as Bytes).$hex !== 'string') throw new Error(`not bytes: ${JSON.stringify(answer)}`)
  return (answer as Bytes).$hex
}

export const textOf = (answer: unknown): string => Buffer.from(hexOf(answer), 'hex').toString('utf8')

/** One function of a handle, called with `args`. */
export interface CodeStep { readonly fn: string, readonly args?: readonly unknown[] }

/** What a call came to: its answer, or the code of the error it rejected with (`absent` when the handle holds no such function). */
export type StepOutcome = { readonly ok: true, readonly value: unknown } | { readonly ok: false, readonly code: string, /** The words the rejection carried, only when the run was asked for them. */ readonly message?: string }

/** What a page saw of one code: the names on its handle (`null` for no handle), and the outcome of each step in order. */
export interface CodeRun { readonly functions: readonly string[] | null, readonly steps: readonly StepOutcome[] }

/**
 * Leaves `origin` holding `groups` of `code` as an Allow on the question would, through the developer-only hook, and returns the
 * groups of that code it holds afterwards. `budgets` is the daily budget the person would have set for a metered group among `groups`.
 * Registered before the tab navigates (use-support's `registerBareSite`).
 */
export async function grantCode (app: ElectronApplication, origin: string, code: string, groups: readonly string[], budgets?: Readonly<Record<string, number>>): Promise<readonly string[]> {
  const held = await app.evaluate((_electron, request) => {
    const hook = (globalThis as unknown as { __orivonDevGrantCode?: (origin: string, code: string, groups: readonly string[], budgets?: Readonly<Record<string, number>>) => readonly string[] }).__orivonDevGrantCode
    return typeof hook === 'function' ? hook(request.origin, request.code, request.groups, request.budgets) : null
  }, { origin, code, groups, budgets })
  if (held === null) throw new Error('globalThis.__orivonDevGrantCode is missing: run this against the e2e build (node scripts/build/build-e2e.mjs)')
  return held
}

/** Whether the verifier host listens, started now if it was not: a test build starts it only when something needs it. */
export async function verifierListening (app: ElectronApplication): Promise<boolean> {
  return await waitFor(async () => await app.evaluate(() => {
    const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures
    seam?.start?.()
    return seam?.listening === true
  }), 20_000)
}

/**
 * A fresh site, its own loopback origin so what one spec step records never reaches another: registered as a Web3site holding nothing,
 * given `grants` as an Allow would, and opened in the active tab. The caller closes `site` when the spec ends.
 */
export async function openSite (app: ElectronApplication, chrome: Page, id: string, grants: ReadonlyArray<{ readonly code: string, readonly groups: readonly string[], readonly budgets?: Readonly<Record<string, number>> }> = []): Promise<{ site: AppServer, view: Page }> {
  const site = await startAppServer()
  await registerBareSite(app, site.origin, id)
  for (const { code, groups, budgets } of grants) {
    const held = await grantCode(app, site.origin, code, groups, budgets)
    if (held.length !== groups.length) throw new Error(`${code} was granted ${JSON.stringify(groups)} and the site holds ${JSON.stringify(held)}`)
  }
  return { site, view: await visit(app, chrome, `${site.origin}/`) }
}

/**
 * The page's own `orivon.use(code, options)`, then each step called on the handle in turn. A step the handle has no function for is
 * `absent`; a rejection is its `code`. Settles when the last step has.
 */
export async function runCode (server: AppServer, view: Page, code: string, steps: readonly CodeStep[], options?: { readonly groups?: readonly string[], readonly words?: boolean }): Promise<CodeRun> {
  return await pageCall(server, view, async (asked: string, narrowed: string[] | null, calls: Array<{ fn: string, args?: unknown[] }>, withWords: boolean): Promise<CodeRun> => {
    type Handle = Record<string, (...args: unknown[]) => Promise<unknown>>
    const orivon = (window as unknown as { orivon: { use: (code: string, options?: unknown) => Promise<Handle | null> } }).orivon
    const fromHex = (hex: string): Uint8Array => Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16))
    const toHex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
    const revive = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(revive)
      if (typeof value !== 'object' || value === null) return value
      const record = value as Record<string, unknown>
      if (typeof record['$hex'] === 'string') return fromHex(record['$hex'])
      return Object.fromEntries(Object.entries(record).map(([key, item]) => [key, revive(item)]))
    }
    const show = (value: unknown): unknown => {
      if (value instanceof Uint8Array) return { $hex: toHex(value) }
      if (Array.isArray(value)) return value.map(show)
      if (typeof value !== 'object' || value === null) return value
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, show(item)]))
    }
    const handle = await orivon.use(asked, narrowed === null ? undefined : { groups: narrowed })
    if (handle === null) return { functions: null, steps: [] }
    const outcomes: StepOutcome[] = []
    for (const call of calls) {
      const fn = handle[call.fn]
      if (typeof fn !== 'function') {
        outcomes.push({ ok: false, code: 'absent' })
        continue
      }
      try {
        outcomes.push({ ok: true, value: show(await fn(...(revive(call.args ?? []) as unknown[]))) })
      } catch (error) {
        outcomes.push({ ok: false, code: (error as { code?: string }).code ?? String(error), ...(withWords ? { message: (error as { message?: string }).message ?? '' } : {}) })
      }
    }
    return { functions: Object.keys(handle).filter((name) => name !== 'code'), steps: outcomes }
  }, code, options?.groups === undefined ? null : [...options.groups], steps.map((step) => ({ fn: step.fn, ...(step.args === undefined ? {} : { args: [...step.args] }) })), options?.words === true)
}

/**
 * Whether the page's `orivon.use(code, options)` answers a handle the first time it asks. A page that asks for a wallet code while the browser is still reading its Accounts' first lists
 * waits for that read, as far as the request's own time, and is given its handle; nothing is asked again here, so a `null` is the browser's answer to a code it cannot give.
 * Nothing is called on the handle, and the grant the page holds is the one it was given.
 */
export async function useAnswersOnce (server: AppServer, view: Page, code: string, groups: readonly string[]): Promise<boolean> {
  return await pageCall(server, view, async (asked: string, narrowed: string[]): Promise<boolean> => {
    const orivon = (window as unknown as { orivon: { use: (code: string, options?: unknown) => Promise<Record<string, unknown> | null> } }).orivon
    return await orivon.use(asked, { groups: narrowed }) !== null
  }, code, [...groups])
}

/**
 * Whether the page's `orivon.use(code, options)` answers a handle within `waitMs`, asked again every 300 ms while it answers `null`. A browser that has just started has no Account
 * answering a wallet code until the Account's lists are read, so a page that asks in that moment is told `null` as one is told of a code nobody provides; it asks again.
 * Nothing is called on the handle, and the grant the page holds is the one it was given.
 */
export async function useAnswers (server: AppServer, view: Page, code: string, groups: readonly string[], waitMs: number): Promise<boolean> {
  return await pageCall(server, view, async (asked: string, narrowed: string[], limit: number): Promise<boolean> => {
    const orivon = (window as unknown as { orivon: { use: (code: string, options?: unknown) => Promise<Record<string, unknown> | null> } }).orivon
    const until = Date.now() + limit
    for (;;) {
      if (await orivon.use(asked, { groups: narrowed }) !== null) return true
      if (Date.now() >= until) return false
      await new Promise<void>((resolve) => { setTimeout(resolve, 300) })
    }
  }, code, [...groups], waitMs)
}
