// What it takes to start the host of an integration the browser ships: the HostSpec an installed integration's host is started from, read from the same
// registry row. The two differ in one place, where the files come from: the browser's own embedded bundle, pinned when the browser was built, where an
// installed one's come from the pin the person accepted. Everything else a spec carries is the installed one's: its kind, its network (read from the record, as
// for every row), no background run, a session of its own and the seal that session puts on every page.
import { integrationPrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import { idleMsFor } from '../../integrations/lifetime.js'
import { allowedInPrivateWindows, runsHost } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { entryCanonicalPath } from '../../loader/fetch/bundle.js'
import type { HostSource } from '../integration-host/host-handler.js'
import type { HostSpec } from '../integration-host/host-pool.js'
import { hostHasNet } from '../integrations/declared-sockets.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import type { EmbeddedBundle } from './assemble.js'
import { embeddedStorage } from './storage.js'

/** What one shipped integration's host is started from, and where it differs from another's. `Input` is what the caller of `spec` also hands over. */
export interface ShippedHostConfig<Input> {
  /** The name its log lines carry. */
  readonly name: string
  /** The origin its bundle is served at, and the id its declaration has inside it: no site can be published at the origin it is built from. */
  readonly origin: string
  readonly declarationId: string
  /** The id of the registry row that describes it. */
  readonly rowId: string
  /** The type its row's declaration must have. */
  readonly type: NonNullable<IntegrationEntry['declaration']>['type']
  /** The files this build carries for it. */
  readonly bundle: () => EmbeddedBundle
  /** Whether AI agents are switched on, as the row's `runsHost` is asked it. */
  readonly agentsOn: (input: Input) => boolean
  /** What its page may provide, given the declaration and what the caller of `spec` handed over. */
  readonly provides: (declaration: NonNullable<IntegrationEntry['declaration']>, input: Input) => Readonly<Record<string, readonly string[]>>
  /** Set for an AI agent: only its host is given the agent's surface. */
  readonly agent?: true
}

export interface ShippedHost<Input> {
  /** The principal of the integration: the one the browser's own files hold. */
  readonly principal: Principal
  /** The files of the integration, as the host of a session serves them. Throws when the build carries none. */
  readonly source: () => HostSource
  /**
   * The spec of the integration's host, or null when `principal` is not its principal, its row lets no host run (`runsHost`), the row does not carry the
   * declaration the browser ships, or the build has no files for it. `source` is the files; `log` hears why a host cannot start.
   */
  readonly spec: (integrations: Pick<IntegrationsService, 'entries' | 'grants'>, principal: Principal, input: Input, source?: () => HostSource, log?: (message: string) => void) => HostSpec | null
}

/** The host of one shipped integration, as `config` describes it. */
export function shippedHost<Input> (config: ShippedHostConfig<Input>): ShippedHost<Input> {
  const { name, origin, declarationId, rowId, type, bundle, agentsOn, provides, agent } = config
  const own = integrationPrincipal(origin, declarationId) as Principal
  let held: HostSource | undefined
  const source = (): HostSource => {
    if (held === undefined) {
      const files = bundle()
      held = { storage: embeddedStorage(files), bundleHash: files.bundleHash }
    }
    return held
  }
  const spec: ShippedHost<Input>['spec'] = (integrations, principal, input, from = source, log = () => {}) => {
    if (principal !== own) return null
    const row = integrations.entries().find((entry) => entry.builtIn && entry.id === rowId && entry.principal === principal)
    const declaration = row?.declaration
    if (row === undefined || declaration?.type !== type || row.origin !== origin || !runsHost(row, agentsOn(input))) return null
    const path = entryCanonicalPath(origin, declaration.entry ?? '')
    if (path === null) return null
    try {
      return {
        principal,
        origin,
        declarationId: declaration.id,
        kind: 'installed',
        allowedInPrivate: allowedInPrivateWindows(row),
        background: false,
        egress: hostHasNet(integrations, principal),
        provides: provides(declaration, input),
        tunnel: false,
        idleMs: idleMsFor(declaration),
        ...(agent === true ? { agent } : {}),
        entryUrl: `${origin}${path}`,
        source: from()
      }
    } catch (error) {
      log(`[${name}] its host cannot start: ${String(error)}`)
      return null
    }
  }
  return { principal: own, source, spec }
}
