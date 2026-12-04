// What a protocol is: the namespaces it serves, as plain data the shell can
// route and show, and the providers the verifier host runs for them.
// Rationale, and how to add one: README.md.

import { RESERVED_SCHEMES, RESERVED_TOP_LEVEL_DOMAINS, isFixedReservedScheme } from './reserved-names.js'
import { BUILTIN_ROW_IDS, isRowId } from './resolution/load-order.js'
import type { InstalledRow } from './resolution/load-order.js'
import type { DataGatherer, NameResolver, Namespace } from './resolution/providers.js'

/**
 * The one host suffix every address scheme is served under:
 * `https://<name>.<scheme>.orivon`. Routed to the verifier once, at launch,
 * so a scheme added later needs no new resolver rule.
 */
export const ADDRESS_SUFFIX = 'orivon'

/** What the shell says over a tab while one of a protocol's pages loads. The shell draws the screen; a protocol only words it. */
export interface LoadingScreen {
  /** One line, 1 to 48 characters. */
  readonly title: string
  /** A sentence under it, 1 to 140 characters. */
  readonly detail?: string
  /** The integration whose words these are, shown with them. Only the address table sets it, for a scheme an integration serves; a descriptor never does. */
  readonly by?: string
}

export interface ProtocolDescriptor {
  /** Lowercase letters, digits and hyphens: `'ipfs'`. */
  readonly id: string
  /** Address schemes, shown as `<scheme>://<name>` and served at `https://<name>.<scheme>.orivon`. */
  readonly schemes: readonly string[]
  /** Top-level domains whose names it resolves, each served at the name itself: `https://<name>.eth`. */
  readonly topLevelDomains: readonly string[]
  /** False for a protocol whose scheme names one thing and never a name to look up: `eth://vitalik.eth` is refused, not sent to the name's own origin. Default true. */
  readonly followsNames?: false
  /** Shown over a tab while a page of this protocol loads. */
  readonly loadingScreen?: LoadingScreen
  /** True for the one kind of protocol that serves no namespace: it holds only the rows every name loads from, whichever namespace its resolver answers. Such a protocol declares no scheme and no top-level domain, and no other protocol may be one. */
  readonly rowsOnly?: true
}

/**
 * A gatherer offered as one row of the person's load order (`resolution/load-order.ts`): the row's id, and the gatherer that loads the records of the row's type.
 * `installed` is present for the row an installed integration brought, whose id is the registry's (`<origin>#<declarationId>`) and whose type and name
 * are its own; a built-in row has both in `load-order.ts`.
 */
export interface LoadSource {
  readonly row: string
  readonly gatherer: DataGatherer
  readonly installed?: InstalledRow
  /**
   * The address scheme of what the row serves: a name whose records this row was tried for is shown under it (`<scheme>://<name>`). Left out, it is the first scheme of the
   * protocol the row is registered with, and none for a protocol that has none or whose scheme names one thing and never a name (`followsNames`); a row with none shows the name as its own `https` URL.
   */
  readonly scheme?: string
}

export interface Protocol {
  readonly descriptor: ProtocolDescriptor
  readonly resolvers: readonly NameResolver[]
  /** The rows of the person's load order this protocol can load, each with the gatherer that loads them. */
  readonly sources: readonly LoadSource[]
}

const ID = /^[a-z][a-z0-9-]{0,62}$/
/** A URL scheme that is also one DNS label, since it becomes a label of the host. */
export const SCHEME = /^[a-z][a-z0-9]{0,30}$/
export const LOADING_TITLE_LIMIT = 48
export const LOADING_DETAIL_LIMIT = 140
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTER = /[\x00-\x1f\x7f]/
const TOP_LEVEL_DOMAIN = /^[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/

export function namespacesOf (descriptor: ProtocolDescriptor): Namespace[] {
  return [
    ...descriptor.topLevelDomains.map((tld): Namespace => `.${tld}`),
    ...descriptor.schemes.map((scheme): Namespace => `${scheme}:`)
  ]
}

/** `text` trimmed, or a thrown error naming `what` when it is empty, over `limit` or holds a control character. */
function loadingText (id: string, what: string, text: string, limit: number): string {
  const trimmed = text.trim()
  if (trimmed.length === 0 || trimmed.length > limit || CONTROL_CHARACTER.test(trimmed)) {
    throw new Error(`protocol ${id}: loadingScreen ${what} must be 1 to ${String(limit)} characters with no control character`)
  }
  return trimmed
}

function describeLoadingScreen (id: string, screen: LoadingScreen): LoadingScreen {
  const title = loadingText(id, 'title', screen.title, LOADING_TITLE_LIMIT)
  return Object.freeze(screen.detail === undefined ? { title } : { title, detail: loadingText(id, 'detail', screen.detail, LOADING_DETAIL_LIMIT) })
}

/** Checks a descriptor and returns it frozen. Throws for one the shell could not route or show. */
export function describeProtocol (descriptor: ProtocolDescriptor): ProtocolDescriptor {
  const { id, schemes, topLevelDomains, loadingScreen } = descriptor
  if (!ID.test(id)) throw new Error(`protocol id ${JSON.stringify(id)} is not lowercase letters, digits and hyphens`)
  for (const scheme of schemes) {
    if (!SCHEME.test(scheme)) throw new Error(`protocol ${id}: scheme ${JSON.stringify(scheme)} is not lowercase letters and digits`)
    if (RESERVED_SCHEMES.has(scheme) || scheme.startsWith(ADDRESS_SUFFIX)) throw new Error(`protocol ${id}: scheme ${scheme} is reserved`)
  }
  for (const tld of topLevelDomains) {
    if (!TOP_LEVEL_DOMAIN.test(tld)) throw new Error(`protocol ${id}: ${JSON.stringify(tld)} is not a top-level domain`)
    if (RESERVED_TOP_LEVEL_DOMAINS.has(tld)) throw new Error(`protocol ${id}: .${tld} is reserved`)
  }
  const namespaces = namespacesOf(descriptor)
  if (descriptor.rowsOnly === true && namespaces.length > 0) throw new Error(`protocol ${id} holds only rows, so it serves no scheme and no top-level domain`)
  if (namespaces.length === 0 && descriptor.rowsOnly !== true) throw new Error(`protocol ${id} serves no scheme and no top-level domain`)
  if (new Set(namespaces).size !== namespaces.length) throw new Error(`protocol ${id} declares a namespace twice`)
  return Object.freeze({
    id,
    schemes: Object.freeze([...schemes]),
    topLevelDomains: Object.freeze([...topLevelDomains]),
    ...(descriptor.followsNames === false ? { followsNames: false as const } : {}),
    ...(descriptor.rowsOnly === true ? { rowsOnly: true as const } : {}),
    ...(loadingScreen === undefined ? {} : { loadingScreen: describeLoadingScreen(id, loadingScreen) })
  })
}

/**
 * The one way a protocol is registered: its descriptor with the providers
 * that serve it. Throws when a resolver answers a namespace the descriptor
 * does not declare, because the shell routes and shows by the descriptor alone.
 */
export function defineProtocol (descriptor: ProtocolDescriptor, providers: { readonly resolvers?: readonly NameResolver[], readonly sources?: readonly LoadSource[] }): Protocol {
  const checked = describeProtocol(descriptor)
  const declared = new Set(namespacesOf(checked))
  const resolvers = providers.resolvers ?? []
  for (const resolver of resolvers) {
    const stray = resolver.namespaces.find((namespace) => !declared.has(namespace))
    if (stray !== undefined) throw new Error(`protocol ${checked.id}: resolver ${resolver.id} answers ${stray}, which the protocol does not declare`)
  }
  const sources = providers.sources ?? []
  for (const [index, source] of sources.entries()) {
    if (source.installed === undefined) {
      if (!ID.test(source.row)) throw new Error(`protocol ${checked.id}: source row ${JSON.stringify(source.row)} is not lowercase letters, digits and hyphens`)
      if (!(BUILTIN_ROW_IDS as readonly string[]).includes(source.row)) throw new Error(`protocol ${checked.id}: ${source.row} is not a row of the load order`)
    } else if (!isRowId(source.row) || (BUILTIN_ROW_IDS as readonly string[]).includes(source.row)) {
      throw new Error(`protocol ${checked.id}: ${JSON.stringify(source.row)} is not the id of a row an installed integration brought`)
    }
    if (sources.findIndex((other) => other.row === source.row) !== index) throw new Error(`protocol ${checked.id} declares the row ${source.row} twice`)
    if (source.scheme !== undefined && (!SCHEME.test(source.scheme) || isFixedReservedScheme(source.scheme))) throw new Error(`protocol ${checked.id}: the scheme ${JSON.stringify(source.scheme)} of row ${source.row} is not one an address can have`)
  }
  const own = checked.followsNames === false ? undefined : checked.schemes[0]
  return Object.freeze({
    descriptor: checked,
    resolvers: [...resolvers],
    sources: Object.freeze(sources.map((source) => {
      const scheme = source.scheme ?? own
      return Object.freeze({ row: source.row, gatherer: source.gatherer, ...(source.installed !== undefined && { installed: Object.freeze({ ...source.installed }) }), ...(scheme !== undefined && { scheme }) })
    }))
  })
}
