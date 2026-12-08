import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { callsOf, NET, NODE, rig, SITE } from '../../integration-host/tests/channel-fakes.js'
import { createIntegrationProvider } from '../integration-provider.js'
import { OFFCHAIN_NOT_FOLLOWED } from '../../../protocols/resolution/offchain-words.js'
import { LOG_RANGE_LARGE_WORDS, LOG_RANGE_WORDS, SEND_REFUSAL_WORDS } from '../page-words.js'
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

  it('are not read for a failure of another code than the ones that carry words', async () => {
    for (const code of ['timeout', 'denied', 'closed', 'notFound'] as const) {
      const s = setup()
      const asked = ask(s)
      await reply(s, { ok: false, code, words: 'too many' })
      await expect(asked).rejects.toMatchObject({ code: 'unavailable', message: 'no provider can answer this call now' })
    }
  })
})

describe('the words an installed integration gives for a call that writes', () => {
  const write = (s: Setup): Promise<unknown> => ask(s, undefined, 'broadcastTransaction', [new Uint8Array(4)])

  it('reach the asker with the timeout the write ends with, under the integration\'s name', async () => {
    const s = setup()
    const asked = write(s)
    await reply(s, { ok: false, code: 'unavailable', words: 'no usable batch, open the Swarm package' })
    await expect(asked).rejects.toMatchObject({ code: 'timeout', message: 'Fixture node: no usable batch, open the Swarm package' })
  })

  it('are bounded as a read\'s are: one line, cleaned, at most 80 characters', async () => {
    const s = setup()
    const asked = write(s)
    await reply(s, { ok: false, code: 'unavailable', words: `the \u202ebatch\n is  ${'full '.repeat(40)}` })
    const error = await asked.catch((caught: unknown) => caught) as { code: string, message: string }
    expect(error).toMatchObject({ code: 'timeout' })
    const words = error.message.slice('Fixture node: '.length)
    expect(words.length).toBeLessThanOrEqual(80)
    expect(words.startsWith('the batch is full')).toBe(true)
    expect(words.endsWith('\u2026')).toBe(true)
    expect(words).not.toMatch(/[\n\u202e]/)
  })

  it('are a bare timeout when there are none or they are empty once cleaned, and no provider after this one is asked', async () => {
    for (const words of [undefined, ' \n ']) {
      const s = setup()
      const asked = write(s)
      await reply(s, { ok: false, code: 'unavailable', ...(words === undefined ? {} : { words }) })
      await expect(asked).rejects.toMatchObject({ code: 'timeout', message: 'the call took too long' })
    }
  })

  it('are not read for a failure of another code than `unavailable`, a refusal or a limit', async () => {
    const s = setup()
    const asked = write(s)
    await reply(s, { ok: false, code: 'denied', words: 'you may not' })
    await expect(asked).rejects.toMatchObject({ code: 'timeout', message: 'the call took too long' })
  })
})

describe('the words an installed integration gives for a call it declined or a limit it keeps', () => {
  const READ = 'getBlockHeight'
  const WRITE = 'broadcastTransaction'
  const asking = (s: Setup, fn: string): Promise<unknown> => ask(s, undefined, fn, fn === WRITE ? [new Uint8Array(4)] : [])

  it.each([READ, WRITE])('reach the asker as invalid under the integration\'s name, and the walk ends, for %s', async (fn) => {
    const s = setup()
    const asked = asking(s, fn)
    await reply(s, { ok: false, code: 'invalid', refused: true, words: 'the explorer rejected the transaction' })
    await expect(asked).rejects.toMatchObject({ code: 'invalid', message: 'Fixture node: the explorer rejected the transaction' })
  })

  it.each([READ, WRITE])('reach the asker as limit under the integration\'s name, and the walk ends, for %s', async (fn) => {
    const s = setup()
    const asked = asking(s, fn)
    await reply(s, { ok: false, code: 'limit', limited: true, words: 'this site keeps as much as it may' })
    await expect(asked).rejects.toMatchObject({ code: 'limit', message: 'Fixture node: this site keeps as much as it may' })
  })

  it.each([['invalid', 'refused'], ['limit', 'limited']] as const)('are bounded as a report\'s words are, and the browser\'s own wording of %s stands when they are empty once cleaned', async (code, mark) => {
    const long = setup()
    const first = asking(long, READ)
    await reply(long, { ok: false, code, [mark]: true, words: `no \u202ethanks\n ${'and so on '.repeat(30)}` })
    const error = await first.catch((caught: unknown) => caught) as { code: string, message: string }
    expect(error.code).toBe(code)
    const words = error.message.slice('Fixture node: '.length)
    expect(words.length).toBeLessThanOrEqual(80)
    expect(words.startsWith('no thanks and so on')).toBe(true)
    expect(words.endsWith('\u2026')).toBe(true)
    expect(words).not.toMatch(/[\n\u202e]/)
    const empty = setup()
    const second = asking(empty, READ)
    await reply(empty, { ok: false, code, [mark]: true, words: ' \n ' })
    await expect(second).rejects.toMatchObject({ code, message: expect.not.stringContaining('Fixture node') })
  })

  it('reach the asker as the integration gave them, with no name, when they are the words the browser itself puts to a page', async () => {
    for (const [code, mark, words] of [['limit', 'limited', LOG_RANGE_WORDS], ['limit', 'limited', LOG_RANGE_LARGE_WORDS], ['invalid', 'refused', SEND_REFUSAL_WORDS.underpriced]] as const) {
      const s = setup()
      const asked = asking(s, READ)
      await reply(s, { ok: false, code, [mark]: true, words })
      await expect(asked).rejects.toMatchObject({ code, message: words })
    }
  })

  it('are not the browser\'s own words when they only contain them, and a failure that is neither declined nor limited carries none', async () => {
    const contained = setup()
    const first = asking(contained, READ)
    await reply(contained, { ok: false, code: 'limit', limited: true, words: `try again: ${LOG_RANGE_WORDS}` })
    await expect(first).rejects.toMatchObject({ code: 'limit', message: expect.stringMatching(/^Fixture node: try again: a log query/) })
    const nested = setup()
    const second = asking(nested, READ)
    await reply(nested, { ok: false, code: 'limit', words: 'a nested call said so' })
    await expect(second).rejects.toMatchObject({ code: 'unavailable', message: 'no provider can answer this call now' })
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

