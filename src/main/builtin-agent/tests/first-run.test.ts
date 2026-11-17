import { describe, expect, it } from 'vitest'
import { NO_DAILY_LIMIT } from '../../../broker/grants/code-grant-storage.js'
import type { Principal } from '../../../broker/policy/principal.js'
import type { CodeGrantAnswer } from '../../../broker/use-contracts.js'
import { TOOL_CODES } from '../../../builtin-agent/codes/uses.js'
import { AGENT_DECLARATION, AGENT_NAME, AGENT_ORIGIN } from '../../../builtin-agent/declaration.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { READS_START_ON_WORDS, describeInstall } from '../../integrations/install-prompt.js'
import { standardsWith } from '../../integrations/tests/plan-support.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import { createFirstRunGrants, firstRunQuestion } from '../first-run.js'
import type { FirstRunDeps } from '../first-run.js'
import { AGENT_PRINCIPAL } from '../host-spec.js'

const standards = standardsWith()

function setup () {
  const held = new Map<string, IntegrationGrant>()
  const granted: Array<{ principal: Principal, context: unknown, answer: unknown }> = []
  const forgotten: Principal[] = []
  const logged: string[] = []
  const deps: FirstRunDeps = {
    integrations: { grants: { get: (principal: string) => held.get(principal), put: (record: IntegrationGrant) => { held.set(record.principal, record) } } } as unknown as FirstRunDeps['integrations'],
    use: { grantPrincipal: (principal, _plan, answer, context) => { granted.push({ principal, context, answer }) }, forgetPrincipal: (principal) => { forgotten.push(principal) } },
    standards,
    now: () => 99,
    log: (message) => { logged.push(message) }
  }
  return { held, granted, forgotten, logged, first: createFirstRunGrants(deps), deps }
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
    expect(granted).toMatchObject([{ principal: AGENT_PRINCIPAL, context: { askedAtInstall: true } }])
  })

  it('records the agent with nothing granted on "Not now", and does not ask again', async () => {
    const { first, held, granted } = setup()
    let asked = 0
    const ask = async (): Promise<QuestionResult> => { asked += 1; return notNow }
    expect(await first.ensure(ask)).toBe('declined')
    expect(held.get(AGENT_PRINCIPAL)?.uses).toEqual([])
    expect(held.get(AGENT_PRINCIPAL)?.grants.filter((grant) => grant.on).map((grant) => grant.id)).toEqual(['ai-agent'])
    expect(granted).toMatchObject([{ answer: { decision: 'remembered', groups: [] } }])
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
  const budgetOf = (answer: unknown): unknown => (answer as CodeGrantAnswer | undefined)?.groups.find((group) => group.code === 'LLM_0_1')?.budgets

  it('is asked with a box that starts empty and says an empty box is no limit', () => {
    const { question } = firstRunQuestion(standards)
    const amounts = (question.choices ?? []).flatMap((choice) => choice.amount === undefined ? [] : [choice.amount])
    expect(amounts).toEqual([{ value: null, min: 1, max: 1_000_000_000, before: 'Up to', after: 'tokens a day (empty means no limit)', emptyWords: 'No limit' }])
  })

  it('records no limit when the box was left empty, however the panel says it', async () => {
    const named = setup()
    await named.first.ensure(async (spec) => ({ ...allow(spec), amounts: { [rowOf(spec)]: null } }))
    expect(budgetOf(named.granted[0]?.answer)).toEqual({ respond: NO_DAILY_LIMIT })
    const unnamed = setup()
    await unnamed.first.ensure(async (spec) => allow(spec))
    expect(budgetOf(unnamed.granted[0]?.answer)).toEqual({ respond: NO_DAILY_LIMIT })
  })

  it('records the number the person typed as the limit', async () => {
    const { first, granted } = setup()
    await first.ensure(async (spec) => ({ ...allow(spec), amounts: { [rowOf(spec)]: 40_000 } }))
    expect(budgetOf(granted[0]?.answer)).toEqual({ respond: 40_000 })
  })

  it('grants nothing for a number that is no budget, as for any answer the panel never sends', async () => {
    const { first, held } = setup()
    expect(await first.ensure(async (spec) => ({ ...allow(spec), amounts: { [rowOf(spec)]: 0 } }))).toBe('declined')
    expect(held.get(AGENT_PRINCIPAL)?.uses).toEqual([])
  })
})

/** The rows of the question by `CODE.group`, each with whether its switch starts on (`fixed` for a required row). */
function startsOf (standardsRead: typeof standards): Record<string, boolean | 'fixed'> {
  const { question, item } = firstRunQuestion(standardsRead)
  const rows = item.uses.flatMap((use) => use.groups.map((group) => `${use.code}.${group.id}`))
  const choices = (question.choices ?? []).slice(item.grants.length)
  expect(choices).toHaveLength(rows.length)
  return Object.fromEntries(rows.map((row, at) => [row, choices[at]?.fixed === true ? 'fixed' as const : choices[at]?.on === true]))
}

/** What was granted, as `CODE.group` for each group of each code. */
const grantedGroups = (record: IntegrationGrant | undefined): string[] => (record?.uses ?? []).flatMap((use) => use.groups.map((group) => `${use.code}.${group}`))

describe('what the question starts with ticked', () => {
  it('ticks the rows that only read, and leaves unticked each that writes, changes a name, keeps files or publishes', () => {
    expect(startsOf(standards)).toEqual({
      'LLM_0_1.respond': 'fixed',
      'WEB_FETCH_0_1.read': true,
      'NAMES_0_2.resolve': true,
      'NAMES_0_2.manage': false,
      'IPFS_0_2.read': true,
      'IPFS_0_2.store': false,
      'IPFS_0_2.preview': true,
      'IPFS_0_2.inspect': true,
      'IPFS_0_2.publish': false,
      'IPFS_0_2.address': false,
      'SWARM_0_2.read': true,
      'SWARM_0_2.publish': false
    })
  })

  it('tells the person that a row which changes something starts off', () => {
    const { question } = firstRunQuestion(standards)
    expect(question.message).toContain('no network of its own')
    expect(question.message).toContain('Until you allow something, it can use nothing')
    expect(question.message).toContain('starts off')
    expect(question.message).toContain(READS_START_ON_WORDS)
  })

  it('says the same words as the question that adds an AI agent a site offers, from the same constant', () => {
    const { question, item } = firstRunQuestion(standards)
    const added = describeInstall({ origin: AGENT_ORIGIN, score: { level: undefined, badge: undefined }, items: [item] }).question.message
    expect(added).toContain(READS_START_ON_WORDS)
    expect(question.message).toContain(READS_START_ON_WORDS)
  })

  it('records exactly the ticks shown when Allow is pressed', async () => {
    const { first, held } = setup()
    expect(await first.ensure(async (spec) => allow(spec))).toBe('allowed')
    expect(grantedGroups(held.get(AGENT_PRINCIPAL))).toEqual(['LLM_0_1.respond', 'WEB_FETCH_0_1.read', 'NAMES_0_2.resolve', 'IPFS_0_2.read', 'IPFS_0_2.preview', 'IPFS_0_2.inspect', 'SWARM_0_2.read'])
  })

  it('records a row the person turned on, and drops one they turned off', async () => {
    const { first, held, granted } = setup()
    const { question, item } = firstRunQuestion(standards)
    const rows = item.uses.flatMap((use) => use.groups.map((group) => `${use.code}.${group.id}`))
    const idOf = (row: string): string => question.choices?.[item.grants.length + rows.indexOf(row)]?.id ?? ''
    const adjusted = (spec: QuestionSpec): QuestionResult => {
      const shown = allow(spec).chosen ?? []
      return { ...allow(spec), chosen: [...shown.filter((id) => id !== idOf('WEB_FETCH_0_1.read')), idOf('SWARM_0_2.publish'), idOf('NAMES_0_2.manage')] }
    }
    expect(await first.ensure(async (spec) => adjusted(spec))).toBe('allowed')
    expect(grantedGroups(held.get(AGENT_PRINCIPAL)).sort()).toEqual(['IPFS_0_2.inspect', 'IPFS_0_2.preview', 'IPFS_0_2.read', 'LLM_0_1.respond', 'NAMES_0_2.manage', 'NAMES_0_2.resolve', 'SWARM_0_2.publish', 'SWARM_0_2.read'])
    expect(granted).toMatchObject([{ answer: { groups: expect.arrayContaining([{ code: 'SWARM_0_2', groups: ['read', 'publish'] }]) as unknown } }])
  })

  it('records every group when the person turns every row on, and the model alone when they turn the rest off', async () => {
    const everything = setup()
    const every = (spec: QuestionSpec): QuestionResult => ({ ...allow(spec), chosen: (spec.choices ?? []).map((choice) => choice.id) })
    expect(await everything.first.ensure(async (spec) => every(spec))).toBe('allowed')
    expect(grantedGroups(everything.held.get(AGENT_PRINCIPAL))).toHaveLength(Object.keys(startsOf(standards)).length)
    const modelOnly = setup()
    expect(await modelOnly.first.ensure(async () => ({ response: 1, checkboxChecked: false, clicked: true, chosen: [] }))).toBe('allowed')
    expect(grantedGroups(modelOnly.held.get(AGENT_PRINCIPAL))).toEqual(['LLM_0_1.respond'])
  })
})
