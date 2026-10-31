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
  'resource-sharing'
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
  'resource-sharing': { floor: 4, confirmEachCall: false }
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
