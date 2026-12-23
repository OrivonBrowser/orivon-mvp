// Making an installed AI agent the one in use. An agent turns what the person says into calls to the standards they let it use and
// reads what those calls answer, so it takes the place of the agent in use only on the person's answer, a second press. The agent it
// replaces stays installed and idle, one click back.
import { offeringSite } from '../../integrations/claimed-schemes.js'
import { replaceActive } from '../../integrations/registry-edit.js'
import { findEntry } from '../../integrations/registry-model.js'
import type { EntryRef, IntegrationEntry } from '../../integrations/registry-model.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import type { DomainReply } from './integrations-domain.js'
import type { IntegrationsService } from './integrations-service.js'
import { asksForNetwork } from './reach-checks.js'

const KEEP = 0
const REPLACE = 1

/** Asks `spec` where the person is looking, and answers what they pressed. */
export type Ask = (spec: QuestionSpec) => Promise<QuestionResult>

export interface AgentReplaceDeps {
  readonly service: Pick<IntegrationsService, 'entries' | 'change' | 'privateSession'>
  /** Why Orivon turned a row off, if it did. */
  readonly turnedOff: (entry: IntegrationEntry) => boolean
}

/** An agent with the site it came from: a site chooses its agent's name, so two may have the same one. */
function fromSite (entry: IntegrationEntry): string {
  const site = offeringSite(entry)
  return site === undefined ? entry.name : `${entry.name} from ${site}`
}

/** The question: which agent leaves and which takes its place, answered by a second press. Nothing changes by the first. */
export function replaceQuestion (next: IntegrationEntry, current: IntegrationEntry): QuestionSpec {
  const sealed = next.declaration !== undefined && !asksForNetwork(next.declaration)
  return {
    kind: 'consent',
    title: 'Replace your AI agent?',
    message: `${fromSite(next)} would take the place of ${fromSite(current)}. ${current.name} stays installed but idle, so you can go back in one click (Integrations > AI agent).`,
    detail: `${next.name} would turn what you ask into calls to the standards you allowed it, and read what they answer.${sealed ? ' It has no network of its own.' : ''} Anything that signs or pays still asks you each time.`,
    warning: true,
    risk: 'high',
    buttons: [`Keep ${current.name}`, 'Replace'],
    cancelId: KEEP,
    doublePress: [REPLACE],
    doublePressNote: `Press Replace twice: ${next.name} would act for you through the standards you allowed it.`,
    focus: KEEP
  }
}

export interface AgentReplace {
  /** Makes the agent of `ref` the one in use, asking first when it is an installed one that takes the place of another. */
  readonly use: (ref: EntryRef, ask: Ask) => Promise<DomainReply>
  /** Asks about the installed agents among `rows` that an install left idle beside the one in use, until one is chosen. A question that cannot be shown leaves it idle. */
  readonly offer: (rows: readonly EntryRef[], ask: Ask) => Promise<void>
}

export function createAgentReplace (deps: AgentReplaceDeps): AgentReplace {
  async function use (ref: EntryRef, ask: Ask): Promise<DomainReply> {
    const row = findEntry(deps.service.entries(), ref)
    if (row === undefined || row.type !== 'ai-agent') return { ok: false, reason: 'unknown-entry' }
    if (deps.turnedOff(row)) return { ok: false, reason: 'turned-off' }
    if (deps.service.privateSession) return { ok: false, reason: 'private-session' }
    // Refused before the question: the answer to a change that cannot be made would be given for nothing.
    const dry = replaceActive(deps.service.entries(), ref)
    if (!dry.ok) return { ok: false, reason: dry.reason }
    const { replaced } = dry
    if (replaced !== undefined) {
      const answer = await ask(replaceQuestion(row, replaced))
      if (answer.clicked !== true || answer.response !== REPLACE) return { ok: false, reason: 'declined', detail: `${replaced.name} stays as it was: you did not replace it.` }
    }
    const changed = deps.service.change((entries) => replaceActive(entries, ref))
    return changed.ok ? { ok: true } : { ok: false, reason: changed.reason }
  }

  return {
    use,
    async offer (rows, ask) {
      for (const ref of rows) {
        const row = findEntry(deps.service.entries(), ref)
        if (row === undefined || row.type !== 'ai-agent' || row.state !== 'idle') continue
        try {
          const reply = await use(ref, ask)
          if (reply.ok) return
        } catch (error) {
          console.warn(`[integrations] the offer to replace the AI agent could not be shown: ${String(error)}`)
        }
      }
    }
  }
}
