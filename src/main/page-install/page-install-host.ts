// `orivon.integrations.install`, decided in main: the transport has checked the shape of the request and derived the asking origin; everything else
// is read here from the sending tab and the files, never from the payload. A call is refused, with nothing shown, unless the person pressed in the
// tab just now, it is not a private window, the tab has no sheet open, the origin has not been turned away three times, and the address and the hash
// are well formed. What is left is the install of "Add from a site...": the same plan, files, checks and writes, with the page's sheet as the question.
import type { InstallOutcome } from '../../contracts/index.js'
import type { InstallBegin, InstallHost } from '../../broker/transport/install-host.js'
import type { DialogCaller } from '../consent/request-grant.js'
import type { SpellAddress } from '../browsing/scheme-content.js'
import type { InstallRunner } from '../integrations/install-runner.js'
import type { PageSheetAsk } from '../integrations/page-install.js'
import type { ShellWindow } from '../shell/window-registry.js'
import { contentName, isBundleHash } from './install-address.js'
import type { ContentName } from './install-address.js'
import type { BubbleAsk } from './install-bubble-overlay.js'
import { createInstallRules } from './install-rules.js'
import type { InstallRules } from './install-rules.js'
import type { SheetAnswer } from './install-sheet-overlay.js'
import { buildSheetView } from './sheet-view.js'
import type { SheetView } from './sheet-view.js'
import { drawnLine } from '../../standards/decoders/hidden-characters.js'

/** The longest name the bubble draws, as the sheet's own. */
const MAX_NAME = 120

export interface PageInstallDeps {
  /** A private window adds no integration, so a request there is refused before anything is read. */
  readonly privateSession: boolean
  /** The window and the tab id of the sending web contents, or undefined when it is no tab. */
  readonly tabOf: (sender: unknown) => { readonly window: ShellWindow, readonly tabId: string } | undefined
  /** Whether the person's own press in the tab is recent and unspent: a read that spends nothing. */
  readonly personInput: (tab: unknown) => boolean
  /** Spends it, and returns what gives it back when the request came to nothing. */
  readonly spendInput: (tab: unknown) => () => void
  /** The install of this browser, read when a request arrives: it is published after the shell's installers run. */
  readonly installer: () => Pick<InstallRunner, 'install'> | undefined
  /** The tab as the question panel and the dialogs of an install name it; what the install reads leaves as the page in it does. */
  readonly callerFor: (sender: unknown) => DialogCaller
  /** Calls `onLeave` once the tab shows another document or is gone; returns what stops the watch. */
  readonly watch: (sender: unknown, onLeave: () => void) => () => void
  /** Draws the sheet and resolves with what the person did. */
  readonly ask: (window: ShellWindow, tabId: string, view: SheetView, signal: AbortSignal) => Promise<SheetAnswer>
  /** Draws the bubble that says the package is in. */
  readonly tell: (window: ShellWindow, ask: BubbleAsk) => void
  /** How the integration serving a scheme spells a name, for the page that asked: the address of a request is read as that integration spells it (`verifierCanonical`). */
  readonly spell: SpellAddress
  readonly rules?: InstallRules
  readonly log?: (message: string) => void
}

/** How a request ended: the outcome, whether the person turned the sheet away, and whether one was shown at all. */
interface Done {
  readonly outcome: InstallOutcome
  readonly dismissed: boolean
  readonly sheeted: boolean
}

/** Cancel and a way out the person chose count against the origin; the tab or the page ending the ask does not. */
const turnedAway = (answer: SheetAnswer | undefined): boolean => answer === 'cancel' || answer === 'dismiss'

export function createPageInstallHost (deps: PageInstallDeps): InstallHost {
  const rules = deps.rules ?? createInstallRules()
  const log = deps.log ?? ((message: string) => { console.warn(message) })

  async function run (call: InstallBegin, tab: { readonly window: ShellWindow, readonly tabId: string }, install: Pick<InstallRunner, 'install'>, at: ContentName): Promise<Done> {
    const { origin, request, sender } = call
    // The sheet and the files go when the page's own call ends or its tab shows another document.
    const stop = new AbortController()
    const onAbandoned = (): void => { stop.abort() }
    call.abandoned.addEventListener('abort', onAbandoned, { once: true })
    const unwatch = deps.watch(sender, onAbandoned)
    // Written by the sheet's callback and read after the install: held in an object so the reads are not narrowed to what they were before it ran.
    const seen: { answer?: SheetAnswer, shown?: { readonly view: Pick<SheetView, 'name' | 'picture'>, readonly update: boolean, readonly package: string, readonly hasGui: boolean } } = {}
    try {
      const result = await install.install({
        hintedUrl: `${at.origin}/`,
        caller: deps.callerFor(sender),
        signal: stop.signal,
        askedBy: origin,
        page: {
          cid: at.cid,
          sha256: request.sha256,
          package: request.package,
          askedBy: origin,
          sheet: async (ask: PageSheetAsk) => {
            if (stop.signal.aborted || !call.stillOn()) return false
            const view = buildSheetView(ask, { address: request.address, askedBy: origin })
            seen.shown = { view, update: ask.update !== undefined, package: ask.plan.package?.name ?? '', hasGui: ask.plan.package?.record.info?.gui !== undefined }
            seen.answer = await deps.ask(tab.window, tab.tabId, view, stop.signal)
            return seen.answer === 'add'
          }
        }
      })
      const extensions = result.outcome === 'refused' ? undefined : result.extensionsAsked
      const shown = seen.shown ?? (extensions === undefined ? undefined : { view: { name: drawnLine(extensions.title ?? extensions.package, MAX_NAME, '…'), picture: undefined }, update: extensions.update, package: extensions.package, hasGui: extensions.hasGui })
      // A question or notice of the browser's own, closed with nothing added, is turned away as a sheet is; not when the tab or the page ended it.
      const declined = result.outcome === 'cancelled' && result.declined === true
      const closedOwn = declined || (extensions !== undefined && result.outcome === 'cancelled')
      const dismissed = turnedAway(seen.answer) || (closedOwn && seen.answer === undefined && !stop.signal.aborted)
      const refusals = result.outcome === 'installed' ? undefined : result.refusals
      if (refusals !== undefined) log(`[page-install] ${origin}'s request was refused: ${refusals.map((refusal) => `${refusal.code}: ${refusal.words}`).join('; ')}`)
      if (result.outcome !== 'installed' || shown === undefined) return { outcome: result.outcome === 'cancelled' ? 'cancelled' : 'refused', dismissed, sheeted: shown !== undefined || declined }
      try {
        deps.tell(tab.window, { name: shown.view.name, picture: shown.view.picture, did: shown.update ? 'updated' : 'added', package: shown.package, hasGui: shown.hasGui })
      } catch (error) {
        log(`[page-install] the bubble could not be shown: ${error instanceof Error ? error.message : String(error)}`)
      }
      return { outcome: shown.update ? 'updated' : 'installed', dismissed: false, sheeted: true }
    } catch (error) {
      log(`[page-install] ${origin}'s request failed: ${error instanceof Error ? error.message : String(error)}`)
      return { outcome: 'refused', dismissed: turnedAway(seen.answer), sheeted: seen.shown !== undefined }
    } finally {
      unwatch()
      call.abandoned.removeEventListener('abort', onAbandoned)
    }
  }

  return {
    async begin (call) {
      // Read and spent in one step, before the first wait: another use of the same press finds it spent.
      const fresh = deps.personInput(call.sender)
      if (!fresh) { log(`[page-install] ${call.origin}'s request was refused: no press of the person's own`); return 'refused' }
      const giveBack = deps.spendInput(call.sender)
      const refuse = (why: string): InstallOutcome => { giveBack(); log(`[page-install] ${call.origin}'s request was refused: ${why}`); return 'refused' }
      const tab = deps.tabOf(call.sender)
      const install = deps.installer()
      if (deps.privateSession) return refuse('a private window')
      if (tab === undefined || install === undefined) return refuse('no tab or no installer')
      // The cheap refusals come first: a hash that is no hash, a tab with a sheet open and an origin turned away three times ask the integration nothing.
      if (!isBundleHash(call.request.sha256)) return refuse('the address or the hash is not well formed')
      const started = rules.begin(call.sender as object, call.origin)
      if (!started.ok) return refuse(started.reason)
      // The address is read as its integration spells it, which may take the integration's deadline; the tab holds its one ask while it is.
      const at = await contentName(call.request.address, call.origin, deps.spell)
      if (at === undefined) { started.end(false); return refuse('the address or the hash is not well formed') }
      // The call ended while its address was read: nothing is shown for it, and the press it spent is given back.
      if (call.abandoned.aborted) { started.end(false); giveBack(); return 'cancelled' }
      const done = await run(call, tab, install, at)
      started.end(done.dismissed)
      // A request that ended with nothing shown used no press: it may serve whatever else the person meant by it.
      if (!done.sheeted) giveBack()
      return done.outcome
    }
  }
}
