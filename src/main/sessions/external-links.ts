// When a page may hand a link to another app on the computer. A page opening
// a link of a scheme the browser does not handle itself reaches the
// permission gate as `openExternal`; answering yes makes Electron pass the
// URL to the OS's default app for that scheme, so this never launches
// anything itself. The person is asked every time. A link whose scheme has a
// link-scheme file (`src/standards/link-schemes/`) is additionally read
// against it before it is even offered (`readLink`, `src/protocols/links/`);
// only a built-in that spells a link's text out reads one that holds a
// control character (`readableScheme`). An app that declares the scheme can
// be chosen instead (`LinkRouting`): the link then goes to that app's page
// and the OS is never asked. A scheme whose active row is a built-in with a
// handler goes to the handler first. An `orvint:` link is neither: it is the
// browser's own door into a package's page (`gui-links.ts`), and no program
// or app is ever offered it.
import { originFromUrl } from '../../broker/policy/origin.js'
import { ADDRESSES } from '../../protocols/address.js'
import { asksFirst, readLink, type LinkForm } from '../../protocols/links/grammar.js'
import { isOrvintLink } from '../../protocols/links/orvint.js'
import { ORVINT_SCHEME } from '../../protocols/reserved-names.js'
import { LINK_SCHEMES, linkSchemeFile } from '../../standards/link-schemes/index.js'
import { tabPromptState, type PromptingTab } from './tab-prompts.js'

/** What the confirm dialog names. */
export interface ExternalLinkQuestion {
  readonly scheme: string
  readonly url: string
  /** The page asking, so the person can judge who wants this. */
  readonly origin: string
  /** The person started it from the menu: the dialog then does not say a site wants anything. */
  readonly initiator?: 'person'
  /** `embedded`: `origin` is a page embedded in the tab. `either`: the tab's page or one embedded in it, which cannot be told. */
  readonly frame?: 'embedded' | 'either'
}

/**
 * Schemes never handed to the OS, whatever the person would answer. The
 * browser's own schemes, the ones that reach local files or run script, and
 * Chrome's list of OS handlers that must never be launched from a page,
 * plus `ms-msdt`, `search-ms` and `search` (its other name), the Windows handlers that turned one click
 * into code execution. Most cannot reach `openExternal` at all; this does
 * not rely on that.
 */
export const NEVER_EXTERNAL: ReadonlySet<string> = new Set([
  'about', 'blob', 'chrome', 'chrome-extension', 'chrome-search', 'chrome-untrusted', 'data',
  'devtools', 'file', 'filesystem', 'http', 'https', 'javascript', 'view-source', 'ws', 'wss',
  'afp', 'disk', 'disks', 'hcp', 'ie.http', 'livescript', 'mhtml', 'mk', 'ms-help', 'msdaipp',
  'res', 'shell', 'vbscript', 'vnd.ms.radio',
  'ms-msdt', 'search', 'search-ms'
])

/** Every scheme this browser might ever serve itself starts with one of these: its own pages, and the link a page may give into a package's page. */
const INTERNAL_SCHEME_PREFIXES: readonly string[] = ['orivon', ORVINT_SCHEME]

/**
 * RFC 3986's `scheme` production, `ALPHA *( ALPHA / DIGIT / "+" / "-" / "." )`.
 * `URL` already enforces this when it parses one -- `parsed.protocol` cannot
 * disagree -- but handing a string to the OS is sensitive enough a decision
 * to check its own assumption explicitly rather than inherit it silently.
 */
const SCHEME_GRAMMAR = /^[a-z][a-z0-9+.-]*$/

/** Whether a page's link of this scheme may go to another program or app at all, whoever the person would pick. */
export function isHandableScheme (scheme: string): boolean {
  if (!SCHEME_GRAMMAR.test(scheme)) return false
  // A protocol's address loads in the browser (../shell/tab-view.ts), never in whatever app claims the scheme.
  return !(NEVER_EXTERNAL.has(scheme) || INTERNAL_SCHEME_PREFIXES.some((prefix) => scheme.startsWith(prefix)) || ADDRESSES.servesScheme(scheme))
}

/** The scheme of `url` when it may go on, in `form`: the generic checks, and for a scheme with a link-scheme file, that the file reads the link. */
function schemeOfLink (url: string, form: LinkForm): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  const scheme = parsed.protocol.slice(0, -1)
  if (!isHandableScheme(scheme)) return null
  const file = linkSchemeFile(scheme)
  if (file !== undefined && !readLink(url, file, form).ok) return null
  return scheme
}

/**
 * The scheme to ask about, lower-cased and without its colon, or null for one the person is never asked about. This is the check for
 * a link given to a program or an app, so a link whose scheme file reads it strictly (`readLink`, form `handed`) is the only one of its scheme that passes: a control,
 * a bidirectional mark or any other character that draws as nothing or as a blank in a value is refused.
 */
export function askableScheme (url: string): string | null {
  return schemeOfLink(url, 'handed')
}

/** The scheme of a link the browser may read at all: `askableScheme`'s, except that a scheme whose file lets the text of a value be spelled out (form `kept`) may hold any character there, since the built-in that reads it spells it. */
export function readableScheme (url: string): string | null {
  return schemeOfLink(url, 'kept')
}

/** A link whose scheme file keeps the question for the system's app (its `ask` fields, which name what the program on the other side would read from the computer): it is never sent on without the question, whatever the scheme is set to. */
export function attachesAFile (url: string): boolean {
  return LINK_SCHEMES.some((file) => asksFirst(url, file))
}

/** The longest link handed to an app: far past any real link a program or an app is handed, short enough that a page cannot queue megabytes in an app's inbox. */
export const MAX_ROUTED_URL_LENGTH = 4096

/** How long a click or key press speaks for the link that follows it, as a browser's user activation does. */
export const PRESS_FRESH_MS = 5_000

/** An app that declares a scheme and holds a grant, as the question names it. */
export interface AppLinkOption {
  readonly origin: string
  /** What the app calls itself: claimed, never trusted, shown beside its origin. */
  readonly name: string
}

/** What the person answered when apps were among the choices. */
export type LinkAnswer =
  | { readonly kind: 'system' }
  | { readonly kind: 'cancel' }
  | { readonly kind: 'app', readonly origin: string, readonly remember: boolean }

/** The page a link was clicked in, as the row that reads the link in place is told: the tab that holds it and the page's origin. */
export interface BuiltInLinkSource {
  readonly tab: PromptingTab
  readonly origin: string
}

/** Where a link of a scheme some app declares can go instead of the OS (d-0596). */
export interface LinkRouting<W> {
  /** Hands `url` to the row that is the active one of `scheme` when that row reads links in place: true when it did, and then neither an app nor the system is asked. */
  inPlace?: (scheme: string, url: string, from: BuiltInLinkSource) => boolean
  /** Whether the person set `scheme`'s links to go straight to the system's app, with no question and no app offered. Absent: none does. */
  handsToSystem?: (scheme: string) => boolean
  /** The apps that may take a link of `scheme`, in the order they are offered. */
  appsFor: (scheme: string) => Promise<readonly AppLinkOption[]>
  /** The app the person made the default for `scheme` while it is still among `apps`, else undefined. */
  defaultAmong: (scheme: string, apps: readonly AppLinkOption[]) => string | undefined
  /** Draws the question with `apps` as choices beside the system's app. */
  choose: (window: W, question: ExternalLinkQuestion, apps: readonly AppLinkOption[], tab: PromptingTab) => Promise<LinkAnswer>
  /** Makes `origin` the default for `scheme`. The words of why not, when the choice could not be kept. */
  remember: (scheme: string, origin: string) => string | undefined
  /** Draws a notice in `tab` saying why a choice was not kept. */
  tell?: ((tab: PromptingTab, words: string) => Promise<void>) | undefined
  /** Hands `url` to the app: shows its tab, opening one if there is none, and queues the link for its page. */
  open: (origin: string, url: string, from: PromptingTab) => void
}

export interface ExternalLinkDeps<W> {
  /** The window the tab is on screen in, or undefined for a background tab. */
  windowShowing: (tab: PromptingTab) => W | undefined
  /** True only if the person chose to open it. Gets the tab, so the question is drawn in it. */
  confirm: (window: W, question: ExternalLinkQuestion, tab: PromptingTab) => Promise<boolean>
  /** Absent in a test, and before the shell exists: every link then goes to the OS question alone. */
  routing?: () => LinkRouting<W> | undefined
  /**
   * The person's own click or key press in the tab (the input the browser process saw, never a script's event), for a link that goes to the system with no
   * question. `fresh` reads it and spends nothing; `spend` makes the link its use; `pageOf` is the origin of the tab's own page, the only frame the press is
   * taken to have been made in. Absent in a test, and before the shell exists: no link then skips the question.
   */
  person?: { readonly fresh: (tab: PromptingTab) => boolean, readonly spend: (tab: PromptingTab) => () => void, readonly pageOf: (tab: PromptingTab) => string | null }
  /**
   * A link to a scheme nothing serves, when the page's own site offers an integration that serves it for the pages the site opens: true once the offer took
   * the link, whatever the person answered, and then neither an app nor the OS is asked. False for a site that offers none.
   */
  offered?: () => ((scheme: string, url: string, from: BuiltInLinkSource) => Promise<boolean>) | undefined
  /**
   * Takes every link of the `orvint` scheme, whatever it says, with the origin of the page it came from (null when the page has none) and whether the frame
   * that sent it is the tab's own page, the one rule a press is read by (`fromOwnPage`). It decides, and it need not answer: the link never reaches the OS, an
   * app, a built-in or the question. Absent in a test, and before the shell exists: such a link is then dropped.
   */
  guiLink?: (tab: PromptingTab, url: string, from: string | null, ownPage: boolean) => void
}

/** The `openExternal` request handler's decision: true launches the URL in the OS's app. A link the person sent to an app answers false: the OS is not asked, and the app's page gets it. */
export function createExternalLinks<W> (deps: ExternalLinkDeps<W>) {
  /** Whether the frame a link came from, told by the origin of its last address, is the tab's own page: a frame of another site shares the tab's one mark of input, so only the page's own can be taken to have had the person's press. Never for a page with no origin. */
  function fromOwnPage (tab: PromptingTab, origin: string | null): boolean {
    return origin !== null && deps.person?.pageOf(tab) === origin
  }

  /**
   * Whether a press of the person stands behind a link now, spending nothing: one a page opened with `window.open` is told by its opener, which read it (and checked
   * which frame) before the link got here; any other link reads the tab's own press, and only for a link the tab's own page sent, as a frame of another site
   * shares the page's press and was not the one the person pressed in.
   */
  function pressHeld (tab: PromptingTab, origin: string, byOpener: boolean | undefined): boolean {
    if (byOpener !== undefined) return byOpener
    return deps.person?.fresh(tab) === true && fromOwnPage(tab, origin)
  }

  /** Spends the press `pressHeld` found, true when the link may use it: a window's opener spent its own, and any other press must still be there. */
  function spendPress (tab: PromptingTab, byOpener: boolean | undefined): boolean {
    if (byOpener !== undefined) return byOpener
    if (deps.person?.fresh(tab) !== true) return false
    deps.person.spend(tab)
    return true
  }

  return async function request (tab: PromptingTab, details: { externalURL?: string | undefined, requestingUrl?: string | undefined, frame?: ExternalLinkQuestion['frame'] }, opened?: { readonly byPerson: boolean }): Promise<boolean> {
    const url = details.externalURL
    if (url === undefined) return false
    // Ahead of the one question a tab may ask and of everything below: the door has its own rule (a press, once, in the page's own frame), and the link goes nowhere else.
    // A window's opener cannot say which frame it was (`opened`), so for it no frame is the page's own.
    if (isOrvintLink(url)) {
      try {
        const from = originFromUrl(details.requestingUrl ?? '')
        deps.guiLink?.(tab, url, from, opened === undefined && fromOwnPage(tab, from))
      } catch (error) {
        console.error('[links] an orvint link failed:', error)
      }
      return false
    }
    const scheme = readableScheme(url)
    const origin = originFromUrl(details.requestingUrl ?? '')
    if (scheme === null || origin === null) return false

    // Electron asks whether or not the page was clicked, so a page could
    // loop the question. After one ask, the next waits for the person to act
    // in the page, as Chrome does; one question per tab is ever open.
    const state = tabPromptState(tab)
    if (state.prompting || !state.touched) return false
    const window = deps.windowShowing(tab)
    if (window === undefined) return false

    // Read before anything waits: only a press just made in the tab sends a link to a remembered app unasked.
    const pressed = state.pressedAt !== undefined && Date.now() - state.pressedAt < PRESS_FRESH_MS
    state.prompting = true
    state.touched = false
    state.pressedAt = undefined
    try {
      const question = { scheme, url, origin, ...(details.frame === undefined ? {} : { frame: details.frame }) }
      const routing = deps.routing?.()
      // Read before anything below waits: a press the person made while the checks waited (a page's server can hold them for as long as it likes) never stands behind a link it did not precede.
      const toSystem = routing?.handsToSystem?.(scheme) === true && url.length <= MAX_ROUTED_URL_LENGTH && !attachesAFile(url) && pressHeld(tab, origin, opened?.byPerson)
      if (routing?.inPlace?.(scheme, url, { tab, origin }) === true) return false
      if (await deps.offered?.()?.(scheme, url, { tab, origin }) === true) return false
      // Past the built-in, the link goes to a program or an app, which draw nothing the person's sheet does.
      if (askableScheme(url) === null) return false
      // Only the question goes: the checks above stand, and a press of the person comes first, which a script's link has none of. Without one, or for a link too long to route, the person is asked.
      if (toSystem && spendPress(tab, opened?.byPerson)) return true
      const apps = routing === undefined || url.length > MAX_ROUTED_URL_LENGTH ? [] : await routing.appsFor(scheme)
      if (routing === undefined || apps.length === 0) return await deps.confirm(window, question, tab)
      const chosen = pressed ? routing.defaultAmong(scheme, apps) : undefined
      const answer: LinkAnswer = chosen === undefined ? await routing.choose(window, question, apps, tab) : { kind: 'app', origin: chosen, remember: false }
      if (answer.kind === 'system') return true
      if (answer.kind === 'app') {
        const unkept = answer.remember ? routing.remember(scheme, answer.origin) : undefined
        // The link opens in the app all the same; the person hears first that the choice did not stay.
        if (unkept !== undefined) await routing.tell?.(tab, unkept)
        routing.open(answer.origin, url, tab)
      }
      return false
    } catch {
      return false
    } finally {
      state.prompting = false
    }
  }
}
