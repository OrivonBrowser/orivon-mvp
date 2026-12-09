// What a model connection's row says of itself: it works until its key is refused or missing (it then waits for the person) or the service fails it
// (the plan or balance spent, too many requests, the service down), and works again once it answers. Registered where the connections are made, so the
// registry of conditions names no model service. Electron-free: the service comes in.
import { failing, needsSetup } from '../../integrations/own-conditions.js'
import type { OwnConditions } from '../../integrations/own-conditions.js'
import { isModelRowId } from './connection.js'
import type { RowCondition } from './model-service.js'

/** What a service of model connections gives for the rows of its connections (`ModelService`, `ClaudeCodeService`). */
export interface ModelConditionSource {
  /** The condition of the connection that stands behind the row, or undefined when it works or the row is no connection of this service's. */
  readonly conditionOf: (rowId: string) => RowCondition | undefined
  readonly onChange: (listener: () => void) => () => void
}

/** Takes the condition of the rows of `service`'s connections. Returns the removal. */
export function registerModelConditions (conditions: Pick<OwnConditions, 'register'>, service: ModelConditionSource): () => void {
  return conditions.register({
    matches: (entry) => isModelRowId(entry.id),
    read: (entry) => {
      const condition = service.conditionOf(entry.id)
      if (condition === undefined) return undefined
      return condition.state === 'needs-sign-in' ? needsSetup(condition.words) : failing(condition.words, condition.since, condition.strikes)
    },
    onChange: service.onChange
  })
}
