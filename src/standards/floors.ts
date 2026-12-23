// The risk floors the core enforces under every module: a module may raise a
// group's risk, never set it below the floor of its section, and a section or
// an effect that reaches an Account asks for a confirmation on every call
// whatever the module says.

/** The kind of grant a group of functions is, as the grants table names them. */
export const SECTIONS = [
  'read',
  'write',
  'addresses',
  'account',
  'crypto-access',
  'payments',
  'name-resolution',
  'data-gathering',
  'score',
  'integration-list',
  'resource-sharing',
  'protocol'
] as const

export type Section = typeof SECTIONS[number]

/** The one group a network code defines for seeding, relaying, or providing storage or bandwidth; it is the only group of its section. */
export const SHARE_GROUP = 'share'

export interface RiskFloor {
  /** The lowest risk (0 to 10) a group of this section may declare. */
  readonly floor: number
  /** Whether every call of the section is confirmed by the person. */
  readonly confirmEachCall: boolean
}

const FLOORS: Record<Section, RiskFloor> = {
  read: { floor: 2, confirmEachCall: false },
  write: { floor: 3, confirmEachCall: false },
  addresses: { floor: 3, confirmEachCall: false },
  account: { floor: 8, confirmEachCall: true },
  'crypto-access': { floor: 1, confirmEachCall: false },
  payments: { floor: 1, confirmEachCall: true },
  'name-resolution': { floor: 2, confirmEachCall: false },
  'data-gathering': { floor: 2, confirmEachCall: false },
  score: { floor: 2, confirmEachCall: false },
  'integration-list': { floor: 10, confirmEachCall: false },
  'resource-sharing': { floor: 4, confirmEachCall: false },
  protocol: { floor: 6, confirmEachCall: false }
}
for (const section of SECTIONS) Object.freeze(FLOORS[section])

export const RISK_FLOORS: Readonly<Record<Section, RiskFloor>> = Object.freeze(FLOORS)

/** The risk a group is shown and asked at: what the module says, raised to its section's floor. */
export function effectiveRisk (moduleRisk: number, section: Section): number {
  return Math.max(moduleRisk, RISK_FLOORS[section].floor)
}

/** Whether a call must be confirmed by the person: its section asks, or the function reaches an Account. */
export function requiresCallConfirmation (section: Section, effect: string): boolean {
  return RISK_FLOORS[section].confirmEachCall || effect === 'account'
}

/**
 * What the core asks for a call whose caller is an AI agent, by the section of its group. The agent's own code never decides it, and no module
 * can lower it. `gate`: the call is made only inside a plan the person accepted, and the person confirms it each time, never for the session.
 * `each-call`: as `gate`, and no mode of the agent answers the confirmation: it is a payment or a signature that no sheet of the browser's own asks
 * about. `own-sheet`: the plan is required too, and the confirmation is the one the Account or the payment already asks for every caller
 * (`own-sheet.ts` says for which calls). `free`: the grant is the person's answer, as for a site.
 *
 * That is the agent's Manual mode, the default. The person may put an agent in another mode (`../main/agent-floor/modes.ts`), which answers some of
 * the questions above itself and says which; it never answers the confirmation of a payment or a signature, whichever sheet asks it, or a grant. Auto alone also answers the browser's
 * questions about reading a website and about publishing (`../main/agent-floor/answered-by-mode.ts`).
 *
 * Provisional until practice tests show the tiring and the missing, section by section:
 * - `write`: it changes something the person keeps (a broadcast, a kept file, a published folder, a record).
 * - `resource-sharing`: it spends the person's storage or bandwidth for others.
 * - `account` and `payments`: a payment or a signature, so the person presses for each one. The Account's or the payment's sheet asks every caller already
 *   for a code the browser's own wallet or payments answer; for any other the agent's own confirmation is the only question there is.
 * - `read`, `score`, `data-gathering`: nothing leaves or changes; a model that reads for nothing costs a budget, not a loss.
 * - `name-resolution`: nothing changes, and the name goes only to the Ethereum nodes and name resolvers the person ordered. An agent's lookup follows no offchain
 *   (EIP-3668) gateway, so a name the model chose is never sent to a server the name's owner picked.
 * - `addresses`, `crypto-access`: what the agent learns is an address or a yes, and an address is no secret from the model the person chose.
 * - `integration-list`: it shows what is installed, and the grant already carries the highest risk the table has.
 * - `protocol`: the group is the browser's alone, so no agent reaches it; were one to, what comes back is an integration's word for the pages of an address, so it is gated.
 */
export type AgentFloor = 'free' | 'own-sheet' | 'gate' | 'each-call'

const AGENT: Record<Section, AgentFloor> = {
  read: 'free',
  write: 'gate',
  addresses: 'free',
  account: 'each-call',
  'crypto-access': 'free',
  payments: 'each-call',
  'name-resolution': 'free',
  'data-gathering': 'free',
  score: 'free',
  'integration-list': 'free',
  'resource-sharing': 'gate',
  protocol: 'gate'
}

export const AGENT_FLOORS: Readonly<Record<Section, AgentFloor>> = Object.freeze(AGENT)

/**
 * What a call of a function of `section` with `effect` needs when an AI agent makes it. A function that reaches an Account is held to what the `account` section is.
 * `ownSheet`: the browser's own wallet or payment sheet asks the person about the call (`hasOwnSheet`), so a payment or a signature is not asked about twice.
 */
export function agentFloor (section: Section, effect: string, ownSheet: boolean): AgentFloor {
  const floor = AGENT_FLOORS[effect === 'account' ? 'account' : section]
  return floor === 'each-call' && ownSheet ? 'own-sheet' : floor
}
