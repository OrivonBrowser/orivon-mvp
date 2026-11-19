// When a page may hand a link to another app on the computer. A page opening
// mailto:, magnet:, bitcoin: or any scheme the browser does not handle
// itself reaches the permission gate as `openExternal`; answering yes makes
// Electron pass the URL to the OS's default app for that scheme, so this
// never launches anything itself. The person is asked every time. A
// `magnet:` link is additionally checked against its own strict grammar
// before it is even offered -- see `isWellFormedMagnetLink` below -- and so
// are `bitcoin:` and `nostr:` links (`src/protocols/links/`); only the payment
// sheet reads a `bitcoin:` label or message that holds a control character. An app
// that declares the scheme can be chosen instead (`LinkRouting`): the link
// then goes to that app's page and the OS is never asked. A scheme whose
// active row is a built-in with a handler goes to the handler first. An
// `orvint:` link is neither: it is the browser's own door into a package's
// page (`gui-links.ts`), and no program or app is ever offered it.
import { originFromUrl } from '../../broker/policy/origin.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { isPlainBitcoinUri, isWellFormedBitcoinUri } from '../../protocols/links/bip321.js'
import { isWellFormedNostrUri } from '../../protocols/links/nip21.js'
import { isOrvintLink } from '../../protocols/links/orvint.js'
import { ORVINT_SCHEME } from '../../protocols/reserved-names.js'
import { tabPromptState, type PromptingTab } from './tab-prompts.js'

/** What the confirm dialog names. */
export interface ExternalLinkQuestion {
  readonly scheme: string
  readonly url: string
  /** The page asking, so the person can judge who wants this. */
  readonly origin: string
  /** The person started it from the menu: the dialog then does not say a site wants anything. */
  readonly initiator?: 'person'
}

/**
 * Schemes never handed to the OS, whatever the person would answer. The
 * browser's own schemes, the ones that reach local files or run script, and
 * Chrome's list of OS handlers that must never be launched from a page,
 * plus `ms-msdt` and `search-ms`, the Windows handlers that turned one click
 * into code execution. Most cannot reach `openExternal` at all; this does
 * not rely on that.
 */
export const NEVER_EXTERNAL: ReadonlySet<string> = new Set([
  'about', 'blob', 'chrome', 'chrome-extension', 'chrome-search', 'chrome-untrusted', 'data',
  'devtools', 'file', 'filesystem', 'http', 'https', 'javascript', 'view-source', 'ws', 'wss',
  'afp', 'disk', 'disks', 'hcp', 'ie.http', 'livescript', 'mhtml', 'mk', 'ms-help', 'msdaipp',
  'res', 'shell', 'vbscript', 'vnd.ms.radio',
  'ms-msdt', 'search-ms'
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

/**
 * The exact topics a magnet link may name: a BitTorrent v1 info hash (BEP 9:
 * 40 hex or 32 base32 characters) or a v2 one (BEP 52: a SHA-256 multihash,
 * `1220` then 64 hex characters). A hybrid torrent names one of each.
 */
const BTIH = /^urn:btih:(?:[0-9a-f]{40}|[a-z2-7]{32})$/i
const BTMH = /^urn:btmh:1220[0-9a-f]{64}$/i

/**
 * Every magnet parameter this browser will pass on to the OS: BEP 9's set
 * (`xt`, `dn`, `tr`, `xl`, `kt`, `ws`, `as`, `xs`, `x.pe`) plus `mt` and
 * `so`, in wide client use. A parameter outside it is refused rather than
 * passed through unexamined.
 */
const KNOWN_MAGNET_PARAMS: ReadonlySet<string> = new Set(['xt', 'dn', 'tr', 'xl', 'kt', 'ws', 'as', 'xs', 'x.pe', 'mt', 'so'])

/**
 * Whether a `magnet:` URL is well-formed enough to hand to the OS: no path
 * before its query, no parameter outside the known set, and one `xt` per
 * BitTorrent version, at least one, each a hash that version could have
 * produced. Anything a strict grammar does not recognise is refused rather
 * than passed to whatever the OS associates with the scheme (T23).
 */
function isWellFormedMagnetLink (parsed: URL): boolean {
  if (parsed.pathname !== '') return false
  const params = new URLSearchParams(parsed.search)
  for (const name of params.keys()) {
    if (!KNOWN_MAGNET_PARAMS.has(name)) return false
  }
  const xt = params.getAll('xt')
  const v1 = xt.filter((topic) => BTIH.test(topic)).length
  const v2 = xt.filter((topic) => BTMH.test(topic)).length
  return xt.length > 0 && v1 + v2 === xt.length && v1 <= 1 && v2 <= 1
}

/** Whether a page's link of this scheme may go to another program or app at all, whoever the person would pick. */
export function isHandableScheme (scheme: string): boolean {
  if (!SCHEME_GRAMMAR.test(scheme)) return false
  // A protocol's address loads in the browser (../shell/tab-view.ts), never in whatever app claims the scheme.
  return !(NEVER_EXTERNAL.has(scheme) || INTERNAL_SCHEME_PREFIXES.some((prefix) => scheme.startsWith(prefix)) || BUILTIN_ADDRESSES.servesScheme(scheme))
}

function schemeOfLink (url: string, bitcoinAllowed: (uri: string) => boolean): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  const scheme = parsed.protocol.slice(0, -1)
  if (!isHandableScheme(scheme)) return null
  if (scheme === 'magnet' && !isWellFormedMagnetLink(parsed)) return null
  if (scheme === 'bitcoin' && !bitcoinAllowed(url)) return null
  if (scheme === 'nostr' && !isWellFormedNostrUri(url)) return null
  return scheme
}

/**
 * The scheme to ask about, lower-cased and without its colon, or null for one the person is never asked about. This is the check for
 * a link given to a program or an app, so a `bitcoin:` link with a control, a bidirectional mark or any other character that draws as nothing or
 * as a blank in any parameter's value is refused.
 */
export function askableScheme (url: string): string | null {
  return schemeOfLink(url, isPlainBitcoinUri)
}

/** The scheme of a link the browser may read at all: `askableScheme`'s, except that a `bitcoin:` label and message may hold any character, since the payment sheet that reads them spells it. */
export function readableScheme (url: string): string | null {
  return schemeOfLink(url, isWellFormedBitcoinUri)
}

/** A `mailto:` link that names a file for the mail program to read, which some do from a link (`attach` and `attachment` take it as an attachment, `insert` as text for the body): it is never sent on without the question, whatever the scheme is set to. */
export function attachesAFile (url: string): boolean {
  if (!/^mailto:/iu.test(url)) return false
  try {
    return /[?&;](?:attach(?:ment)?|insert)\s*=/iu.test(decodeURIComponent(url))
  } catch {
    return true
  }
}

/** The longest link handed to an app: far past any real magnet or payment link, short enough that a page cannot queue megabytes in an app's inbox. */
export const MAX_ROUTED_URL_LENGTH = 4096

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

/** The page a link was clicked in, as a built-in that takes the link is told: the tab that holds it and the page's origin. */
export interface BuiltInLinkSource {
  readonly tab: PromptingTab
  readonly origin: string
}

/** Where a link of a scheme some app declares can go instead of the OS (d-0596). */
export interface LinkRouting<W> {
  /** Hands `url` to the built-in that is the active row of `scheme`, when there is one with a handler: true when it did, and then neither an app nor the system is asked. */
  builtIn?: (scheme: string, url: string, from: BuiltInLinkSource) => boolean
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

  return async function request (tab: PromptingTab, details: { externalURL?: string | undefined, requestingUrl?: string | undefined }, opened?: { readonly byPerson: boolean }): Promise<boolean> {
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

    state.prompting = true
    state.touched = false
    try {
      const question = { scheme, url, origin }
      const routing = deps.routing?.()
      // Read before anything below waits: a press the person made while the checks waited (a page's server can hold them for as long as it likes) never stands behind a link it did not precede.
      const toSystem = routing?.handsToSystem?.(scheme) === true && url.length <= MAX_ROUTED_URL_LENGTH && !attachesAFile(url) && pressHeld(tab, origin, opened?.byPerson)
      if (routing?.builtIn?.(scheme, url, { tab, origin }) === true) return false
      if (await deps.offered?.()?.(scheme, url, { tab, origin }) === true) return false
      // Past the built-in, the link goes to a program or an app, which draw nothing the person's sheet does.
      if (askableScheme(url) === null) return false
      // Only the question goes: the checks above stand, and a press of the person comes first, which a script's link has none of. Without one, or for a link too long to route, the person is asked.
      if (toSystem && spendPress(tab, opened?.byPerson)) return true
      const apps = routing === undefined || url.length > MAX_ROUTED_URL_LENGTH ? [] : await routing.appsFor(scheme)
      if (routing === undefined || apps.length === 0) return await deps.confirm(window, question, tab)
      const chosen = routing.defaultAmong(scheme, apps)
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
