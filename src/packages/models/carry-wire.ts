// What the browser hands the package's page once, of what an earlier build kept in the profile: the connections in the order they were asked and whether each is on, each key or
// ChatGPT-plan record sealed for the page's principal, and the plan's host key. It travels as one text of the offer (`../../integrations/host-offer-wire.ts`). Pure data and
// checks, read by the browser's side (`main/carry.ts`) and by the page (`integration/carry.ts`).

/** The name of the offer's text that holds a `ModelCarry`. */
export const CARRY_VALUE = 'model-carry'
/** The setting an earlier build kept the paid switch under, lent by the browser as any setting a listing carries. */
export const PAID_SETTING = 'models.fallbackToPerRequest'

export interface ModelCarry {
  readonly v: 1
  /** The connection descriptions as the earlier file held them, in the order they were asked, each with `on`. */
  readonly connections: ReadonlyArray<Record<string, unknown>>
  /** Sealed API keys, base64, by connection id. */
  readonly keys: Readonly<Record<string, string>>
  /** Sealed ChatGPT-plan records, base64url, by connection id. */
  readonly plans: Readonly<Record<string, string>>
  /** The sealed key of the identity the sign-in is given, base64url. */
  readonly hostKey?: string
  /** The connections the person had put below their Claude plan: the page keeps those that bill by the request off, unless the person allowed paying. */
  readonly behindPlan?: readonly string[]
}

const ids = (value: unknown): value is string[] => Array.isArray(value) && value.every((each) => typeof each === 'string')
const texts = (value: unknown): value is Record<string, string> => typeof value === 'object' && value !== null && !Array.isArray(value) && Object.values(value).every((each) => typeof each === 'string')

/** The carry a text holds, or undefined for text that is not one. */
export function carryOf (text: unknown): ModelCarry | undefined {
  if (typeof text !== 'string') return undefined
  try {
    const { v, connections, keys, plans, hostKey, behindPlan } = JSON.parse(text) as Record<string, unknown>
    if (v !== 1 || !Array.isArray(connections) || !connections.every((each) => typeof each === 'object' && each !== null && typeof (each as { id?: unknown }).id === 'string')) return undefined
    if (!texts(keys) || !texts(plans) || (hostKey !== undefined && typeof hostKey !== 'string') || (behindPlan !== undefined && !ids(behindPlan))) return undefined
    return { v, connections: connections as Array<Record<string, unknown>>, keys, plans, ...(hostKey === undefined ? {} : { hostKey }), ...(behindPlan === undefined ? {} : { behindPlan }) }
  } catch {
    return undefined
  }
}
