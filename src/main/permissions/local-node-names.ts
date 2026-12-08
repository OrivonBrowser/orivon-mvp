// The nodes the Browser-wide panel of the tunnels popup speaks of in its switch ("Also use for <these> nodes"): whether any network node runs, and one name for each
// installed network node whose declaration says it runs here, taken from the module of the first code it answers, or from its own name when no module of the
// browser describes that code. Pure over the registry's rows.
import { moduleCodeOf } from '../../broker/policy/standard-code.js'
import type { RevocationOf } from '../../integrations/claimed-schemes.js'
import { runsHost } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'

/** The title of the module that defines `code`, or undefined when no module of the browser does. */
export type ModuleTitleOf = (code: string) => string | undefined

/**
 * Whether the setting for the nodes decides anything: a network node's host runs, and the route puts every such host on the tunnel that setting names or leaves it direct
 * (`nodeHost` of the route's options), whether or not the node runs on this computer. A row Orivon turned off, a placeholder and a row that is off run no host.
 */
export function networkNodeRuns (entries: readonly IntegrationEntry[], revocationOf: RevocationOf): boolean {
  return entries.some((entry) => entry.type === 'network-node' && entry.principal !== undefined && entry.placeholder !== true && runsHost(entry, false) && revocationOf(entry) === undefined)
}

/** The names of the local nodes, each once, in the order of the rows: a node Orivon turned off, or one that is only a placeholder, is not named. */
export function localNodeNames (entries: readonly IntegrationEntry[], revocationOf: RevocationOf, titleOf: ModuleTitleOf): string[] {
  const names = new Set<string>()
  for (const entry of entries) {
    const declaration = entry.declaration
    if (entry.placeholder === true || entry.type !== 'network-node' || declaration?.type !== 'network-node' || declaration.local !== true || revocationOf(entry) !== undefined) continue
    const first = declaration.codes[0]
    const code = first === undefined ? undefined : moduleCodeOf(first)
    names.add((code === undefined ? undefined : titleOf(code)) ?? entry.name)
  }
  return [...names]
}
