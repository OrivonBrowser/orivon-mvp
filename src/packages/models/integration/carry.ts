// The page's half of the one-time move of what an earlier build kept (`../carry-wire.ts`), run before the connections are read. What the page already holds stands: a connection
// or a key it has is never written over, and the earlier ones follow its own in their order. The browser is told the page holds them only once every write is done, and forgets
// its copies only then; a write that fails, or a browser that answers that it could not record the word, leaves the storage as it was found, so the next start is offered the same again.
import { OFFER_DONE, OFFER_INDEX, OFFER_NOT_READY_STATUS, notReadyOf } from '../../../integrations/host-offer-wire.js'
import { OFFER_WAITING, askUntilAnswered } from '../../../integrations/offer-wait.js'
import { CARRY_VALUE, PAID_SETTING, carryOf } from '../carry-wire.js'
import type { ModelCarry } from '../carry-wire.js'
import { CONNECTIONS_NAME, PAID_NAME, CONNECTIONS_VERSION } from './connection-store.js'
import { keyName } from './key-store.js'
import { MOVED_NAME } from './move-notes.js'
import type { MovedRecord } from './move-notes.js'
import { planName } from './plan-adapter.js'
import { HOST_KEY_ID } from '../plan/plan-host-id.js'
import type { KeptText } from './storage.js'

export interface CarryImportDeps {
  readonly fetch: (input: string, init?: { readonly method?: string, readonly body?: string }) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>
  readonly kept: KeptText
  readonly sleep: (ms: number) => Promise<void>
}

/** `none`: nothing was offered. `imported`: what was offered is here and the browser was told. `held`: it could not be taken in. */
export type CarryOutcome = 'none' | 'imported' | 'held'

/** The writes the carry asks of the page's storage, as names and texts: only those the page does not hold. */
function writesOf (kept: KeptText, carry: ModelCarry | undefined, paid: string | undefined): ReadonlyArray<readonly [string, string]> {
  const writes: Array<readonly [string, string]> = []
  const absent = (name: string, value: string): void => { if (kept.get(name) === null) writes.push([name, value]) }
  if (paid === 'true') absent(PAID_NAME, 'on')
  if (carry === undefined) return writes
  for (const [id, sealed] of Object.entries(carry.keys)) absent(keyName(id), sealed)
  for (const [id, sealed] of Object.entries(carry.plans)) absent(planName(id), sealed)
  if (carry.hostKey !== undefined) absent(planName(HOST_KEY_ID), carry.hostKey)
  let held: unknown[] = []
  try {
    const parsed = JSON.parse(kept.get(CONNECTIONS_NAME) ?? 'null') as { version?: unknown, connections?: unknown } | null
    if (parsed?.version === CONNECTIONS_VERSION && Array.isArray(parsed.connections)) held = parsed.connections
  } catch {
    // A list that cannot be read is one the page does not show: the carried one takes its place.
  }
  const ids = new Set(held.map((each) => (each as { id?: unknown } | null)?.id))
  const added = carry.connections.filter((each) => !ids.has(each['id']))
  // What the person's Claude plan answered before is not billed to a connection that stood below it: the plan answers again only once Claude Code is added, so such a connection is kept off.
  const allowed = paid === 'true' || kept.get(PAID_NAME) === 'on'
  const off = allowed ? [] : added.filter((each) => each['billing'] === 'per-request' && each['on'] !== false && carry.behindPlan?.includes(each['id'] as string)).map((each) => each['id'] as string)
  const tied = carry.tied ?? []
  if (off.length > 0 || tied.length > 0) absent(MOVED_NAME, JSON.stringify({ off, tied } satisfies MovedRecord))
  // The list is written last: a connection is never there before its key.
  if (added.length > 0) writes.push([CONNECTIONS_NAME, JSON.stringify({ version: CONNECTIONS_VERSION, connections: [...held, ...added.map((each) => off.includes(each['id'] as string) ? { ...each, on: false } : each)] })])
  return writes
}

async function importOnce ({ fetch, kept }: CarryImportDeps): Promise<CarryOutcome | typeof OFFER_WAITING> {
  /** False when the browser answered that it could not take the word. A request that got no answer is true: the browser may already have removed its copies. */
  const say = async (ok: boolean): Promise<boolean> =>
    await fetch(OFFER_DONE, { method: 'POST', body: JSON.stringify(ok ? { ok, files: [] } : { ok }) }).then((answer) => answer.ok, () => true)
  let body: unknown
  try {
    const response = await fetch(OFFER_INDEX)
    if (response.status === OFFER_NOT_READY_STATUS) return notReadyOf(await response.json()) ? OFFER_WAITING : 'none'
    // 404 is "nothing owed", and a move the browser could not make is in its report: either way the page starts on what it holds.
    if (!response.ok) return 'none'
    body = await response.json()
  } catch {
    return 'none'
  }
  const values = (body as { values?: Record<string, unknown> } | null)?.values ?? {}
  const text = values[CARRY_VALUE]
  const carry = text === undefined ? undefined : carryOf(text)
  const paid = values[PAID_SETTING]
  if (text !== undefined && carry === undefined) {
    await say(false)
    return 'held'
  }
  const earlier: Array<readonly [string, string | null]> = []
  /** The storage as it was found. */
  const undo = (): void => {
    for (const [name, before] of earlier) {
      if (before === null) kept.remove(name)
      else kept.set(name, before)
    }
  }
  try {
    for (const [name, value] of writesOf(kept, carry, typeof paid === 'string' ? paid : undefined)) {
      const before = kept.get(name)
      kept.set(name, value)
      earlier.push([name, before])
    }
  } catch {
    undo()
    await say(false)
    return 'held'
  }
  if (await say(true)) return 'imported'
  // The browser keeps its copies and offers them again, so nothing stays here that the person could remove and then meet again.
  undo()
  return 'held'
}

/** Takes in what the browser offers, if it offers anything; asks again for as long as the browser answers "not ready". */
export async function importCarried (deps: CarryImportDeps): Promise<CarryOutcome> {
  return await askUntilAnswered({ ask: async () => await importOnce(deps), sleep: deps.sleep, waiting: () => undefined })
}
