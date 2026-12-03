// Which address, and which session's partition, an `orivon.fetch` read goes to: decided by the functions a tab decides with and by nothing of its own, so a change in
// how a tab loads an address reaches this read without an edit here (DESIGN.md says why that is the rule). Pure over the functions it is handed; the caller passes the real ones.
import type { LoadTarget } from '../browsing/load-target.js'
import { NO_SEARCH_ENGINE } from '../browsing/omnibox.js'
import type { OmniboxResult } from '../browsing/omnibox.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { SCHEME } from '../../protocols/protocol.js'
import { isFixedReservedScheme } from '../../protocols/reserved-names.js'
import { MAX_ADDRESS_LENGTH, writtenAddressRefusal } from '../route/public-read/address-fence.js'
import type { TabTunnelChoice } from '../route/tab-tunnel.js'

/** What a read is planned with: the three functions of a tab's load (`typedAddress`, `loadTarget`, `partitionForTab`), the address bar's gateway rule, and the calling tab's tunnel choice. */
export interface PlanDeps {
  readonly typedAddress: (raw: string, searchUrl: ((query: string) => string | undefined) | undefined, gatewayTarget?: (url: string) => string | undefined) => OmniboxResult
  readonly loadTarget: (url: string, gateway?: (url: string) => string | undefined) => LoadTarget
  readonly partitionForTab: (target: string, choice: TabTunnelChoice | undefined) => string | undefined
  /** The `.eth` address a gateway address stands for (`gatewayRedirectFor` over the settings), or none when the setting is off. */
  readonly gateway: ((url: string) => string | undefined) | undefined
  /** The tunnel choice of the tab the read is made for, undefined for a tab with none. */
  readonly choice: TabTunnelChoice | undefined
  /** The ports a read may name beside the scheme's own on a name the engine decides: none outside a test build. */
  readonly extraPorts?: () => readonly string[]
}

/**
 * `go`: request `url` (the address a tab would load, with no fragment, which is never sent) in the session of `partition` (undefined is the shared one).
 * `invalid`: the caller's own text is not an address a read takes. `unavailable`: it is one that may work later or not at all, which says nothing about this computer.
 */
export type Planned =
  | { readonly kind: 'go', readonly url: string, readonly partition: string | undefined }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'unavailable' }

const INVALID: Planned = { kind: 'invalid' }
const UNAVAILABLE: Planned = { kind: 'unavailable' }

/** `scheme://`: the form an address on a protocol's scheme is written in. */
const SCHEME_ADDRESS = /^\s*([A-Za-z][A-Za-z0-9+.-]*):\/\//

/** Whether `input` is written on a scheme that no integration serves now but one could: a scheme no browser or internet protocol keeps, and none a protocol serves already. */
function isUnservedScheme (input: string): boolean {
  const scheme = SCHEME_ADDRESS.exec(input)?.[1]?.toLowerCase()
  return scheme !== undefined && SCHEME.test(scheme) && !isFixedReservedScheme(scheme) && !BUILTIN_ADDRESSES.servesScheme(scheme)
}

/** Whether `url`, as written, is one a read must never send: credentials, too long, this computer or a network behind it, or a port other than the scheme's on a name the engine decides. */
function refusedAsWritten (url: URL, extraPorts: readonly string[]): boolean {
  const ports = BUILTIN_ADDRESSES.onIntegrationPath(url.hostname) ? [url.port] : extraPorts
  return writtenAddressRefusal(url, ports) !== undefined
}

function parsed (text: string, base?: string): URL | undefined {
  try {
    return new URL(text, base)
  } catch {
    return undefined
  }
}

/** Plans the read of `loaded`, the address a tab would load, after `written` (the address before the gateway rule) passed the same checks; `refused` is what a refusal is called. */
function settle (written: string, loaded: string, deps: PlanDeps, refused: Planned): Planned {
  const asWritten = parsed(written)
  const url = parsed(loaded)
  if (asWritten === undefined || url === undefined) return refused
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || (asWritten.protocol !== 'http:' && asWritten.protocol !== 'https:')) return refused
  const extraPorts = deps.extraPorts?.() ?? []
  if (refusedAsWritten(asWritten, extraPorts) || refusedAsWritten(url, extraPorts)) return refused
  url.hash = ''
  return { kind: 'go', url: url.href, partition: deps.partitionForTab(url.href, deps.choice) }
}

/**
 * Plans the read of `input`, the text a page gave: read as the address bar reads typed text (`typedAddress`, gateway rule included), so a bare domain goes where a tab typing it
 * would go. Text the bar would search for or refuse is `invalid`, except an address written on a scheme nothing serves now, which is `unavailable`: installing an integration may make it work.
 */
export function planFetch (input: unknown, deps: PlanDeps): Planned {
  if (typeof input !== 'string' || input.length > MAX_ADDRESS_LENGTH) return INVALID
  const typed = deps.typedAddress(input, undefined, deps.gateway)
  // The refusal while no engine is open is text the bar would search for: whether an engine is open says nothing about the text.
  if (typed.kind === 'reject' && typed.reason !== NO_SEARCH_ENGINE) return INVALID
  if (typed.kind === 'search' || typed.kind === 'reject') return isUnservedScheme(input) ? UNAVAILABLE : INVALID
  // The gateway rule drops credentials with the rest of the gateway's address, so the address is judged as written too.
  const written = deps.gateway === undefined ? typed : deps.typedAddress(input, undefined)
  return written.kind === 'reject' || written.kind === 'search' ? INVALID : settle(written.url, typed.url, deps, INVALID)
}

/**
 * Plans the next hop of a read, `location` being a redirect's address against `base`, the address that answered: loaded as a link or redirect of a tab loads (`loadTarget`, with the
 * gateway rule), so a redirect to a scheme address is served as a tab serves it. A hop is never the caller's own text, so every refusal is `unavailable`, with nothing to say which.
 */
export function planHop (location: string, base: string, deps: PlanDeps): Planned {
  const href = parsed(location, base)?.href
  if (href === undefined) return UNAVAILABLE
  const asWritten = deps.loadTarget(href).url
  return settle(asWritten, deps.gateway === undefined ? asWritten : deps.loadTarget(href, deps.gateway).url, deps, UNAVAILABLE)
}
