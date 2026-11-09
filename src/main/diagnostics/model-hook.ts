// How a report reads where the model connections stand, without importing the standards folder: src/main/standards/ fills the reader once, when
// the connections are installed. Before that, and in a unit test, there is nothing to read.
import type { AgentModelCall } from './agent-model-calls.js'
import type { ModelReading } from './diagnostics-facts.js'

let reader: () => readonly ModelReading[] = () => []

export function setModelReader (next: typeof reader): void {
  reader = next
}

/** The connections as of now, for the `diagnostics` block of a report. It never throws: a report that cannot read them is still a report. */
export function modelReadings (): readonly ModelReading[] {
  try {
    return reader()
  } catch {
    return []
  }
}

let callsReader: (callers: ReadonlySet<string>) => readonly AgentModelCall[] = () => []

export function setModelCallsReader (next: typeof callsReader): void {
  callsReader = next
}

/** The model calls the agents `callers` (their principals) made, from the call record as of now, for the AI agent block of a report. It never throws. */
export function agentModelCallsOf (callers: ReadonlySet<string>): readonly AgentModelCall[] {
  try {
    return callsReader(callers)
  } catch {
    return []
  }
}
