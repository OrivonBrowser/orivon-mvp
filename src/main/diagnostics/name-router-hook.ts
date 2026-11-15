// How a report reads the name router's table and what the fronts did with it, without importing the protocols folder or the route's: src/main/verifier/
// fills the router's reader once, when the registry of integrations exists, and src/main/route/ the fronts' once a front is registered. Before that, and in a
// unit test, no domain is on either path and no front ran. The sets and counts only: a host looked up has no place in a report.

/** What one front did: counts per way a host was taken, and the word for its latest refusal. Never a host. */
export interface NameFrontReading {
  readonly label: 'name' | 'bridge' | 'tunnel' | 'relay' | 'reach'
  readonly content: number
  readonly address: number
  readonly engine: number
  readonly refused: number
  readonly lastRefusal: string | null
  /** Whether the front is listening, for the front that has a listener of its own; absent for the others. */
  readonly listening?: boolean
}

export interface NameRouterReading {
  /** The top-level domains on the integration path, without dots. */
  readonly integration: readonly string[]
  /** The top-level domains a group put on the engine path. */
  readonly engine: readonly string[]
  /** The path of every name no group names. */
  readonly other: 'integration' | 'engine'
  /** How many hosts hold a decision now. */
  readonly decisions: number
  /** Whether the table was ever given (`waiting`: no, so every name reads as the engine's), came from the registry (`fed`), or is the one that carries every name to the front for lack of a registry (`closed`). */
  readonly table: 'waiting' | 'fed' | 'closed'
  /** Each front that carries integration-path hosts, once it is registered. */
  readonly fronts: readonly NameFrontReading[]
}

/** The most domains a report lists for each path: a registry may name more, and a report's size is bounded. */
export const MAX_REPORTED_DOMAINS = 100
/** One reading for each front there is: the name front, the bridge, the tunnels', the relay's and the apps' reach. */
const MAX_REPORTED_FRONTS = 5

const NONE: NameRouterReading = { integration: [], engine: [], other: 'engine', decisions: 0, table: 'waiting', fronts: [] }

let reader: () => Omit<NameRouterReading, 'fronts'> = () => NONE
let frontsReader: () => readonly NameFrontReading[] = () => []

export function setNameRouterReader (next: typeof reader): void {
  reader = next
}

export function setNameFrontsReader (next: typeof frontsReader): void {
  frontsReader = next
}

/** The table as of now, with what each front did, for the `browser` block of a report. It never throws: a report that cannot read it is still a report. */
export function nameRouterReading (): NameRouterReading {
  try {
    const { integration, engine, other, decisions, table } = reader()
    return { integration, engine, other, decisions, table, fronts: fronts() }
  } catch {
    return { ...NONE, fronts: fronts() }
  }
}

function fronts (): readonly NameFrontReading[] {
  try {
    return frontsReader()
  } catch {
    return []
  }
}

/** The reading restated field by field: a reader that knows more cannot put it in a report. */
export function nameRouterStated (reading: NameRouterReading): NameRouterReading {
  const count = Math.trunc(reading.decisions)
  return {
    integration: reading.integration.slice(0, MAX_REPORTED_DOMAINS).map(String),
    engine: reading.engine.slice(0, MAX_REPORTED_DOMAINS).map(String),
    other: reading.other === 'integration' ? 'integration' : 'engine',
    decisions: Number.isFinite(count) && count > 0 ? count : 0,
    table: reading.table === 'fed' || reading.table === 'closed' ? reading.table : 'waiting',
    fronts: (Array.isArray(reading.fronts) ? reading.fronts : []).slice(0, MAX_REPORTED_FRONTS).map(frontStated)
  }
}

/** A front's reading restated field by field, each count a whole number of at least zero. */
function frontStated (front: NameFrontReading): NameFrontReading {
  const whole = (value: number): number => Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0
  return {
    label: front.label === 'bridge' || front.label === 'tunnel' || front.label === 'relay' || front.label === 'reach' ? front.label : 'name',
    content: whole(front.content),
    address: whole(front.address),
    engine: whole(front.engine),
    refused: whole(front.refused),
    lastRefusal: front.lastRefusal === null ? null : String(front.lastRefusal).slice(0, 40),
    ...(front.listening === undefined ? {} : { listening: Boolean(front.listening) })
  }
}
