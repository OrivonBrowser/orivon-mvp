// Which integrations will serve what is typed in the address bar, started before Enter so their pages and nodes are up by then. No integration
// is named here: each is read from the rows the verifier is configured with. No `electron` import.
import type { ProtocolAddresses } from '../../protocols/address.js'
import type { LoadRow } from '../../protocols/resolution/load-order.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { rootZoneHolds } from '../../protocols/reserved-names.js'
import type { TabTunnelChoice } from '../route/tab-tunnel.js'
import { typedHost } from './verifier-access.js'

/** How long after a start of an integration typing asks for it again. */
export const WARM_AGAIN_MS = 10_000

export interface WarmDeps {
  readonly addresses: Pick<ProtocolAddresses, 'servedUrl' | 'servedName' | 'schemeEndpoint' | 'onIntegrationPath' | 'originFor'>
  /** Whether a load of the site at `origin`, from a tab with `choice`, would leave by a tunnel. */
  readonly onTunnel: (origin: string, choice: TabTunnelChoice | undefined) => boolean
  /** The first name resolver that is on for `name`'s group, with the codes its declaration uses; `every` when the group is that of every name (`*`), the domain having none of its own. */
  readonly resolver: (name: string) => { readonly provider?: string | undefined, readonly uses: readonly string[], readonly every?: boolean } | undefined
  /** The providers of a code, in the person's order. */
  readonly providers: (code: string) => readonly string[]
  /** The integration that claims a scheme. */
  readonly schemeClaimant: (scheme: string) => string | undefined
  /** The scheme the browser last showed a name under. */
  readonly nameScheme: (name: string) => string | undefined
  readonly loadOrder: () => readonly LoadRow[]
  /** The rows of "Load sites from" an integration reads, with its reader; none that is idle. */
  readonly contentRows: () => ReadonlyArray<{ readonly id: string, readonly reader: string }>
  readonly failing: (principal: string) => boolean
  /** Starts the integration's host, or finds it live. */
  readonly start: (principal: string) => Promise<unknown>
  /** Starts the node on this computer that the load order's row `row` reads through, when there is one. Asked only for a row that is On. */
  readonly startNode: (row: string) => void
  readonly now?: () => number
}

/** Returns what is called with each thing typed. Anything that is not a Web3 address or name starts nothing. */
export function createWarmReaders (deps: WarmDeps): (typed: string, choice?: TabTunnelChoice) => void {
  const now = deps.now ?? Date.now
  const warmed = new Map<string, number>()

  /** Whether `what` was not asked for lately, which it is now. */
  function due (what: string): boolean {
    const last = warmed.get(what)
    if (last !== undefined && now() - last < WARM_AGAIN_MS) return false
    warmed.set(what, now())
    return true
  }

  function start (principal: string | undefined): void {
    if (principal === undefined || parsePrincipal(principal)?.kind !== 'integration' || deps.failing(principal) || !due(principal)) return
    // Quiet: the load reports what a host that does not start means.
    void deps.start(principal).catch(() => {})
  }

  /** The first row of the person's order that is On and reads content, of the integration `claimant` when one is given. */
  function onRow (claimant: string | undefined): { readonly id: string, readonly reader: string } | undefined {
    const readers = new Map(deps.contentRows().map((row) => [row.id, row.reader]))
    for (const row of deps.loadOrder()) {
      const reader = row.mode === 'on' ? readers.get(row.id) : undefined
      if (reader !== undefined && (claimant === undefined || reader === claimant)) return { id: row.id, reader }
    }
    return undefined
  }

  /** The row that would read the content of `name`: the first that is On, or the first On row of the scheme it was last shown under. */
  function contentRow (name: string): { readonly id: string, readonly reader: string } | undefined {
    const shown = deps.nameScheme(name)
    const claimant = shown === undefined ? undefined : deps.schemeClaimant(shown)
    return shown !== undefined && claimant === undefined ? undefined : onRow(claimant)
  }

  function startRow (row: { readonly id: string, readonly reader: string }): void {
    start(row.reader)
    if (due(`row ${row.id}`)) deps.startNode(row.id)
  }

  return (typed, choice) => {
    const served = deps.addresses.servedUrl(typed)
    const url = served === undefined ? undefined : new URL(served)
    const host = url?.hostname ?? typedHost(typed)
    if (host === undefined) return
    const label = deps.addresses.servedName(host)
    const endpoint = deps.addresses.schemeEndpoint(host)
    const scheme = endpoint ?? (label?.namespace.endsWith(':') === true ? label.namespace.slice(0, -1) : undefined)
    if (scheme !== undefined) {
      const name = endpoint === undefined ? label?.name : url?.pathname.split('/')[1]
      const origin = (name === undefined ? undefined : deps.addresses.originFor(scheme, name)) ?? `https://${host}`
      if (deps.onTunnel(origin, choice)) return
      const claimant = deps.schemeClaimant(scheme)
      // An integration whose content is read by rows of the person's order is started only for one that is On.
      if (!deps.contentRows().some((row) => row.reader === claimant)) { start(claimant); return }
      const row = onRow(claimant)
      if (row !== undefined) startRow(row)
      return
    }
    if (!deps.addresses.onIntegrationPath(host) || deps.onTunnel(`https://${host}`, choice)) return
    const resolver = deps.resolver(host)
    // A Web2 address is not a name to look up just because a resolver is asked about every name.
    if (resolver?.every === true && rootZoneHolds(host.slice(host.lastIndexOf('.') + 1))) return
    start(resolver?.provider)
    for (const code of resolver?.uses ?? []) start(deps.providers(code).find((provider) => !deps.failing(provider)))
    const row = contentRow(host)
    if (row !== undefined) startRow(row)
  }
}
