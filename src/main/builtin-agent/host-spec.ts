// What it takes to start the host of the built-in agent: the same HostSpec an installed agent's host is started from, read from the same
// registry row. The two differ in one place, where the files come from: the browser's own embedded bundle, pinned when the browser was built,
// where an installed agent's come from the pin the person accepted. Everything else a spec carries is the installed agent's: its kind, its network
// (read from the record, as for every row, and none for a type of the logic class), no background run, a session of its own and the seal that session
// puts on every page.
import { integrationPrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import { AGENT_DECLARATION_ID, AGENT_ORIGIN, AGENT_ROW_ID } from '../../builtin-agent/declaration.js'
import { allowedInPrivateWindows, runsHost } from '../../integrations/registry-model.js'
import { entryCanonicalPath } from '../../loader/fetch/bundle.js'
import type { HostSource } from '../integration-host/host-handler.js'
import type { HostSpec } from '../integration-host/host-pool.js'
import { hostEgress } from '../integrations/egress-grant.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { embeddedBundle } from './embedded.js'
import { embeddedStorage } from '../shipped-bundle/storage.js'

/** The principal of the built-in agent: the one the browser's own files hold, since no site can be published at the origin it is built from. */
export const AGENT_PRINCIPAL: Principal = integrationPrincipal(AGENT_ORIGIN, AGENT_DECLARATION_ID) as Principal

let held: HostSource | undefined

/** The files of the built-in agent, as the host of a session serves them. Throws when the build carries none. */
export function builtinHostSource (): HostSource {
  if (held === undefined) {
    const bundle = embeddedBundle()
    held = { storage: embeddedStorage(bundle), bundleHash: bundle.bundleHash }
  }
  return held
}

/**
 * The spec of the built-in agent's host, or null when `principal` is not its principal, its row lets no host run (`runsHost`, which takes
 * the switch for AI agents), the row does not carry the declaration the browser ships, or the build has no files for it.
 */
export function builtinAgentSpec (integrations: Pick<IntegrationsService, 'entries' | 'grants'>, principal: Principal, agentsOn: boolean, source: () => HostSource = builtinHostSource, log: (message: string) => void = () => {}): HostSpec | null {
  if (principal !== AGENT_PRINCIPAL) return null
  const row = integrations.entries().find((entry) => entry.builtIn && entry.id === AGENT_ROW_ID && entry.principal === principal)
  const declaration = row?.declaration
  if (row === undefined || declaration?.type !== 'ai-agent' || row.origin !== AGENT_ORIGIN || !runsHost(row, agentsOn)) return null
  const path = entryCanonicalPath(AGENT_ORIGIN, declaration.entry ?? '')
  if (path === null) return null
  try {
    return {
      principal,
      origin: AGENT_ORIGIN,
      declarationId: declaration.id,
      kind: 'installed',
      allowedInPrivate: allowedInPrivateWindows(row),
      background: false,
      ...hostEgress(integrations, principal),
      provides: {},
      tunnel: false,
      agent: true,
      entryUrl: `${AGENT_ORIGIN}${path}`,
      source: source()
    }
  } catch (error) {
    log(`[builtin-agent] its host cannot start: ${String(error)}`)
    return null
  }
}
