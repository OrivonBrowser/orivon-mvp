// The Allow an integration's page offers beside a program or a camera the integration may no longer use: the question, over the row the install question draws, with the second
// press a severe row needs. The page only asks for the question; what gives the permission back is the person's answer to it.
import type { CapabilityKind } from '../../contracts/index.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import { riskLevelOf } from '../consent/risk-scale.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import { capabilityGrantId, capabilityOfGrantId } from './capability-grant-id.js'
import { capabilityRowsOf } from './planned-grants.js'

const KEEP = 0
const ALLOW = 1

interface Allowable {
  /** What the question asks after "Let <name>". */
  readonly asks: string
  /** What the person is told when they did not allow it, after "<name> still may not". */
  readonly refused: string
  /** What the broker is given back for the declaration. */
  readonly patterns: (row: Pick<IntegrationEntry, 'declaration'>) => readonly string[]
}

const ALLOWABLE: Partial<Record<CapabilityKind, Allowable>> = {
  'native.run': { asks: 'run a program on this computer', refused: 'run its program', patterns: (row) => (row.declaration?.capabilities?.native?.programs ?? []).map((program) => program.name) },
  'media.camera': { asks: 'use the camera in its panel', refused: 'use the camera', patterns: () => [] }
}

export const isAllowable = (kind: CapabilityKind): boolean => ALLOWABLE[kind] !== undefined

/** What an Allow of the row `grant` gives back for `row`: the question to ask, the kind and patterns to give. Undefined for a row with no Allow or a declaration that asks for none. */
export function allowOf (row: Pick<IntegrationEntry, 'name' | 'origin' | 'declaration'>, grant: string): { readonly kind: CapabilityKind, readonly patterns: readonly string[], readonly question: QuestionSpec, readonly declined: string } | undefined {
  const kind = capabilityOfGrantId(grant)
  const allowable = kind === undefined ? undefined : ALLOWABLE[kind]
  if (kind === undefined || allowable === undefined || row.declaration === undefined || row.origin === undefined) return undefined
  const asked = capabilityRowsOf(row.declaration).find((each) => each.id === capabilityGrantId(kind))
  if (asked === undefined) return undefined
  const display = formatOriginForDisplay(row.origin)
  const question: QuestionSpec = {
    kind: 'consent',
    origin: display,
    title: `Let ${row.name} ${allowable.asks}?`,
    message: `${row.name} from ${display} asks for this to work, and does not have it now.`,
    choices: [{ id: kind === 'native.run' ? 'program' : 'camera', icon: kind, message: asked.words, ...(asked.detail === undefined ? {} : { detail: asked.detail }), risk: riskLevelOf(asked.risk), fixed: true, tag: 'Required' }],
    buttons: ['Cancel', 'Allow'],
    cancelId: KEEP,
    guarded: [ALLOW],
    doublePressWhenRisky: [ALLOW],
    focus: 'dialog'
  }
  return { kind, patterns: allowable.patterns(row), question, declined: `${row.name} still may not ${allowable.refused}: you did not allow it.` }
}

/** Whether the person pressed Allow: a way out of the question allows nothing. */
export const allowed = (result: QuestionResult): boolean => result.clicked === true && result.response === ALLOW
