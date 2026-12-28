// How a load or a read of a name waits while the name resolver for its namespace is being added (`closed-namespace.ts` says what it is told when none is). Pure: the registry gives it what to ask.

import { openStep } from './resolution/progress.js'
import type { LoadProgress, StepHandle } from './resolution/progress.js'
import type { NameResolver } from './resolution/providers.js'

/** What the wait asks of the registry: whether any resolver can ask the namespace now, and the resolver that says why it is closed. */
export interface ClosedNamespace {
  readonly canAsk: () => boolean
  readonly closedBy: () => NameResolver | undefined
}

/**
 * Holds until a resolver can ask the namespace or the closure stops waiting (the install was refused or given up), woken by each change of the rows the resolver that closes it is told of.
 * Held no longer than `signal`, the deadline of the load or call that asked: a call that names none does not wait. The wait is a step of the load, so a report says that it waited and
 * for how long. Nothing is looked up meanwhile, and what ends the wait decides nothing: the registry goes on from there and refuses a namespace still closed in its own words.
 */
export async function waitWhileClosed (namespace: ClosedNamespace, signal: AbortSignal | undefined, progress: LoadProgress | undefined): Promise<void> {
  if (signal === undefined) return
  let step: StepHandle | undefined
  let waited = false
  try {
    while (!signal.aborted && !namespace.canAsk()) {
      const holding = namespace.closedBy()?.awaitsOpening?.(signal)
      if (holding === undefined) return
      if (!waited) {
        waited = true
        step = openStep(progress, { stage: 'name', by: 'Name resolver', label: 'Waiting for the name resolver to be added' })
      }
      await holding
    }
  } finally {
    if (waited) {
      if (namespace.canAsk()) step?.done('its name resolver was added')
      else step?.failed('its name resolver was not added in time')
    }
  }
}
