// What a row's page may do beyond what every row can: delete the data the row keeps, restart its node. Each service that runs such a row registers
// the action from its own file, so the page reads one list and no generic file names a row. Tied to Electron through the context a registry is made
// for; the registry itself imports nothing from electron.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { SubsystemContext } from '../registry.js'

/** One service's actions on the rows it runs. */
export interface RowAction {
  /** Whether the action is for this row. */
  readonly matches: (entry: IntegrationEntry) => boolean
  /** Deletes what the row keeps for itself; absent, the row has no such button. */
  readonly clear?: (entry: IntegrationEntry) => Promise<void>
  /** Starts the row's node again; absent, the row has no such button. */
  readonly restart?: (entry: IntegrationEntry) => Promise<void>
}

/** What the page asks by a row's id; a `Map` of the same shape answers it too. */
export interface RowActionLookup {
  readonly has: (id: string) => boolean
  readonly get: (id: string) => (() => Promise<void>) | undefined
}

export interface RowActions {
  /** Takes an action from now on. Returns the removal. */
  readonly register: (action: RowAction) => () => void
  /** The `clear` of the first registration that matches the row with that id and has one, read at each ask. */
  readonly clears: (entries: () => readonly IntegrationEntry[]) => RowActionLookup
  /** The `restart` of the first registration that matches the row with that id and has one, read at each ask. */
  readonly restarts: (entries: () => readonly IntegrationEntry[]) => RowActionLookup
}

export function createRowActions (): RowActions {
  const actions: RowAction[] = []
  const lookup = (kind: 'clear' | 'restart', entries: () => readonly IntegrationEntry[]): RowActionLookup => {
    const get = (id: string): (() => Promise<void>) | undefined => {
      const entry = entries().find((each) => each.id === id)
      if (entry === undefined) return undefined
      for (const action of actions) {
        const run = action[kind]
        if (run !== undefined && action.matches(entry)) return async () => { await run(entry) }
      }
      return undefined
    }
    return { get, has: (id) => get(id) !== undefined }
  }
  return {
    register (action) {
      actions.push(action)
      return () => {
        const at = actions.indexOf(action)
        if (at !== -1) actions.splice(at, 1)
      }
    },
    clears: (entries) => lookup('clear', entries),
    restarts: (entries) => lookup('restart', entries)
  }
}

const made = new WeakMap<SubsystemContext, RowActions>()

/** The actions of this process, made the first time anything asks and found by the rest. */
export function rowActionsOf (ctx: SubsystemContext): RowActions {
  const have = made.get(ctx)
  if (have !== undefined) return have
  const actions = createRowActions()
  made.set(ctx, actions)
  return actions
}
