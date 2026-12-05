import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { callsOf, NET, NODE, rig, SITE } from '../../integration-host/tests/channel-fakes.js'
import { createIntegrationProvider } from '../integration-provider.js'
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

const ask = (s: Setup): Promise<unknown> =>
  s.router.forBroker.call({ caller: SITE, depth: 1, deadlineAt: Date.now() + 10_000, code: NET, fn: 'getBlockHeight', args: [] }, never)

async function reply (s: Setup, message: Record<string, unknown>): Promise<void> {
  await settle()
  s.page.channel.receive({ type: 'reply', id: callsOf(s.page.sent).at(-1)?.id, ...message })
}

describe('a request a page found too large for it', () => {
  it('reaches the asker as `limit`, so a caller that narrows its window can ask again', async () => {
    const s = setup()
    const asked = ask(s)
    const rejected = expect(asked).rejects.toMatchObject({ code: 'limit' })
    await reply(s, { ok: false, code: 'limit', limited: true })
    await rejected
  })

  it('is not the `unavailable` of any other failure of the page, which the router walks past', async () => {
    const s = setup()
    const asked = ask(s)
    const rejected = expect(asked).rejects.toMatchObject({ code: 'unavailable' })
    await reply(s, { ok: false, code: 'unavailable' })
    await rejected
  })
})
