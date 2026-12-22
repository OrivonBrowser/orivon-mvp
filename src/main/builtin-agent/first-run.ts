// What the built-in agent holds at its first run: nothing. The first time its panel opens, the person is asked what it may use, in the
// question an install asks for any agent, and only what they allow is recorded. The question starts with a row switched on only for a group
// that only reads; what writes, changes a name or publishes starts off. A "Not now" records the agent with nothing granted, so it is
// not asked again; what it may use is changed later, a group at a time, with the switches the agent's entry draws under Integrations in Settings.
import { AGENT_DECLARATION, AGENT_NAME, AGENT_ORIGIN, AGENT_ROW_ID } from '../../packages/agent/integration/declaration.js'
import type { BrokerUseMethods } from '../../broker/use-contracts.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import { BROWSER_SCOPE } from '../../integrations/registry-model.js'
import { declarationHashOf } from '../../loader/manifest/integrations.js'
import { answerOf, offered, titlesOf } from '../integrations/code-grant-plan.js'
import { READS_START_ON_WORDS, describeInstall, readInstallAnswer } from '../integrations/install-prompt.js'
import type { ItemAnswer, PromptItem } from '../integrations/install-prompt.js'
import { grantsOf } from '../integrations/install-plan.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { plannedUses } from '../integrations/planned-uses.js'
import type { StandardsRead } from '../integrations/planned-uses.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import { AGENT_PRINCIPAL } from './host-spec.js'

export interface FirstRunDeps {
  readonly integrations: Pick<IntegrationsService, 'grants'>
  readonly use: Pick<BrokerUseMethods, 'grantPrincipal' | 'forgetPrincipal'>
  readonly standards: StandardsRead
  readonly now: () => number
  readonly log: (message: string) => void
}

/** What asking came to: the person had already answered, allowed it, or did not (`declined` is also a question left without an answer, which is asked again). */
export type FirstRun = 'held' | 'allowed' | 'declined' | 'failed'

/** The question: the install question's rows for what the agent uses, in words that fit an agent that comes with the browser. */
export function firstRunQuestion (standards: StandardsRead): { readonly question: QuestionSpec, readonly item: PromptItem, readonly answer: (result: QuestionResult) => ItemAnswer } {
  // The reasons of the agent that comes with Orivon are the browser's own words: the question quotes only an integration's reasons, so it quotes none here.
  const uses = plannedUses(AGENT_DECLARATION, standards).map((use) => ({ ...use, why: '' }))
  const item: PromptItem = { id: AGENT_ROW_ID, name: AGENT_NAME, type: 'ai-agent', grants: grantsOf(AGENT_DECLARATION, standards), uses, titles: titlesOf(standards, uses), conformance: undefined, readsStartOn: true }
  const content = describeInstall({ origin: AGENT_ORIGIN, score: { level: undefined, badge: undefined }, items: [item] })
  // The reserved name it is served as means nothing to the person, and nothing here is being added: the title, message and buttons are the agent's own.
  const { origin: _origin, title: _title, message: _message, buttons: _buttons, ...rest } = content.question
  const question: QuestionSpec = {
    ...rest,
    title: `Let ${AGENT_NAME} use what you allow?`,
    message: `${AGENT_NAME} comes with Orivon. It works like an agent from any site: it has no network of its own and reaches the world only through the standards you allow below. ${READS_START_ON_WORDS} Until you allow something, it can use nothing.`,
    buttons: ['Not now', 'Allow']
  }
  const none = (): ItemAnswer => ({ id: item.id, grants: item.grants.map((grant) => ({ id: grant.id, risk: grant.risk, optional: grant.optional, on: !grant.optional })), uses: [] })
  return {
    question,
    item,
    answer: (result) => {
      const read = readInstallAnswer(content, result)
      return read.accepted ? read.items[0] ?? none() : none()
    }
  }
}

export interface FirstRunGrants {
  /** Asks what the agent may use if the person has not answered yet, and records the answer. */
  ensure: (ask: (spec: QuestionSpec) => Promise<QuestionResult>) => Promise<FirstRun>
}

export function createFirstRunGrants (deps: FirstRunDeps): FirstRunGrants {
  let asking: Promise<FirstRun> | undefined
  async function ask (askQuestion: (spec: QuestionSpec) => Promise<QuestionResult>): Promise<FirstRun> {
    const { question, item, answer } = firstRunQuestion(deps.standards)
    const result = await askQuestion(question)
    // A way out of the question (Escape, a closed tab) is not an answer: the agent is asked again the next time.
    if (result.clicked !== true) return 'declined'
    const given = answer(result)
    const accepted = given.uses.length > 0
    deps.use.grantPrincipal(AGENT_PRINCIPAL, offered(item.uses, AGENT_ORIGIN), answerOf(given), { askedAtInstall: true })
    const record: IntegrationGrant = {
      principal: AGENT_PRINCIPAL,
      origin: AGENT_ORIGIN,
      declarationId: AGENT_DECLARATION.id,
      type: 'ai-agent',
      scope: BROWSER_SCOPE,
      grants: given.grants,
      uses: given.uses,
      providerOverrides: {},
      declarationHash: declarationHashOf(AGENT_DECLARATION),
      grantedAt: deps.now()
    }
    try {
      deps.integrations.grants.put(record)
    } catch (error) {
      deps.use.forgetPrincipal(AGENT_PRINCIPAL)
      deps.log(`[builtin-agent] what the person allowed was not kept: ${String(error)}`)
      return 'failed'
    }
    return accepted ? 'allowed' : 'declined'
  }
  return {
    ensure: async (askQuestion) => {
      if (deps.integrations.grants.get(AGENT_PRINCIPAL) !== undefined) return 'held'
      // Two windows opening the panel together are asked once.
      asking ??= ask(askQuestion).finally(() => { asking = undefined })
      return await asking
    }
  }
}
