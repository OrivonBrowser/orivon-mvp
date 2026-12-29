// What the specs of `LanguageModel` (the web's Prompt API over LLM_0_1) share: every call is made by a script the page itself loaded, as a
// Web3site's own code makes it, and settles as plain data. A creation that needs the page's transient user activation is made in the handler
// of a real click (Playwright's `click` sends the input event a person's press does), and its outcome is read from the page afterwards.
import type { Page } from 'playwright'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'

/** A refusal as the page read it: the name of the `DOMException` and its words, and the numbers a quota error carries. */
export interface Refused { readonly ok: false, readonly name: string, readonly message: string, readonly requested?: number, readonly quota?: number }
export type Outcome<T> = { readonly ok: true, readonly value: T } | Refused

export interface Shape {
  readonly type: string
  readonly descriptor: { readonly writable: boolean, readonly configurable: boolean, readonly enumerable: boolean } | null
  readonly statics: readonly string[]
  readonly members: readonly string[]
}

/** What a session reads about itself, and what measuring a given input comes to. */
export interface Usage { readonly usage: number, readonly quota: number, readonly legacyUsage: number, readonly legacyQuota: number, readonly measured: number | null }

/**
 * One operation of the page's `LanguageModel`, run by a page script. Sessions are kept on the page under a name, so a later call
 * reaches the one an earlier call made. Nothing is thrown across: a rejection comes back as `{ ok: false, name, message }`.
 */
export async function lm<T = unknown> (server: AppServer, view: Page, op: string, argument: Record<string, unknown> = {}): Promise<Outcome<T>> {
  return await pageCall(server, view, async (operation: string, given: Record<string, any>): Promise<unknown> => {
    const page = window as any
    page.__lmSessions = page.__lmSessions ?? {}
    page.__lmCreations = page.__lmCreations ?? {}
    const refused = (error: any): unknown => ({ ok: false, name: String(error?.name), message: String(error?.message), ...(typeof error?.requested === 'number' ? { requested: error.requested } : {}), ...(typeof error?.quota === 'number' ? { quota: error.quota } : {}) })
    const session = (): any => {
      const found = page.__lmSessions[given.session ?? 'main']
      if (found === undefined) throw new Error(`no session named ${String(given.session ?? 'main')}`)
      return found
    }
    try {
      switch (operation) {
        case 'availability':
          return { ok: true, value: await page.LanguageModel.availability(given.options) }
        case 'create': {
          // Without the page's transient activation: waits until it has lapsed, whatever gave the page one.
          while (given.inactive === true && navigator.userActivation.isActive) await new Promise((resolve) => setTimeout(resolve, 50))
          const made = await page.LanguageModel.create(given.options)
          page.__lmSessions[given.session ?? 'main'] = made
          return { ok: true, value: true }
        }
        case 'arm': {
          // The button a person presses to start a session: the creation runs in its click handler, with the click's activation.
          const name = String(given.session ?? 'main')
          const button = document.createElement('button')
          button.id = `lm-create-${name}`
          button.textContent = `Start ${name}`
          button.style.cssText = 'display:block;margin:12px;padding:12px'
          button.addEventListener('click', () => {
            page.__lmCreations[name] = { state: 'pending', active: navigator.userActivation.isActive }
            page.LanguageModel.create(given.options).then((made: any) => {
              page.__lmSessions[name] = made
              page.__lmCreations[name] = { ...page.__lmCreations[name], state: 'done', ok: true }
            }, (error: any) => {
              page.__lmCreations[name] = { ...page.__lmCreations[name], state: 'done', ...(refused(error) as object) }
            })
          })
          document.body.appendChild(button)
          return { ok: true, value: true }
        }
        case 'activeNow':
          return { ok: true, value: navigator.userActivation.isActive }
        case 'prompt':
          return { ok: true, value: await session().prompt(given.input, given.options) }
        case 'start': {
          // A prompt left running: `finish` reads how it ended.
          page.__lmRuns = page.__lmRuns ?? {}
          page.__lmRuns[given.run] = session().prompt(given.input, given.options).then((value: unknown) => ({ ok: true, value }), (error: unknown) => refused(error))
          return { ok: true, value: true }
        }
        case 'finish':
          return await page.__lmRuns[given.run]
        case 'stream': {
          const reader = session().promptStreaming(given.input, given.options).getReader()
          const chunks: string[] = []
          for (;;) {
            const next = await reader.read()
            if (next.done === true) break
            chunks.push(String(next.value))
          }
          return { ok: true, value: chunks }
        }
        case 'usage': {
          const held = session()
          const measured = given.measure === undefined ? null : await held.measureInputUsage(given.measure)
          return { ok: true, value: { usage: held.contextUsage, quota: held.contextWindow, legacyUsage: held.inputUsage, legacyQuota: held.inputQuota, measured } }
        }
        case 'append':
          await session().append(given.input)
          return { ok: true, value: true }
        case 'clone':
          page.__lmSessions[given.into] = await session().clone()
          return { ok: true, value: true }
        case 'destroy':
          session().destroy()
          return { ok: true, value: true }
        case 'shape': {
          const found = page.LanguageModel
          const descriptor = Object.getOwnPropertyDescriptor(window, 'LanguageModel')
          return {
            ok: true,
            value: {
              type: typeof found,
              descriptor: descriptor === undefined ? null : { writable: descriptor.writable === true, configurable: descriptor.configurable === true, enumerable: descriptor.enumerable === true },
              statics: typeof found === 'function' ? Object.getOwnPropertyNames(found).sort() : [],
              members: typeof found === 'function' ? Object.getOwnPropertyNames(found.prototype).sort() : []
            }
          }
        }
        default:
          return { ok: false, name: 'Error', message: `no operation ${operation}` }
      }
    } catch (error) {
      return refused(error)
    }
  }, op, argument) as Outcome<T>
}

/** Puts the button that starts a session on the page; pressing it makes the creation with `options` in the handler of the click. */
export async function arm (server: AppServer, view: Page, options: Record<string, unknown>, session = 'main'): Promise<void> {
  const armed = await lm(server, view, 'arm', { options, session })
  if (!armed.ok) throw new Error(`the button was not put on the page: ${armed.message}`)
}

/** Presses the button of `arm` as a person does. The creation settles later (it may be waiting for the person); `created` reads it. */
export async function press (view: Page, session = 'main'): Promise<void> {
  await view.click(`#lm-create-${session}`)
}

export interface Creation { readonly state: 'pending' | 'done', readonly active: boolean, readonly ok?: boolean, readonly name?: string, readonly message?: string, readonly requested?: number, readonly quota?: number }

/** What the click's creation has come to so far (`undefined` before the click reached the handler). */
export async function created (view: Page, session = 'main'): Promise<Creation | undefined> {
  return await view.evaluate((name) => (window as unknown as { __lmCreations?: Record<string, Creation> }).__lmCreations?.[name], session)
}

/** Waits until the creation of `session` has settled and returns how. */
export async function settled (view: Page, session = 'main'): Promise<Creation> {
  await view.waitForFunction((name) => (window as unknown as { __lmCreations?: Record<string, { state: string }> }).__lmCreations?.[name]?.state === 'done', session, { timeout: 30_000, polling: 50 })
  return await created(view, session) as Creation
}

/** Waits until the page holds no transient user activation, so a call made next is made without one. */
export async function waitInactive (view: Page): Promise<void> {
  await view.waitForFunction(() => !navigator.userActivation.isActive, undefined, { timeout: 30_000, polling: 50 })
}

/** Which `LanguageModel` a frame has: none, the engine's own (a function whose source is native code), or the one the browser installs over the person's models. */
export async function languageModelIn (frame: Pick<Page, 'evaluate'>): Promise<'absent' | 'engine' | 'browser'> {
  return await frame.evaluate(() => {
    const found = (window as unknown as { LanguageModel?: unknown }).LanguageModel
    if (found === undefined) return 'absent'
    return /\[native code\]/.test(Function.prototype.toString.call(found)) ? 'engine' : 'browser'
  })
}
