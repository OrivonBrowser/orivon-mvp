// What the Web3 Score providers say of the nodes an install brings, asked for the install question's "Integration:" line.
import type { ConnectionRating } from '../standards/connection-levels.js'
import type { InstallRunDeps } from './install-runner.js'
import type { PlanItem } from './install-plan.js'
import { identityOfDeclared } from './integration-verdicts.js'

/** What the Web3 Score providers say of each node an install from the site at `origin` brings, which they file under the identity its row will have once it is added (`identityOfDeclared`). A provider that cannot be asked, or a node nothing names, leaves it unrated. */
export async function connectionsOf (deps: Pick<InstallRunDeps, 'connectionOf'>, origin: string, bundleHash: string | undefined, items: readonly PlanItem[]): Promise<ReadonlyMap<string, ConnectionRating | 'not rated'>> {
  const rated = await Promise.all(items.filter((item) => item.declaration.type === 'network-node').map(async (item): Promise<readonly [string, ConnectionRating | 'not rated']> => {
    const identity = identityOfDeclared(item.declaration, item.declarationHash, bundleHash)
    try {
      return [item.id, identity === undefined ? 'not rated' : await deps.connectionOf?.(identity, origin) ?? 'not rated']
    } catch {
      return [item.id, 'not rated']
    }
  }))
  return new Map(rated)
}
