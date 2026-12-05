// How the node a code reads through is doing, as the one word a view that only waits on it needs: the first row that is on for the code, in the
// person's order, said by the row's own health. No row on, or one that needs something done or is failing, is off; a row still starting is starting.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { BuiltinHealth } from './builtin-health.js'

export type NodeWord = 'on' | 'starting' | 'off'

export function nodeWordOf (code: string, entries: readonly IntegrationEntry[], health: Pick<BuiltinHealth, 'healthOf'> | undefined): NodeWord {
  const row = entries.filter((entry) => entry.type === 'network-node' && entry.key === code && entry.state === 'on').sort((a, b) => a.order - b.order)[0]
  const status = row === undefined ? undefined : health?.healthOf(row).status
  return row === undefined || status === 'needs-setup' || status === 'failing' ? 'off' : status === 'starting' ? 'starting' : 'on'
}
