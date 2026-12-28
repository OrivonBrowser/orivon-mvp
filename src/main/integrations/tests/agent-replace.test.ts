import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { RegistryEdit, RegistryReplacement } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import { createAgentReplace, replaceQuestion } from '../agent-replace.js'
import type { AgentReplaceDeps } from '../agent-replace.js'
import { ORIGIN, OTHER_ORIGIN, builtIn, installed, seeded } from './support.js'

const helper: Integration = { type: 'ai-agent', id: 'helper', name: 'Helper', entry: 'agent.html', panel: 'panel.html' }
const second: Integration = { type: 'ai-agent', id: 'second', name: 'Second', entry: 'agent.html', panel: 'panel.html' }
const HELPER = { id: `${ORIGIN}#helper`, key: 'ai-agent' }
const SECOND = { id: `${OTHER_ORIGIN}#second`, key: 'ai-agent' }
const pressed = (response: number): QuestionResult => ({ response, checkboxChecked: false, clicked: true })

function setup (seed: readonly IntegrationEntry[], extra: Partial<AgentReplaceDeps> = {}, answer: QuestionResult = pressed(1), privateSession = false) {
  let entries = seed
  const asked: QuestionSpec[] = []
  const service = {
    entries: () => entries,
    privateSession,
    change: (edit: (rows: readonly IntegrationEntry[]) => RegistryEdit | RegistryReplacement) => {
      const result = edit(entries)
      if (!result.ok) return { ok: false, reason: result.reason }
      entries = result.entries
      return { ok: true }
    }
  } as unknown as AgentReplaceDeps['service']
  const replace = createAgentReplace({ service, turnedOff: () => false, ...extra })
  const ask = async (spec: QuestionSpec): Promise<QuestionResult> => { asked.push(spec); return answer }
  const stateOf = (ref: { id: string, key: string }): string | undefined => entries.find((row) => row.id === ref.id && row.key === ref.key)?.state
  return { replace, ask, asked, stateOf }
}

/** Two installed agents: the first added is in use, the second waits idle. */
const twoAgents = (): readonly IntegrationEntry[] => seeded(installed(helper, 'ai-agent'), installed(second, 'ai-agent', OTHER_ORIGIN))

describe('replacing the AI agent', () => {
  it('asks "Replace your AI agent?", names both agents, and takes a second press to replace', async () => {
    const { replace, asked, ask } = setup(twoAgents())
    await replace.use(SECOND, ask)
    const [question] = asked
    expect(question?.title).toBe('Replace your AI agent?')
    expect(question?.message).toBe(`Second from ${new URL(OTHER_ORIGIN).host} would take the place of Helper from ${new URL(ORIGIN).host}. Helper stays installed but idle, so you can go back in one click (Integrations > AI agent).`)
    expect(question?.buttons).toEqual(['Keep Helper', 'Replace'])
    expect(question?.doublePress).toEqual([1])
    expect(question?.doublePressNote).toBe('Press Replace twice: Second would act for you through the standards you allowed it.')
    expect(question?.cancelId).toBe(0)
    expect(question?.focus).toBe(0)
    expect(question?.risk).toBe('high')
    expect(question?.detail).toContain('It has no network of its own.')
    expect(question?.detail).toContain('Anything that signs or pays still asks you each time.')
  })

  it('tells apart two agents of the same name by the site each came from', () => {
    const [mine, theirs] = seeded(installed(helper, 'ai-agent'), installed({ ...second, name: 'Helper' }, 'ai-agent', OTHER_ORIGIN)).filter((row) => row.type === 'ai-agent')
    const { message } = replaceQuestion(theirs as IntegrationEntry, mine as IntegrationEntry)
    expect(message).toContain(`Helper from ${new URL(OTHER_ORIGIN).host} would take the place of Helper from ${new URL(ORIGIN).host}.`)
  })

  it('says an agent has no network of its own only when it declares none', () => {
    const connects = { ...second, capabilities: { net: { tcp: { connect: ['api.example:443'] } } } } as unknown as Integration
    const [current, next] = seeded(installed(helper, 'ai-agent'), installed(connects, 'ai-agent', OTHER_ORIGIN)).filter((row) => row.type === 'ai-agent')
    expect(replaceQuestion(next as IntegrationEntry, current as IntegrationEntry).detail).not.toContain('no network of its own')
  })

  it('replaces on the second button and leaves the old one idle, one click back', async () => {
    const { replace, ask, stateOf } = setup(twoAgents())
    expect(await replace.use(SECOND, ask)).toEqual({ ok: true })
    expect(stateOf(SECOND)).toBe('on')
    expect(stateOf(HELPER)).toBe('idle')
  })

  it.each([
    ['the first button', pressed(0)],
    ['a way out of the question', { response: 0, checkboxChecked: false } satisfies QuestionResult],
    ['a press of the second button that was not a click', { response: 1, checkboxChecked: false } satisfies QuestionResult]
  ])('changes nothing when the answer is %s', async (_name, answer) => {
    const { replace, ask, stateOf } = setup(twoAgents(), {}, answer)
    expect(await replace.use(SECOND, ask)).toEqual({ ok: false, reason: 'declined', detail: 'Helper stays as it was: you did not replace it.' })
    expect(stateOf(SECOND)).toBe('idle')
    expect(stateOf(HELPER)).toBe('on')
  })

  it('asks nothing when no agent is in use, and nothing of the agent that already is', async () => {
    const [only] = seeded(installed(helper, 'ai-agent'))
    const alone = setup([{ ...(only as IntegrationEntry), state: 'idle' }])
    expect(await alone.replace.use(HELPER, alone.ask)).toEqual({ ok: true })
    expect(alone.asked).toEqual([])
    expect(alone.stateOf(HELPER)).toBe('on')

    const { replace, ask, asked } = setup(twoAgents())
    expect(await replace.use(HELPER, ask)).toEqual({ ok: true })
    expect(asked).toEqual([])
  })

  it('refuses a row Orivon turned off, a private window and a row that is not an agent, before any question', async () => {
    const { ask, asked } = setup(twoAgents())
    expect(await setup(twoAgents(), { turnedOff: () => true }).replace.use(SECOND, ask)).toEqual({ ok: false, reason: 'turned-off' })
    expect(await setup(twoAgents(), {}, pressed(1), true).replace.use(SECOND, ask)).toEqual({ ok: false, reason: 'private-session' })
    expect(await setup(twoAgents()).replace.use({ id: 'nothing', key: 'ai-agent' }, ask)).toEqual({ ok: false, reason: 'unknown-entry' })
    const score = seeded(installed({ type: 'web3-score', id: 'score', name: 'Score', address: 'ipfs://bafy' }, 'web3-score'))
    expect(await setup(score).replace.use({ id: `${ORIGIN}#score`, key: 'web3-score' }, ask)).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(asked).toEqual([])
  })

  it('offers the replacement of each idle installed agent it is given, and of no row of another kind', async () => {
    const { replace, ask, asked, stateOf } = setup(twoAgents())
    await replace.offer([SECOND, HELPER, { id: 'nothing', key: 'ai-agent' }], ask)
    expect(asked).toHaveLength(1)
    expect(stateOf(SECOND)).toBe('on')
    expect(stateOf(HELPER)).toBe('idle')
  })

  it('keeps the agent in use when the offer is declined, and never lets a failure of the question undo the install', async () => {
    const declined = setup(twoAgents(), {}, pressed(0))
    await declined.replace.offer([SECOND], declined.ask)
    expect(declined.stateOf(SECOND)).toBe('idle')
    const { replace, stateOf } = setup(twoAgents())
    await expect(replace.offer([SECOND], async () => { throw new Error('no window') })).resolves.toBeUndefined()
    expect(stateOf(SECOND)).toBe('idle')
  })
})
