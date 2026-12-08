// A call the browser's own code makes may ask for more time than its function declares, as a call served on a route slower than a direct connection does: the call's deadline is then the longer of the
// two, never more than the longest a call may take, and a call that asks for none, or for less, keeps the function's own deadline exactly.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { USE_LIMITS } from '../../../contracts/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRouter } from '../standard-router.js'
import type { CodeProvider } from '../standard-router.js'

const NET = 'BTC_NET_0_1'
const WALLET = 'internal:payments'
/** What `getBlockHeight` declares in the fixture module. */
const DECLARED_MS = 10_000

/** How long after it was asked the call is given, as the provider's context says. */
async function givenMs (options: { readonly deadlineMs?: number }, fn = 'getBlockHeight'): Promise<number> {
  let deadlineAt = 0
  const provider: CodeProvider = {
    id: 'node',
    name: 'node',
    where: 'this computer',
    codes: [NET],
    call: async (_code, _fn, _args, context) => { deadlineAt = context.deadlineAt; return 1 }
  }
  const router = createStandardRouter({ registry: createStandardRegistry([moduleJson() as StandardModule]).asView(), providers: { providersFor: () => [provider], coreFor: () => [] }, now: Date.now })
  const started = Date.now()
  await router.callInternal(WALLET, NET, fn, [], options)
  return deadlineAt - started
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('the deadline of an internal call', () => {
  it('is the function\'s own when the call asks for no more time', async () => {
    expect(await givenMs({})).toBe(DECLARED_MS)
  })

  it('is the longer time the call asks for, which is how a call on a slow route is given the time its route needs', async () => {
    expect(await givenMs({ deadlineMs: 25_000 })).toBe(25_000)
  })

  it('never shortens the function\'s own: a call that asks for less keeps it', async () => {
    expect(await givenMs({ deadlineMs: 2_000 })).toBe(DECLARED_MS)
  })

  it('is never more than the longest a call may take, whatever it asks for', async () => {
    expect(await givenMs({ deadlineMs: 10 * USE_LIMITS.maxCallMs })).toBe(USE_LIMITS.maxCallMs)
  })
})
