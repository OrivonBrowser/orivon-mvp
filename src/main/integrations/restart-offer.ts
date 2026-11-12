// A resolver added for a namespace outside the launch map works from the next start: Chromium maps names once, at launch,
// so the install offers the person that restart. A namespace in the map (an installed resolver's in any state, a known one)
// needs none. Plain TypeScript; the restart itself is handed in.
import { isEngineFirstNamespace } from '../../integrations/reserved.js'
import type { ProtocolAddresses } from '../../protocols/address.js'
import type { DialogCaller } from '../consent/request-grant.js'
import type { QuestionSpec, QuestionResult } from '../shell/question/question-spec.js'
import type { PlanItem } from './install-plan.js'
import type { UpdateItem } from './update-plan.js'

/** The buttons, by index. */
export const LATER = 0
export const RESTART_NOW = 1

/** What the install is handed to offer the restart: whether this run's launch map holds a namespace, and how the browser starts again. */
export interface RestartOffer {
  readonly routed: (namespace: string) => boolean
  readonly restart: () => void
}

/** Whether `addresses` maps a namespace (`.sol`) to the verifier: the launch map the built-in protocols, the known list and the installed resolvers made. */
export const mappedBy = (addresses: Pick<ProtocolAddresses, 'routedSuffixes'>) => (namespace: string): boolean => addresses.routedSuffixes().includes(namespace.slice(1))

/**
 * The namespaces the items added that are outside the launch map, each once, in the order they were declared. A name the internet's DNS answers (`.com`, `*`)
 * is never in the launch map, so a restart would not open it: its row waits below the engine row for the person.
 */
export function namespacesToRestartFor (items: readonly PlanItem[], routed: (namespace: string) => boolean): readonly string[] {
  const unrouted = new Set<string>()
  for (const item of items) {
    if (item.declaration.type !== 'name-resolution') continue
    for (const namespace of item.declaration.namespaces) if (!isEngineFirstNamespace(namespace) && !routed(namespace)) unrouted.add(namespace)
  }
  return [...unrouted]
}

/** The name resolvers an update gave a namespace the person had not accepted, each as an item that lists only the namespaces it added. */
export function resolversAddedBy (items: readonly UpdateItem[]): readonly PlanItem[] {
  return items.flatMap((item) => {
    const next = item.next
    if (next === undefined || next.declaration.type !== 'name-resolution') return []
    const held = item.installed.type === 'name-resolution' ? item.installed.namespaces : []
    const added = next.declaration.namespaces.filter((namespace) => !held.includes(namespace))
    return added.length === 0 ? [] : [{ ...next, declaration: { ...next.declaration, namespaces: added } }]
  })
}

const listed = (namespaces: readonly string[]): string => namespaces.length < 2 ? namespaces.join('') : `${namespaces.slice(0, -1).join(', ')} and ${namespaces[namespaces.length - 1] ?? ''}`

export function restartQuestion (namespaces: readonly string[]): QuestionSpec {
  return {
    kind: 'notice',
    title: namespaces.length === 1 ? 'Name resolver added' : 'Name resolvers added',
    message: `Restart Orivon to open ${listed(namespaces)} names.`,
    detail: 'Orivon sets up the names it opens when it starts, so a new one works after a restart.',
    buttons: ['Later', 'Restart now'],
    cancelId: LATER,
    // Restarting closes every window: a key meant for the page must land on no button.
    guarded: [RESTART_NOW],
    focus: 'dialog'
  }
}

/**
 * Tells the person, once the items are added, which namespaces open after a restart, and restarts when they press Restart now.
 * Returns those namespaces. A question that cannot be shown leaves the install as it was: the rows are added whatever the answer.
 */
export async function offerRestart (offer: RestartOffer, ask: (caller: DialogCaller | undefined, spec: QuestionSpec, signal?: AbortSignal) => Promise<QuestionResult>, items: readonly PlanItem[], caller: DialogCaller | undefined, signal: AbortSignal | undefined): Promise<readonly string[]> {
  const namespaces = namespacesToRestartFor(items, offer.routed)
  if (namespaces.length === 0) return namespaces
  try {
    const answer = await ask(caller, restartQuestion(namespaces), signal)
    if (answer.clicked === true && answer.response === RESTART_NOW && signal?.aborted !== true) offer.restart()
  } catch (error) {
    console.warn(`[integrations] the offer to restart could not be shown: ${String(error)}`)
  }
  return namespaces
}
