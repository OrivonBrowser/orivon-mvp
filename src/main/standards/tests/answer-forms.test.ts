import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { topLevel } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { callsOf, ETH, NODE, rig, SITE } from '../../integration-host/tests/channel-fakes.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { IntegrationChannel } from '../../integration-host/channel.js'
import { createIntegrationProvider } from '../integration-provider.js'
import { noteWrongForm } from '../answer-form-notes.js'
import { createStandardRouter, isUnreadableAnswer } from '../standard-router.js'
import type { CodeProvider, ProviderContext, StandardRouter } from '../standard-router.js'

// A provider that gives an amount in a form the standard does not allow is refused by the router, and each refusal is counted for the report by the code and the
// function it was about, so someone reading a report can tell which standard a provider is breaking. The count never holds the value, the provider or the caller.
const GNOSIS = 'GNOSIS_NET_0_1'
const ADDRESS = '0xe91d153e0b41518a2ce8dd3d7944fa863463a97d'
const never = new AbortController().signal
const WRONG: ReadonlyArray<readonly [string, unknown]> = [
  ['a decimal string', '40468937782008762008134346'],
  ['a leading zero', '0x01'],
  ['an empty 0x', '0x'],
  ['a number', 1000]
]

let noted: NewProblem[]
beforeEach(() => {
  noted = []
  setProblemNoter((problem) => { noted.push(problem); return 'note' })
  vi.useFakeTimers({ now: 1_000_000 })
})
afterEach(() => {
  setProblemNoter(() => undefined)
  vi.useRealTimers()
})

const registry = createStandardRegistry(OFFICIAL_MODULES).asView()

/** A provider of `code` that answers `answer` to every call, the way the browser's own providers do: through `call`. */
function routerOver (code: string, answer: unknown): StandardRouter {
  const provider: CodeProvider = { id: 'builtin', name: 'Builtin', where: 'this computer', codes: [code], call: async () => await Promise.resolve(answer) }
  return createStandardRouter({ registry, providers: { providersFor: () => [provider], coreFor: () => [] }, now: Date.now })
}

const balance = async (code: string, answer: unknown): Promise<unknown> =>
  await routerOver(code, answer).call({ ...topLevel(SITE, Date.now(), 10_000), code, fn: 'getBalance', args: [ADDRESS] }, never).then((value) => value, (error: unknown) => error)

describe.each([ETH, GNOSIS])('%s: a built-in provider that answers an amount in the wrong form', (code) => {
  it.each(WRONG)('is refused invalid, and marked as an answer the router could not read, when it is %s', async (_label, wrong) => {
    const refused = await balance(code, wrong)
    expect(refused).toMatchObject({ code: 'invalid' })
    expect(isUnreadableAnswer(refused)).toBe(true)
  })

  it.each(WRONG)('is counted once for the report, by code and function and never by the value, when it is %s', async (_label, wrong) => {
    await balance(code, wrong)
    expect(noted).toEqual([{ area: 'standards', summary: `A provider answered getBalance of ${code} in a form the standard does not allow.`, code: 'answer-form' }])
    expect(JSON.stringify(noted)).not.toContain(String(wrong))
  })

  it('is told nothing of the wrong answer: the page reads the router\'s one wording', async () => {
    expect(await balance(code, '40468937782008762008134346')).toMatchObject({ code: 'invalid', message: 'the answer does not have the declared shape' })
  })

  it('answers a quantity, and notes nothing', async () => {
    expect(await balance(code, '0xde0b6b3a7640000')).toBe('0xde0b6b3a7640000')
    expect(noted).toEqual([])
  })

  it('counts every refusal, so a report shows how many answers broke the form', async () => {
    for (let times = 0; times < 3; times += 1) await balance(code, '12')
    expect(noted).toHaveLength(3)
    expect(new Set(noted.map((problem) => problem.summary)).size).toBe(1)
  })
})

describe('what the count names', () => {
  it('names the code and the function of an official standard', () => {
    noteWrongForm(ETH, 'gasPrice')
    expect(noted).toEqual([{ area: 'standards', summary: 'A provider answered gasPrice of ETH_NET_0_1 in a form the standard does not allow.', code: 'answer-form' }])
  })

  it('names neither of a standard an installed integration brought: its code carries the host of its definer, and its functions are its own', () => {
    noteWrongForm('MYCOIN_0_1@secret-host.eth', 'getSecretThing')
    expect(noted).toEqual([{ area: 'standards', summary: 'A provider answered a call of an installed standard in a form it does not allow.', code: 'answer-form' }])
  })
})

describe('an installed Ethereum node that is a page and answers an amount in the wrong form', () => {
  interface Setup {
    readonly router: StandardRouter
    readonly page: ReturnType<typeof rig>
    readonly strikes: Array<[string, string]>
    readonly fallback: { calls: number }
  }

  /** The node first in the order for ETH_NET_0_1, a provider after it that answers right, and a fake document behind the node. */
  function setup (): Setup {
    const page = rig({ eth: true, declared: { provides: [ETH], uses: [] } })
    page.channel.receive({ type: 'ready', provides: [ETH] })
    const strikes: Array<[string, string]> = []
    const fallback = { calls: 0 }
    let router: StandardRouter | undefined
    const provider = createIntegrationProvider({
      principal: NODE, name: 'Fixture node', where: 'a hidden page', codes: [ETH],
      channelFor: async () => page.channel,
      partiesOf: (context: ProviderContext) => router?.partiesOf(context),
      registry,
      strike: (principal, reason) => { strikes.push([principal, reason]) }
    })
    const next: CodeProvider = { id: 'next', name: 'next', where: 'here', codes: [ETH], call: async () => { fallback.calls += 1; return '0x2a' } }
    router = createStandardRouter({ registry, providers: { providersFor: () => [provider, next], coreFor: () => [] }, now: () => Date.now() })
    return { router, page, strikes, fallback }
  }

  const ask = async (s: Setup): Promise<unknown> =>
    await s.router.forBroker.call({ caller: SITE, depth: 1, deadlineAt: Date.now() + 10_000, code: ETH, fn: 'getBalance', args: [ADDRESS] }, never)

  async function reply (s: Setup, value: unknown): Promise<void> {
    await vi.advanceTimersByTimeAsync(0)
    s.page.channel.receive({ type: 'reply', id: callsOf(s.page.sent).at(-1)?.id, ok: true, value })
  }

  it.each(WRONG)('is struck, counted and walked past when its balance is %s, so the asker never reads it', async (_label, wrong) => {
    const s = setup()
    const asked = ask(s)
    await reply(s, wrong)
    await expect(asked).resolves.toBe('0x2a')
    expect(s.fallback.calls).toBe(1)
    expect(s.strikes).toEqual([[NODE, expect.stringContaining('shape')]])
    expect(noted).toEqual([{ area: 'standards', summary: `A provider answered getBalance of ${ETH} in a form the standard does not allow.`, code: 'answer-form' }])
  })

  it('is answered when its balance is a quantity: nothing is struck or counted', async () => {
    const s = setup()
    const asked = ask(s)
    await reply(s, '0xde0b6b3a7640000')
    await expect(asked).resolves.toBe('0xde0b6b3a7640000')
    expect(s.fallback.calls).toBe(0)
    expect(s.strikes).toEqual([])
    expect(noted).toEqual([])
  })

  it('reads a module an installed standard defines the same way, without naming it', async () => {
    const MINE = 'MYCOIN_0_1@x.eth'
    const mine = { ...moduleJson(), code: MINE } as StandardModule
    const channel = { call: async () => 'not a height' } as unknown as IntegrationChannel
    const provider = createIntegrationProvider({
      principal: NODE, name: 'n', where: 'w', codes: [MINE],
      channelFor: async () => channel, partiesOf: () => ({ caller: SITE }), registry: createStandardRegistry([mine]).asView(), strike: () => {}
    })
    await expect(provider.call(MINE, 'getBlockHeight', [], { depth: 1, deadlineAt: Date.now() + 1000, signal: never })).rejects.toMatchObject({ code: 'unavailable' })
    expect(noted).toEqual([{ area: 'standards', summary: 'A provider answered a call of an installed standard in a form it does not allow.', code: 'answer-form' }])
  })
})
