// A link of a scheme some app declares can open in that app (d-0596). This joins the choice the person made, the
// apps that may take a link, the queue each app's page reads from, and the questions: `routing` is what the
// external-link gate calls, `host` is what an app's own calls (`orivon.app.onOpenUrl`, `requestSchemeHandler`)
// reach through the broker's control channel. No `electron` import: the shell supplies the tab and the questions.
import { askableScheme, isHandableScheme, MAX_ROUTED_URL_LENGTH, type AppLinkOption, type LinkAnswer, type LinkRouting } from '../sessions/external-links.js'
import { tabPromptState, type PromptingTab, type TabPromptState } from '../sessions/tab-prompts.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { linkChoiceOf } from '../integrations/link-scheme-rows.js'
import type { AppDirectory } from './app-directory.js'
import { activeInPlaceRow, type InPlaceLinks } from './in-place-links.js'
import type { Meant, OpenUrlQueue } from './open-url-queue.js'
import type { SchemeChoices } from './scheme-choices.js'

/** How long one wait for the next link lasts before the page asks again: under the preload's call budget, so the answer is always ours. */
export const OPEN_URL_POLL_MS = 25_000

export interface SchemeRoutingDeps<W> {
  readonly apps: AppDirectory
  readonly choices: SchemeChoices
  readonly queue: OpenUrlQueue
  /** Draws "which app should open this link". */
  readonly chooseApp: (window: W, question: Parameters<LinkRouting<W>['choose']>[1], apps: readonly AppLinkOption[], tab: PromptingTab) => Promise<LinkAnswer>
  /** Draws "make this app your default". True only when the person agreed. */
  readonly confirmDefault: (tab: PromptingTab, question: { scheme: string, origin: string, replaces?: string | undefined }) => Promise<boolean>
  /** Draws a notice in the tab saying why a choice was not kept. Without it a refusal is only logged. */
  readonly tell?: ((tab: PromptingTab, words: string) => Promise<void>) | undefined
  /** Shows the app's tab in front, opening one when it has none, and says which page that is. */
  readonly showApp: (origin: string, from: PromptingTab | undefined) => Meant | undefined
  /** Spends the browser's own record of a click or key press in `tab`; false when there is none to spend. */
  readonly takeActivation: (tab: PromptingTab) => boolean
  /** The rows of the registry of integrations, which say whether a row reads a scheme's links in place. Without them no row does. */
  readonly entries?: (() => readonly IntegrationEntry[]) | undefined
  /** Why Orivon turned a row off, or undefined: a row it turned off reads no link. */
  readonly revocationOf?: ((entry: IntegrationEntry) => string | undefined) | undefined
  /** Opens the links a row reads in place. Without it no row does, and its scheme's links go on to an app or the question. */
  readonly inPlace?: InPlaceLinks | undefined
}

/** The tab that sent a control call, as far as the wait for a link reads it. */
interface AskingPage {
  on?: (event: 'did-start-navigation', listener: (details: { isMainFrame?: boolean, isSameDocument?: boolean }) => void) => unknown
  once?: (event: 'destroyed', listener: () => void) => unknown
  removeListener?: (event: 'did-start-navigation' | 'destroyed', listener: (...args: never[]) => void) => unknown
}

/** What the control channel reaches (`src/broker/transport/control-ctx.ts`'s `SchemeCtx`, structurally). */
export interface SchemeHost {
  nextUrl: (origin: string, abandoned: AbortSignal, contents: unknown) => Promise<string | null>
  requestHandler: (origin: string, scheme: string, caller: { readonly contents?: (() => unknown) | undefined }) => Promise<boolean>
  isHandler: (origin: string, scheme: string) => Promise<boolean>
  declares: (origin: string, scheme?: string) => boolean
}

/** What the person is told when the app they picked for a kind of link could not be kept as the one for it. */
const notKept = (scheme: string, words: string): string => `Orivon could not keep that app as the one for ${scheme} links, so it asks again next time. ${words}`

export function createSchemeRouting<W> (deps: SchemeRoutingDeps<W>): { routing: LinkRouting<W>, host: SchemeHost } {
  const { apps, choices, queue } = deps

  const routing: LinkRouting<W> = {
    // An app the person chose in this run holds the active place, and the row that reads links in place is idle: the link is the app's. A normal session's choice is the active row's own site, which is no other app.
    inPlace: (scheme, url, from) => {
      if (deps.entries === undefined || deps.inPlace === undefined) return false
      const row = activeInPlaceRow(deps.entries(), scheme, deps.revocationOf ?? (() => undefined))
      if (row === undefined) return false
      const chosen = choices.get(scheme)
      if (chosen !== undefined && chosen !== row.origin) return false
      deps.inPlace.open(row, url, from)
      return true
    },
    // An app the person chose, in this run, is the more recent word: it takes the link as it takes it from the built-in row.
    handsToSystem: (scheme) => deps.entries !== undefined && choices.get(scheme) === undefined && linkChoiceOf(deps.entries(), scheme) === 'system',
    appsFor: async (scheme) => await apps.appsFor(scheme),
    defaultAmong: (scheme, among) => {
      const chosen = choices.get(scheme)
      return chosen !== undefined && among.some((app) => app.origin === chosen) ? chosen : undefined
    },
    choose: async (window, question, among, tab) => await deps.chooseApp(window, question, among, tab),
    remember: (scheme, origin) => {
      const refused = choices.set(scheme, origin)
      return refused === undefined ? undefined : notKept(scheme, refused.refused)
    },
    tell: deps.tell,
    open: (origin, url, from) => {
      const scheme = askableScheme(url)
      if (scheme === null || url.length > MAX_ROUTED_URL_LENGTH) return
      // Checked again here, at the moment of delivery: the answer was read before the person decided.
      void apps.appAt(origin, scheme).then((app) => {
        if (app === undefined) return
        // The tab is chosen first, so that the page in front is the one that gets the link.
        queue.push(origin, url, deps.showApp(origin, from))
      }).catch(() => {})
    }
  }

  const host: SchemeHost = {
    nextUrl: async (origin, abandoned, contents) => {
      const page = contents as AskingPage | undefined
      const gone = new AbortController()
      const leave = (): void => { gone.abort() }
      const leaves = (details: { isMainFrame?: boolean, isSameDocument?: boolean }): void => { if (details.isMainFrame === true && details.isSameDocument !== true) leave() }
      abandoned.addEventListener('abort', leave)
      if (abandoned.aborted) leave()
      page?.on?.('did-start-navigation', leaves)
      page?.once?.('destroyed', leave)
      try {
        return await queue.next(origin, OPEN_URL_POLL_MS, gone.signal, page)
      } finally {
        abandoned.removeEventListener('abort', leave)
        page?.removeListener?.('did-start-navigation', leaves)
        page?.removeListener?.('destroyed', leave)
      }
    },
    isHandler: async (origin, scheme) => choices.get(scheme) === origin && await apps.appAt(origin, scheme) !== undefined,
    declares: (origin, scheme) => apps.declares(origin, scheme),
    requestHandler: async (origin, scheme, caller) => {
      const app = await apps.appAt(origin, scheme)
      if (app === undefined || !isHandableScheme(scheme)) return false
      const current = choices.get(scheme)
      if (current === origin) return true
      const tab = caller.contents?.() as (PromptingTab & { isDestroyed?: () => boolean }) | undefined
      if (tab === undefined || tab.isDestroyed?.() === true) return false
      const state: TabPromptState = tabPromptState(tab)
      // The preload's own check of a gesture does not bind a page's process, so the question needs one the browser saw.
      if (state.prompting || !deps.takeActivation(tab)) return false
      state.prompting = true
      try {
        // Before the question: a choice that a file of the registry would not keep is not offered.
        const refused = choices.refusalOf(scheme, origin)
        if (refused !== undefined) {
          await deps.tell?.(tab, notKept(scheme, refused.refused))
          return false
        }
        const agreed = await deps.confirmDefault(tab, { scheme, origin, replaces: current })
        if (agreed) {
          const unkept = choices.set(scheme, origin)
          if (unkept !== undefined) {
            await deps.tell?.(tab, notKept(scheme, unkept.refused))
            return false
          }
        }
        return agreed
      } catch {
        return false
      } finally {
        state.prompting = false
      }
    }
  }

  return { routing, host }
}
