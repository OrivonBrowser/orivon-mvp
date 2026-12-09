// What a row says of itself when the browser runs the row: its switch, its node, its tunnel, the payment stuck at it. Each service that runs rows
// registers the rows it answers for here, from its own file, so the health of every row is read one way and no generic file names a service. Tied
// to Electron through the context a registry is made for; the registry itself imports nothing from electron.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { SubsystemContext } from '../registry.js'

/** What a row's own condition is: it works, is starting, waits for the person (with the words to show), or fails (with when it began and how many times, when the registration knows). */
export type Own =
  | { readonly status: 'working' | 'starting' }
  | { readonly status: 'needs-setup', readonly reason: string, readonly startFailed?: true }
  | { readonly status: 'failing', readonly reason: string, readonly since?: number, readonly strikes?: number }

export const WORKING: Own = { status: 'working' }
export const STARTING: Own = { status: 'starting' }
export const needsSetup = (reason: string, startFailed?: true): Own => ({ status: 'needs-setup', reason, ...(startFailed === true ? { startFailed } : {}) })
export const failing = (reason: string, since?: number, strikes?: number): Own => ({ status: 'failing', reason, ...(since === undefined ? {} : { since }), ...(strikes === undefined ? {} : { strikes }) })

/** One service's word about the rows it runs. */
export interface OwnCondition {
  /** Whether this registration answers for the row. */
  readonly matches: (entry: IntegrationEntry) => boolean
  /** What the row says of itself now, read each time its health is asked; undefined is no word, and health goes on to what the row's host and uses say. */
  readonly read: (entry: IntegrationEntry) => Own | undefined
  /** `false`: the pages of the browser show the condition and a site that lists the integrations is not told it. */
  readonly listed?: false
  /** Calls the listener whenever what `read` answers may have changed. Returns the removal. */
  readonly onChange?: (listener: () => void) => () => void
}

/** What reading a registry needs: the word a registration has for a row, and when it may have changed. */
export interface OwnConditionReader {
  /** What the first registration that matches the row and has a word says of it, or undefined when none has. */
  readonly read: (entry: IntegrationEntry) => Own | undefined
  /** Called on every registration and removal, and whenever a registered condition says it changed. Returns the removal. */
  readonly onChange: (listener: () => void) => () => void
}

/** What health reads: the registry, and the same registrations without the ones marked `listed: false` (what a site that lists the integrations may be told). */
export interface OwnConditionSource extends OwnConditionReader {
  readonly listed: OwnConditionReader
}

export interface OwnConditions extends OwnConditionSource {
  /** Takes a condition from now on, in the order of the calls, and tells the listeners: a row read before it stood working. Returns the removal. */
  readonly register: (condition: OwnCondition) => () => void
}

export function createOwnConditions (): OwnConditions {
  const conditions: OwnCondition[] = []
  const listeners = new Set<() => void>()
  const announce = (): void => { for (const listener of [...listeners]) listener() }

  const readFrom = (only: (condition: OwnCondition) => boolean) => (entry: IntegrationEntry): Own | undefined => {
    for (const condition of conditions) {
      if (!only(condition) || !condition.matches(entry)) continue
      const own = condition.read(entry)
      if (own !== undefined) return own
    }
    return undefined
  }
  const onChange = (listener: () => void): (() => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }

  return {
    register (condition) {
      conditions.push(condition)
      // Its own function for each registration: a source that keeps its listeners in a set would otherwise lose the one of a registration that stays when another leaves.
      const leave = condition.onChange?.(() => { announce() })
      announce()
      let registered = true
      return () => {
        if (!registered) return
        registered = false
        leave?.()
        conditions.splice(conditions.indexOf(condition), 1)
        announce()
      }
    },
    read: readFrom(() => true),
    listed: { read: readFrom((condition) => condition.listed !== false), onChange },
    onChange
  }
}

const made = new WeakMap<SubsystemContext, OwnConditions>()

/** The registry of this process, made the first time anything asks and found by the rest, so the order the subsystems start in does not matter. */
export function ownConditionsOf (ctx: SubsystemContext): OwnConditions {
  const have = made.get(ctx)
  if (have !== undefined) return have
  const own = createOwnConditions()
  made.set(ctx, own)
  return own
}
