import { describe, expect, it } from 'vitest'
import { NO_DAILY_LIMIT } from '../../../broker/grants/code-grant-storage.js'
import type { Principal } from '../../../broker/policy/principal.js'
import type { CodeGrantAnswer } from '../../../broker/use-contracts.js'
import { TOOL_CODES } from '../../../builtin-agent/codes/uses.js'
import { AGENT_DECLARATION, AGENT_NAME, AGENT_ORIGIN } from '../../../builtin-agent/declaration.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { standardsWith } from '../../integrations/tests/plan-support.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import { createFirstRunGrants, firstRunQuestion } from '../first-run.js'
import type { FirstRunDeps } from '../first-run.js'
import { AGENT_PRINCIPAL } from '../host-spec.js'

const standards = standardsWith()

function setup () {
  const held = new Map<string, IntegrationGrant>()
  const granted: Array<{ principal: Principal, context: unknown }> = []
  const answers: CodeGrantAnswer[] = []
  const forgotten: Principal[] = []
  const logged: string[] = []
  const deps: FirstRunDeps = {
    integrations: { grants: { get: (principal: string) => held.get(principal), put: (record: IntegrationGrant) => { held.set(record.principal, record) } } } as unknown as FirstRunDeps['integrations'],
    use: { grantPrincipal: (principal, _plan, answer, context) => { granted.push({ principal, context }); answers.push(answer) }, forgetPrincipal: (principal) => { forgotten.push(principal) } },
    standards,
    now: () => 99,
    log: (message) => { logged.push(message) }
  }
  return { held, granted, answers, forgotten, logged, first: createFirstRunGrants(deps), deps }
}

const allow = (spec: QuestionSpec): QuestionResult => ({ response: 1, checkboxChecked: false, clicked: true, chosen: (spec.choices ?? []).filter((choice) => choice.on === true || choice.fixed === true).map((choice) => choice.id) })
const notNow: QuestionResult = { response: 0, checkboxChecked: false, clicked: true, chosen: [] }
const closed: QuestionResult = { response: 0, checkboxChecked: false }

describe('the first run of the built-in agent', () => {
  it('holds nothing before the person has been asked', () => {
    const { held, granted } = setup()
    expect(held.size).toBe(0)
    expect(granted).toEqual([])
  })

  it('asks in the question an install asks, naming the agent and the codes it uses, with no network of its own', () => {
    const { question } = firstRunQuestion(standards)
    expect(question.kind).toBe('consent')
    expect(question.title).toContain(AGENT_NAME)
    expect(question.buttons).toEqual(['Not now', 'Allow'])
    expect(question.message).toContain('no network of its own')
    expect(JSON.stringify(question)).toContain('LLM_0_1')
    expect(question.origin).toBeUndefined()
  })

  it('records what the person allowed, for the principal and the declaration the browser ships, and no bundle hash', async () => {
    const { first, held, granted } = setup()
    expect(await first.ensure(async (spec) => allow(spec))).toBe('allowed')
    const record = held.get(AGENT_PRINCIPAL)
    expect(record).toMatchObject({ principal: AGENT_PRINCIPAL, origin: AGENT_ORIGIN, declarationId: AGENT_DECLARATION.id, type: 'ai-agent', declarationHash: declarationHashOf(AGENT_DECLARATION), grantedAt: 99 })
    expect(record?.bundleHash).toBeUndefined()
    expect(record?.uses.map((use) => use.code)).toEqual(['LLM_0_1', ...TOOL_CODES])
    expect(granted).toEqual([{ principal: AGENT_PRINCIPAL, context: { askedAtInstall: true } }])
  })

  it('records the agent with nothing granted on "Not now", and does not ask again', async () => {
    const { first, held } = setup()
    let asked = 0
    const ask = async (): Promise<QuestionResult> => { asked += 1; return notNow }
    expect(await first.ensure(ask)).toBe('declined')
    expect(held.get(AGENT_PRINCIPAL)?.uses).toEqual([])
    expect(await first.ensure(ask)).toBe('held')
    expect(asked).toBe(1)
  })

  it('records nothing when the question is closed without an answer, and asks again the next time', async () => {
    const { first, held, granted } = setup()
    let asked = 0
    const ask = async (): Promise<QuestionResult> => { asked += 1; return closed }
    expect(await first.ensure(ask)).toBe('declined')
    expect(await first.ensure(ask)).toBe('declined')
    expect(asked).toBe(2)
    expect(held.size).toBe(0)
    expect(granted).toEqual([])
  })

  it('asks once when two windows open the panel together, and gives both the one answer', async () => {
    const { first } = setup()
    let asked = 0
    const ask = async (spec: QuestionSpec): Promise<QuestionResult> => { asked += 1; await Promise.resolve(); return allow(spec) }
    expect(await Promise.all([first.ensure(ask), first.ensure(ask)])).toEqual(['allowed', 'allowed'])
    expect(asked).toBe(1)
  })

  it('takes back what it granted when the record cannot be kept', async () => {
    const { deps, forgotten, logged, granted } = setup()
    const failing = createFirstRunGrants({ ...deps, integrations: { grants: { get: () => undefined, put: () => { throw new Error('disk full') } } } as unknown as FirstRunDeps['integrations'] })
    expect(await failing.ensure(async (spec) => allow(spec))).toBe('failed')
    expect(granted).toHaveLength(1)
    expect(forgotten).toEqual([AGENT_PRINCIPAL])
    expect(logged[0]).toContain('disk full')
  })
})

describe('the daily limit of the built-in agent', () => {
  const rowOf = (spec: QuestionSpec): string => (spec.choices ?? []).find((choice) => choice.amount !== undefined)?.id ?? ''
  const budgetOf = (answer: CodeGrantAnswer | undefined): unknown => answer?.groups.find((group) => group.code === 'LLM_0_1')?.budgets

  it('is asked with a box that starts empty and says an empty box is no limit', () => {
    const { question } = firstRunQuestion(standards)
    const amounts = (question.choices ?? []).flatMap((choice) => choice.amount === undefined ? [] : [choice.amount])
    expect(amounts).toEqual([{ value: null, min: 1, max: 1_000_000_000, before: 'Up to', after: 'tokens a day (empty means no limit)', emptyWords: 'No limit' }])
  })

  it('records no limit when the box was left empty, however the panel says it', async () => {
    const named = setup()
    await named.first.ensure(async (spec) => ({ ...allow(spec), amounts: { [rowOf(spec)]: null } }))
    expect(budgetOf(named.answers[0])).toEqual({ respond: NO_DAILY_LIMIT })
    const unnamed = setup()
    await unnamed.first.ensure(async (spec) => allow(spec))
    expect(budgetOf(unnamed.answers[0])).toEqual({ respond: NO_DAILY_LIMIT })
  })

  it('records the number the person typed as the limit', async () => {
    const { first, answers } = setup()
    await first.ensure(async (spec) => ({ ...allow(spec), amounts: { [rowOf(spec)]: 40_000 } }))
    expect(budgetOf(answers[0])).toEqual({ respond: 40_000 })
  })

  it('grants nothing for a number that is no budget, as for any answer the panel never sends', async () => {
    const { first, held } = setup()
    expect(await first.ensure(async (spec) => ({ ...allow(spec), amounts: { [rowOf(spec)]: 0 } }))).toBe('declined')
    expect(held.get(AGENT_PRINCIPAL)?.uses).toEqual([])
  })
})
