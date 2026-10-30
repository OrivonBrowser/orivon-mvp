// The load order a running shell has kept, read from the profile's registry file: the data-gathering built-ins in the
// person's order, as the text form `encodeLoadOrder` gives. A spec that moves or switches a row checks it against this.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { encodeLoadOrder, loadEntryId, loadTableOf, BUILTIN_ROW_IDS } from '../../src/protocols/resolution/load-order.js'
import type { TableSource } from '../../src/protocols/resolution/load-order.js'

interface StoredChoice { readonly id?: unknown, readonly key?: unknown, readonly order?: unknown, readonly state?: unknown }

/** The saved load order of the profile `userData`, or undefined when the registry has not been written yet. */
export function savedLoadOrderOf (userData: string): string | undefined {
  let entries: StoredChoice[]
  try {
    entries = (JSON.parse(readFileSync(join(userData, 'integrations', 'builtins.json'), 'utf8')) as { entries?: StoredChoice[] }).entries ?? []
  } catch {
    return undefined
  }
  const ours = new Set(BUILTIN_ROW_IDS.map(loadEntryId))
  const sources: TableSource[] = entries.flatMap((entry) => {
    if (typeof entry.id !== 'string' || !ours.has(entry.id) || typeof entry.order !== 'number') return []
    const state = entry.state === 'on' || entry.state === 'ask' ? entry.state : 'off'
    return [{ id: entry.id, key: String(entry.key ?? ''), type: 'data-gathering', builtIn: true, order: entry.order, state }]
  })
  return sources.length === 0 ? undefined : encodeLoadOrder(loadTableOf(sources).map((each) => each.row))
}

/** The saved load order of the profile a running shell uses. */
export async function savedLoadOrder (app: ElectronApplication): Promise<string | undefined> {
  return savedLoadOrderOf(await app.evaluate(({ app: electron }) => electron.getPath('userData')))
}
