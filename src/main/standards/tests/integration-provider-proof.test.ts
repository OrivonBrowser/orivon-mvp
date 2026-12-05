import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { callsOf, NET, NODE, rig, SITE } from '../../integration-host/tests/channel-fakes.js'
import { createIntegrationProvider } from '../integration-provider.js'
import { OFFCHAIN_NOT_FOLLOWED } from '../../../protocols/resolution/offchain-words.js'
import { createStandardRouter } from '../standard-router.js'
import type { ProviderContext, StandardRouter } from '../standard-router.js'

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

const settle = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }
const never = new AbortController().signal

function setup () {
  const page = rig()
  const view = createStandardRegistry([moduleJson() as StandardModule]).asView()
  let router: StandardRouter | undefined
  const provider = createIntegrationProvider({
    principal: NODE, name: 'Fixture node', where: 'a hidden page', codes: [NET],
    channelFor: async () => page.channel,
    partiesOf: (context: ProviderContext) => router?.partiesOf(context),
    registry: view,
    strike: () => {}
  })
  router = createStandardRouter({ registry: view, providers: { providersFor: () => [provider], coreFor: () => [] }, now: () => Date.now() })
  return { router, page }
}

type Setup = ReturnType<typeof setup>

const ask = (s: Setup, proof?: 'with' | 'only', fn = 'getBlockHeight', args: unknown[] = []): Promise<unknown> =>
  s.router.forBroker.call({ caller: SITE, depth: 1, deadlineAt: Date.now() + 10_000, code: NET, fn, args, ...(proof === undefined ? {} : { proof }) }, never)

async function reply (s: Setup, message: Record<string, unknown>): Promise<void> {
  await settle()
  s.page.channel.receive({ type: 'reply', id: callsOf(s.page.sent).at(-1)?.id, ...message })
}

describe('what an installed integration says of its answer', () => {
  it('reaches a caller that asked with `with`, beside the value', async () => {
    const s = setup()
    const asked = ask(s, 'with')
    await reply(s, { ok: true, value: 812, proven: true, block: 19_000_000 })
    await expect(asked).resolves.toEqual({ value: 812, proven: true, block: 19_000_000 })
  })

  it('is unproven for a reply that does not say so', async () => {
    const s = setup()
    const asked = ask(s, 'with')
    await reply(s, { ok: true, value: 812 })
    await expect(asked).resolves.toEqual({ value: 812, proven: false })
  })

  it('reaches a caller that did not ask as the value alone', async () => {
    const s = setup()
    const asked = ask(s)
    await reply(s, { ok: true, value: 812, proven: true, block: 5 })
    await expect(asked).resolves.toBe(812)
  })

  it('ends unavailable with `only` for a reply that is not proven, and answers when it is', async () => {
    const unproven = setup()
    const first = ask(unproven, 'only')
    await reply(unproven, { ok: true, value: 1 })
    await expect(first).rejects.toMatchObject({ code: 'unavailable' })
    const proven = setup()
    const second = ask(proven, 'only')
    await reply(proven, { ok: true, value: 2, proven: true })
    await expect(second).resolves.toEqual({ value: 2, proven: true })
  })

})

describe('the words an installed integration gives for an unavailable call', () => {
  it('reach the asker under the integration\'s name, whatever they say', async () => {
    const s = setup()
    const asked = ask(s)
    await reply(s, { ok: false, code: 'unavailable', words: 'the explorer is down' })
    await expect(asked).rejects.toMatchObject({ code: 'unavailable', message: 'Fixture node: the explorer is down' })
  })

  it('reach the asker bounded as the words of a report are: one line, cleaned, at most 80 characters', async () => {
    const s = setup()
    const asked = ask(s)
    await reply(s, { ok: false, code: 'unavailable', words: `the \u202eexplorer\n is  ${'down '.repeat(40)}` })
    const error = await asked.catch((caught: unknown) => caught as { message: string })
    const words = (error as { message: string }).message.slice('Fixture node: '.length)
    expect(words.length).toBeLessThanOrEqual(80)
    expect(words.startsWith('the explorer is down')).toBe(true)
    expect(words.endsWith('\u2026')).toBe(true)
    expect(words).not.toMatch(/[\n\u202e]/)
  })

  it('are never a sentence of the browser\'s own: a node that gives one of them says it under its name', async () => {
    const s = setup()
    const asked = ask(s)
    await reply(s, { ok: false, code: 'unavailable', words: OFFCHAIN_NOT_FOLLOWED })
    await expect(asked).rejects.toMatchObject({ code: 'unavailable', message: `Fixture node: ${OFFCHAIN_NOT_FOLLOWED}` })
  })

  it('are a bare unavailable when they are empty once cleaned', async () => {
    const s = setup()
    const asked = ask(s)
    await reply(s, { ok: false, code: 'unavailable', words: ' \n ' })
    await expect(asked).rejects.toMatchObject({ code: 'unavailable', message: 'no provider can answer this call now' })
  })

  it('are not read for a failure that is not unavailable, or for a function that writes', async () => {
    const limited = setup()
    const first = ask(limited)
    await reply(limited, { ok: false, code: 'timeout', words: 'too many' })
    await expect(first).rejects.toMatchObject({ code: 'unavailable', message: 'no provider can answer this call now' })
    const writing = setup()
    const second = ask(writing, undefined, 'broadcastTransaction', [new Uint8Array(4)])
    await reply(writing, { ok: false, code: 'unavailable', words: 'the explorer is down' })
    await expect(second).rejects.toMatchObject({ code: 'timeout' })
  })
})

describe('what an installed integration is told of the proof its caller asked for', () => {
  const sentTo = (s: Setup): Record<string, unknown> => callsOf(s.page.sent).at(-1) as unknown as Record<string, unknown>

  it('is `with` or `only` in the call it is sent when the caller asked, and nothing when it asked none', async () => {
    const withProof = setup()
    const first = ask(withProof, 'with')
    await settle()
    expect(sentTo(withProof)).toMatchObject({ code: NET, fn: 'getBlockHeight', proof: 'with' })
    await reply(withProof, { ok: true, value: 1 })
    await first
    const only = setup()
    const second = ask(only, 'only')
    await settle()
    expect(sentTo(only)).toMatchObject({ proof: 'only' })
    await reply(only, { ok: true, value: 1, proven: true })
    await second
    const none = setup()
    const third = ask(none)
    await settle()
    expect(sentTo(none)).not.toHaveProperty('proof')
    await reply(none, { ok: true, value: 1 })
    await third
  })
})

