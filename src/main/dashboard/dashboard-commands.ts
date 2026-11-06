// Choosing the dashboard a new tab opens. Orivon's own new tab is chosen at once. An integration dashboard sees every integration
// the person installed, which tells who they are and what they can do, so choosing one asks first, at the highest risk, and
// grants the one code to its origin only when the person presses twice. The registry changes only after that grant is kept.
import type { Broker } from '../../broker/broker-contracts.js'
import type { CodeGrantPlan } from '../../broker/use-contracts.js'
import { replaceActive } from '../../integrations/registry-edit.js'
import { findEntry, isWidgetKey } from '../../integrations/registry-model.js'
import type { EntryRef, IntegrationEntry } from '../../integrations/registry-model.js'
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import type { DomainReply } from '../integrations/integrations-domain.js'
import type { InternalCaller } from '../pages/internal-ipc.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import { activeDashboardRow } from './dashboard-choice.js'
import type { DashboardService } from './dashboard-service.js'
import { INTEGRATION_LIST_CODE, LIST_GROUP } from './list-grant.js'

export { INTEGRATION_LIST_CODE }

const NOT_NOW = 0
const USE_IT = 1

export interface DashboardCommandDeps {
  readonly service: Pick<IntegrationsService, 'entries' | 'change' | 'privateSession' | 'wouldRefuse'>
  /** Read at each call: the dashboard is published after the pages start. */
  readonly dashboard: () => Pick<DashboardService, 'settled' | 'tryAgain'> | undefined
  readonly broker: () => Pick<Broker, 'use'> | undefined
  /** Asks in the tab of the page that pressed Use. */
  readonly ask: (caller: InternalCaller, spec: QuestionSpec) => Promise<QuestionResult>
  /** Why Orivon turned a row off, if it did. */
  readonly turnedOff: (entry: IntegrationEntry) => boolean
}

/** The question: one thing, the highest risk, answered by a second press. Nothing is granted by the first. */
export function dashboardQuestion (entry: IntegrationEntry, origin: string): QuestionSpec {
  const shown = formatOriginForDisplay(origin)
  return {
    kind: 'consent',
    title: `Let ${shown} see every integration you installed?`,
    message: `${entry.name} would open each time you open a new tab. To draw its page it would see which integrations you installed, where each came from, which standard codes each provides and how each is doing. That tells it who you are and what you can do.`,
    detail: 'You can go back to Orivon\'s new tab from this page at any time.',
    origin,
    warning: true,
    risk: 'severe',
    buttons: ['Not now', 'Use this dashboard'],
    cancelId: NOT_NOW,
    doublePress: [USE_IT],
    focus: NOT_NOW
  }
}

function alreadyAllowed (plan: CodeGrantPlan): boolean {
  const code = plan.codes.find((each) => each.code === INTEGRATION_LIST_CODE)
  return code !== undefined && code.known && code.groups.every((group) => group.alreadyGranted)
}

/** Grants the code's one group to `origin`, remembered unless said otherwise; false when the browser describes no such code. */
function grantList (broker: Pick<Broker, 'use'>, origin: string, plan: CodeGrantPlan, decision: 'remembered' | 'this-time' = 'remembered'): boolean {
  if (!plan.codes.some((each) => each.code === INTEGRATION_LIST_CODE && each.known)) return false
  broker.use.grant(origin, plan, { decision, groups: [{ code: INTEGRATION_LIST_CODE, groups: [LIST_GROUP] }] })
  return true
}

/**
 * Gives the list back to the dashboard in use at `origin` after the site's own code grants were taken back (the Delete of the site): the
 * grant is the site's, so a dashboard that stays installed would otherwise show nothing. The same grant choosing the dashboard gives. Nothing when
 * the dashboard in use is another or Orivon's own, so the list still ends with the dashboard. True when the origin holds it afterwards.
 */
export function restoreListGrant (broker: Pick<Broker, 'use'>, entries: readonly IntegrationEntry[], origin: string, decision: 'remembered' | 'this-time'): boolean {
  if (activeDashboardRow(entries)?.origin !== origin) return false
  const plan = broker.use.plan(origin, [INTEGRATION_LIST_CODE])
  return alreadyAllowed(plan) || grantList(broker, origin, plan, decision)
}

export function dashboardCommands (deps: DashboardCommandDeps): { use: (ref: EntryRef, caller: InternalCaller) => Promise<DomainReply>, tryAgain: () => DomainReply } {
  return {
    async use (ref, caller) {
      const row = findEntry(deps.service.entries(), ref)
      if (row === undefined || row.type !== 'dashboard' || isWidgetKey(row.key)) return { ok: false, reason: 'unknown-entry' }
      if (deps.turnedOff(row)) return { ok: false, reason: 'turned-off' }
      // Refused before the question: a grant given for a change that cannot be made would be given for nothing.
      if (deps.service.privateSession) return { ok: false, reason: 'private-session' }
      const dry = replaceActive(deps.service.entries(), ref)
      if (!dry.ok) return { ok: false, reason: dry.reason }
      // Also before the question and the grant: the registry may refuse the change for a file it cannot write (`list-unreadable`).
      const refusal = deps.service.wouldRefuse((entries) => replaceActive(entries, ref))
      if (refusal !== undefined) return { ok: false, reason: refusal }
      if (!row.builtIn) {
        const broker = deps.broker()
        if (row.origin === undefined || broker === undefined) return { ok: false, reason: 'unavailable' }
        const plan = broker.use.plan(row.origin, [INTEGRATION_LIST_CODE])
        if (!alreadyAllowed(plan)) {
          const answer = await deps.ask(caller, dashboardQuestion(row, row.origin))
          if (answer.response !== USE_IT) return { ok: false, reason: 'declined' }
          if (!grantList(broker, row.origin, plan)) return { ok: false, reason: 'unavailable' }
        }
      }
      const changed = deps.service.change((entries) => replaceActive(entries, ref))
      if (!changed.ok) return { ok: false, reason: changed.reason }
      // The page of the dashboard is served from a session made when it is chosen; the reply waits until it is ready, so the next new tab opens it.
      await deps.dashboard()?.settled()
      return { ok: true }
    },
    tryAgain () {
      deps.dashboard()?.tryAgain()
      return { ok: true }
    }
  }
}
