// Where an install starts. A person reaches it from three places: the site-info popover of the site they are on ('Brings its
// own' offers one of its integrations), the Integrations page ('Add from a site...' takes a typed address), and the sheet that
// finds a provider for a code (which offers a catalogue's site). Each only decides which site to ask and which of its
// integrations; the plan, the checks, the one question and the writes are the install's (`./install-runner.ts`). Also the
// integrations a site added, which its Delete offers to take away. Plain TypeScript, no Electron.
import { originFromUrl } from '../../broker/policy/origin.js'
import type { DialogCaller } from '../consent/request-grant.js'
import { isWidgetKey } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { WIDGET_WORDS, privateWindow, typeWords } from './install-refusals.js'
import type { InstallRunRequest, InstallRunResult } from './install-runner.js'
import type { IntegrationsService } from './integrations-service.js'
import { isChoiceRow } from './link-scheme-rows.js'

/** The longest address accepted: what the browser holds for one origin is bounded the same way. */
const MAX_ADDRESS_LENGTH = 2048

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i
/** A bare host starts with a character of the host: no slash, so '//site' is no address, and no blank. */
const BARE_HOST = /^[^\s/\\?#@]+/
const BLANK_OR_CONTROL = /[\s\u0000-\u001f\u007f]/

export type InstallAddress =
  | { readonly ok: true, readonly address: string }
  | { readonly ok: false, readonly words: string }

const notASite = (): InstallAddress => ({ ok: false, words: 'That is not the address of a site. Type a name such as bisq.eth, or an https address.' })

/** An address of content or of anything else that is no website: its scheme names no publisher, so it can offer no integration. */
const noPublisher = (protocol: string): InstallAddress => ({ ok: false, words: `${protocol}// addresses cannot name a publisher, so no integration can be added from one. Type a name such as bisq.eth, or an https address.` })

/**
 * The address a person typed, as the origin of the site it names with a slash after it: `bisq.eth` and `https://bisq.eth/page`
 * are the same site. Only http and https name a site that can offer integrations, and an address that carries a user name or
 * a password, or any blank, is not one.
 */
export function installAddress (typed: unknown): InstallAddress {
  if (typeof typed !== 'string') return notASite()
  const text = typed.trim()
  if (text === '' || text.length > MAX_ADDRESS_LENGTH || BLANK_OR_CONTROL.test(text)) return notASite()
  const schemed = SCHEME.test(text)
  if (!schemed && !BARE_HOST.test(text)) return notASite()
  let parsed: URL
  try {
    parsed = new URL(schemed ? text : `https://${text}`)
  } catch {
    return notASite()
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return schemed ? noPublisher(parsed.protocol) : notASite()
  if (parsed.username !== '' || parsed.password !== '') return notASite()
  const origin = originFromUrl(parsed.href)
  return origin === null ? notASite() : { ok: true, address: `${origin}/` }
}

/** The origin, without the slash after it, of the site a listed address names, which an install adds integrations from. Throws when the address is no site's. */
export function originOf (site: { readonly address: string }): string {
  const parsed = installAddress(site.address)
  if (!parsed.ok) throw new Error(`${site.address} is not the address of a site`)
  return parsed.address.replace(/\/$/, '')
}

/** An integration a site added: enough for a person to know what a Delete of the site takes with it. */
export interface ProvidedIntegration {
  /** `<origin>#<declarationId>`, what the removal takes. */
  readonly id: string
  readonly name: string
  /** The type in the words a person reads: "Web3 Score". */
  readonly typeWords: string
  /** The principal it runs as; a widget runs as its site and has none. */
  readonly principal?: string
}

/**
 * The rows installed from `origin`, once each (a row is kept for every key a declaration lists), in the order the registry lists them. Never a
 * built-in, and never the row the browser made to remember the app a kind of link opens in: that is a choice, not an installed integration. A private
 * window is not hidden here: what the private window carries for the site (only the integrations allowed there) is spared by a Delete made in it.
 */
export function installedFrom (entries: readonly IntegrationEntry[], origin: string): IntegrationEntry[] {
  const seen = new Set<string>()
  const installed: IntegrationEntry[] = []
  for (const entry of entries) {
    if (entry.builtIn || entry.origin !== origin || seen.has(entry.id) || isChoiceRow(entry)) continue
    seen.add(entry.id)
    installed.push(entry)
  }
  return installed
}

/**
 * The integrations installed from `origin`, which a Delete of the site offers to keep or take away, once each, in the order the registry lists them.
 * A library is not one: it can be neither kept nor removed on its own, and goes with the last integration of its site (`librariesOf`). A private window
 * lists none: the profile's integrations are neither shown nor removed there.
 */
export function providedBy (integrations: Pick<IntegrationsService, 'entries' | 'privateSession'>, origin: string): readonly ProvidedIntegration[] {
  if (integrations.privateSession) return []
  return installedFrom(integrations.entries(), origin).filter((entry) => entry.type !== 'library').map((entry): ProvidedIntegration => ({
    id: entry.id,
    name: entry.name,
    typeWords: entry.widget === undefined ? typeWords(entry.type) : WIDGET_WORDS,
    ...(entry.principal === undefined ? {} : { principal: entry.principal })
  }))
}

/** A library installed from a site, as the Delete question names it. */
export interface InstalledLibrary {
  readonly id: string
  readonly name: string
}

/** What a Delete needs to know of the kept rows and records of a site: whether the set-aside it offers frees the site. */
type KeptView = Partial<Pick<IntegrationsService, 'keptHoldOf'>>

/** Whether setting aside what is kept for `origin` leaves nothing that holds it: something is kept for it, and nothing else this build cannot read is. */
function freedBySetAside (integrations: KeptView, origin: string): boolean {
  const hold = integrations.keptHoldOf?.(origin)
  return hold !== undefined && hold.records > 0 && !hold.stays
}

/**
 * The libraries installed from `origin`, which go with the last integration of the site that goes. A private window lists none, and neither does a
 * site that holds a row this build cannot read: that row may be one of its libraries, or an integration that uses one, so none is let go of. With
 * `setAside`, a Delete that sets the rows and records kept for the site aside, the site holds nothing then when that frees it, so its libraries are listed.
 */
export function librariesOf (integrations: Pick<IntegrationsService, 'entries' | 'privateSession' | 'holdsUnreadable'> & KeptView, origin: string, setAside = false): InstalledLibrary[] {
  const held = integrations.holdsUnreadable(origin) && !(setAside && freedBySetAside(integrations, origin))
  return integrations.privateSession || held ? [] : installedFrom(integrations.entries(), origin).filter((entry) => entry.type === 'library').map(({ id, name }) => ({ id, name }))
}

/** The ids of the libraries installed from `origin`: what a removal that is asked for now may release of the site, so a library added while it waits its turn is not. */
export function libraryIdsOf (integrations: Pick<IntegrationsService, 'entries' | 'privateSession' | 'holdsUnreadable'> & KeptView, origin: string, setAside = false): ReadonlySet<string> {
  return new Set(librariesOf(integrations, origin, setAside).map((library) => library.id))
}

/** What 'Add from a site...' answers: it is the Integrations page's reply, so the reasons are the page's. A person who declined the question has done nothing wrong, so that is `ok`. */
export type InstallFromReply =
  | { readonly ok: true }
  | { readonly ok: false, readonly reason: 'invalid-request' | 'private-session' | 'failed', readonly detail?: string }

/** What 'Add to browser' of the popover answers. */
export interface AddOneReply {
  readonly outcome: 'installed' | 'cancelled' | 'refused'
  /** Why it was refused, in the words a person reads. */
  readonly words?: string
}

export interface InstallEntryPoints {
  /** Adds what the site at the typed `address` offers, in the tab that asked. Refused in a private window before anything is read. */
  readonly installFrom: (address: unknown, caller?: DialogCaller) => Promise<InstallFromReply>
  /** Adds the one integration `id` of the site at `origin` (the popover's 'Add to browser'). */
  readonly addOne: (origin: string, id: string, caller?: DialogCaller) => Promise<AddOneReply>
}

export interface InstallEntryDeps {
  readonly install: { readonly install: (request: InstallRunRequest) => Promise<InstallRunResult> }
  readonly integrations: Pick<IntegrationsService, 'privateSession'>
  /** Adds the widgets of a site, which are not declarations: an id that names one (`widget:<id>`) is theirs. */
  readonly widgets?: { readonly add: (origin: string, rowId: string, caller?: DialogCaller) => Promise<AddOneReply> }
}

const FAILED_WORDS = 'Orivon could not add it.'

const wordsOf = (result: Extract<InstallRunResult, { outcome: 'refused' }>): string => result.refusals.map((refusal) => refusal.words).join(' ')

export function createInstallEntryPoints (deps: InstallEntryDeps): InstallEntryPoints {
  const run = async (request: InstallRunRequest): Promise<InstallRunResult | undefined> => {
    try {
      return await deps.install.install(request)
    } catch (error) {
      console.error('[integrations] an install started from a person failed:', error)
      return undefined
    }
  }
  return {
    async installFrom (typed, caller) {
      // Before the address is read: a private window answers the same whatever was typed.
      if (deps.integrations.privateSession) return { ok: false, reason: 'private-session', detail: privateWindow().words }
      const parsed = installAddress(typed)
      if (!parsed.ok) return { ok: false, reason: 'invalid-request', detail: parsed.words }
      const result = await run({ hintedUrl: parsed.address, ...(caller === undefined ? {} : { caller }) })
      if (result === undefined) return { ok: false, reason: 'failed' }
      if (result.outcome !== 'refused') return { ok: true }
      return { ok: false, reason: 'failed', detail: wordsOf(result) }
    },
    async addOne (origin, id, caller) {
      if (deps.integrations.privateSession) return { outcome: 'refused', words: privateWindow().words }
      if (isWidgetKey(id)) return deps.widgets === undefined ? { outcome: 'refused', words: FAILED_WORDS } : await deps.widgets.add(origin, id, caller)
      const result = await run({ hintedUrl: `${origin}/`, ids: [id], ...(caller === undefined ? {} : { caller }) })
      if (result === undefined) return { outcome: 'refused', words: FAILED_WORDS }
      if (result.outcome === 'refused') return { outcome: 'refused', words: wordsOf(result) }
      return { outcome: result.outcome }
    }
  }
}
