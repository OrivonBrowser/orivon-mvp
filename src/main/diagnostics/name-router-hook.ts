// How a report reads the name router's table, without importing the protocols folder: src/main/verifier/ fills the reader once, when the registry of
// integrations exists. Before that, and in a unit test, no domain is on either path. The sets and a count only: a host looked up has no place in a report.

export interface NameRouterReading {
  /** The top-level domains on the integration path, without dots. */
  readonly integration: readonly string[]
  /** The top-level domains a group put on the engine path. */
  readonly engine: readonly string[]
  /** The path of every name no group names. */
  readonly other: 'integration' | 'engine'
  /** How many hosts hold a decision now. */
  readonly decisions: number
}

/** The most domains a report lists for each path: a registry may name more, and a report's size is bounded. */
export const MAX_REPORTED_DOMAINS = 100

const NONE: NameRouterReading = { integration: [], engine: [], other: 'engine', decisions: 0 }

let reader: () => NameRouterReading = () => NONE

export function setNameRouterReader (next: typeof reader): void {
  reader = next
}

/** The table as of now, for the `browser` block of a report. It never throws: a report that cannot read it is still a report. */
export function nameRouterReading (): NameRouterReading {
  try {
    return reader()
  } catch {
    return NONE
  }
}

/** The reading restated field by field: a reader that knows more cannot put it in a report. */
export function nameRouterStated (reading: NameRouterReading): NameRouterReading {
  const count = Math.trunc(reading.decisions)
  return {
    integration: reading.integration.slice(0, MAX_REPORTED_DOMAINS).map(String),
    engine: reading.engine.slice(0, MAX_REPORTED_DOMAINS).map(String),
    other: reading.other === 'integration' ? 'integration' : 'engine',
    decisions: Number.isFinite(count) && count > 0 ? count : 0
  }
}
