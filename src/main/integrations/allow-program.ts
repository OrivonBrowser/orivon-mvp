// The Allow an integration's page offers beside a program the integration may no longer run: the question, over the row the install question draws, with the second press a severe
// row needs. The page only asks for the question; what gives the permission back is the person's answer to it.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import { riskLevelOf } from '../consent/risk-scale.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import { capabilityGrantId } from './capability-grant-id.js'
import { capabilityRowsOf } from './planned-grants.js'

export const PROGRAM_GRANT_ID = capabilityGrantId('native.run')

const KEEP = 0
const ALLOW = 1

/** The question for the programs `row` declares, or undefined when it declares none. */
export function allowProgramQuestion (row: Pick<IntegrationEntry, 'name' | 'origin' | 'declaration'>): QuestionSpec | undefined {
  const grant = row.declaration === undefined ? undefined : capabilityRowsOf(row.declaration).find((each) => each.id === PROGRAM_GRANT_ID)
  if (grant === undefined || row.origin === undefined) return undefined
  const display = formatOriginForDisplay(row.origin)
  return {
    kind: 'consent',
    origin: display,
    title: `Let ${row.name} run a program on this computer?`,
    message: `${row.name} from ${display} asks for this to work, and does not have it now.`,
    choices: [{ id: 'program', icon: 'native.run', message: grant.words, ...(grant.detail === undefined ? {} : { detail: grant.detail }), risk: riskLevelOf(grant.risk), fixed: true, tag: 'Required' }],
    buttons: ['Cancel', 'Allow'],
    cancelId: KEEP,
    guarded: [ALLOW],
    doublePressWhenRisky: [ALLOW],
    focus: 'dialog'
  }
}

/** Whether the person pressed Allow: a way out of the question allows nothing. */
export const allowedProgram = (result: QuestionResult): boolean => result.clicked === true && result.response === ALLOW
